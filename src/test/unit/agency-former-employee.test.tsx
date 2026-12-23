import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createFormerEmployeeAction } from "@/app/manager/employees/actions";
import AgencyEmployeePage from "@/app/manager/employees/[employeeId]/page";
import FormerAgencyEmployeePage from "@/app/manager/employees/former/page";
import { EmployeeList } from "@/components/agency-employees/EmployeeList";
import type { AgencyEmployee } from "@/lib/employees/agency-management";

const mocks = vi.hoisted(() => ({ create: vi.fn(), redirect: vi.fn(), employee: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: mocks.redirect, notFound: vi.fn() }));
vi.mock("@/components/shell/AppShell", () => ({ AppShell: ({ children }: { children: ReactNode }) => children }));
vi.mock("@/components/agency-employees/PageAccess", () => ({ getAgencyPageActor: async () => ({ role: "agency_manager" }) }));
vi.mock("@/lib/employees/agency-management", () => ({
  createFormerAgencyEmployee: mocks.create,
  getAgencyEmployee: mocks.employee,
  getAgencyEmployeeOptions: async () => ({ sites: [], departments: [], teams: [], managers: [] }),
  listAgencyChangeRequests: async () => [],
  listAgencyEmployeeHistory: async () => [],
}));

const archive = {
  id: "00000000-0000-4000-8000-000000000003",
  full_name: "Ancien stagiaire", matricule: "00STG", state: "DEPARTED",
  requested_access_mode: "NONE", notification_mode: "MANUAL", has_access: false, is_active: false,
  email: null, departed_on: "2025-01-02", departure_reason: "CONTRACT_END",
  revision: 1, operational_revision: 1, lifecycle_revision: 1,
} as AgencyEmployee;

describe("former employee archive", () => {
  afterEach(() => { cleanup(); vi.resetAllMocks(); });

  it("asks for the historical identity and departure, without any account or email fields", async () => {
    render(await FormerAgencyEmployeePage());
    for (const field of ["Matricule", "Nom complet", "Date de départ", /Motif du départ/, /Je confirme que/]) {
      expect(screen.getByLabelText(field).hasAttribute("required")).toBe(true);
    }
    expect(screen.queryByLabelText(/email|accès/i)).toBeNull();
    expect(screen.getByText(/Matricule actuel/)).toBeTruthy();
  });

  it("requires explicit confirmation and sends only historical fields to the service", async () => {
    const form = new FormData();
    const fields = { matricule: archive.matricule, fullName: archive.full_name, departedOn: "2025-01-02", reason: "CONTRACT_END" };
    for (const [field, value] of Object.entries(fields)) form.set(field, value);
    form.set("agencyId", "foreign");
    form.set("email", "ignored@example.test");
    expect((await createFormerEmployeeAction(form)).error).toMatch(/Confirmez/);
    expect(mocks.create).not.toHaveBeenCalled();
    form.set("confirm", "yes");
    mocks.create.mockResolvedValue(archive.id);
    await createFormerEmployeeAction(form);
    expect(mocks.create).toHaveBeenCalledWith(fields);
    expect(mocks.redirect).toHaveBeenCalledWith(`/manager/employees/${archive.id}?former=1`);
  });

  it("shows a manual archive without invitations and provides the next import step", async () => {
    const list = render(<EmployeeList employees={[archive]} />);
    expect(screen.getByText(/Hors effectif/)).toBeTruthy();
    expect(screen.queryByRole("checkbox")).toBeNull();
    list.unmount();
    mocks.employee.mockResolvedValue(archive);
    render(await AgencyEmployeePage({ params: Promise.resolve({ employeeId: archive.id }), searchParams: Promise.resolve({ former: "1" }) }));
    expect(screen.getByRole("status").textContent).toContain("Dossier hors effectif créé.");
    expect(screen.getByRole("link", { name: "Importer une paie" }).getAttribute("href")).toBe("/manager/imports");
    expect(screen.queryByText(/Invitation à activer|envoyer l’invitation|Email de connexion|Retour dans l’effectif|Gérer l’accès accompagné/)).toBeNull();
  });
});
