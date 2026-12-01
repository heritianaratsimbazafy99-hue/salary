/** Shared, locale-aware display formatters for the application surfaces. */

const mgaFormatter = new Intl.NumberFormat("fr-MG", {
  style: "currency",
  currency: "MGA",
  maximumFractionDigits: 0,
});

const compactFormatter = new Intl.NumberFormat("fr-FR", {
  notation: "compact",
  maximumFractionDigits: 1,
});

export function formatMga(value: number) {
  return mgaFormatter.format(value);
}

/** Short amount for chart labels, e.g. "1,2 M". */
export function formatCompact(value: number) {
  return compactFormatter.format(value);
}

export function formatCount(value: number) {
  return value.toLocaleString("fr-MG");
}

export function formatPercent(value: number) {
  return `${Math.round(value * 100)} %`;
}

/** "sept. 26" style month label from an ISO date (YYYY-MM-DD). */
export function formatMonthShort(isoDate: string) {
  const date = parseIsoDate(isoDate);
  if (!date) return isoDate;
  return new Intl.DateTimeFormat("fr-FR", { month: "short", year: "2-digit", timeZone: "UTC" }).format(date);
}

/** "septembre 2026" style month label from an ISO date (YYYY-MM-DD). */
export function formatMonthLong(isoDate: string) {
  const date = parseIsoDate(isoDate);
  if (!date) return isoDate;
  return new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" }).format(date);
}

export function formatDateMedium(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("fr-MG", { dateStyle: "medium" }).format(date);
}

/** Calendar date (YYYY-MM-DD) shown as-is, independent of the server time zone. */
export function formatDay(isoDate: string) {
  const date = parseIsoDate(isoDate);
  if (!date) return isoDate;
  return new Intl.DateTimeFormat("fr-MG", { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

/** Time zone used for timestamps shown to users (agencies are in Madagascar). */
export const DISPLAY_TIME_ZONE = "Indian/Antananarivo";

/** "1 nov. 2026 à 14:05" style timestamp, rendered in Madagascar time whatever the server zone. */
export function formatDateTime(value: string | null | undefined) {
  if (!value) return "Date inconnue";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date inconnue";
  const day = new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: DISPLAY_TIME_ZONE }).format(date);
  const time = new Intl.DateTimeFormat("fr-FR", { timeStyle: "short", timeZone: DISPLAY_TIME_ZONE }).format(date);
  return `${day} à ${time}`;
}

/**
 * Human label for a payroll period given as ISO calendar dates (YYYY-MM-DD):
 * - a full calendar month → "novembre 2026";
 * - same year → "1 nov. → 15 nov. 2026";
 * - otherwise → "15 déc. 2026 → 14 janv. 2027".
 * Unparseable input falls back to the raw values so nothing silently disappears.
 */
export function formatPeriod(start: string, end: string, { separator = " → " }: { separator?: string } = {}) {
  const startDate = parseIsoDate(start);
  const endDate = parseIsoDate(end);
  if (!startDate || !endDate) return [start, end].filter(Boolean).join(separator);

  const sameMonth =
    startDate.getUTCFullYear() === endDate.getUTCFullYear() && startDate.getUTCMonth() === endDate.getUTCMonth();
  const lastDayOfMonth = new Date(Date.UTC(endDate.getUTCFullYear(), endDate.getUTCMonth() + 1, 0)).getUTCDate();
  if (sameMonth && startDate.getUTCDate() === 1 && endDate.getUTCDate() === lastDayOfMonth) {
    return formatMonthLong(start);
  }
  if (startDate.getTime() === endDate.getTime()) return formatDay(start);

  const dayMonth = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", timeZone: "UTC" });
  const full = new Intl.DateTimeFormat("fr-FR", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
  if (startDate.getUTCFullYear() === endDate.getUTCFullYear()) {
    return `${dayMonth.format(startDate)}${separator}${full.format(endDate)}`;
  }
  return `${full.format(startDate)}${separator}${full.format(endDate)}`;
}

/** Date part of a timestamp ("1 nov. 2026"), in Madagascar time. */
export function formatDate(value: string | null | undefined) {
  if (!value) return "Date inconnue";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "Date inconnue";
  return new Intl.DateTimeFormat("fr-FR", { dateStyle: "medium", timeZone: DISPLAY_TIME_ZONE }).format(date);
}

export function formatTime(value: string) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("fr-MG", { timeStyle: "short" }).format(date);
}

/** Initials for avatars: "Hery Rakoto" → "HR". */
export function initialsOf(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? parts[parts.length - 1]?.[0] ?? "" : parts[0]?.[1] ?? "";
  return `${first}${last}`.toUpperCase();
}

function parseIsoDate(isoDate: string) {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate);
  if (!match) return null;
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
}
