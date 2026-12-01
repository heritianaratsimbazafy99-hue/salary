import { NextResponse } from "next/server";
import { AUTH_REQUIRED_ERROR_MESSAGE, FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { apiError, type ApiErrorCode } from "@/lib/errors";

export type ManagerErrorReason =
  | "AUTH_REQUIRED"
  | "FORBIDDEN"
  | "IMPORT_EXPIRED"
  | "IMPORT_LOCKED"
  | "IMPORT_NOT_FOUND"
  | "ROW_NOT_FOUND"
  | "STALE_ROW"
  | "STALE_DATA"
  | "INVALID_CORRECTION"
  | "IDENTITY_CONFLICT"
  | "DEPARTURE_APPROVAL_REQUIRED"
  | "INTERNAL";

type MappedError = { status: number; code: ApiErrorCode; reason: ManagerErrorReason; message: string };

const RELOAD = "Rechargez la page.";

/** 22023 raised by adjust_payroll_import_row: the database message names the invalid part. */
const INVALID_CORRECTION_MESSAGES: Record<string, string> = {
  "Correction invalide.": "Correction invalide. Modifiez au moins une valeur et indiquez un motif de 5 caractères minimum.",
  "Champ non modifiable.": "Ce champ ne peut pas être corrigé. Seuls le brut, les retenues, le net et la note sont modifiables.",
  "Note invalide.": "Note invalide : 1 000 caractères maximum.",
  "Montant invalide.": "Montant invalide. Saisissez un nombre positif (seul le net peut être négatif).",
};

/** PT409 raised by the manager RPCs: a stale row needs a reload, a locked import cannot be edited anymore. */
const CONFLICT_MESSAGES: Record<string, MappedError> = {
  "La ligne a changé.": { status: 409, code: "CONFLICT", reason: "STALE_ROW", message: `Cette ligne a été modifiée entre-temps. ${RELOAD} puis refaites la correction.` },
  "Import non modifiable.": { status: 409, code: "CONFLICT", reason: "IMPORT_LOCKED", message: `Cet import n’est plus modifiable (publié, annulé ou remplacé). ${RELOAD}` },
};

function readError(error: unknown) {
  const record = error && typeof error === "object" ? error as { code?: unknown; message?: unknown } : {};
  return {
    code: typeof record.code === "string" ? record.code : null,
    message: typeof record.message === "string" ? record.message : "",
  };
}

/**
 * Maps a manager route failure (auth guard or Supabase RPC/trigger error) to a
 * precise French message. The database reuses some SQLSTATE codes for
 * different causes, so the raise message is matched as well as the code.
 */
export function mapManagerError(error: unknown): MappedError {
  const { code, message } = readError(error);
  if (message === AUTH_REQUIRED_ERROR_MESSAGE) {
    return { status: 401, code: "UNAUTHORIZED", reason: "AUTH_REQUIRED", message: "Votre session a expiré. Reconnectez-vous puis réessayez." };
  }
  if (message === FORBIDDEN_ERROR_MESSAGE) {
    return { status: 403, code: "FORBIDDEN", reason: "FORBIDDEN", message: "Accès refusé : cette action est réservée au responsable de l’agence." };
  }
  switch (code) {
    case "42501":
      if (message === "Import expiré.") {
        return { status: 410, code: "NOT_FOUND", reason: "IMPORT_EXPIRED", message: "Cet import a expiré (conservation d’un an). Importez à nouveau le fichier de paie si nécessaire." };
      }
      if (message === "Une fiche publiée est immuable.") {
        return { status: 409, code: "CONFLICT", reason: "IMPORT_LOCKED", message: `Cet import est déjà publié : ses fiches ne peuvent plus être modifiées. ${RELOAD}` };
      }
      return { status: 403, code: "FORBIDDEN", reason: "FORBIDDEN", message: "Accès refusé : cette action est réservée au responsable de l’agence." };
    case "P0002":
      if (message === "Ligne introuvable.") {
        return { status: 404, code: "NOT_FOUND", reason: "ROW_NOT_FOUND", message: `Ligne introuvable. ${RELOAD}` };
      }
      return { status: 404, code: "NOT_FOUND", reason: "IMPORT_NOT_FOUND", message: "Import introuvable ou expiré." };
    case "22023":
      return { status: 422, code: "VALIDATION_ERROR", reason: "INVALID_CORRECTION", message: INVALID_CORRECTION_MESSAGES[message] ?? "Correction invalide. Vérifiez les montants et le motif." };
    case "PT409":
      return CONFLICT_MESSAGES[message] ?? { status: 409, code: "CONFLICT", reason: "STALE_DATA", message: `Les données ont changé entre-temps. ${RELOAD}` };
    case "40001":
      return { status: 409, code: "CONFLICT", reason: "STALE_DATA", message: `Les données ont changé entre-temps. ${RELOAD}` };
    case "P0001":
      // 'Import is not ready for publication.': the import left READY_FOR_PREVIEW meanwhile.
      return { status: 409, code: "CONFLICT", reason: "IMPORT_LOCKED", message: `Cet import n’est plus en attente de publication. ${RELOAD}` };
    case "PT422":
      return { status: 422, code: "VALIDATION_ERROR", reason: "IDENTITY_CONFLICT", message: message || "Conflit d’identité. Vérifiez le dossier salarié." };
    case "PT428":
      return { status: 409, code: "CONFLICT", reason: "DEPARTURE_APPROVAL_REQUIRED", message: "Validation RH requise pour les salariés partis de cet import." };
    default:
      return { status: 500, code: "INTERNAL_ERROR", reason: "INTERNAL", message: "Le serveur n’a pas pu traiter la demande. Rechargez la page avant de réessayer." };
  }
}

export function managerErrorResponse(error: unknown) {
  const mapped = mapManagerError(error);
  return NextResponse.json(apiError(mapped.code, mapped.message, { reason: mapped.reason }), { status: mapped.status });
}
