import "server-only";

import { z } from "zod";
import { getCurrentActor } from "@/lib/admin/auth";
import { FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { createAdminClient } from "@/lib/supabase/admin";

export type AssistedAccessStatus = {
  login_identifier: string | null; state: string; masked_phone: string | null;
  revision: number; pending_attempt_id: string | null;
};
export type AssistedAccessTicket = { login_identifier: string; ticket: string; expires_at: string; revision: number };
export type AssistedRecoveryRequest = { id: string; employee_id: string; agency_id: string; employee_name: string; matricule: string; agency_name: string; requested_by: string; reason: string; status: string; created_at: string };
const Uuid = z.string().uuid();
const Reason = z.string().trim().min(3).max(300);
const Issue = z.object({
  employeeId: Uuid, phone: z.string().trim().regex(/^\+[1-9][0-9]{7,14}$/),
  verificationMethod: z.enum(["IN_PERSON_UNLOCKED_PHONE", "IN_PERSON_WHATSAPP_ACCOUNT"]),
  reason: Reason, purpose: z.enum(["ACTIVATION", "RECOVERY", "PHONE_CHANGE"]),
  identityVerified: z.literal(true), possessionVerified: z.literal(true), personalNumber: z.literal(true),
});

async function operator(hrOnly = false) {
  const actor = await getCurrentActor();
  if (!["hr_central", "super_admin", ...(hrOnly ? [] : ["agency_manager"])].includes(actor.role)) throw new Error(FORBIDDEN_ERROR_MESSAGE);
  return actor;
}

export async function assistedEnrollmentEnabled(agencyId: string): Promise<boolean> {
  Uuid.parse(agencyId); const actor = await operator();
  const { data, error } = await createAdminClient().rpc("assisted_access_enrollment_enabled", { p_actor_id: actor.id, p_agency_id: agencyId });
  return !error && data === true;
}

export async function getAssistedAccessStatus(employeeId: string): Promise<AssistedAccessStatus> {
  Uuid.parse(employeeId); const actor = await operator();
  const { data, error } = await createAdminClient().rpc("assisted_access_status", { p_actor_id: actor.id, p_employee_id: employeeId });
  if (error || !data || typeof data.state !== "string") throw new Error("Impossible de consulter cet accès.");
  return { login_identifier: typeof data.login_identifier === "string" ? data.login_identifier : null,
    state: data.state, masked_phone: typeof data.masked_phone === "string" ? data.masked_phone : null,
    revision: typeof data.revision === "number" ? data.revision : 0,
    pending_attempt_id: typeof data.pending_attempt_id === "string" ? data.pending_attempt_id : null };
}

export async function issueAssistedAccessTicket(input: unknown): Promise<AssistedAccessTicket> {
  const parsed = Issue.safeParse(input);
  if (!parsed.success) throw new Error("Vérifiez le numéro international, les preuves et le motif.");
  const d = parsed.data; const actor = await operator(d.purpose !== "ACTIVATION");
  const { data, error } = await createAdminClient().rpc("assisted_access_issue", {
    p_actor_id: actor.id, p_employee_id: d.employeeId, p_phone: d.phone,
    p_verification_method: d.verificationMethod, p_reason: d.reason, p_purpose: d.purpose,
  });
  if (error || typeof data?.ticket !== "string" || typeof data.login_identifier !== "string" || typeof data.expires_at !== "string") {
    // Do not distinguish collisions from another holder's private contact.
    throw new Error("Émission impossible. Vérifiez la situation du titulaire avec les RH avant une nouvelle demande.");
  }
  return { ticket: data.ticket, login_identifier: data.login_identifier, expires_at: data.expires_at, revision: data.revision };
}

export async function requestAssistedRecovery(employeeId: string, reason: string): Promise<void> {
  Uuid.parse(employeeId); reason = Reason.parse(reason); const actor = await operator();
  const { error } = await createAdminClient().rpc("assisted_access_request_recovery", { p_actor_id: actor.id, p_employee_id: employeeId, p_reason: reason });
  if (error) throw new Error("Impossible de transmettre cette demande aux RH.");
}

export async function listAssistedRecoveryRequests(): Promise<AssistedRecoveryRequest[]> {
  const actor = await operator();
  const { data, error } = await createAdminClient().rpc("assisted_access_recovery_requests", { p_actor_id: actor.id });
  if (error || !Array.isArray(data)) throw new Error("Impossible de consulter les demandes.");
  return data as AssistedRecoveryRequest[];
}

export async function reconcileAssistedAccess(attemptId: string, employeeId: string): Promise<"completed" | "not_applied" | "indeterminate"> {
  Uuid.parse(attemptId); Uuid.parse(employeeId); const actor = await operator(true);
  const admin = createAdminClient();
  // Bind the operator's displayed employee to the attempt before interpreting
  // its outcome. A forged employeeId must not classify another attempt's state.
  const before = await admin.rpc("assisted_access_status", { p_actor_id: actor.id, p_employee_id: employeeId });
  if (before.error || before.data?.pending_attempt_id !== attemptId) throw new Error("Cette tentative n’est plus celle du dossier. Actualisez son état.");
  const { data, error } = await admin.rpc("assisted_access_reconcile", { p_actor_id: actor.id, p_attempt_id: attemptId });
  if (error) throw new Error("Réconciliation impossible. Le compte reste bloqué ; ne relancez pas la configuration Auth.");
  if (data === true) return "completed";
  const after = await admin.rpc("assisted_access_status", { p_actor_id: actor.id, p_employee_id: employeeId });
  // False alone is not a conclusion: only the reread state proves that SQL has
  // safely closed a definitely unapplied operation and permits a fresh ticket.
  return !after.error && after.data?.state === "BLOCKED" && after.data.pending_attempt_id === null ? "not_applied" : "indeterminate";
}
