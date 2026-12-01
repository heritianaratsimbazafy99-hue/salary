import { PublicationConfirmationSchema, departureReviewPath } from "@/lib/payroll/manager-review";
import { apiError } from "@/lib/errors";
import { getCurrentAgencyScopedActor } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE, FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { recordAuditEvent } from "@/lib/audit/server";
import {
  PublishConflictError,
  PublishDepartureApprovalRequiredError,
  PublishNotFoundError,
  PublishIdentityConflictError,
  publishPayrollImport,
  reportPublicationIssue,
} from "@/lib/payroll/publish";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { NextResponse, type NextRequest } from "next/server";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The bounded employee preparation and mail batches share one publication request.
export const maxDuration = 300;

/**
 * 200 `{ data: { importId, publishedCount, emailSentCount, emailFailedCount,
 * notificationCount, manualNotificationCount, departedWithoutAccountCount,
 * deliveryIncomplete, status } }` whenever the publication committed, even if
 * notifications or the audit trail could not be completed (see PublishImportResult).
 */
export async function POST(request: NextRequest, context: { params: Promise<{ importId: string }> }) {
  const { importId } = await context.params;
  const normalizedImportId = importId.trim();

  let actor;
  try {
    actor = await getCurrentAgencyScopedActor();
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return response;
    return NextResponse.json(apiError("INTERNAL_ERROR", "Impossible de vérifier votre session."), {
      status: 500,
    });
  }

  if (!isUuid(normalizedImportId)) {
    return NextResponse.json(apiError("VALIDATION_ERROR", "Identifiant d’import invalide."), { status: 422 });
  }

  let result;
  try {
    const confirmation = PublicationConfirmationSchema.safeParse(await request.json().catch(() => null));
    if (!confirmation.success) return NextResponse.json(apiError("VALIDATION_ERROR", "Confirmez les destinataires avant de publier."), { status: 422 });
    const supabase = await createClient();
    // Throws only before the publication commits; afterwards it reports a
    // partial outcome through `deliveryIncomplete`.
    result = await publishPayrollImport({
      actor,
      fingerprint: confirmation.data.fingerprint,
      createWriteSupabase: createAdminClient,
      importId: normalizedImportId,
      readSupabase: supabase,
    });
  } catch (error) {
    const response = authErrorResponse(error);
    if (response) return response;

    if (error instanceof PublishIdentityConflictError) {
      return NextResponse.json(apiError("VALIDATION_ERROR", error.message, { reason: "IDENTITY_CONFLICT" }), { status: 422 });
    }

    if (error instanceof PublishDepartureApprovalRequiredError) {
      return NextResponse.json(
        apiError("CONFLICT", "Validation RH requise : des salariés partis figurent dans cet import. Transmettez le lien de revue aux RH, puis publiez après leur validation.", {
          reason: "DEPARTURE_APPROVAL_REQUIRED",
          reviewPath: departureReviewPath(normalizedImportId),
        }),
        { status: 409 },
      );
    }

    if (error instanceof PublishNotFoundError) {
      return NextResponse.json(apiError("NOT_FOUND", "Import introuvable."), { status: 404 });
    }

    if (error instanceof PublishConflictError) {
      return NextResponse.json(
        apiError("CONFLICT", "La revue est périmée ou l’import est déjà publié. Rechargez les destinataires.", { status: error.status }),
        { status: 409 },
      );
    }

    return NextResponse.json(apiError("INTERNAL_ERROR", "Impossible de publier l’import de paie. Rechargez la page pour vérifier son statut avant de réessayer."), {
      status: 500,
    });
  }

  try {
    await recordAuditEvent({
      action: "PAYROLL_IMPORT_PUBLISHED",
      actorProfileId: actor.id,
      actorRole: actor.role,
      agencyId: result.agencyId,
      metadata: {
        agencyId: result.agencyId,
        deliveryIncomplete: result.deliveryIncomplete,
        departedWithoutAccountCount: result.departedWithoutAccountCount,
        emailFailedCount: result.emailFailedCount,
        emailSentCount: result.emailSentCount,
        importId: result.importId,
        notificationCount: result.notificationCount,
        manualNotificationCount: result.manualNotificationCount,
        periodEnd: result.periodEnd,
        periodStart: result.periodStart,
        rowCount: result.publishedCount,
        status: result.status,
      },
      resourceId: result.importId,
      resourceType: "payroll_import",
    });
  } catch (error) {
    // The publication is committed: a missing audit row must not report failure.
    reportPublicationIssue("audit", error);
  }

  return NextResponse.json({
    data: {
      importId: result.importId,
      publishedCount: result.publishedCount,
      emailSentCount: result.emailSentCount,
      emailFailedCount: result.emailFailedCount,
      notificationCount: result.notificationCount,
      manualNotificationCount: result.manualNotificationCount,
      departedWithoutAccountCount: result.departedWithoutAccountCount,
      deliveryIncomplete: result.deliveryIncomplete,
      status: result.status,
    },
  });
}

function authErrorResponse(error: unknown) {
  if (!(error instanceof Error)) return null;

  if (error.message === AUTH_REQUIRED_ERROR_MESSAGE) {
    return NextResponse.json(apiError("UNAUTHORIZED", "Authentification requise."), { status: 401 });
  }

  if (error.message === FORBIDDEN_ERROR_MESSAGE) {
    return NextResponse.json(apiError("FORBIDDEN", "Action non autorisée."), { status: 403 });
  }

  return null;
}

function isUuid(value: string): boolean {
  return UUID_PATTERN.test(value);
}
