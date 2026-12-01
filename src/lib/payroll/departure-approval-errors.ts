import { apiError, type ApiErrorCode } from "@/lib/errors";

export function departureApprovalFailure(code: ApiErrorCode, message: string, status: number, reason?: string) {
  return Response.json(apiError(code, message, reason ? { reason } : undefined), { status });
}

/** Maps approve_departed_payroll errors to distinct, actionable French messages. */
export function departureApprovalError(error: { code?: string; message?: string }) {
  if (error.code === "PT409") return departureApprovalFailure("CONFLICT", "La paie a changé depuis l’ouverture de la page. Rechargez-la pour examiner la nouvelle version.", 409, "STALE_REVIEW");
  if (error.code === "P0002") return departureApprovalFailure("NOT_FOUND", "Cette paie n’attend plus de validation : elle a déjà été publiée, annulée ou a expiré.", 404, "NOT_PENDING");
  if (error.code === "PT410") return departureApprovalFailure("CONFLICT", "Cette paie ne contient plus de salarié parti : aucune validation n’est nécessaire.", 409, "NO_DEPARTED");
  if (error.code === "PT422") return departureApprovalFailure("CONFLICT", "Un conflit d’identité bloque cette paie. Vérifiez le dossier du salarié avant de valider.", 409, "IDENTITY_CONFLICT");
  if (error.code === "42501") return departureApprovalFailure("FORBIDDEN", "Validation refusée : votre compte RH ou l’agence n’est plus actif.", 403);
  return departureApprovalFailure("INTERNAL_ERROR", "La validation n’a pas pu être enregistrée. Réessayez dans un instant.", 500);
}
