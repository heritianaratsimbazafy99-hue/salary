import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import type { AgencyScopedActor } from "@/lib/admin/auth";
import { assertCanManagePayrollForAgency } from "@/lib/admin/permissions";
import { loadAgencyManagingEntity } from "@/lib/notifications/resend";
import { EMAIL_DELIVERY_UNCONFIRMED, EmailDeliveryError, sendPayslipPublishedEmail } from "@/lib/notifications/resend-server";
import {
  EMAIL_SEND_IN_PROGRESS,
  EMAIL_SEND_QUEUED,
  isPayrollEmailDeliveryAllowed,
  loadPublishedPayslipNotifications,
  markNotificationFailed,
  markNotificationSent,
  NOTIFICATION_FAILURE_REASONS,
  payslipNotificationIdempotencyKey,
  PENDING_NOTIFICATION_RETRY_DELAY_MS,
  PublishConflictError,
  PublishNotFoundError,
} from "@/lib/payroll/publish";

type RetryCandidate = Awaited<ReturnType<typeof loadPublishedPayslipNotifications>>[number];

/**
 * Retry definite failures and notifications a publication queued but never handed
 * to the provider, for active accounts only; invitation recovery has its own action.
 *
 * Duplicate protection:
 * - a PENDING notification is resent only when journaled as QUEUED (never sent)
 *   and older than PENDING_NOTIFICATION_RETRY_DELAY_MS, so the publication that
 *   created it can no longer be running;
 * - each candidate is claimed (IN_PROGRESS) with a conditional update before the
 *   provider call: concurrent retries cannot both send it, and a crash after the
 *   call leaves it unconfirmed instead of retryable;
 * - each send is a single-recipient request with its own stable key
 *   (`payslipNotificationIdempotencyKey`), never a replayed batch.
 */
export async function retryImportNotifications(input: {
  actor: AgencyScopedActor;
  importId: string;
  readSupabase: Pick<SupabaseClient, "from">;
  createWriteSupabase: () => SupabaseClient;
  now?: () => number;
}) {
  assertCanManagePayrollForAgency({ role: input.actor.role, actorAgencyId: input.actor.agencyId, requestedAgencyId: input.actor.agencyId });
  const { data: payrollImport, error } = await input.readSupabase.from("payroll_imports")
    .select("agency_id,status,period_start").eq("id", input.importId).single();
  if (error || !payrollImport) throw new PublishNotFoundError();
  assertCanManagePayrollForAgency({ role: input.actor.role, actorAgencyId: input.actor.agencyId, requestedAgencyId: payrollImport.agency_id });
  if (!["PUBLISHED", "SUPERSEDED"].includes(payrollImport.status)) throw new PublishConflictError(payrollImport.status);
  const admin = input.createWriteSupabase();
  const { data: agency, error: agencyError } = await admin.from("agencies").select("is_active").eq("id", input.actor.agencyId).single();
  if (agencyError || !agency?.is_active) throw new PublishConflictError("INACTIVE_AGENCY");
  // Separate best-effort read: branding must never turn into an agency error.
  const entity = await loadAgencyManagingEntity(admin, input.actor.agencyId);
  const notifications = await loadPublishedPayslipNotifications(admin, { agencyId: input.actor.agencyId, importId: input.importId, includeFailed: true });
  const periodStart = typeof payrollImport.period_start === "string" ? payrollImport.period_start : undefined;
  // `pending`: queued by a publication too recent to be resumed safely.
  const result = { agencyId: input.actor.agencyId, sent: 0, failed: 0, skipped: 0, remaining: 0, unconfirmed: 0, pending: 0 };
  const now = input.now ?? Date.now;
  let attempted = 0;
  const deadline = now() + 120_000;
  for (const notification of notifications) {
    // Possibly delivered: require provider-log review instead of assuming failure.
    if (notification.deliveryUnconfirmed || notification.sendInProgress) { result.unconfirmed += 1; continue; }
    if (notification.pending) {
      // Rows without the QUEUED journal marker predate it: their outcome is unknown.
      if (!notification.queued) { result.unconfirmed += 1; continue; }
      const createdAt = Date.parse(notification.createdAt ?? "");
      if (!Number.isFinite(createdAt) || now() - createdAt < PENDING_NOTIFICATION_RETRY_DELAY_MS) { result.pending += 1; continue; }
    }
    if (notification.failureReason === NOTIFICATION_FAILURE_REASONS.departedWithoutAccount) { result.skipped += 1; continue; }
    if (attempted >= 20 || now() >= deadline) { result.remaining += 1; continue; }
    const { data: payslip, error: payslipError } = await admin.from("payslips").select("employee_id")
      .eq("id", notification.resourceId).eq("agency_id", input.actor.agencyId).maybeSingle();
    if (payslipError) { result.failed += 1; continue; }
    if (!payslip) { result.skipped += 1; continue; }
    const { data: employee, error: employeeError } = await admin.from("employees").select("email,full_name,is_active,profile_id,notification_mode,requested_access_mode")
      .eq("agency_id", input.actor.agencyId).eq("id", payslip.employee_id).maybeSingle();
    if (employeeError) { result.failed += 1; continue; }
    if (employee?.notification_mode === "MANUAL" || !employee?.is_active || !employee.profile_id || employee.email !== notification.recipientEmail) { result.skipped += 1; continue; }
    const { data: profile, error: profileError } = await admin.from("profiles").select("is_active,role")
      .eq("id", employee.profile_id).maybeSingle();
    if (profileError) { result.failed += 1; continue; }
    if (!profile?.is_active || profile.role !== "employee") { result.skipped += 1; continue; }
    if (!await isPayrollEmailDeliveryAllowed(admin, input.actor.agencyId, notification.recipientEmail)) { result.failed += 1; continue; }
    // Another manager's retry claimed it first: leave it to that request.
    if (!await claimNotificationForRetry(admin, notification)) { result.skipped += 1; continue; }
    attempted += 1;
    let providerAccepted = false;
    try {
      const delivery = await sendPayslipPublishedEmail({
        to: employee.email, employeeName: employee.full_name, periodStart,
        ...(entity ? { entity } : {}),
        idempotencyKey: payslipNotificationIdempotencyKey(notification.id, notification.pending ? null : notification.failedAt),
      });
      if (delivery.error || !delivery.data?.id) throw new EmailDeliveryError(true);
      providerAccepted = true;
      await markNotificationSent(admin, { notificationId: notification.id, providerMessageId: delivery.data.id });
      result.sent += 1;
    } catch (error) {
      const ambiguous = providerAccepted || (error instanceof EmailDeliveryError && error.deliveryUnconfirmed);
      try {
        await markNotificationFailed(admin, { notificationId: notification.id, failureReason: ambiguous ? EMAIL_DELIVERY_UNCONFIRMED : NOTIFICATION_FAILURE_REASONS.emailDelivery });
      } catch {
        // The claim marker stays in place: the notification reads as unconfirmed.
      }
      if (ambiguous) result.unconfirmed += 1;
      else result.failed += 1;
      if (ambiguous || (error instanceof EmailDeliveryError && error.quotaExceeded)) {
        result.remaining = notifications.length - result.sent - result.failed - result.skipped - result.unconfirmed - result.pending;
        break;
      }
    }
  }
  return result;
}

/** Conditional journal update: succeeds for exactly one concurrent caller. */
async function claimNotificationForRetry(admin: Pick<SupabaseClient, "from">, notification: RetryCandidate) {
  let query = admin.from("notifications").update({ failure_reason: EMAIL_SEND_IN_PROGRESS })
    .eq("id", notification.id).eq("status", notification.pending ? "PENDING" : "FAILED");
  if (notification.pending) query = query.eq("failure_reason", EMAIL_SEND_QUEUED);
  else if (notification.failureReason === null) query = query.is("failure_reason", null);
  else query = query.eq("failure_reason", notification.failureReason);
  const { data, error } = await query.select("id").maybeSingle();
  return !error && data?.id === notification.id;
}
