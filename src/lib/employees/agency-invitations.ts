import "server-only";
import { createHmac, createHash } from "node:crypto";
import { z } from "zod";
import { requireSupabaseServiceRoleKey } from "@/lib/env.server";
import { publicEnv } from "@/lib/env.public";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseManagingEntity, type ManagingEntity } from "@/lib/brand/brand";
import { buildAgencyInvitationEmail } from "@/lib/notifications/resend";
import { sendHrNotificationEmail } from "@/lib/notifications/resend-server";
import type { AgencyScopedActor } from "@/lib/admin/auth";

export const AgencyInvitationSchema = z.object({ employeeIds: z.array(z.uuid()).min(1).max(500), idempotencyKey: z.uuid() }).strict();
export function agencyInvitationToken(jobId: string) {
  return createHmac("sha256", requireSupabaseServiceRoleKey()).update(`agency-invitation/v1/${jobId}`).digest("base64url");
}
/**
 * Entity that runs each job's agency, resolved once per run (three bounded
 * reads, whatever the number of jobs). Cosmetic and best effort: a job without
 * an answer is sent under the group brand.
 *
 * The rendering is part of the payload the provider key `agency-invitation/<job>`
 * is bound to: a retry rendered differently (first attempt before the branded
 * layout shipped, or agency reassigned in between) is refused by the provider
 * and leaves the job FAILED. It is never delivered twice.
 */
async function loadJobEntities(admin: ReturnType<typeof createAdminClient>, jobIds: string[]) {
  const entities = new Map<string, ManagingEntity>();
  if (!jobIds.length) return entities;
  try {
    const { data: jobs, error: jobsError } = await admin.from("agency_invitation_jobs").select("id,employee_id").in("id", jobIds);
    if (jobsError || !jobs?.length) return entities;
    const { data: employees, error: employeesError } = await admin.from("employees").select("id,agency_id")
      .in("id", [...new Set(jobs.map((job) => job.employee_id as string))]);
    if (employeesError || !employees?.length) return entities;
    const { data: agencies, error: agenciesError } = await admin.from("agencies").select("id,managing_entity")
      .in("id", [...new Set(employees.map((employee) => employee.agency_id as string))]);
    if (agenciesError || !agencies?.length) return entities;
    const entityByAgency = new Map(agencies.map((agency) => [agency.id as string, parseManagingEntity(agency.managing_entity)]));
    const agencyByEmployee = new Map(employees.map((employee) => [employee.id as string, employee.agency_id as string]));
    for (const job of jobs) {
      const entity = entityByAgency.get(agencyByEmployee.get(job.employee_id as string) ?? "");
      if (entity) entities.set(job.id as string, entity);
    }
  } catch {
    // Group brand for every job of this run.
  }
  return entities;
}
export async function processAgencyInvitationJobs(jobIds?: string[]) {
  const admin = createAdminClient();
  let ids = jobIds;
  if (!ids) {
    // The minimal audit event has its separate twelve-month policy. Operational
    // delivery work and expired links do not need an indefinite job history.
    const { error: purgeError } = await admin.from("agency_invitation_jobs").delete().lt("expires_at", new Date().toISOString());
    if (purgeError) throw new Error("Impossible de purger les invitations expirées.");
    const { data, error } = await admin.from("agency_invitation_jobs").select("id").in("status", ["PENDING", "FAILED", "SENDING"]).lt("attempts", 10).gt("expires_at", new Date().toISOString()).order("created_at").limit(40);
    if (error) throw new Error("Impossible de charger les invitations.");
    ids = (data ?? []).map((row) => row.id as string);
  }
  const result = { sent: 0, failed: 0, skipped: 0, pending: 0 };
  const started = Date.now();
  let processed = 0;
  const entities = await loadJobEntities(admin, ids.slice(0, 20));
  for (const id of ids.slice(0, 20)) {
    if (Date.now() - started > 240_000) break;
    processed++;
    const token = agencyInvitationToken(id);
    const { data, error } = await admin.rpc("claim_agency_invitation", { p_job_id: id, p_token_hash: createHash("sha256").update(token).digest("hex") });
    if (error || !data) {
      if (error?.code === "42501") await admin.from("agency_invitation_jobs").update({ status: "SKIPPED", lease_until: null }).eq("id", id).in("status", ["PENDING", "FAILED", "SENDING"]);
      result.skipped++; continue;
    }
    const entity = entities.get(id) ?? null;
    try {
      const response = await sendHrNotificationEmail({
        to: data.email, entity, idempotencyKey: `agency-invitation/${id}`,
        ...buildAgencyInvitationEmail({ appUrl: publicEnv.NEXT_PUBLIC_APP_URL ?? "http://localhost:3000", invitationToken: token, entity }),
      });
      if (!response.data?.id || response.error) throw new Error("Email non confirmé.");
      const { error: saveError } = await admin.from("agency_invitation_jobs").update({ status: "SENT", provider_message_id: response.data.id, lease_until: null }).eq("id", id).eq("status", "SENDING");
      if (saveError) throw new Error("Résultat non enregistré.");
      result.sent++;
    } catch {
      await admin.from("agency_invitation_jobs").update({ status: "FAILED", lease_until: null }).eq("id", id).eq("status", "SENDING");
      result.failed++;
    }
  }
  result.pending = ids.length - processed;
  return result;
}
export async function requestAgencyInvitations(actor: AgencyScopedActor, value: unknown) {
  if (actor.role !== "agency_manager") throw new Error("Action non autorisée.");
  const input = AgencyInvitationSchema.parse(value);
  const { data, error } = await createAdminClient().rpc("queue_agency_invitations", { p_actor_id: actor.id, p_agency_id: actor.agencyId, p_employee_ids: input.employeeIds, p_operation_id: input.idempotencyKey });
  if (error) throw new Error("Invitation impossible : vérifiez l’agence, l’état et le délai de renvoi.");
  const ids = z.array(z.uuid()).parse(data);
  const result = await processAgencyInvitationJobs(ids);
  return { ...result, skipped: result.skipped + new Set(input.employeeIds).size - ids.length };
}
