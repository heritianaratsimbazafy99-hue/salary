/**
 * Reads an API response in client components without throwing on non-JSON
 * bodies (gateway timeouts, HTML error pages) and always yields a French message.
 */
export type ApiResponseResult<T> =
  | { ok: true; status: number; data: T }
  | { ok: false; status: number; message: string; reason?: string; details?: Record<string, unknown> };

const FALLBACK_BY_STATUS: Record<number, string> = {
  401: "Votre session a expiré. Reconnectez-vous puis réessayez.",
  403: "Vous n’avez pas les droits nécessaires pour cette action.",
  404: "Élément introuvable. Rechargez la page.",
  409: "Les données ont changé entre-temps. Rechargez la page puis réessayez.",
  413: "Le fichier est trop volumineux.",
  429: "Trop de tentatives. Patientez un instant puis réessayez.",
  504: "Le serveur a mis trop de temps à répondre. Rechargez la page pour vérifier le résultat avant de réessayer.",
};

export function fallbackApiMessage(status: number) {
  return FALLBACK_BY_STATUS[status] ?? (status >= 500
    ? "Le serveur n’a pas pu terminer l’opération. Rechargez la page pour vérifier le résultat avant de réessayer."
    : "La demande n’a pas pu être traitée.");
}

export const NETWORK_ERROR_MESSAGE = "Connexion impossible. Vérifiez votre réseau puis réessayez.";

export async function readApiResponse<T = unknown>(response: Response): Promise<ApiResponseResult<T>> {
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  if (response.ok) return { ok: true, status: response.status, data: ((body as { data?: T } | null)?.data ?? body) as T };
  const error = (body as { error?: { message?: unknown; details?: unknown } } | null)?.error;
  const details = error?.details && typeof error.details === "object" ? error.details as Record<string, unknown> : undefined;
  const message = typeof error?.message === "string" && error.message.trim() ? error.message : fallbackApiMessage(response.status);
  return { ok: false, status: response.status, message, reason: typeof details?.reason === "string" ? details.reason : undefined, details };
}

/** fetch + readApiResponse, mapping network failures to a French message. */
export async function fetchApi<T = unknown>(input: RequestInfo | URL, init?: RequestInit): Promise<ApiResponseResult<T>> {
  try {
    return await readApiResponse<T>(await fetch(input, init));
  } catch {
    return { ok: false, status: 0, message: NETWORK_ERROR_MESSAGE };
  }
}
