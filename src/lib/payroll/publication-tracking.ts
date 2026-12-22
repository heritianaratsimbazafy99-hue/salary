import type { SupabaseClient } from "@supabase/supabase-js";
import { z } from "zod";

import { toCsv } from "@/lib/payroll/csv";

/**
 * Per-recipient follow-up of published payslips, read through the
 * `payroll_publication_tracking` RPC (agency scope enforced in the database).
 * Filtering, pagination and labels are pure so pages, exports and tests share them.
 */

export const NOTIFICATION_STATUSES = ["SENT", "PENDING", "FAILED", "DEPARTED_NOT_NOTIFIED", "MANUAL", "NONE"] as const;
export const ACCOUNT_STATUSES = ["ACTIVE", "INVITATION_PENDING", "NOT_ACTIVATED", "DISABLED"] as const;
export const TRACKING_FILTERS = ["all", "failed", "not_activated", "not_viewed"] as const;
export const TRACKING_PAGE_SIZE = 50;
/** The RPC returns at most this many rows plus one, to detect truncation. */
export const TRACKING_ROW_LIMIT = 5000;
const TRACKING_BATCH_SIZE = 1000;

export type NotificationStatus = (typeof NOTIFICATION_STATUSES)[number];
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];
export type TrackingFilter = (typeof TRACKING_FILTERS)[number];
export type Tone = "success" | "warning" | "info" | "danger" | "neutral";

const timestamp = z.string().min(1).nullable();
const TrackingDbRowSchema = z.object({
  import_id: z.string().min(1),
  agency_id: z.string().min(1),
  agency_name: z.string(),
  period_start: z.string().min(1),
  period_end: z.string().min(1),
  published_at: timestamp,
  employee_id: z.string().min(1),
  matricule: z.string(),
  full_name: z.string(),
  channel: z.enum(["EMAIL", "MANUAL"]),
  notification_status: z.enum(NOTIFICATION_STATUSES),
  failure_reason: z.string().nullable(),
  notified_at: timestamp,
  account_status: z.enum(ACCOUNT_STATUSES),
  first_viewed_at: timestamp,
  last_viewed_at: timestamp,
});

export type TrackingRow = {
  importId: string;
  agencyId: string;
  agencyName: string;
  periodStart: string;
  periodEnd: string;
  publishedAt: string | null;
  employeeId: string;
  matricule: string;
  fullName: string;
  channel: "EMAIL" | "MANUAL";
  notificationStatus: NotificationStatus;
  failureReason: string | null;
  notifiedAt: string | null;
  accountStatus: AccountStatus;
  firstViewedAt: string | null;
  lastViewedAt: string | null;
};

export type TrackingQuery = {
  importId?: string;
  agencyId?: string;
  periodStart?: string;
  periodEnd?: string;
};

export class TrackingForbiddenError extends Error {
  constructor() {
    super("Accès refusé au suivi des fiches.");
  }
}

export function parseTrackingRows(data: unknown): TrackingRow[] {
  return z.array(TrackingDbRowSchema).parse(data ?? []).map((row) => ({
    importId: row.import_id,
    agencyId: row.agency_id,
    agencyName: row.agency_name,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    publishedAt: row.published_at,
    employeeId: row.employee_id,
    matricule: row.matricule,
    fullName: row.full_name,
    channel: row.channel,
    notificationStatus: row.notification_status,
    failureReason: row.notification_status === "FAILED" ? row.failure_reason : null,
    notifiedAt: row.notified_at,
    accountStatus: row.account_status,
    firstViewedAt: row.first_viewed_at,
    lastViewedAt: row.last_viewed_at,
  }));
}

/** Loads the follow-up with the caller's own session; the RPC enforces the agency scope. */
export async function loadPublicationTracking(
  supabase: Pick<SupabaseClient, "rpc">,
  query: TrackingQuery,
): Promise<{ rows: TrackingRow[]; truncated: boolean }> {
  const args = {
    p_import_id: query.importId ?? null,
    p_agency_id: query.agencyId ?? null,
    p_period_start: query.periodStart ?? null,
    p_period_end: query.periodEnd ?? null,
  };
  const rows: TrackingRow[] = [];
  const seen = new Set<string>();
  let total: number | undefined;
  do {
    // Match the RPC's order before applying the inclusive PostgREST range.
    // Its exact count includes the overflow row even when max_rows caps each response.
    const { data, error, count } = await supabase
      .rpc("payroll_publication_tracking", args, { count: "exact" })
      .order("period_start", { ascending: false })
      .order("agency_name")
      .order("full_name")
      .order("matricule")
      .order("import_id")
      .range(rows.length, Math.min(rows.length + TRACKING_BATCH_SIZE, TRACKING_ROW_LIMIT) - 1);
    if (error?.code === "42501") throw new TrackingForbiddenError();
    if (error || count === null || !Number.isInteger(count) || !Array.isArray(data)) {
      throw new Error("Impossible de charger le suivi des fiches.");
    }
    // Never export partial results if a publication changes between requests.
    total ??= count;
    if (count !== total || rows.length + data.length > total || (!data.length && rows.length < total)) {
      throw new Error("Le suivi des fiches a changé. Réessayez.");
    }
    for (const row of parseTrackingRows(data)) {
      const key = `${row.importId}:${row.employeeId}`;
      if (seen.has(key)) throw new Error("Le suivi des fiches a changé. Réessayez.");
      seen.add(key);
      rows.push(row);
    }
  } while (rows.length < Math.min(total, TRACKING_ROW_LIMIT));
  return { rows, truncated: total > TRACKING_ROW_LIMIT };
}

export function parseTrackingFilter(value: unknown): TrackingFilter {
  return typeof value === "string" && (TRACKING_FILTERS as readonly string[]).includes(value) ? (value as TrackingFilter) : "all";
}

export function matchesTrackingFilter(row: TrackingRow, filter: TrackingFilter): boolean {
  if (filter === "failed") return row.notificationStatus === "FAILED";
  if (filter === "not_activated") return row.accountStatus !== "ACTIVE";
  if (filter === "not_viewed") return row.firstViewedAt === null;
  return true;
}

export function filterTrackingRows(rows: TrackingRow[], filter: TrackingFilter): TrackingRow[] {
  return rows.filter((row) => matchesTrackingFilter(row, filter));
}

export function countTrackingFilters(rows: TrackingRow[]): Record<TrackingFilter, number> {
  return Object.fromEntries(TRACKING_FILTERS.map((filter) => [filter, filterTrackingRows(rows, filter).length])) as Record<TrackingFilter, number>;
}

export function parsePageNumber(value: unknown): number {
  const page = typeof value === "string" && /^\d{1,5}$/.test(value) ? Number(value) : 1;
  return page >= 1 ? page : 1;
}

export function paginateTrackingRows<T>(rows: T[], requestedPage: number, pageSize = TRACKING_PAGE_SIZE) {
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const page = Math.min(Math.max(1, Math.floor(requestedPage) || 1), pageCount);
  const start = (page - 1) * pageSize;
  return { page, pageCount, rows: rows.slice(start, start + pageSize), start, total: rows.length };
}

/** "YYYY-MM" between 2000 and 2999, or null. */
export function parseMonth(value: unknown): string | null {
  if (typeof value !== "string" || !/^2\d{3}-(0[1-9]|1[0-2])$/.test(value)) return null;
  return value;
}

/** First and last calendar day (UTC) of a "YYYY-MM" month. */
export function monthBounds(month: string): { periodStart: string; periodEnd: string } {
  const [year, monthIndex] = month.split("-").map(Number);
  const lastDay = new Date(Date.UTC(year, monthIndex, 0)).getUTCDate();
  return { periodStart: `${month}-01`, periodEnd: `${month}-${String(lastDay).padStart(2, "0")}` };
}

export const TRACKING_FILTER_LABELS: Record<TrackingFilter, string> = {
  all: "Tous",
  failed: "Échecs d’envoi",
  not_activated: "Comptes non activés",
  not_viewed: "Fiches non consultées",
};

const NOTIFICATION_LABELS: Record<NotificationStatus, { label: string; tone: Tone }> = {
  SENT: { label: "Envoyé", tone: "success" },
  PENDING: { label: "En attente", tone: "info" },
  FAILED: { label: "En échec", tone: "danger" },
  DEPARTED_NOT_NOTIFIED: { label: "Salarié parti, non notifié", tone: "neutral" },
  MANUAL: { label: "À informer manuellement", tone: "warning" },
  NONE: { label: "Aucun envoi enregistré", tone: "neutral" },
};

const ACCOUNT_LABELS: Record<AccountStatus, { label: string; tone: Tone }> = {
  ACTIVE: { label: "Compte activé", tone: "success" },
  INVITATION_PENDING: { label: "Invitation en attente", tone: "warning" },
  NOT_ACTIVATED: { label: "Non activé", tone: "neutral" },
  DISABLED: { label: "Accès désactivé", tone: "danger" },
};

export function notificationLabel(status: NotificationStatus) {
  return NOTIFICATION_LABELS[status];
}

export function accountLabel(status: AccountStatus) {
  return ACCOUNT_LABELS[status];
}

export function channelLabel(channel: TrackingRow["channel"]) {
  return channel === "EMAIL" ? "Email" : "Manuel";
}

/**
 * Short French reason for a FAILED notification. Reasons journaled by
 * `src/lib/payroll/publish.ts` are already short and non-personal French text;
 * technical markers are translated and anything unexpected gets a generic label.
 */
export function failureReasonLabel(reason: string | null): string {
  if (!reason) return "Échec d’envoi de l’email.";
  if (reason === "EMAIL_DELIVERY_UNCONFIRMED") return "Envoi non confirmé : vérifiez avec le salarié avant de renvoyer.";
  if (/^[A-Z_]+$/.test(reason) || reason.length > 160) return "Échec d’envoi de l’email.";
  return reason;
}

export function viewLabel(row: Pick<TrackingRow, "firstViewedAt">) {
  return row.firstViewedAt ? "Consultée" : "Non consultée";
}

const CSV_HEADERS = [
  "Agence",
  "Début de période",
  "Fin de période",
  "Nom",
  "Matricule",
  "Canal",
  "Notification",
  "Motif d’échec",
  "Envoyé le",
  "Compte",
  "Fiche consultée",
  "Première consultation",
  "Dernière consultation",
];

export function trackingExportTable(rows: TrackingRow[]): { headers: string[]; rows: string[][] } {
  return {
    headers: CSV_HEADERS,
    rows: rows.map((row) => [
      row.agencyName,
      row.periodStart,
      row.periodEnd,
      row.fullName,
      row.matricule,
      channelLabel(row.channel),
      notificationLabel(row.notificationStatus).label,
      row.notificationStatus === "FAILED" ? failureReasonLabel(row.failureReason) : "",
      row.notifiedAt ?? "",
      accountLabel(row.accountStatus).label,
      row.firstViewedAt ? "Oui" : "Non",
      row.firstViewedAt ?? "",
      row.lastViewedAt ?? "",
    ]),
  };
}

export function buildTrackingCsv(rows: TrackingRow[]): string {
  const table = trackingExportTable(rows);
  return toCsv(table.headers, table.rows);
}
