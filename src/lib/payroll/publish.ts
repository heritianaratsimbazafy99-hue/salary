import * as Sentry from "@sentry/nextjs";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { AgencyScopedActor } from "@/lib/admin/auth";
import { assertCanManagePayrollForAgency } from "@/lib/admin/permissions";
import {
  ensureEmployeeAuthProfile,
  type ProvisionedEmployeeAuthProfile,
} from "@/lib/employees/linking";
import type { ManagingEntity } from "@/lib/brand/brand";
import { loadAgencyManagingEntity } from "@/lib/notifications/resend";
import { EMAIL_DELIVERY_UNCONFIRMED, sendPayslipPublishedEmail, sendPayslipPublishedEmails, type EmailDeliveryResult } from "@/lib/notifications/resend-server";

type PayrollEmailRecipient = Pick<ProvisionedEmployeeAuthProfile, "email" | "fullName" | "invitationToken" | "invitationId" | "invitationRollback"> & {
  hasEarlierPayslips?: boolean;
};

type SupabaseReadClient = Pick<SupabaseClient, "from">;
type SupabasePublishClient = Pick<SupabaseClient, "auth" | "from" | "rpc">;

type PayrollImportRecord = {
  agency_id?: unknown;
  id?: unknown;
  period_end?: unknown;
  period_start?: unknown;
  status?: unknown;
};

type PayrollImportEmployeeRecord = {
  employee_email?: unknown;
  employee_id?: unknown;
  employee_name?: unknown;
};

type PayslipVersionRecord = {
  payslip_id?: unknown;
};

type NotificationRecord = {
  created_at?: unknown;
  failed_at?: unknown;
  id?: unknown;
  recipient_email?: unknown;
  resource_id?: unknown;
  failure_reason?: unknown;
  status?: unknown;
};

type PublishRpcRecord = {
  agency_id?: unknown;
  import_id?: unknown;
  period_end?: unknown;
  period_start?: unknown;
  published_count?: unknown;
  status?: unknown;
};

/**
 * Contract of `POST /api/imports/[importId]/publish` (`data` field):
 * - `publishedCount`: payslip lines published by the committed transaction.
 * - `notificationCount`: payslip email notifications created for this import.
 * - `emailSentCount`: emails accepted by the provider and journaled as sent.
 * - `emailFailedCount`: certain or unconfirmed failures needing follow-up
 *   (departed employees without an account are NOT counted here).
 * - `manualNotificationCount`: published lines whose dossier is informed manually.
 * - `departedWithoutAccountCount`: departed employees without an activated
 *   account; deliberately not notified ("non notifiés (salariés partis sans compte)").
 * - `deliveryIncomplete`: the payroll IS published, but preparing, sending or
 *   journaling notifications stopped early. Counts are partial; unprocessed
 *   notifications stay pending and can be resumed with "Reprendre les emails"
 *   once `PENDING_NOTIFICATION_RETRY_DELAY_MS` has elapsed.
 */
export type PublishImportResult = {
  agencyId: string;
  deliveryIncomplete: boolean;
  departedWithoutAccountCount: number;
  emailFailedCount: number;
  emailSentCount: number;
  importId: string;
  notificationCount: number;
  periodEnd: string;
  periodStart: string;
  publishedCount: number;
  manualNotificationCount: number;
  status: "PUBLISHED";
};

type PublishRpcResult = Pick<PublishImportResult, "agencyId" | "importId" | "periodEnd" | "periodStart" | "publishedCount" | "status">;

/**
 * Short, non-personal French reasons stored in `notifications.failure_reason`.
 * They tell the manager what to do next without exposing addresses or tokens.
 */
export const NOTIFICATION_FAILURE_REASONS = {
  accessModeChanged: "Mode d’accès du dossier modifié : vérification requise.",
  assistedNotActivated: "Accès accompagné non activé : informez le salarié directement.",
  deliveryNotAllowed: "Adresse email non confirmée pour cet envoi.",
  departedWithoutAccount: "Salarié parti sans compte activé : non notifié.",
  emailDelivery: "Échec d’envoi de l’email.",
  emailMismatch: "Email différent du dossier salarié : vérification requise.",
  inactiveEmployee: "Salarié désactivé : réactivation RH nécessaire.",
  invitationDelivery: "Échec d’envoi de l’invitation : utilisez « Renvoyer les invitations ».",
  pendingEmailChange: "Changement d’email en attente de vérification.",
  preparationError: "Erreur technique lors de la préparation de l’accès.",
  recipientNotFound: "Destinataire absent de l’import publié.",
} as const;

/**
 * Journal markers kept in `failure_reason` while a notification is still PENDING
 * (the status enum has no intermediate state and must not change without a migration):
 * - QUEUED: stamped right after the publication commits; the provider has never
 *   seen this notification, so it is safe to send once the publication request
 *   can no longer be running.
 * - IN_PROGRESS: claimed just before the provider call. If the process dies before
 *   the outcome is journaled, the email may have been delivered: it is reported
 *   as unconfirmed and never resent automatically.
 * PENDING rows with neither marker predate this journal and are treated as uncertain.
 */
export const EMAIL_SEND_QUEUED = "EMAIL_SEND_QUEUED";
export const EMAIL_SEND_IN_PROGRESS = "EMAIL_SEND_IN_PROGRESS";
/** Longer than the publication route's maxDuration (300 s), with margin. */
export const PENDING_NOTIFICATION_RETRY_DELAY_MS = 15 * 60 * 1000;

/**
 * Stable per-notification provider key, without any address or token. A definite
 * failure gets a new key per failure timestamp, so a provider that remembered the
 * rejected request cannot block the next manual retry, while two concurrent
 * retries of the same failure still share one key.
 *
 * The key never depends on how the message is rendered (brand, wording, sender
 * name). If a key the provider already holds is replayed with another rendering,
 * the provider refuses it and the send is journaled as unconfirmed: a rendering
 * change can therefore not resend a notification the provider already accepted.
 */
export function payslipNotificationIdempotencyKey(notificationId: string, failedAt?: string | null) {
  const failedAtMs = failedAt ? Date.parse(failedAt) : Number.NaN;
  return `payslip-notification/${notificationId}${Number.isFinite(failedAtMs) ? `/retry-${failedAtMs}` : ""}`;
}

export class PublishNotFoundError extends Error {}
/** The import contains departed employees whose lines HR has not validated. */
export class PublishDepartureApprovalRequiredError extends Error {
  constructor() {
    super("Validation RH requise pour les salariés partis.");
  }
}
export class PublishIdentityConflictError extends Error {}
export class PublishConflictError extends Error {
  constructor(readonly status: string) {
    super("Import cannot be published from its current status.");
  }
}

export function nextVersionNumber(existingVersions: number[]) {
  if (existingVersions.length === 0) return 1;
  return Math.max(...existingVersions) + 1;
}

/** Never sends personal data: only the stage and the error class. */
export function reportPublicationIssue(stage: string, error: unknown) {
  try {
    console.error(`[payroll-publication] ${stage}: ${error instanceof Error ? error.name : typeof error}`);
    Sentry.captureException(new Error(`Publication de paie : étape « ${stage} » incomplète.`), {
      tags: { area: "payroll_publication", stage },
    });
  } catch {
    // Monitoring must never turn a committed publication into a failure.
  }
}

type DeliveryOutcome = {
  departedWithoutAccount: number;
  failed: number;
  incomplete: boolean;
  sent: number;
  total: number;
};

export async function publishPayrollImport(input: {
  actor: AgencyScopedActor;
  createWriteSupabase: () => SupabasePublishClient;
  importId: string;
  readSupabase: SupabaseReadClient;
  fingerprint: string;
  sendPayslipEmail?: typeof sendPayslipPublishedEmail;
}): Promise<PublishImportResult> {
  const payrollImport = await loadPayrollImport(input.readSupabase, input.importId);

  assertCanManagePayrollForAgency({
    actorAgencyId: input.actor.agencyId,
    requestedAgencyId: payrollImport.agencyId,
    role: input.actor.role,
  });

  if (payrollImport.status !== "READY_FOR_PREVIEW") {
    throw new PublishConflictError(payrollImport.status);
  }

  const writeSupabase = input.createWriteSupabase();

  // Commit the reviewed snapshot before creating invitations or sending messages.
  const { data, error } = await writeSupabase.rpc("publish_payroll_import_reviewed", {
    p_actor_agency_id: payrollImport.agencyId,
    p_actor_profile_id: input.actor.id,
    p_import_id: input.importId,
    p_fingerprint: input.fingerprint,
  });
  if (error) {
    if (error.code === "PT422") throw new PublishIdentityConflictError(error.message);
    if (error.code === "PT428") throw new PublishDepartureApprovalRequiredError();
    if (error.code === "40001" || error.code === "PT409" || error.code === "P0001") throw new PublishConflictError("STALE_REVIEW");
    throw new Error("Impossible de publier l'import.");
  }

  // From here on the payroll IS published. Nothing below may throw: every
  // failure is reported and surfaced as `deliveryIncomplete` instead.
  const outcome: DeliveryOutcome = { departedWithoutAccount: 0, failed: 0, incomplete: false, sent: 0, total: 0 };
  let result: PublishRpcResult;
  try {
    result = parsePublishRpcRecord(data);
  } catch (parseError) {
    reportPublicationIssue("rpc_result", parseError);
    outcome.incomplete = true;
    result = {
      agencyId: payrollImport.agencyId, importId: input.importId, periodEnd: payrollImport.periodEnd,
      periodStart: payrollImport.periodStart, publishedCount: 0, status: "PUBLISHED",
    };
  }

  // Journal every created notification as "never handed to the provider" so a
  // later retry can resume whatever this request does not finish.
  await stampQueuedNotifications(writeSupabase, input.importId);
  let manualNotificationCount = 0;
  if (!outcome.incomplete) {
    try {
      // Published rows are immutable. Read them only after the reviewed transaction
      // commits so a concurrent correction cannot leave provisioning on an older state.
      const employeeIdentities = await loadPayrollImportEmployeeIdentities(writeSupabase, {
        agencyId: result.agencyId,
        importId: input.importId,
      });
      manualNotificationCount = Math.max(0, result.publishedCount - employeeIdentities.length);
      const preparation = await prepareRecipients(writeSupabase, {
        actorId: input.actor.id,
        agencyId: result.agencyId,
        employeeIdentities,
        periodStart: result.periodStart,
      });
      await sendPayslipPublishedNotifications({
        agencyId: result.agencyId,
        // One lookup per publication: every recipient belongs to this agency.
        entity: await loadAgencyManagingEntity(writeSupabase, result.agencyId),
        importId: input.importId,
        outcome,
        periodStart: result.periodStart,
        preparation,
        sendPayslipEmail: input.sendPayslipEmail,
        supabase: writeSupabase,
      });
    } catch (deliveryError) {
      outcome.incomplete = true;
      reportPublicationIssue("notifications", deliveryError);
    }
  }

  return {
    agencyId: result.agencyId,
    deliveryIncomplete: outcome.incomplete,
    departedWithoutAccountCount: outcome.departedWithoutAccount,
    emailFailedCount: outcome.failed,
    emailSentCount: outcome.sent,
    importId: result.importId,
    notificationCount: outcome.total,
    periodEnd: result.periodEnd,
    periodStart: result.periodStart,
    publishedCount: result.publishedCount,
    manualNotificationCount,
    status: "PUBLISHED",
  };
}

/** Live database/Auth proof; RPC errors fail closed without changing payroll. */
export async function isPayrollEmailDeliveryAllowed(
  client: Pick<SupabaseClient, "rpc">,
  agencyId: string,
  recipientEmail: string,
): Promise<boolean> {
  try {
    const { data, error } = await client.rpc("payroll_email_delivery_allowed", { p_agency_id: agencyId, p_email: recipientEmail });
    return !error && data === true;
  } catch { return false; }
}

type EmployeeIdentity = Awaited<ReturnType<typeof loadPayrollImportEmployeeIdentities>>[number];
type RecipientPreparation = {
  identitiesByEmail: Map<string, EmployeeIdentity>;
  preparationFailures: Map<string, string>;
  recipients: Map<string, PayrollEmailRecipient>;
};

async function prepareRecipients(
  supabase: SupabasePublishClient,
  input: { actorId: string; agencyId: string; employeeIdentities: EmployeeIdentity[]; periodStart: string },
): Promise<RecipientPreparation> {
  const identitiesByEmail = new Map(input.employeeIdentities.map((employee) => [employee.email.toLowerCase(), employee]));
  const preparationFailures = new Map<string, string>();
  const recipients = new Map<string, PayrollEmailRecipient>();

  // Bound cross-region database work without opening hundreds of connections.
  for (let start = 0; start < input.employeeIdentities.length; start += 8) {
    await Promise.all(input.employeeIdentities.slice(start, start + 8).map(async (employee) => {
      const key = employee.email.toLowerCase();
      // A departed employee without an account is never invited nor notified.
      if (employee.departed && !employee.hasActiveProfile) return;
      if (employee.assisted) {
        if (employee.hasActiveProfile) recipients.set(key, { email: employee.email, fullName: employee.fullName });
        else preparationFailures.set(key, NOTIFICATION_FAILURE_REASONS.assistedNotActivated);
        return;
      }
      try {
        const provisioned = await ensureEmployeeAuthProfile({
          agencyId: input.agencyId, email: employee.email,
          employeeId: employee.employeeId, fullName: employee.fullName,
          invitedByProfileId: input.actorId,
        }, supabase);
        recipients.set(key, provisioned);
      } catch (error) {
        preparationFailures.set(key, preparationFailureReason(error));
      }
    }));
  }

  // Invitation wording only: "première fiche" when no earlier period exists.
  const invited = [...recipients.entries()].flatMap(([key, recipient]) => {
    const employeeUuid = identitiesByEmail.get(key)?.employeeUuid;
    return recipient.invitationToken && employeeUuid ? [{ key, employeeUuid }] : [];
  });
  const earlier = await loadEmployeesWithEarlierPayslips(supabase, {
    agencyId: input.agencyId, employeeUuids: invited.map((item) => item.employeeUuid), periodStart: input.periodStart,
  });
  if (earlier) {
    for (const { key, employeeUuid } of invited) {
      const recipient = recipients.get(key);
      if (recipient) recipient.hasEarlierPayslips = earlier.has(employeeUuid);
    }
  }

  return { identitiesByEmail, preparationFailures, recipients };
}

function preparationFailureReason(error: unknown) {
  const message = error instanceof Error ? error.message : "";
  if (message.includes("désactivé")) return NOTIFICATION_FAILURE_REASONS.inactiveEmployee;
  if (message.includes("email diffère")) return NOTIFICATION_FAILURE_REASONS.emailMismatch;
  if (message.includes("accès accompagné ou une information manuelle")) return NOTIFICATION_FAILURE_REASONS.accessModeChanged;
  return NOTIFICATION_FAILURE_REASONS.preparationError;
}

/** Best effort: null when unknown, so the neutral wording is used. */
async function loadEmployeesWithEarlierPayslips(
  supabase: SupabaseReadClient,
  input: { agencyId: string; employeeUuids: string[]; periodStart: string },
): Promise<Set<string> | null> {
  const found = new Set<string>();
  try {
    for (let start = 0; start < input.employeeUuids.length; start += 100) {
      for (let offset = 0; ; offset += 1000) {
        const { data, error } = await supabase.from("payslips").select("employee_id")
          .eq("agency_id", input.agencyId).lt("period_start", input.periodStart)
          .in("employee_id", input.employeeUuids.slice(start, start + 100))
          .order("id").range(offset, offset + 999);
        if (error) return null;
        for (const row of data ?? []) if (typeof row.employee_id === "string") found.add(row.employee_id);
        if (!data || data.length < 1000) break;
      }
    }
    return found;
  } catch {
    return null;
  }
}

/** Best effort: dossiers whose approved email change still awaits verification. */
async function loadPendingEmailChanges(supabase: SupabaseReadClient, employeeUuids: string[]): Promise<Set<string>> {
  const found = new Set<string>();
  try {
    for (let start = 0; start < employeeUuids.length; start += 100) {
      const { data, error } = await supabase.from("agency_employee_change_requests").select("employee_id")
        .eq("kind", "EMAIL").eq("status", "APPROVED_PENDING_VERIFICATION")
        .in("employee_id", employeeUuids.slice(start, start + 100));
      if (error) return found;
      for (const row of data ?? []) if (typeof row.employee_id === "string") found.add(row.employee_id);
    }
  } catch {
    // Fall back to the generic reason.
  }
  return found;
}

async function sendPayslipPublishedNotifications(input: {
  agencyId: string;
  /** Entity that runs the agency: names the issuer and brands the message. */
  entity: ManagingEntity | null;
  importId: string;
  outcome: DeliveryOutcome;
  periodStart: string;
  preparation: RecipientPreparation;
  sendPayslipEmail?: typeof sendPayslipPublishedEmail;
  supabase: SupabasePublishClient;
}) {
  const { outcome, preparation, supabase } = input;
  const notifications = await loadPublishedPayslipNotifications(supabase, {
    agencyId: input.agencyId,
    importId: input.importId,
  });
  outcome.total = notifications.length;
  type Notification = (typeof notifications)[number];

  const deliverable: Array<{ notification: Notification; employee: PayrollEmailRecipient }> = [];
  const departed: Notification[] = [];
  const undeliverable: Array<{ notification: Notification; reason: string }> = [];
  const denied: Array<{ notification: Notification; employeeUuid?: string }> = [];
  for (let offset = 0; offset < notifications.length; offset += 8) {
    await Promise.all(notifications.slice(offset, offset + 8).map(async (notification) => {
      const key = notification.recipientEmail.toLowerCase();
      const identity = preparation.identitiesByEmail.get(key);
      const employee = preparation.recipients.get(key);
      if (!employee) {
        if (identity?.departed) departed.push(notification);
        else undeliverable.push({ notification, reason: preparation.preparationFailures.get(key) ?? NOTIFICATION_FAILURE_REASONS.recipientNotFound });
        return;
      }
      if (await isPayrollEmailDeliveryAllowed(supabase, input.agencyId, notification.recipientEmail)) {
        deliverable.push({ notification, employee });
      } else if (identity?.departed) {
        // payroll_email_delivery_allowed refuses departed employees without an activated account.
        departed.push(notification);
      } else {
        denied.push({ notification, employeeUuid: identity?.employeeUuid });
      }
    }));
  }
  if (denied.length) {
    const pendingChanges = await loadPendingEmailChanges(supabase, denied.flatMap((item) => item.employeeUuid ? [item.employeeUuid] : []));
    for (const { notification, employeeUuid } of denied) {
      undeliverable.push({
        notification,
        reason: employeeUuid && pendingChanges.has(employeeUuid)
          ? NOTIFICATION_FAILURE_REASONS.pendingEmailChange : NOTIFICATION_FAILURE_REASONS.deliveryNotAllowed,
      });
    }
  }

  for (const notification of departed) {
    outcome.departedWithoutAccount += 1;
    await journalFailure(supabase, outcome, notification.id, NOTIFICATION_FAILURE_REASONS.departedWithoutAccount);
  }
  for (const { notification, reason } of undeliverable) {
    outcome.failed += 1;
    await journalFailure(supabase, outcome, notification.id, reason);
  }

  // Claim before the provider call: a notification that may have reached the
  // provider is never resent automatically, even if this request dies.
  const claimed = await claimNotificationsForSending(supabase, deliverable.map(({ notification }) => notification.id));
  if (claimed.size < deliverable.length) outcome.incomplete = true;
  const sending = deliverable.filter(({ notification }) => claimed.has(notification.id));
  const messages = sending.map(({ notification, employee }) => ({
    employeeName: employee.fullName,
    ...(employee.invitationToken ? { invitationToken: employee.invitationToken } : {}),
    ...(employee.invitationToken && employee.hasEarlierPayslips !== undefined ? { hasEarlierPayslips: employee.hasEarlierPayslips } : {}),
    periodStart: input.periodStart,
    ...(input.entity ? { entity: input.entity } : {}),
    to: notification.recipientEmail,
    idempotencyKey: payslipNotificationIdempotencyKey(notification.id),
  }));
  const results: EmailDeliveryResult[] = input.sendPayslipEmail
    ? await Promise.all(messages.map(async (message) => {
      try { return await input.sendPayslipEmail!(message); }
      catch { return { data: null, error: { message: NOTIFICATION_FAILURE_REASONS.emailDelivery } }; }
    }))
    : await sendPayslipPublishedEmails(messages);

  for (let index = 0; index < sending.length; index += 1) {
    const { notification, employee } = sending[index];
    const delivery = results[index];
    if (delivery?.data?.id && !delivery.error) {
      try {
        await markNotificationSent(supabase, { notificationId: notification.id, providerMessageId: delivery.data.id });
        outcome.sent += 1;
      } catch {
        outcome.failed += 1;
        await journalFailure(supabase, outcome, notification.id, EMAIL_DELIVERY_UNCONFIRMED);
      }
      continue;
    }
    outcome.failed += 1;
    if (delivery?.error?.code === EMAIL_DELIVERY_UNCONFIRMED) {
      // The new invitation link may already be in the inbox: keep it valid.
      await journalFailure(supabase, outcome, notification.id, EMAIL_DELIVERY_UNCONFIRMED);
      continue;
    }
    if (employee.invitationToken) await restorePreviousInvitation(supabase, employee);
    await journalFailure(
      supabase, outcome, notification.id,
      employee.invitationToken ? NOTIFICATION_FAILURE_REASONS.invitationDelivery : NOTIFICATION_FAILURE_REASONS.emailDelivery,
    );
  }
}

/** A journal write failure leaves the row PENDING (retryable) and flags the publication. */
async function journalFailure(supabase: SupabasePublishClient, outcome: DeliveryOutcome, notificationId: string, failureReason: string) {
  try {
    await markNotificationFailed(supabase, { failureReason, notificationId });
  } catch (error) {
    outcome.incomplete = true;
    reportPublicationIssue("notification_journal", error);
  }
}

/**
 * Invitation tokens are rotated during preparation, before the email is sent.
 * When the provider definitely rejected the email, the new token was never
 * delivered: restore the previous still-pending invitation (same guards as
 * "Renvoyer les invitations") so a link the employee already holds keeps
 * working. Without a previous invitation the new, undelivered one stays pending
 * and the notification reason points the manager to "Renvoyer les invitations",
 * which rotates it again. Unconfirmed deliveries keep the new token.
 */
async function restorePreviousInvitation(supabase: SupabasePublishClient, recipient: PayrollEmailRecipient) {
  const rollback = recipient.invitationRollback;
  const previous = rollback?.previousInvitation;
  if (!recipient.invitationId || !rollback || !previous || previous.email !== recipient.email) return;
  try {
    const { error } = await supabase.from("employee_invitations")
      .update({ token_hash: previous.token_hash, expires_at: previous.expires_at })
      .eq("id", recipient.invitationId).eq("status", "PENDING").eq("token_hash", rollback.tokenHash);
    if (error) reportPublicationIssue("invitation_restore", error);
  } catch (error) {
    reportPublicationIssue("invitation_restore", error);
  }
}

async function stampQueuedNotifications(supabase: SupabasePublishClient, importId: string) {
  try {
    const { error } = await supabase.from("notifications").update({ failure_reason: EMAIL_SEND_QUEUED })
      .eq("payroll_import_id", importId).eq("notification_type", "PAYSLIP_PUBLISHED")
      .eq("status", "PENDING").is("failure_reason", null);
    // Unstamped rows are only treated as uncertain by the retry: report, continue.
    if (error) reportPublicationIssue("notification_queue", error);
  } catch (error) {
    reportPublicationIssue("notification_queue", error);
  }
}

/** Returns the ids actually claimed; unclaimed rows stay PENDING and retryable. */
async function claimNotificationsForSending(supabase: SupabasePublishClient, notificationIds: string[]) {
  const claimed = new Set<string>();
  for (let start = 0; start < notificationIds.length; start += 100) {
    try {
      const { data, error } = await supabase.from("notifications").update({ failure_reason: EMAIL_SEND_IN_PROGRESS })
        .in("id", notificationIds.slice(start, start + 100)).eq("status", "PENDING").select("id");
      if (error) { reportPublicationIssue("notification_claim", error); continue; }
      for (const row of (data ?? []) as Array<{ id?: unknown }>) if (typeof row.id === "string") claimed.add(row.id);
    } catch (error) {
      reportPublicationIssue("notification_claim", error);
    }
  }
  return claimed;
}

export async function loadPublishedPayslipNotifications(
  supabase: SupabasePublishClient,
  input: { agencyId: string; importId: string; includeFailed?: boolean },
) {
  const payslipIds: string[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data: versions, error } = await supabase.from("payslip_versions")
      .select("payslip_id").eq("agency_id", input.agencyId).eq("import_id", input.importId)
      .order("id").range(offset, offset + 499);
    if (error) throw new Error("Impossible de charger les bulletins publiés pour notification.");
    payslipIds.push(...((versions ?? []) as PayslipVersionRecord[]).flatMap((version) =>
      typeof version.payslip_id === "string" ? [version.payslip_id] : [],
    ));
    if (!versions || versions.length < 500) break;
  }

  const notifications: NotificationRecord[] = [];
  // Keep IN filters bounded as well as result pages: a large import otherwise
  // exceeds URL limits even when the database result is paginated.
  const uniquePayslipIds = [...new Set(payslipIds)];
  for (let start = 0; start < uniquePayslipIds.length; start += 100) {
    for (let offset = 0; ; offset += 500) {
      const { data: batch, error } = await supabase.from("notifications")
        .select("id,recipient_email,resource_id,failure_reason,status,created_at,failed_at")
        .eq("notification_type", "PAYSLIP_PUBLISHED").eq("resource_type", "payslip")
        .in("status", input.includeFailed ? ["PENDING", "FAILED"] : ["PENDING"]).in("resource_id", uniquePayslipIds.slice(start, start + 100))
        .order("id").range(offset, offset + 499);
      if (error) throw new Error("Impossible de charger les notifications à envoyer.");
      notifications.push(...(batch ?? []));
      if (!batch || batch.length < 500) break;
    }
  }

  return ((notifications ?? []) as NotificationRecord[]).flatMap((notification) => {
    if (
      typeof notification.id !== "string" ||
      typeof notification.recipient_email !== "string" ||
      typeof notification.resource_id !== "string"
    ) {
      return [];
    }

    return [
      {
        id: notification.id,
        recipientEmail: notification.recipient_email,
        resourceId: notification.resource_id,
        createdAt: typeof notification.created_at === "string" ? notification.created_at : null,
        failedAt: typeof notification.failed_at === "string" ? notification.failed_at : null,
        failureReason: typeof notification.failure_reason === "string" ? notification.failure_reason : null,
        deliveryUnconfirmed: notification.failure_reason === EMAIL_DELIVERY_UNCONFIRMED,
        /** Claimed for a provider call whose outcome was never journaled. */
        sendInProgress: notification.failure_reason === EMAIL_SEND_IN_PROGRESS,
        /** PENDING and stamped by this journal as never handed to the provider. */
        queued: notification.status === "PENDING" && notification.failure_reason === EMAIL_SEND_QUEUED,
        pending: notification.status === "PENDING",
      },
    ];
  });
}

export async function markNotificationSent(
  supabase: SupabasePublishClient,
  input: { notificationId: string; providerMessageId: string | null },
) {
  const { error } = await supabase
    .from("notifications")
    .update({
      failed_at: null,
      failure_reason: null,
      provider_message_id: input.providerMessageId,
      sent_at: new Date().toISOString(),
      status: "SENT",
    })
    .eq("id", input.notificationId);
  if (error) throw new Error("Impossible de journaliser le résultat email.");
}

export async function markNotificationFailed(
  supabase: SupabasePublishClient,
  input: { failureReason: string; notificationId: string },
) {
  const { error } = await supabase
    .from("notifications")
    .update({
      failed_at: new Date().toISOString(),
      failure_reason: input.failureReason,
      status: "FAILED",
    })
    .eq("id", input.notificationId);
  if (error) throw new Error("Impossible de journaliser le résultat email.");
}

async function loadPayrollImport(supabase: SupabaseReadClient, importId: string) {
  const { data, error } = await supabase
    .from("payroll_imports")
    .select("id,agency_id,period_start,period_end,status")
    .eq("id", importId)
    .single();

  const payrollImport = data as PayrollImportRecord | null;
  if (error || !payrollImport) {
    throw new PublishNotFoundError("Import introuvable.");
  }

  if (
    typeof payrollImport.agency_id !== "string" ||
    typeof payrollImport.period_start !== "string" ||
    typeof payrollImport.period_end !== "string" ||
    typeof payrollImport.status !== "string"
  ) {
    throw new Error("Import invalide.");
  }

  return {
    agencyId: payrollImport.agency_id,
    periodEnd: payrollImport.period_end,
    periodStart: payrollImport.period_start,
    status: payrollImport.status,
  };
}

async function loadPayrollImportEmployeeIdentities(
  supabase: SupabaseReadClient,
  input: { agencyId: string; importId: string },
) {
  const data: PayrollImportEmployeeRecord[] = [];
  for (let offset = 0; ; offset += 500) {
    const { data: rows, error } = await supabase.from("payroll_import_rows")
      .select("employee_id,employee_email,employee_name")
      .eq("import_id", input.importId).eq("agency_id", input.agencyId)
      .order("id").range(offset, offset + 499);
    if (error) throw new Error("Impossible de charger les salariés de l'import.");
    data.push(...(rows ?? []));
    if (!rows || rows.length < 500) break;
  }

  // Modes belong to the current dossier, never inferred from payroll contact data.
  type Dossier = {
    id?: string; requested_access_mode?: string; notification_mode?: string; email?: string | null;
    is_active?: boolean; profile_id?: string | null; full_name?: string;
    employee_employment_lifecycle?: { state?: string } | Array<{ state?: string }> | null;
  };
  const dossiers = new Map<string, Dossier>();
  for (let offset = 0; offset < data.length; offset += 100) {
    const ids = data.slice(offset, offset + 100).flatMap(row => typeof row.employee_id === "string" ? [row.employee_id] : []);
    const { data: employees, error } = await supabase.from("employees")
      .select("id,employee_id,requested_access_mode,notification_mode,email,is_active,profile_id,full_name,employee_employment_lifecycle(state)")
      .eq("agency_id", input.agencyId).in("employee_id", ids);
    if (error) throw new Error("Impossible de vérifier les modes d’accès des salariés.");
    for (const employee of employees ?? []) dossiers.set(employee.employee_id, employee);
  }
  return ((data ?? []) as PayrollImportEmployeeRecord[]).flatMap((row) => {
    const dossier = typeof row.employee_id === "string" ? dossiers.get(row.employee_id) : undefined;
    const email = row.employee_email ?? dossier?.email;
    if (
      typeof row.employee_id !== "string" || dossier?.notification_mode === "MANUAL" ||
      typeof email !== "string" ||
      typeof row.employee_name !== "string"
    ) {
      return [];
    }

    const lifecycle = Array.isArray(dossier?.employee_employment_lifecycle)
      ? dossier.employee_employment_lifecycle[0] : dossier?.employee_employment_lifecycle;
    const assisted = dossier?.requested_access_mode === "ASSISTED_PASSWORD";
    return [
      {
        email,
        assisted,
        departed: lifecycle?.state === "DEPARTED",
        // Payslips reference employees.id; the dossier exists once the RPC committed.
        employeeUuid: typeof dossier?.id === "string" ? dossier.id : undefined,
        hasActiveProfile: !!dossier?.profile_id && dossier.is_active === true,
        employeeId: row.employee_id,
        // Assisted accounts are never re-provisioned: use the dossier name so a
        // later retry renders the exact same message under the same provider key.
        fullName: assisted && typeof dossier?.full_name === "string" ? dossier.full_name : row.employee_name,
      },
    ];
  });
}

function parsePublishRpcRecord(data: unknown): PublishRpcResult {
  const record = (Array.isArray(data) ? data[0] : data) as PublishRpcRecord | null;

  if (
    !record ||
    typeof record.agency_id !== "string" ||
    typeof record.import_id !== "string" ||
    typeof record.period_end !== "string" ||
    typeof record.period_start !== "string" ||
    typeof record.published_count !== "number" ||
    record.status !== "PUBLISHED"
  ) {
    throw new Error("Resultat de publication invalide.");
  }

  return {
    agencyId: record.agency_id,
    importId: record.import_id,
    periodEnd: record.period_end,
    periodStart: record.period_start,
    publishedCount: record.published_count,
    status: "PUBLISHED",
  };
}
