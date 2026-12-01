import { cleanup, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auditPageMocks = vi.hoisted(() => ({
  createClient: vi.fn(),
  redirect: vi.fn(),
  requireCanReadPayrollAnalytics: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  redirect: auditPageMocks.redirect,
  usePathname: () => "/hr/audit",
}));

vi.mock("@/lib/admin/auth", () => ({
  requireCanReadPayrollAnalytics: auditPageMocks.requireCanReadPayrollAnalytics,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: auditPageMocks.createClient,
}));

describe("AuditPage", () => {
  beforeEach(() => {
    cleanup();
    vi.resetModules();
    auditPageMocks.createClient.mockReset();
    auditPageMocks.redirect.mockReset();
    auditPageMocks.redirect.mockImplementation((href: string) => {
      throw new Error(`NEXT_REDIRECT:${href}`);
    });
    auditPageMocks.requireCanReadPayrollAnalytics.mockReset();
  });

  it("redirects unauthenticated users to login before reading audit logs", async () => {
    auditPageMocks.requireCanReadPayrollAnalytics.mockRejectedValue(
      new Error("Authentification requise."),
    );

    const { default: AuditPage } = await import("@/app/hr/audit/page");

    await expect(Promise.resolve().then(() => AuditPage({}))).rejects.toThrow(
      "NEXT_REDIRECT:/auth/login",
    );
    expect(auditPageMocks.redirect).toHaveBeenCalledWith("/auth/login");
    expect(auditPageMocks.createClient).not.toHaveBeenCalled();
  });

  it("renders a forbidden state for roles outside HR central and super admin", async () => {
    auditPageMocks.requireCanReadPayrollAnalytics.mockRejectedValue(
      new Error("Action non autorisee."),
    );

    const { default: AuditPage } = await import("@/app/hr/audit/page");

    render(await AuditPage({}));

    expect(screen.getByRole("heading", { name: "Accès refusé" })).toBeTruthy();
    expect(screen.queryByRole("heading", { name: "Journal d'audit" })).toBeNull();
    expect(auditPageMocks.createClient).not.toHaveBeenCalled();
  });

  it("loads recent audit logs through the server Supabase client and renders them", async () => {
    auditPageMocks.requireCanReadPayrollAnalytics.mockResolvedValue({
      id: "00000000-0000-0000-0000-000000000101",
      role: "hr_central",
    });
    const client = createAuditClient([
      {
        action: "PAYROLL_IMPORT_PUBLISHED",
        actor_role: "agency_manager",
        created_at: "2026-06-26T08:30:00.000Z",
        id: "00000000-0000-0000-0000-000000000501",
        resource_type: "payroll_import",
      },
    ]);
    auditPageMocks.createClient.mockResolvedValue(client);

    const { default: AuditPage } = await import("@/app/hr/audit/page");

    render(await AuditPage({}));

    expect(client.from).toHaveBeenCalledWith("audit_logs");
    expect(client.query.select).toHaveBeenCalledWith(
      "id,actor_role,action,resource_type,created_at,actor_profile_id,agency_id,employee_id",
    );
    expect(client.query.order).toHaveBeenCalledWith("created_at", { ascending: false });
    expect(client.query.limit).toHaveBeenCalledWith(50);
    expect(screen.getByRole("heading", { name: "Fiches de paie publiées" }).getAttribute("title")).toBe("PAYROLL_IMPORT_PUBLISHED");
    expect(screen.getAllByText("Responsable d’agence").length).toBeGreaterThan(0);
    expect(screen.getByText("Import de paie")).toBeTruthy();
    expect(screen.queryByText("agency_manager")).toBeNull();
  });

  it("shows the actor and the concerned employee when their names are readable", async () => {
    auditPageMocks.requireCanReadPayrollAnalytics.mockResolvedValue({ id: "00000000-0000-0000-0000-000000000101", role: "hr_central" });
    const auditRows = [{
      action: "employee.departed",
      actor_profile_id: "00000000-0000-0000-0000-000000000901",
      actor_role: "hr_central",
      agency_id: "00000000-0000-0000-0000-000000000801",
      created_at: "2026-06-26T08:30:00.000Z",
      employee_id: "00000000-0000-0000-0000-000000000701",
      id: "00000000-0000-0000-0000-000000000502",
      resource_type: "employee",
    }];
    const tables: Record<string, unknown[]> = {
      agencies: [{ id: "00000000-0000-0000-0000-000000000801", name: "Agence Nord" }],
      audit_logs: auditRows,
      employees: [{ id: "00000000-0000-0000-0000-000000000701", full_name: "Rina Salary" }],
      profiles: [{ id: "00000000-0000-0000-0000-000000000901", full_name: "Hery RH" }],
    };
    auditPageMocks.createClient.mockResolvedValue({ from: vi.fn((table: string) => tableQuery(tables[table] ?? [])) });

    const { default: AuditPage } = await import("@/app/hr/audit/page");
    render(await AuditPage({}));

    expect(screen.getByRole("heading", { name: "Départ du salarié enregistré" })).toBeTruthy();
    expect(screen.getByText("Hery RH")).toBeTruthy();
    expect(screen.getByText("Rina Salary · Agence Nord")).toBeTruthy();
  });
});

function tableQuery(rows: unknown[]) {
  const result = Promise.resolve({ data: rows, error: null });
  const query: Record<string, unknown> = { then: result.then.bind(result) };
  for (const method of ["select", "order", "limit", "in", "like", "not"]) query[method] = vi.fn(() => query);
  return query;
}

function createAuditClient(rows: unknown[]) {
  const result = Promise.resolve({ data: rows, error: null });
  const query = {
    limit: vi.fn(() => query),
    order: vi.fn(() => query),
    select: vi.fn(() => query),
    then: result.then.bind(result),
  };

  return {
    from: vi.fn(() => query),
    query,
  };
}
