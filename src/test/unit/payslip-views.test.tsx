import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ createClient: vi.fn(), captureMessage: vi.fn(), captureException: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.createClient }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: mocks.captureMessage, captureException: mocks.captureException }));
vi.mock("next/link", () => ({ default: ({ href, children, ...props }: { href: string; children: React.ReactNode; scroll?: boolean }) => { delete props.scroll; return <a href={href} {...props}>{children}</a>; } }));
vi.mock("@/components/exports/ExportDownload", () => ({ ExportDownload: (props: Record<string, unknown>) => <div data-testid="export" data-props={JSON.stringify(props)} /> }));

import { POST } from "@/app/api/employee/payslips/[payslipId]/view/route";
import { PublicationTracking } from "@/components/imports/PublicationTracking";
import { recordPayslipView } from "@/lib/payslips/views";
import { parseTrackingRows } from "@/lib/payroll/publication-tracking";

afterEach(cleanup);

const PAYSLIP_ID = "77777777-7777-4777-8777-777777777777";

describe("payslip consultation journal", () => {
  beforeEach(() => vi.clearAllMocks());

  it("records the opening through the employee's own session and always answers 204", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: true, error: null });
    mocks.createClient.mockResolvedValue({ rpc });
    const response = await POST(new Request(`https://salary.example/api/employee/payslips/${PAYSLIP_ID}/view`, { method: "POST" }), { params: Promise.resolve({ payslipId: PAYSLIP_ID }) });
    expect(response.status).toBe(204);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(rpc).toHaveBeenCalledWith("record_payslip_view", { p_payslip_id: PAYSLIP_ID });
  });

  it("ignores malformed identifiers without touching the database", async () => {
    const rpc = vi.fn();
    expect(await recordPayslipView({ rpc } as never, "not-a-uuid")).toBe(false);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("never fails the employee when journaling fails", async () => {
    const rpc = vi.fn().mockResolvedValue({ data: null, error: { code: "PGRST301" } });
    expect(await recordPayslipView({ rpc } as never, PAYSLIP_ID)).toBe(false);
    expect(mocks.captureMessage).toHaveBeenCalled();
    const throwing = vi.fn().mockRejectedValue(new Error("network"));
    expect(await recordPayslipView({ rpc: throwing } as never, PAYSLIP_ID)).toBe(false);
    expect(mocks.captureException).toHaveBeenCalled();
  });
});

function trackingRows(count: number) {
  return parseTrackingRows(Array.from({ length: count }, (_, index) => ({
    import_id: "11111111-1111-4111-8111-111111111111", agency_id: "22222222-2222-4222-8222-222222222222", agency_name: "Huawei",
    period_start: "2026-11-01", period_end: "2026-11-30", published_at: "2026-11-30T10:00:00Z",
    employee_id: `00000000-0000-4000-8000-${String(index).padStart(12, "0")}`, matricule: `H-${String(index).padStart(3, "0")}`, full_name: `Salarié ${String(index).padStart(3, "0")}`,
    channel: "EMAIL", notification_status: index === 0 ? "FAILED" : "SENT", failure_reason: index === 0 ? "Échec d’envoi de l’email." : null,
    notified_at: index === 0 ? null : "2026-11-30T10:01:00Z", account_status: index === 1 ? "INVITATION_PENDING" : "ACTIVE",
    first_viewed_at: index === 2 ? "2026-11-30T12:00:00Z" : null, last_viewed_at: index === 2 ? "2026-11-30T12:00:00Z" : null,
  })));
}

describe("PublicationTracking", () => {
  const hrefFor = ({ filter, page }: { filter: string; page: number }) => `/suivi?filtre=${filter}&page=${page}`;

  it("lists recipients with notification, account and consultation states", () => {
    render(<PublicationTracking exportScope={{ importId: "i", agencyId: "a" }} filter="all" hrefFor={hrefFor} page={1} rows={trackingRows(3)} />);
    const table = screen.getByRole("table", { name: "Suivi des destinataires" });
    const failed = within(table).getByRole("row", { name: /Salarié 000/ });
    expect(within(failed).getByText("En échec")).toBeTruthy();
    expect(within(failed).getByText("Échec d’envoi de l’email.")).toBeTruthy();
    expect(within(table).getByRole("row", { name: /Salarié 001/ }).textContent).toContain("Invitation en attente");
    expect(within(table).getByRole("row", { name: /Salarié 002/ }).textContent).toContain("Consultée");
    expect(screen.getByRole("link", { name: /Échecs d’envoi\s*1/ }).getAttribute("href")).toBe("/suivi?filtre=failed&page=1");
    expect(screen.getByRole("link", { name: /Tous\s*3/ }).getAttribute("aria-current")).toBe("page");
    expect(JSON.parse(screen.getByTestId("export").dataset.props ?? "{}")).toMatchObject({ exportType: "PUBLICATION_TRACKING", trackingFilter: "all", importId: "i" });
  });

  it("paginates large publications and filters unread payslips", () => {
    render(<PublicationTracking exportScope={{}} filter="not_viewed" hrefFor={hrefFor} page={2} rows={trackingRows(300)} />);
    expect(screen.getByText(/Lignes 51 à 100 sur 299 · page 2 sur 6/)).toBeTruthy();
    expect(screen.getByRole("link", { name: "Page précédente" }).getAttribute("href")).toBe("/suivi?filtre=not_viewed&page=1");
    expect(screen.getByRole("link", { name: "Page suivante" }).getAttribute("href")).toBe("/suivi?filtre=not_viewed&page=3");
    expect(screen.getAllByRole("row")).toHaveLength(51);
  });

  it("explains an empty filter", () => {
    render(<PublicationTracking exportScope={{}} filter="failed" hrefFor={hrefFor} page={1} rows={trackingRows(3).slice(1)} />);
    expect(screen.getByText("Aucun destinataire ne correspond à ce filtre.")).toBeTruthy();
  });
});
