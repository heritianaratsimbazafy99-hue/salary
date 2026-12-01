import { describe, expect, it } from "vitest";

import { formatDate, formatDateTime, formatPeriod } from "@/components/ui/format";

describe("formatDate", () => {
  it("uses the Madagascar calendar day", () => {
    expect(formatDate("2026-11-30T22:30:00.000Z")).toBe("1 déc. 2026");
    expect(formatDate(undefined)).toBe("Date inconnue");
  });
});

describe("formatPeriod", () => {
  it("names a full calendar month", () => {
    expect(formatPeriod("2026-11-01", "2026-11-30")).toBe("novembre 2026");
    expect(formatPeriod("2028-02-01", "2028-02-29")).toBe("février 2028");
  });

  it("shows a partial month as a short range with a single year", () => {
    expect(formatPeriod("2026-11-01", "2026-11-15")).toBe("1 nov. → 15 nov. 2026");
  });

  it("keeps both years when the period spans two years", () => {
    expect(formatPeriod("2026-12-15", "2027-01-14")).toBe("15 déc. 2026 → 14 janv. 2027");
  });

  it("shows a single day once", () => {
    expect(formatPeriod("2026-11-03", "2026-11-03")).toBe("3 nov. 2026");
  });

  it("accepts a custom separator for plain-text outputs", () => {
    expect(formatPeriod("2026-11-01", "2026-11-15", { separator: " au " })).toBe("1 nov. au 15 nov. 2026");
  });

  it("falls back to the raw values when a date cannot be read", () => {
    expect(formatPeriod("bad", "2026-11-30")).toBe("bad → 2026-11-30");
  });
});

describe("formatDateTime", () => {
  it("renders the timestamp in Madagascar time", () => {
    expect(formatDateTime("2026-11-01T11:05:00.000Z")).toBe("1 nov. 2026 à 14:05");
  });

  it("reports unknown dates explicitly", () => {
    expect(formatDateTime("")).toBe("Date inconnue");
    expect(formatDateTime(null)).toBe("Date inconnue");
    expect(formatDateTime("not-a-date")).toBe("Date inconnue");
  });
});
