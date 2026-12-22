import { describe, expect, it } from "vitest";
import { AgencyCreateSchema } from "@/lib/employees/agency-schemas";
import { EmployeeImportIdentitySchema } from "@/lib/employees/import-schema";
import { buildEmployeeImportTemplate, parseEmployeeImport } from "@/lib/employees/import-parser";
import { parsePayrollRowsFromObjects } from "@/lib/payroll/parser";
import { validateEmployeeIdentities } from "@/lib/payroll/import-service";
import { buildManualPayrollAnnouncement } from "@/components/imports/ManualPayrollAnnouncement";

const raw = (id: string, email: string | null = null) => ({ employee_id: id, email, employee_name: `Personne ${id}`, period_start: "2026-11-01", period_end: "2026-11-30", gross_amount: 100, deductions_total: 10, net_amount: 90 });
const dossier = (id: string) => ({ employee_id: id, email: null, is_active: true, requested_access_mode: "ASSISTED_PASSWORD", notification_mode: "MANUAL" });

describe("assisted employee import and payroll", () => {
  it("requires an explicit assisted/manual dossier before omitting email", () => {
    const identity = { matricule: "001", fullName: "Personne", email: "" };
    expect(AgencyCreateSchema.safeParse(identity).success).toBe(false);
    expect(AgencyCreateSchema.safeParse({ ...identity, requestedAccessMode: "ASSISTED_PASSWORD" }).success).toBe(false);
    expect(AgencyCreateSchema.parse({ ...identity, requestedAccessMode: "ASSISTED_PASSWORD", notificationMode: "MANUAL" }).email).toBeNull();
    expect(EmployeeImportIdentitySchema.safeParse({ matricule: "001", nom_complet: "Personne", email: null }).success).toBe(false);
  });
  it("round-trips version 2 while retaining the historical three-column template", async () => {
    const read = async (version: 1 | 2) => parseEmployeeImport(new File([new Uint8Array(buildEmployeeImportTemplate(version))], "employees.xlsx"));
    expect(await read(1)).toHaveLength(1);
    expect((await read(2))[1]).toMatchObject({ email: null, requested_access_mode: "ASSISTED_PASSWORD", notification_mode: "MANUAL", issues: [] });
  });
  it("does not treat two absent emails as a duplicate identity", () => {
    const rows = parsePayrollRowsFromObjects([raw("001"), raw("002")]).validRows;
    const result = validateEmployeeIdentities(rows, [dossier("001"), dossier("002")]);
    expect(result.validRows).toHaveLength(2);
    expect(result.invalidRows).toHaveLength(0);
  });
  it("rejects unknown or email-mode employees without email", () => {
    const rows = parsePayrollRowsFromObjects([raw("001"), raw("002")]).validRows;
    expect(validateEmployeeIdentities(rows, [{ ...dossier("001"), requested_access_mode: "EMAIL_LINK" }]).invalidRows).toHaveLength(2);
  });
  it("keeps provided contradictory email as a conflict", () => {
    const rows = parsePayrollRowsFromObjects([raw("001", "other@example.test")]).validRows;
    expect(validateEmployeeIdentities(rows, [{ ...dossier("001"), email: "actual@example.test" }]).invalidRows).toHaveLength(1);
  });
  it("copies only a generic portal announcement", () => {
    for (const entity of [undefined, null]) {
      expect(buildManualPayrollAnnouncement("https://salary.example.test", entity)).toBe("Les nouvelles fiches sont disponibles dans votre espace TrioPay : https://salary.example.test/auth/login. Connectez-vous avec votre accès personnel.");
    }
  });
  it.each([["madajob", "Madajob"], ["smilebox", "Smilebox"]] as const)("names %s in the announcement when the agency is known", (entity, name) => {
    expect(buildManualPayrollAnnouncement("https://salary.example.test/manager", entity)).toBe(`Les nouvelles fiches émises par ${name} sont disponibles dans votre espace TrioPay : https://salary.example.test/auth/login. Connectez-vous avec votre accès personnel.`);
  });
});
