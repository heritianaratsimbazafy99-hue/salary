import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PayslipView } from "@/components/payslips/PayslipView";
import { loadPublishedDocuments } from "@/lib/exports/documents";
import { loadEmployeePayslips } from "@/lib/payslips/employee";

vi.mock("server-only", () => ({}));

const PROFILE_ID = "00000000-0000-0000-0000-000000000101";
const HUAWEI = "00000000-0000-0000-0000-00000000a001";
const AIRTEL = "00000000-0000-0000-0000-00000000a002";
const UNATTRIBUTED = "00000000-0000-0000-0000-00000000a003";

afterEach(cleanup);

describe("payslip issuer for the employee", () => {
  it("resolves the managing entity of each payslip from its own agency", async () => {
    const client = employeeClient({
      rows: [payslipRow("june", HUAWEI), payslipRow("may", AIRTEL), payslipRow("april", UNATTRIBUTED), payslipRow("march", null)],
      brand: async () => ({
        data: [
          { agency_id: HUAWEI, managing_entity: "madajob" },
          { agency_id: AIRTEL, managing_entity: "smilebox" },
          { agency_id: UNATTRIBUTED, managing_entity: "unknown-entity" },
        ],
        error: null,
      }),
    });

    const payslips = await loadEmployeePayslips(client as never);

    expect(client.rpc).toHaveBeenCalledWith("current_brand_entities");
    expect(client.select).toHaveBeenCalledWith(expect.stringContaining("agency_id"));
    expect(payslips.map((payslip) => [payslip.id, payslip.managingEntity])).toEqual([
      ["june", "madajob"],
      ["may", "smilebox"],
      ["april", null],
      ["march", null],
    ]);
  });

  it.each([
    ["returns an error", async () => ({ data: null, error: { message: "permission denied" } })],
    ["rejects", async () => { throw new Error("network down"); }],
    ["returns no row", async () => ({ data: [], error: null })],
    ["returns a malformed payload", async () => ({ data: { agency_id: HUAWEI }, error: null })],
  ])("falls back to the group brand without failing when the brand lookup %s", async (_case, brand) => {
    const client = employeeClient({ rows: [payslipRow("june", HUAWEI)], brand });

    const payslips = await loadEmployeePayslips(client as never);

    expect(payslips).toHaveLength(1);
    expect(payslips[0]).toMatchObject({ id: "june", managingEntity: null, netAmount: 1250000 });
  });

  it("does not look the brand up for a caller who is not an employee", async () => {
    const client = employeeClient({ rows: [], role: "hr_central", brand: async () => ({ data: [], error: null }) });
    await expect(loadEmployeePayslips(client as never)).rejects.toThrow();
    expect(client.rpc).not.toHaveBeenCalled();
  });
});

describe("payslip issuer for HR and manager PDF exports", () => {
  it("reads the managing entity of each exported agency", async () => {
    const client = exportClient({
      payslips: [documentRow("p1", HUAWEI), documentRow("p2", AIRTEL), documentRow("p3", AIRTEL), documentRow("p4", UNATTRIBUTED)],
      agencies: async () => ({
        data: [{ id: HUAWEI, managing_entity: "madajob" }, { id: AIRTEL, managing_entity: "smilebox" }],
        error: null,
      }),
    });

    const documents = await loadPublishedDocuments(client as never, {});

    expect(client.agenciesIn).toHaveBeenCalledWith("id", [HUAWEI, AIRTEL, UNATTRIBUTED]);
    expect(documents.map((document) => document.managingEntity)).toEqual(["madajob", "smilebox", "smilebox", null]);
  });

  it.each([
    ["errors", async () => ({ data: null, error: { message: "column does not exist" } })],
    ["rejects", async () => { throw new Error("network down"); }],
  ])("exports under the group brand when the agency lookup %s", async (_case, agencies) => {
    const client = exportClient({ payslips: [documentRow("p1", HUAWEI)], agencies });
    const documents = await loadPublishedDocuments(client as never, {});
    expect(documents).toHaveLength(1);
    expect(documents[0]).toMatchObject({ id: "p1", managingEntity: null, netAmount: 80 });
  });
});

describe("PayslipView issuer", () => {
  const props = {
    employeeName: "Rina Salary",
    periodLabel: "juin 2026",
    grossAmount: 1500000,
    deductionsTotal: 250000,
    netAmount: 1250000,
    payItems: [{ id: "1", label: "Prime transport", category: "BENEFIT", amount: 50000 }],
  };

  it.each([
    ["madajob", "Fiche émise par Madajob"],
    ["smilebox", "Fiche émise par Smilebox"],
  ] as const)("themes the document for %s and names it as issuer within the group", (managingEntity, issuerLine) => {
    render(<PayslipView {...props} managingEntity={managingEntity} />);
    const document = screen.getByRole("article", { name: "Fiche de paie juin 2026" });
    expect(document.getAttribute("data-brand")).toBe(managingEntity);
    const header = document.querySelector("header");
    expect(header?.textContent).toContain(issuerLine);
    expect(within(header as HTMLElement).getByText("Groupe TRIO")).toBeTruthy();
    // Still an internal document, never presented as a legal payslip.
    expect(within(document).getByText(/Fiche interne/)).toBeTruthy();
  });

  it.each([[null], [undefined]])("uses group-only wording and palette when the entity is %s", (managingEntity) => {
    render(<PayslipView {...props} managingEntity={managingEntity} />);
    const document = screen.getByRole("article", { name: "Fiche de paie juin 2026" });
    expect(document.getAttribute("data-brand")).toBe("trio");
    const header = document.querySelector("header") as HTMLElement;
    expect(header.textContent).toContain("Fiche émise par le Groupe TRIO");
    // The group is named once, as the issuer, not repeated as a signature.
    expect(within(header).getAllByText("Groupe TRIO")).toHaveLength(1);
  });

  it.each([
    ["smilebox", "/brand/smilebox.png"],
    ["madajob", "/madajob-logo.png"],
  ] as const)("shows the decorative %s logo alongside the issuer text", (managingEntity, logo) => {
    render(<PayslipView {...props} managingEntity={managingEntity} />);
    const header = screen.getByRole("article").querySelector("header") as HTMLElement;
    const mark = header.querySelector("img");
    expect(decodeURIComponent(mark?.getAttribute("src") ?? "")).toContain(logo);
    expect(mark?.closest('[aria-hidden="true"]')).toBeTruthy();
  });
});

function payslipRow(id: string, agencyId: string | null) {
  return {
    id, agency_id: agencyId, period_start: "2026-06-01", period_end: "2026-06-30", published_at: "2026-06-30T08:00:00Z",
    employee: { full_name: "Rina Salary", profile_id: PROFILE_ID },
    current_version: { pay_items: [], snapshot_data: { grossAmount: 1500000, deductionsTotal: 250000, netAmount: 1250000 } },
  };
}

function employeeClient(input: { rows: unknown[]; role?: string; brand: () => Promise<{ data: unknown; error: unknown }> }) {
  const profileQuery = {
    eq: vi.fn(() => profileQuery),
    select: vi.fn(() => profileQuery),
    single: vi.fn(async () => ({ data: { id: PROFILE_ID, role: input.role ?? "employee" }, error: null })),
  };
  const result = Promise.resolve({ data: input.rows, error: null });
  const select = vi.fn((columns: string) => { void columns; return payslipsQuery; });
  const payslipsQuery = {
    eq: vi.fn(() => payslipsQuery),
    not: vi.fn(() => payslipsQuery),
    or: vi.fn(() => payslipsQuery),
    order: vi.fn(() => payslipsQuery),
    select,
    then: result.then.bind(result),
  };
  return {
    auth: { getClaims: vi.fn(async () => ({ data: { claims: { sub: "auth-id" } }, error: null })) },
    from: vi.fn((table: string) => (table === "profiles" ? profileQuery : payslipsQuery)),
    rpc: vi.fn((fn: string) => { void fn; return input.brand(); }),
    select,
  };
}

function documentRow(id: string, agencyId: string) {
  return {
    id, agency_id: agencyId, period_start: "2026-06-01", period_end: "2026-06-30", published_at: "2026-06-30",
    employee: { full_name: "Élodie" },
    current_version: { snapshot_data: { grossAmount: 100, deductionsTotal: 20, netAmount: 80 }, pay_items: [] },
  };
}

function exportClient(input: { payslips: unknown[]; agencies: () => Promise<{ data: unknown; error: unknown }> }) {
  const payslipsQuery = {
    select: vi.fn(() => payslipsQuery),
    not: vi.fn(() => payslipsQuery),
    order: vi.fn(() => payslipsQuery),
    eq: vi.fn(() => payslipsQuery),
    limit: vi.fn(async () => ({ data: input.payslips, error: null })),
  };
  const agenciesIn = vi.fn((column: string, ids: string[]) => { void column; void ids; return input.agencies(); });
  const agenciesQuery = { select: vi.fn(() => ({ in: agenciesIn })) };
  return {
    from: vi.fn((table: string) => (table === "agencies" ? agenciesQuery : payslipsQuery)),
    agenciesIn,
  };
}
