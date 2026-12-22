import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { canCreateExport } from "@/lib/payroll/export";
import { NOTIFICATION_FAILURE_REASONS } from "@/lib/payroll/publish";
import {
  buildTrackingCsv,
  countTrackingFilters,
  failureReasonLabel,
  filterTrackingRows,
  loadPublicationTracking,
  monthBounds,
  paginateTrackingRows,
  parseMonth,
  parsePageNumber,
  parseTrackingFilter,
  parseTrackingRows,
  trackingExportTable,
  TrackingForbiddenError,
  type TrackingRow,
} from "@/lib/payroll/publication-tracking";

const MIGRATION = "supabase/migrations/20261202090000_payroll_publication_tracking.sql";
const TRACKING_RPC = "supabase/migrations/20261222125300_payroll_tracking_scope_plan.sql";

function dbRow(overrides: Record<string, unknown> = {}) {
  return {
    import_id: "11111111-1111-4111-8111-111111111111",
    agency_id: "22222222-2222-4222-8222-222222222222",
    agency_name: "Airtel",
    period_start: "2026-11-01",
    period_end: "2026-11-30",
    published_at: "2026-11-30T10:00:00Z",
    employee_id: "33333333-3333-4333-8333-333333333333",
    matricule: "A-001",
    full_name: "Rina Rakoto",
    channel: "EMAIL",
    notification_status: "SENT",
    failure_reason: null,
    notified_at: "2026-11-30T10:01:00Z",
    account_status: "ACTIVE",
    first_viewed_at: null,
    last_viewed_at: null,
    ...overrides,
  };
}

function rows(): TrackingRow[] {
  return parseTrackingRows([
    dbRow({ matricule: "A-001", first_viewed_at: "2026-11-30T12:00:00Z", last_viewed_at: "2026-12-01T08:00:00Z" }),
    dbRow({ matricule: "A-002", employee_id: "44444444-4444-4444-8444-444444444444", notification_status: "FAILED", failure_reason: NOTIFICATION_FAILURE_REASONS.emailDelivery, account_status: "INVITATION_PENDING" }),
    dbRow({ matricule: "A-003", employee_id: "55555555-5555-4555-8555-555555555555", channel: "MANUAL", notification_status: "MANUAL", account_status: "NOT_ACTIVATED" }),
    dbRow({ matricule: "A-004", employee_id: "66666666-6666-4666-8666-666666666666", notification_status: "DEPARTED_NOT_NOTIFIED", account_status: "DISABLED" }),
  ]);
}

describe("publication tracking rows", () => {
  it("maps database rows and drops reasons that are not failures", () => {
    const [row] = parseTrackingRows([dbRow({ notification_status: "PENDING", failure_reason: "EMAIL_SEND_QUEUED" })]);
    expect(row).toMatchObject({ matricule: "A-001", notificationStatus: "PENDING", failureReason: null, channel: "EMAIL" });
  });

  it("rejects unknown statuses instead of displaying them", () => {
    expect(() => parseTrackingRows([dbRow({ notification_status: "BOUNCED" })])).toThrow();
    expect(() => parseTrackingRows([dbRow({ account_status: "MAYBE" })])).toThrow();
  });

  it("filters failures, non-activated accounts and unread payslips", () => {
    const all = rows();
    expect(filterTrackingRows(all, "failed").map((row) => row.matricule)).toEqual(["A-002"]);
    expect(filterTrackingRows(all, "not_activated").map((row) => row.matricule)).toEqual(["A-002", "A-003", "A-004"]);
    expect(filterTrackingRows(all, "not_viewed").map((row) => row.matricule)).toEqual(["A-002", "A-003", "A-004"]);
    expect(countTrackingFilters(all)).toEqual({ all: 4, failed: 1, not_activated: 3, not_viewed: 3 });
  });

  it("parses query parameters defensively", () => {
    expect(parseTrackingFilter("failed")).toBe("failed");
    expect(parseTrackingFilter("drop table")).toBe("all");
    expect(parseTrackingFilter(undefined)).toBe("all");
    expect(parsePageNumber("3")).toBe(3);
    expect(parsePageNumber("0")).toBe(1);
    expect(parsePageNumber("-2")).toBe(1);
    expect(parsePageNumber("abc")).toBe(1);
    expect(parseMonth("2026-11")).toBe("2026-11");
    expect(parseMonth("2026-13")).toBeNull();
    expect(parseMonth("2026-11-01")).toBeNull();
  });

  it("computes calendar month bounds, leap years included", () => {
    expect(monthBounds("2026-11")).toEqual({ periodStart: "2026-11-01", periodEnd: "2026-11-30" });
    expect(monthBounds("2028-02")).toEqual({ periodStart: "2028-02-01", periodEnd: "2028-02-29" });
  });

  it("paginates about 300 Airtel recipients in pages of 50 and clamps out-of-range pages", () => {
    const many = Array.from({ length: 301 }, (_, index) => index);
    expect(paginateTrackingRows(many, 1)).toMatchObject({ page: 1, pageCount: 7, start: 0, total: 301 });
    expect(paginateTrackingRows(many, 7).rows).toEqual([300]);
    expect(paginateTrackingRows(many, 99).page).toBe(7);
    expect(paginateTrackingRows([], 4)).toMatchObject({ page: 1, pageCount: 1, rows: [] });
  });

  it("keeps journaled French reasons and hides technical markers", () => {
    expect(failureReasonLabel(NOTIFICATION_FAILURE_REASONS.invitationDelivery)).toBe(NOTIFICATION_FAILURE_REASONS.invitationDelivery);
    expect(failureReasonLabel("EMAIL_DELIVERY_UNCONFIRMED")).toMatch(/non confirmé/);
    expect(failureReasonLabel("SOME_PROVIDER_CODE")).toBe("Échec d’envoi de l’email.");
    expect(failureReasonLabel(null)).toBe("Échec d’envoi de l’email.");
  });

  it("exports a French CSV without spreadsheet formulas", () => {
    const [first] = rows();
    const csv = buildTrackingCsv([{ ...first, fullName: "=HYPERLINK(\"x\")" }, ...rows().slice(1)]);
    const lines = csv.trim().split("\n");
    expect(lines[0]).toBe("Agence,Début de période,Fin de période,Nom,Matricule,Canal,Notification,Motif d’échec,Envoyé le,Compte,Fiche consultée,Première consultation,Dernière consultation");
    expect(lines[1]).toContain("\"'=HYPERLINK(\"\"x\"\")\"");
    expect(lines[1]).toContain("Oui,2026-11-30T12:00:00Z,2026-12-01T08:00:00Z");
    expect(lines[2]).toContain("En échec,Échec d’envoi de l’email.");
    expect(lines[3]).toContain("Manuel,À informer manuellement");
    expect(lines[4]).toContain("Salarié parti, non notifié");
  });
});

describe("publication tracking loading", () => {
  type TrackingPage = {
    data: ReturnType<typeof dbRow>[] | null;
    count: number | null;
    error: { code: string } | null;
  };

  function trackingClient(count: number, maxRows = 1000) {
    const data = Array.from({ length: count }, (_, i) => dbRow({
      employee_id: `employee-${i}`,
      matricule: `A-${String(i).padStart(4, "0")}`,
      notification_status: i === 1000 ? "FAILED" : "SENT",
    }));
    const range = vi.fn(async (from: number, to: number): Promise<TrackingPage> => ({
      data: data.slice(from, Math.min(from + maxRows, to + 1)),
      count,
      error: null,
    }));
    const order = vi.fn().mockReturnThis();
    const rpc = vi.fn().mockReturnValue({ order, range });
    return { client: { rpc }, rpc, order, range };
  }

  it("preserves scope, order, filters and both export formats beyond the first 1000 recipients", async () => {
    const { client, rpc, order, range } = trackingClient(1001);
    const result = await loadPublicationTracking(client, { agencyId: "a", periodStart: "2026-11-01", periodEnd: "2026-11-30" });
    expect(range.mock.calls).toEqual([[0, 999], [1000, 1999]]);
    for (let page = 1; page <= 2; page++) {
      expect(rpc).toHaveBeenNthCalledWith(page, "payroll_publication_tracking", {
        p_import_id: null, p_agency_id: "a", p_period_start: "2026-11-01", p_period_end: "2026-11-30",
      }, { count: "exact" });
    }
    const sort = [["period_start", { ascending: false }], ["agency_name"], ["full_name"], ["matricule"], ["import_id"]];
    expect(order.mock.calls).toEqual([...sort, ...sort]);
    expect(result.truncated).toBe(false);
    expect(result.rows).toHaveLength(1001);
    expect(filterTrackingRows(result.rows, "failed").map((row) => row.matricule)).toEqual(["A-1000"]);
    expect(buildTrackingCsv(result.rows).trimEnd().split("\n").at(-1)).toContain("A-1000");
    expect(trackingExportTable(result.rows).rows.at(-1)).toContain("A-1000");
  });

  it.each([0, 1000, 5000, 5001])("handles an exact RPC count of %i", async (count) => {
    const { client, range } = trackingClient(count);
    const { rows, truncated } = await loadPublicationTracking(client, { importId: "i" });
    expect(rows).toHaveLength(Math.min(5000, count));
    expect(truncated).toBe(count > 5000);
    expect(range).toHaveBeenCalledTimes(Math.max(1, Math.ceil(rows.length / 1000)));
  });

  it("advances by the actual number of rows when PostgREST caps responses below 1000", async () => {
    const { client } = trackingClient(1201, 500);
    const { rows } = await loadPublicationTracking(client, { importId: "i" });
    expect(rows.map((row) => row.employeeId)).toEqual(Array.from({ length: 1201 }, (_, i) => `employee-${i}`));
  });

  it("aborts when a later request loses access instead of returning a partial export", async () => {
    const { client, range } = trackingClient(1001);
    range.mockResolvedValueOnce({ data: [dbRow()], count: 1001, error: null })
      .mockResolvedValueOnce({ data: null, count: null, error: { code: "42501" } });
    await expect(loadPublicationTracking(client, { importId: "i" })).rejects.toBeInstanceOf(TrackingForbiddenError);
  });

  it("keeps distinct publications for the same employee", async () => {
    const { client, range } = trackingClient(2);
    range.mockResolvedValueOnce({ data: [dbRow({ import_id: "i1" }), dbRow({ import_id: "i2" })], count: 2, error: null });
    const { rows } = await loadPublicationTracking(client, { agencyId: "a" });
    expect(rows.map((row) => row.importId)).toEqual(["i1", "i2"]);
  });

  it("rejects inconsistent pages instead of duplicating or silently losing rows", async () => {
    const { client, range } = trackingClient(2);
    for (const secondPage of [{ data: [], count: 2 }, { data: [dbRow()], count: 2 }, { data: [], count: 1 }]) {
      range.mockResolvedValueOnce({ data: [dbRow()], count: 2, error: null })
        .mockResolvedValueOnce({ ...secondPage, error: null });
      await expect(loadPublicationTracking(client, { importId: "i" })).rejects.toThrow(/a changé/);
    }
  });
});

describe("publication tracking contracts", () => {
  const sql = readFileSync(path.join(process.cwd(), MIGRATION), "utf8");

  it("recognises departed employees with the exact journaled reason", () => {
    const rpc = readFileSync(path.join(process.cwd(), TRACKING_RPC), "utf8");
    expect(rpc).toContain(`v_departed_reason constant text := '${NOTIFICATION_FAILURE_REASONS.departedWithoutAccount}'`);
  });

  it("keeps the consultation journal private and free of IP or pay data", () => {
    const table = sql.slice(sql.indexOf("create table private.payslip_views"), sql.indexOf("create index payslip_views_payslip_idx"));
    expect(table).not.toMatch(/ip_address|user_agent|amount|snapshot/i);
    expect(table).toContain("on delete cascade");
    expect(sql).toContain("revoke all on private.payslip_views from public, anon, authenticated, service_role");
  });

  it("lets agency managers export only their own agency's follow-up", () => {
    expect(canCreateExport({ role: "agency_manager", exportType: "PUBLICATION_TRACKING", actorAgencyId: "a", requestedAgencyId: "a" })).toBe(true);
    expect(canCreateExport({ role: "agency_manager", exportType: "PUBLICATION_TRACKING", actorAgencyId: "a", requestedAgencyId: "b" })).toBe(false);
    expect(canCreateExport({ role: "employee", exportType: "PUBLICATION_TRACKING", actorAgencyId: "a", requestedAgencyId: "a" })).toBe(false);
    expect(canCreateExport({ role: "hr_central", exportType: "PUBLICATION_TRACKING" })).toBe(true);
  });
});
