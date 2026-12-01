import { z } from "zod";

import { getCurrentActor } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { recordAuditEvent } from "@/lib/audit/server";
import { getPublicSupabaseConfig } from "@/lib/env.public";
import { PublicationConfirmationSchema } from "@/lib/payroll/manager-review";
import { createAdminClient } from "@/lib/supabase/admin";
import { departureApprovalError, departureApprovalFailure as failure } from "@/lib/payroll/departure-approval-errors";

export async function POST(request: Request, context: { params: Promise<{ importId: string }> }) {
  if (request.headers.get("origin") !== new URL(getPublicSupabaseConfig().appUrl).origin) return failure("FORBIDDEN", "Origine de la requête refusée.", 403);
  let actor: Awaited<ReturnType<typeof getCurrentActor>>;
  try { actor = await getCurrentActor(); }
  catch (error) {
    if (error instanceof Error && error.message === AUTH_REQUIRED_ERROR_MESSAGE) return failure("UNAUTHORIZED", "Votre session a expiré. Reconnectez-vous puis validez à nouveau.", 401);
    return failure("INTERNAL_ERROR", "La validation n’a pas pu être enregistrée. Réessayez dans un instant.", 500);
  }
  if (!["hr_central", "super_admin"].includes(actor.role)) return failure("FORBIDDEN", "Seule la RH centrale peut valider ces lignes.", 403);
  const { importId } = await context.params;
  if (!z.uuid().safeParse(importId).success) return failure("VALIDATION_ERROR", "Paie introuvable.", 422);
  const input = PublicationConfirmationSchema.safeParse(await request.json().catch(() => null));
  if (!input.success) return failure("VALIDATION_ERROR", "Cochez la confirmation avant de valider.", 422);

  const { error } = await createAdminClient().rpc("approve_departed_payroll", { p_actor_id: actor.id, p_import_id: importId, p_fingerprint: input.data.fingerprint });
  if (error) return departureApprovalError(error);

  try {
    await recordAuditEvent({
      action: "PAYROLL_DEPARTURE_APPROVED",
      actorProfileId: actor.id,
      actorRole: actor.role,
      resourceId: importId,
      resourceType: "payroll_import",
    });
  } catch {
    // The approval is committed; employee events already trace it.
  }
  return Response.json({ data: { approved: true } });
}
