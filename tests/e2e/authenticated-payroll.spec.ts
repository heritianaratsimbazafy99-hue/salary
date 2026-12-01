import { expect, test } from "@playwright/test";

import {
  acceptEmployeeInvitationForE2E,
  appUrl,
  createPayrollE2EFixture,
  createPayrollWorkbook,
  signInAsE2EUser,
} from "./helpers/supabase-fixtures";

test("manager publishes a payroll import and employee/HR can see it", async ({ page }, testInfo) => {
  // Three real Auth sessions, publication, exports and audit also compile cold routes in development.
  test.setTimeout(120_000);
  const fixture = await createPayrollE2EFixture();

  try {
    const workbookPath = await createPayrollWorkbook(testInfo, {
      employeeEmail: fixture.employeeEmail,
      periodEnd: fixture.periodEnd,
      periodStart: fixture.periodStart,
      suffix: fixture.suffix,
    });

    await signInAsE2EUser(page, {
      email: fixture.manager.email,
      expectedPath: /\/manager\/imports$/,
      password: fixture.password,
      targetPath: "/manager/imports",
    });

    await expect(page.getByRole("heading", { name: "Imports de paie" })).toBeVisible();
    await page.getByLabel("Début de période").fill(fixture.periodStart);
    await page.getByLabel("Fin de période").fill(fixture.periodEnd);
    await page.getByLabel("Fichier Excel").setInputFiles(workbookPath);
    await page.getByRole("button", { name: "Importer" }).click();

    await page.waitForURL(/\/manager\/imports\/[0-9a-f-]+$/);
    const importId = page.url().split("/").at(-1);
    expect(importId).toMatch(/^[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { name: "Rapport d'import" })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Classement des colonnes" })).toBeVisible();
    await expect(page.getByText("cafeteria")).toBeVisible();

    await page.getByLabel("Catégorie").selectOption("BENEFIT");
    await page.getByRole("button", { name: "Enregistrer le classement des colonnes" }).click();
    await expect(page.getByRole("button", { name: "Publier" })).toBeVisible({ timeout: 15_000 });

    await page.getByRole("button", { name: "Publier" }).click();
    const publicationReview = page.getByRole("dialog", { name: "Vérifier avant publication" });
    await expect(publicationReview.getByText(fixture.employeeEmail, { exact: true })).toBeVisible();
    await expect(publicationReview.getByRole("button", { name: "Confirmer la publication", exact: true })).toBeDisabled();
    await publicationReview.getByRole("checkbox", { name: "Je confirme les destinataires et la publication de toutes les fiches valides." }).check();
    const publicationResponse = page.waitForResponse((response) =>
      response.url().endsWith(`/api/imports/${importId}/publish`) && response.request().method() === "POST",
    );
    await publicationReview.getByRole("button", { name: "Confirmer la publication", exact: true }).click();
    expect((await publicationResponse).status()).toBe(200);
    await expect(page.getByRole("status").filter({ hasText: "Publication terminée" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole("button", { name: "Publier" })).toHaveCount(0);

    const { data: payrollImport } = await fixture.admin
      .from("payroll_imports")
      .select("status")
      .eq("id", importId)
      .single();
    expect(payrollImport?.status).toBe("PUBLISHED");

    const managerExport = await page.context().request.post(appUrl("/api/exports"), {
      data: { agencyId: fixture.agencyId, exportType: "IMPORT_REPORT" },
    });
    expect(managerExport.status()).toBe(200);
    expect(await managerExport.text()).toContain(importId);

    await acceptEmployeeInvitationForE2E(fixture.admin, {
      agencyId: fixture.agencyId,
      employeeEmail: fixture.employeeEmail,
      fullName: "Rina Salary",
      password: fixture.password,
    });

    await signInAsE2EUser(page, {
      email: fixture.employeeEmail,
      expectedPath: /\/employee\/payslips$/,
      password: fixture.password,
      targetPath: "/employee/payslips",
    });
    await expect(page.getByRole("heading", { name: "Mes fiches de paie" })).toBeVisible();
    await expect(page.getByText("Rina Salary")).toBeVisible();
    await expect(page.getByText("cafeteria")).toBeVisible();
    await expect(page.getByRole("heading", { name: "Historique publié" })).toBeVisible();
    await expect(page.getByRole("link", { name: "Exporter l'historique (tableur)" })).toBeVisible();
    const employeeExport = await page.context().request.get(appUrl("/api/employee/payslips/export"));
    expect(employeeExport.status()).toBe(200);
    expect(await employeeExport.text()).toContain("Rina Salary");

    await signInAsE2EUser(page, {
      email: fixture.hr.email,
      expectedPath: /\/hr\/analytics$/,
      password: fixture.password,
      targetPath: "/hr/analytics",
    });
    await expect(page.getByRole("heading", { name: "Analyses de paie" })).toBeVisible();
    await expect(
      page.getByRole("row", { name: new RegExp(`Codex Audit ${fixture.suffix} Rina Salary`) }),
    ).toBeVisible();
    const hrExport = await page.context().request.post(appUrl("/api/exports"), {
      data: { agencyId: fixture.agencyId, exportType: "PUBLISHED_PAYSLIPS" },
    });
    expect(hrExport.status()).toBe(200);
    expect(await hrExport.text()).toContain("Rina Salary");

    await page.goto(appUrl("/hr/audit"));
    await expect(page.getByRole("heading", { name: "Journal d'audit" })).toBeVisible();
    await expect(page.getByText("Fiches de paie publiées", { exact: true }).first()).toBeVisible();
    const ownAudit = await fixture.admin.from("audit_logs").select("id").eq("action", "PAYROLL_IMPORT_PUBLISHED").eq("resource_id", importId);
    expect(ownAudit.error).toBeNull();
    expect(ownAudit.data?.length).toBeGreaterThan(0);
  } finally {
    await fixture.cleanup();
  }
});
