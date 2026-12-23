import { expect, test, type Page } from "@playwright/test";
import { PDFDocument } from "pdf-lib";
import * as XLSX from "xlsx";
import { createAgencyEmployeeFixture, employeeRow, seedMinimalEmployee } from "./helpers/agency-employees";
import { appUrl, signInAsE2EUser } from "./helpers/supabase-fixtures";

const former = { id: "STAGE-006", name: "Ancien stagiaire E2E", net: 42_000 };
const period = { periodStart: "2026-12-01", periodEnd: "2026-12-31" };

function decemberWorkbook(active: { id: string; name: string }[]) {
  // Rows 33–37 use the confirmed current ID. Row 38 has only its original ID.
  const sheet = XLSX.utils.aoa_to_sheet([
    ["SYNTHETIC PAYROLL"], [], [],
    ["ID", "Matricule actuel", "HRMS OFFICAL NAME", "ACTUAL BASIC SALARY", "TOTAL OF GROSS SALARY",
      "NET PAY", "NP2", "CNAPS Employee 1%", "OSTIE Employee 1%", "Individual Income Tax IRSA", "CASH ADVANCE", "13th month"],
    ...Array.from({ length: 28 }, () => []),
    ...active.map(({ id, name }, index) => [
      `STAGE-00${index + 1}`, id, name, 1_000_000, 1_042_000, 1_000_000, 1_042_000, 0, 0, 0, 0, 42_000,
    ]),
    [former.id, "", former.name, 0, former.net, 0, former.net, 0, 0, 0, 0, former.net],
  ]);
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, sheet, "DECEMBER 2026");
  return XLSX.write(workbook, { type: "buffer", bookType: "biff8" }) as Buffer;
}

async function upload(page: Page, buffer: Buffer) {
  await page.goto(appUrl("/manager/imports"));
  await page.getByLabel("Début de période").fill(period.periodStart);
  await page.getByLabel("Fin de période").fill(period.periodEnd);
  await page.getByLabel("Fichier Excel").setInputFiles({
    name: "synthetic-huawei-december.xls", mimeType: "application/vnd.ms-excel", buffer,
  });
  await page.getByRole("button", { name: "Importer", exact: true }).click();
  await page.waitForURL(/\/manager\/imports\/[0-9a-f-]+$/);
  return page.url().split("/").at(-1)!;
}

test("Huawei December: five current IDs and one archived intern receive six payslips only after HR approval", async ({ page, browser }) => {
  test.setTimeout(180_000);
  const fixture = await createAgencyEmployeeFixture();
  const { admin, agencyId } = fixture;
  const active = Array.from({ length: 5 }, (_, index) => ({
    id: `00${index + 1}`, name: `Salarié E2E ${index + 1}`, email: `current-${index}-${fixture.suffix}@example.com`,
  }));
  const emails = active.map(person => person.email);
  const archive = { is_active: false, profile_id: null, email: null, requested_access_mode: "NONE", notification_mode: "MANUAL" };
  let hr: Page | undefined;
  try {
    for (const person of active) await seedMinimalEmployee(fixture, person.id, person.name, person.email);
    await fixture.managerLogin(page);
    const workbook = decemberWorkbook(active);
    const firstId = await upload(page, workbook);
    const errors = await admin.from("payroll_import_errors").select("row_number,error_code").eq("import_id", firstId);
    expect(errors.error).toBeNull();
    expect(errors.data).toEqual([{ row_number: 38, error_code: "UNKNOWN_EMPLOYEE_ID" }]);
    await expect(page.getByLabel("Contrôle qualité").getByText("38", { exact: true })).toBeVisible();

    await page.getByRole("link", { name: /ajouter un ancien collaborateur/i }).click();
    await page.getByLabel("Matricule", { exact: true }).fill(former.id);
    await page.getByLabel("Nom complet", { exact: true }).fill(former.name);
    await page.getByLabel("Date de départ", { exact: true }).fill("2026-11-30");
    await page.getByLabel("Motif du départ").selectOption("CONTRACT_END");
    await page.getByRole("checkbox", { name: /Je confirme que/ }).check();
    await page.getByRole("button", { name: "Créer le dossier hors effectif" }).click();
    await expect(page).toHaveURL(/\/manager\/employees\/[0-9a-f-]+\?former=1$/);
    await expect(page.getByRole("status").filter({ hasText: "Dossier hors effectif créé" })).toBeVisible();
    await expect(page.getByText(/Retour dans l’effectif|Gérer l’accès accompagné|Email de connexion/)).toHaveCount(0);
    const dossier = await employeeRow(fixture, former.id);
    expect(dossier).toMatchObject(archive);
    const earlyInvitations = await admin.from("employee_invitations").select("id").eq("agency_id", agencyId);
    expect(earlyInvitations.error).toBeNull();
    expect(earlyInvitations.data).toEqual([]);
    await page.goto(appUrl("/manager/employees"));
    const archivedLink = page.locator(`a[href="/manager/employees/${dossier.id}"]`);
    await expect(page.getByText(active[0].name, { exact: true })).toBeVisible();
    await expect(archivedLink).toHaveCount(0);
    await page.getByLabel("Effectif", { exact: true }).selectOption("DEPARTED");
    await page.getByRole("button", { name: "Rechercher", exact: true }).click();
    await expect(archivedLink).toContainText(former.name);
    await expect(page.getByRole("checkbox", { name: /Inviter/ })).toHaveCount(0);

    const importId = await upload(page, workbook);
    await expect(page.getByLabel("100 % des lignes sont valides.")).toBeVisible();
    const preview = page.getByRole("table", { name: "Aperçu des fiches de paie importées" });
    await expect(preview).toContainText(former.name);
    const imported = await admin.from("payroll_import_rows").select("employee_id,employee_email").eq("import_id", importId);
    expect(imported.error).toBeNull();
    expect(imported.data).toHaveLength(6);
    expect(imported.data).toEqual(expect.arrayContaining([
      ...active.map(person => ({ employee_id: person.id, employee_email: person.email })),
      { employee_id: former.id, employee_email: null },
    ]));

    const publish = page.getByRole("button", { name: "Publier", exact: true });
    const review = page.getByRole("dialog", { name: "Vérifier avant publication" });
    await publish.click();
    await expect(review.getByRole("button", { name: "En attente de la validation RH" })).toBeDisabled();
    const current = await admin.rpc("review_payroll_import", { p_import_id: importId });
    expect(current.error).toBeNull();
    const endpoint = appUrl(`/api/imports/${importId}/publish`);
    const blocked = await page.request.post(endpoint, { data: { confirmed: true, fingerprint: current.data.fingerprint } });
    expect(blocked.status()).toBe(409);
    expect((await blocked.json()).error.details.reason).toBe("DEPARTURE_APPROVAL_REQUIRED");
    const before = await admin.from("payslips").select("id").eq("agency_id", agencyId);
    expect(before.error).toBeNull();
    expect(before.data).toEqual([]);

    hr = await browser.newPage();
    await signInAsE2EUser(hr, {
      email: fixture.hr.email, password: fixture.password,
      targetPath: `/hr/payroll-departure-review/${importId}`, expectedPath: /\/hr\/payroll-departure-review\//,
    });
    await expect(hr.getByRole("heading", { name: `${former.name} · ${former.id}` })).toBeVisible();
    await hr.getByRole("checkbox", { name: /J’ai vérifié les dates de départ et les montants/ }).check();
    await hr.getByRole("button", { name: "Valider ces lignes" }).click();
    await expect(hr.getByRole("status").filter({ hasText: /Validation enregistrée|Déjà validée par Codex HR/ })).toBeVisible();

    await page.reload();
    await publish.click();
    await expect(review.getByText(/Validation RH accordée par Codex HR/)).toBeVisible();
    await review.getByRole("checkbox").check();
    const published = page.waitForResponse(response => response.url() === endpoint && response.request().method() === "POST");
    await review.getByRole("button", { name: "Confirmer la publication", exact: true }).click();
    expect((await published).status()).toBe(200);

    const slips = await admin.from("payslips").select("id,employee_id,current_version_id").eq("agency_id", agencyId);
    expect(slips.error).toBeNull();
    expect(slips.data).toHaveLength(6);
    const formerSlip = slips.data!.find(slip => slip.employee_id === dossier.id);
    expect(formerSlip).toBeDefined();
    const version = await admin.from("payslip_versions").select("snapshot_data,pay_items")
      .eq("import_id", importId).eq("id", formerSlip!.current_version_id).single();
    expect(version.error).toBeNull();
    expect(version.data!.snapshot_data).toMatchObject({ employeeId: former.id, employeeName: former.name, netAmount: former.net });
    expect(version.data!.pay_items).toContainEqual(expect.objectContaining({ label: "13th month", amount: former.net }));

    expect(await employeeRow(fixture, former.id)).toMatchObject({ ...archive, id: dossier.id });
    const lifecycle = await admin.from("employee_employment_lifecycle").select("state,departed_on").eq("employee_id", dossier.id).single();
    expect(lifecycle.data).toEqual({ state: "DEPARTED", departed_on: "2026-11-30" });
    const jobs = await admin.from("agency_invitation_jobs").select("id").eq("employee_id", dossier.id);
    expect(jobs.error).toBeNull();
    expect(jobs.data).toEqual([]);
    const invitations = await admin.from("employee_invitations").select("email").eq("agency_id", agencyId);
    expect(invitations.error).toBeNull();
    expect(invitations.data!.map(row => row.email).sort()).toEqual([...emails].sort());
    const notifications = await admin.from("notifications").select("resource_id,recipient_email").eq("payroll_import_id", importId);
    expect(notifications.error).toBeNull();
    expect(notifications.data!.map(row => row.resource_id)).not.toContain(formerSlip!.id);
    expect(notifications.data!.map(row => row.recipient_email).sort()).toEqual([...emails].sort());

    const pdf = await hr.request.post(appUrl("/api/exports"), {
      data: { ...period, agencyId, exportType: "PUBLISHED_PAYSLIPS", format: "pdf" },
    });
    expect(pdf.status()).toBe(200);
    expect((await PDFDocument.load(await pdf.body())).getPageCount()).toBeGreaterThanOrEqual(6);
  } finally {
    await hr?.close().catch(() => {});
    const invitationCleanup = await admin.from("agency_invitation_jobs").delete().eq("actor_id", fixture.manager.id);
    const cleanup = await admin.from("notifications").delete().in("recipient_email", emails);
    await fixture.cleanup();
    expect(invitationCleanup.error).toBeNull();
    expect(cleanup.error).toBeNull();
  }
});
