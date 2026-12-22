import { expect, test } from "@playwright/test";
import ExcelJS from "exceljs";

import { localAssistedSql, sqlUuid } from "./helpers/assisted-access";
import { appUrl, createPayrollE2EFixture, signInAsE2EUser } from "./helpers/supabase-fixtures";

// Only seed local data through SQL. Both exports must pass through the actual
// authenticated route and PostgREST with its normal 1,000-row response limit.
function seedPublishedPayslips(agencyId: string, managerId: string) {
  const agency = sqlUuid(agencyId);
  const manager = sqlUuid(managerId);
  localAssistedSql(`
    begin;
    insert into public.employees (agency_id, employee_id, email, full_name)
    select ${agency}, 'VOL-' || lpad(n::text, 4, '0'), 'vol-' || n || '@volume.test', 'Même nom'
    from generate_series(1, 5000) as n;

    insert into public.payroll_imports (agency_id, period_start, period_end, uploaded_by, source_filename, status)
    values (${agency}, '2026-06-01', '2026-06-30', ${manager}, 'june.xlsx', 'PUBLISHED'),
           (${agency}, '2026-07-01', '2026-07-31', ${manager}, 'july.xlsx', 'PUBLISHED');

    insert into public.payslips (agency_id, employee_id, period_start, period_end, published_by)
    select e.agency_id, e.id, i.period_start, i.period_end, i.uploaded_by
    from public.employees e join public.payroll_imports i on i.agency_id = e.agency_id
    where e.agency_id = ${agency} and (i.period_start = '2026-06-01' or e.employee_id = 'VOL-0001');

    insert into public.payslip_versions (payslip_id, import_id, agency_id, version_number, snapshot_data, published_by)
    select p.id, i.id, p.agency_id, 1, '{}', p.published_by
    from public.payslips p join public.payroll_imports i using (agency_id, period_start, period_end)
    where p.agency_id = ${agency};

    update public.payslips p set current_version_id = v.id
    from public.payslip_versions v where p.agency_id = ${agency} and v.payslip_id = p.id;
    commit;
  `);
}

test("HR tracking exports all 5,000 recipients exactly once and refuses a partial file at 5,001", async ({ page }) => {
  test.setTimeout(120_000);
  const fixture = await createPayrollE2EFixture();
  const { agencyId, manager, hr, password } = fixture;
  try {
    seedPublishedPayslips(agencyId, manager.id);
    await signInAsE2EUser(page, {
      email: hr.email,
      password,
      targetPath: `/hr/payroll-tracking?mois=2026-06&agence=${agencyId}&page=100`,
      expectedPath: /\/hr\/payroll-tracking\?/,
    });
    await expect(page.getByRole("table", { name: "Suivi des destinataires" })).toContainText("VOL-5000");

    const scope = { agencyId, exportType: "PUBLICATION_TRACKING", periodStart: "2026-06-01", periodEnd: "2026-06-30" };
    const url = appUrl("/api/exports");
    const expected = Array.from({ length: 5000 }, (_, i) => `VOL-${String(i + 1).padStart(4, "0")}`);
    const csv = await page.request.post(url, { data: { ...scope, format: "csv" } });
    expect(csv.status()).toBe(200);
    const lines = (await csv.text()).trim().split(/\r?\n/);
    const column = lines[0].split(",").indexOf("Matricule");
    expect(column).toBeGreaterThanOrEqual(0);
    expect(lines.slice(1).map((line) => line.split(",")[column])).toEqual(expected);

    const xlsx = await page.request.post(url, { data: { ...scope, format: "xlsx" } });
    expect(xlsx.status()).toBe(200);
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(await xlsx.body() as unknown as Parameters<typeof workbook.xlsx.load>[0]);
    const sheet = workbook.getWorksheet("Suivi des fiches")!;
    expect(sheet.getCell(1, column + 1).value).toBe("Matricule");
    expect(sheet.getColumn(column + 1).values.slice(2)).toEqual(expected);

    // July adds one more current payslip to the agency's June total.
    const overflow = await page.request.post(url, { data: { ...scope, periodEnd: "2026-07-31", format: "csv" } });
    expect(overflow.status()).toBe(422);
    expect((await overflow.json()).error.message).toContain("5 000");
  } finally {
    await fixture.cleanup();
  }
});
