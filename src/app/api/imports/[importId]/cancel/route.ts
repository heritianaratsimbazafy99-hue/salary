import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { getCurrentAgencyScopedActor } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE, FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { recordAuditEvent } from "@/lib/audit/server";
import { getPublicSupabaseConfig } from "@/lib/env.public";
import { apiError } from "@/lib/errors";
import { createAdminClient } from "@/lib/supabase/admin";

/** Withdraws an unpublished payroll import (status SUPERSEDED, reason CANCELLED). */
export async function POST(request: NextRequest, context: { params: Promise<{ importId: string }> }) {
  if (request.headers.get("origin") !== new URL(getPublicSupabaseConfig().appUrl).origin) {
    return NextResponse.json(apiError("FORBIDDEN", "Origine de la requête refusée."), { status: 403 });
  }
  let actor;
  try {
    actor = await getCurrentAgencyScopedActor();
  } catch (error) {
    if (error instanceof Error && error.message === AUTH_REQUIRED_ERROR_MESSAGE) return NextResponse.json(apiError("UNAUTHORIZED", "Votre session a expiré. Reconnectez-vous."), { status: 401 });
    if (error instanceof Error && error.message === FORBIDDEN_ERROR_MESSAGE) return NextResponse.json(apiError("FORBIDDEN", "Vous n’avez pas les droits nécessaires pour cette action."), { status: 403 });
    return NextResponse.json(apiError("INTERNAL_ERROR", "Annulation impossible pour le moment."), { status: 500 });
  }
  const { importId } = await context.params;
  if (!z.uuid().safeParse(importId.trim()).success) return NextResponse.json(apiError("VALIDATION_ERROR", "Import invalide."), { status: 422 });

  const { error } = await createAdminClient().rpc("cancel_payroll_import", { p_actor_id: actor.id, p_import_id: importId.trim() });
  if (error) {
    if (error.code === "P0002") return NextResponse.json(apiError("NOT_FOUND", "Import introuvable ou expiré."), { status: 404 });
    if (error.code === "PT409") return NextResponse.json(apiError("CONFLICT", "Cet import est déjà publié, remplacé ou annulé. Rechargez la page."), { status: 409 });
    if (error.code === "42501") return NextResponse.json(apiError("FORBIDDEN", "Vous n’avez pas les droits sur cet import."), { status: 403 });
    return NextResponse.json(apiError("INTERNAL_ERROR", "Annulation impossible pour le moment."), { status: 500 });
  }

  try {
    await recordAuditEvent({
      action: "PAYROLL_IMPORT_CANCELLED",
      actorProfileId: actor.id,
      actorRole: actor.role,
      agencyId: actor.agencyId ?? null,
      resourceId: importId.trim(),
      resourceType: "payroll_import",
    });
  } catch {
    // The cancellation is committed; a missing audit row must not report a failure.
  }
  return NextResponse.json({ data: { importId: importId.trim(), status: "SUPERSEDED", reason: "CANCELLED" } });
}
