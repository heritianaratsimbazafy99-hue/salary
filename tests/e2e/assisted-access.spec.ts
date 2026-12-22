import { expect, test } from "@playwright/test";
import { createHash } from "node:crypto";
import ExcelJS from "exceljs";
import fs from "node:fs/promises";
import path from "node:path";
import { agencyRpc, createAgencyEmployeeFixture, seedMinimalEmployee } from "./helpers/agency-employees";
import { appUrl, signInAsE2EUser } from "./helpers/supabase-fixtures";
import { capturedAccessToken, choosePassword, employeeLogin, issueTicket, openActivationLink, localAssistedSql, localPublicAuthConfig, sqlUuid } from "./helpers/assisted-access";

const publicFailure = "Accès impossible. Vérifiez vos informations ou contactez votre agence pour une assistance.";

test("employee password forms support private input and generic unknown-account failures", async ({ page }) => {
  await page.goto("/auth/employee/login");
  await expect(page.getByLabel("Identifiant salarié")).toHaveAttribute("autocomplete", "username");
  await expect(page.getByLabel("Mot de passe", { exact: true })).toHaveAttribute("autocomplete", "current-password");
  await page.getByLabel("Identifiant salarié").fill("MP-0000000000000000");
  await page.getByLabel("Mot de passe", { exact: true }).fill("Phrase personnelle inconnue 2026");
  await page.getByRole("button", { name: "Me connecter", exact: true }).click();
  await expect(page.locator('p[role="alert"]')).toHaveText(publicFailure);
  await expect(page).toHaveURL(/\/auth\/employee\/login$/);
  await page.getByRole("link", { name: "Mot de passe oublié", exact: true }).click();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await expect(page.locator('input[type="email"]')).toHaveCount(0);
});

test("an individual activation link removes its secret and requires only a confirmed password", async ({ page }, testInfo) => {
  await page.goto("/auth/employee/activate");
  await expect(page.getByRole("status").filter({ hasText: /Ouvrez le lien individuel transmis par les RH/ })).toBeVisible();
  await expect(page.getByRole("textbox")).toHaveCount(0);
  await page.goto("/auth/employee/activate#identifier=MP-0000000000000001&ticket=incomplete");
  await expect(page.getByRole("status").filter({ hasText: /Ouvrez le lien individuel transmis par les RH/ })).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  await expect(page.getByLabel("Votre nouveau mot de passe")).toHaveCount(0);
  const ticket = "a".repeat(64);
  const getUrls: string[] = [];
  page.on("request", request => { if (request.method() === "GET") getUrls.push(request.url()); });
  await openActivationLink(page, "MP-0000000000000001", ticket);
  if (testInfo.project.name === "mobile") await page.screenshot({ path: testInfo.outputPath("individual-link-form.png"), fullPage: true });
  await page.getByLabel("Votre nouveau mot de passe").fill("Une phrase personnelle de test");
  await page.getByLabel("Confirmer le mot de passe").fill("Une autre phrase personnelle de test");
  await page.getByRole("button", { name: "Enregistrer mon mot de passe" }).click();
  await expect(page.locator('p[role="alert"]')).toContainText("même mot de passe");
  await expect(page.getByLabel("Votre nouveau mot de passe")).toHaveAttribute("minlength", "15");
  await expect(page.getByLabel("Votre nouveau mot de passe")).toHaveAttribute("autocomplete", "new-password");
  expect(getUrls.every(url => !url.includes(ticket))).toBe(true);
  const width = await page.evaluate(() => ({ viewport: innerWidth, content: document.documentElement.scrollWidth }));
  expect(width.content).toBeLessThanOrEqual(width.viewport);
  await page.reload();
  await expect(page.getByRole("status").filter({ hasText: /Ouvrez le lien individuel transmis par les RH/ })).toBeVisible();
  await expect(page.getByLabel("Votre nouveau mot de passe")).toHaveCount(0);
});

// Every mutation below targets the repository's named local Supabase container.
// This suite is serial with the other destructive E2E suites (one Playwright worker).
test("no-email employee activates privately, reads a published PDF, and recovery rejects the previous session", async ({ page, browser }, testInfo) => {
  test.setTimeout(180_000);
  page.setDefaultTimeout(20_000);
  const fixture = await createAgencyEmployeeFixture();
  const employeeContext = await browser.newContext({ ...testInfo.project.use });
  let profileId = ""; let authId = "";
  const agency = sqlUuid(fixture.agencyId);
  const outboundBefore = await (await page.request.get("http://127.0.0.1:55428/stats")).json() as { requests: number };
  const authMailBefore = await (await page.request.get("http://127.0.0.1:55424/api/v1/messages")).json() as { total: number };
  const initialSettings = localAssistedSql("select json_build_object('enabled',enrollment_enabled,'agencies',agency_ids) from private.assisted_access_settings where singleton;");
  try {
    localAssistedSql(`update private.assisted_access_settings set enrollment_enabled=true,agency_ids=array_append(agency_ids,${agency}) where singleton;`);
    await fixture.managerLogin(page);
    await page.goto("/manager/employees/new");
    const name = `Salarié sans email ${fixture.suffix}`;
    const matricule = `MAN-${fixture.suffix.slice(-6).toUpperCase()}`;
    await page.getByLabel("Matricule", { exact: true }).fill(matricule);
    await page.getByLabel("Nom complet", { exact: true }).fill(name);
    await page.getByLabel("Comment le salarié se connecte").selectOption("ASSISTED_PASSWORD");
    await page.getByLabel("Comment il apprend qu’une fiche est disponible").selectOption("MANUAL");
    await page.getByRole("button", { name: "Créer le salarié", exact: true }).click();
    await expect(page).toHaveURL(/\/manager\/employees\/[0-9a-f-]+$/, { timeout: 20_000 });
    const employeeId = page.url().split("/").at(-1)!;
    await page.goto(`/manager/employees/${employeeId}/access`);
    const phone = `+26132${Date.now().toString().slice(-7)}`;
    const expired = await issueTicket(page, phone);
    const expiredHash = createHash("sha256").update(expired.ticket).digest("hex");
    localAssistedSql(`update private.assisted_access_tickets set expires_at=clock_timestamp()-interval '1 second' where ticket_hash='${expiredHash}';`);
    const employeePage = await employeeContext.newPage();
    await openActivationLink(employeePage, expired.identifier, expired.ticket);
    await employeePage.getByLabel("Votre nouveau mot de passe").fill(fixture.password);
    await employeePage.getByLabel("Confirmer le mot de passe").fill(fixture.password);
    await employeePage.getByRole("button", { name: "Enregistrer mon mot de passe" }).click();
    await expect(employeePage.locator('p[role="alert"]')).toHaveText(publicFailure);
    expect(localAssistedSql(`select (consumed_at is null)::text from private.assisted_access_tickets where ticket_hash='${expiredHash}';`)).toBe("true");
    const activation = await issueTicket(page, phone);
    expect(activation.identifier).toBe(expired.identifier);
    expect(activation.ticket).not.toBe(expired.ticket);
    const otherAgency = await createAgencyEmployeeFixture();
    const foreignContext = await browser.newContext();
    try {
      const foreignPage = await foreignContext.newPage();
      await signInAsE2EUser(foreignPage, { email: otherAgency.manager.email, password: otherAgency.password, targetPath: `/manager/employees/${employeeId}/access`, expectedPath: /\/manager\/employees\/[0-9a-f-]+\/access/ });
      await expect(foreignPage.getByRole("form", { name: "Préparer un lien individuel" })).toHaveCount(0);
      await expect(foreignPage.getByText(activation.identifier, { exact: true })).toHaveCount(0);
      await expect(foreignPage.getByText(phone, { exact: true })).toHaveCount(0);
      await expect(foreignPage.getByRole("button", { name: "Copier le lien", exact: true })).toHaveCount(0);
    } finally { await foreignContext.close().catch(() => {}); await otherAgency.cleanup(); }
    const employee = await fixture.admin.from("employees").select("email,profile_id").eq("id", employeeId).single();
    expect(employee.error).toBeNull(); expect(employee.data!.email).toBeNull();
    profileId = employee.data!.profile_id;
    await employeePage.goto("/employee/payslips");
    await expect(employeePage).toHaveURL(/\/auth\/login/);
    await choosePassword(employeePage, activation.identifier, activation.ticket, fixture.password);
    const profile = await fixture.admin.from("profiles").select("auth_user_id").eq("id", profileId).single();
    expect(profile.error).toBeNull(); authId = profile.data!.auth_user_id;
    await employeeLogin(employeePage, activation.identifier, fixture.password);
    await expect(employeePage.getByRole("heading", { name: "Mes fiches de paie" })).toBeVisible();

    // Publish the real standard import: a known no-email matricule must not cause an invitation.
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("payroll");
    sheet.addRow(["employee_id", "email", "period_start", "period_end", "employee_name", "gross_amount", "deductions_total", "net_amount"]);
    sheet.addRow([matricule, "", fixture.periodStart, fixture.periodEnd, name, 1500000, 250000, 1250000]);
    const workbookPath = testInfo.outputPath("fixtures", "assisted-payroll.xlsx");
    await fs.mkdir(path.dirname(workbookPath), { recursive: true });
    await workbook.xlsx.writeFile(workbookPath);
    await page.addInitScript(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { document.documentElement.dataset.copiedAnnouncement = text; } } });
    });
    await page.goto("/manager/imports");
    await page.getByLabel("Début de période").fill(fixture.periodStart);
    await page.getByLabel("Fin de période").fill(fixture.periodEnd);
    await page.getByLabel("Fichier Excel").setInputFiles(workbookPath);
    await page.getByRole("button", { name: "Importer", exact: true }).click();
    await expect(page).toHaveURL(/\/manager\/imports\/[0-9a-f-]+$/, { timeout: 30_000 });
    const importId = page.url().split("/").at(-1)!;
    await page.getByRole("button", { name: "Publier", exact: true }).click();
    const review = page.getByRole("dialog", { name: "Vérifier avant publication" });
    await review.getByRole("checkbox").check();
    await review.getByRole("button", { name: "Confirmer la publication", exact: true }).click();
    // Publication, then the refreshed report with its per-recipient follow-up (cold compile in dev).
    await expect(page.getByRole("button", { name: "Copier l’annonce", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Copier l’annonce", exact: true }).click();
    const announcement = await page.locator("html").getAttribute("data-copied-announcement");
    expect(announcement).toBe(`Les nouvelles fiches émises par Madajob sont disponibles dans votre espace TrioPay : ${new URL(appUrl("/auth/login")).toString()}. Connectez-vous avec votre accès personnel.`);
    for (const privateValue of [name, matricule, phone, activation.identifier, activation.ticket, "1250000", ".pdf"]) expect(announcement).not.toContain(privateValue);
    expect((await fixture.admin.from("employee_invitations").select("id").eq("agency_id", fixture.agencyId)).data).toEqual([]);
    expect((await fixture.admin.from("notifications").select("id").eq("recipient_profile_id", profileId)).data).toEqual([]);
    expect((await fixture.admin.from("payroll_imports").select("status").eq("id", importId).single()).data?.status).toBe("PUBLISHED");
    await employeePage.reload();
    await expect(employeePage.getByText(name, { exact: true }).first()).toBeVisible();
    const payslip = await fixture.admin.from("payslips").select("id").eq("employee_id", employeeId).single();
    expect(payslip.error).toBeNull();
    const pdfUrl = appUrl(`/api/employee/payslips/${payslip.data!.id}/pdf`);
    const pdf = await employeeContext.request.get(pdfUrl);
    expect(pdf.status()).toBe(200); expect(pdf.headers()["content-type"]).toContain("application/pdf");
    expect((await pdf.body()).subarray(0, 4).toString()).toBe("%PDF");
    const oldStorage = await employeeContext.storageState();
    const oldJwt = capturedAccessToken(oldStorage.cookies);
    const localAuth = localPublicAuthConfig();
    const restUrl = `${localAuth.url}/rest/v1/payslips?select=id&id=eq.${payslip.data!.id}`;
    const restHeaders = { apikey: localAuth.key, Authorization: `Bearer ${oldJwt}` };
    const beforeRecovery = await employeeContext.request.get(restUrl, { headers: restHeaders });
    expect(beforeRecovery.status()).toBe(200);
    expect(await beforeRecovery.json()).toEqual([{ id: payslip.data!.id }]);
    const stale = await browser.newContext({ storageState: oldStorage });
    try {
      await signInAsE2EUser(page, { email: fixture.hr.email, password: fixture.password, targetPath: `/hr/employees/${employeeId}/access`, expectedPath: /\/hr\/employees\/[0-9a-f-]+\/access/ });
      const recovery = await issueTicket(page, phone, true);
      expect(recovery.identifier).toBe(activation.identifier);
      expect((await stale.request.get(pdfUrl)).status()).not.toBe(200);
      const duringRecoveryRest = await stale.request.get(restUrl, { headers: restHeaders });
      if (duringRecoveryRest.status() === 200) expect(await duringRecoveryRest.json()).toEqual([]);
      else expect([401, 403]).toContain(duringRecoveryRest.status());
      await employeeContext.clearCookies();
      await employeePage.goto("/auth/employee/login");
      await employeePage.getByLabel("Identifiant salarié").fill(activation.identifier);
      await employeePage.getByLabel("Mot de passe", { exact: true }).fill(fixture.password);
      await employeePage.getByRole("button", { name: "Me connecter", exact: true }).click();
      await expect(employeePage.locator('p[role="alert"]')).toHaveText(publicFailure);
      const newPassword = `Phrase locale recuperation ${fixture.suffix}`;
      await choosePassword(employeePage, recovery.identifier, recovery.ticket, newPassword);
      await employeePage.goto("/auth/employee/login");
      await employeePage.getByLabel("Identifiant salarié").fill(activation.identifier);
      await employeePage.getByLabel("Mot de passe", { exact: true }).fill(fixture.password);
      await employeePage.getByRole("button", { name: "Me connecter", exact: true }).click();
      await expect(employeePage.locator('p[role="alert"]')).toHaveText(publicFailure);
      await employeeLogin(employeePage, recovery.identifier, newPassword);
      expect((await employeeContext.request.get(pdfUrl)).status()).toBe(200);
      await openActivationLink(employeePage, activation.identifier, activation.ticket);
      await employeePage.getByLabel("Votre nouveau mot de passe").fill(fixture.password);
      await employeePage.getByLabel("Confirmer le mot de passe").fill(fixture.password);
      await employeePage.getByRole("button", { name: "Enregistrer mon mot de passe" }).click();
      await expect(employeePage.locator('p[role="alert"]')).toHaveText(publicFailure);
      expect((await stale.request.get(pdfUrl)).status()).not.toBe(200);
      const rejectedRest = await stale.request.get(restUrl, { headers: restHeaders });
      if (rejectedRest.status() === 200) expect(await rejectedRest.json()).toEqual([]);
      else expect([401, 403]).toContain(rejectedRest.status());
      expect((await fixture.admin.from("employees").select("profile_id").eq("id", employeeId).single()).data?.profile_id).toBe(profileId);
      expect((await fixture.admin.from("profiles").select("auth_user_id").eq("id", profileId).single()).data?.auth_user_id).toBe(authId);
      const recent = await browser.newContext({ storageState: await employeeContext.storageState() });
      try {
        expect((await recent.request.get(pdfUrl)).status()).toBe(200);
        const newPhone = `+26133${phone.slice(-7)}`;
        const phoneChange = await issueTicket(page, newPhone, "PHONE_CHANGE");
        expect(phoneChange.identifier).toBe(activation.identifier);
        expect((await recent.request.get(pdfUrl)).status()).not.toBe(200);
        await employeeContext.clearCookies();
        const changedPassword = `Phrase nouveau numero ${fixture.suffix}`;
        await choosePassword(employeePage, phoneChange.identifier, phoneChange.ticket, changedPassword);
        await employeeLogin(employeePage, phoneChange.identifier, changedPassword);
        expect((await employeeContext.request.get(pdfUrl)).status()).toBe(200);
        expect((await recent.request.get(pdfUrl)).status()).not.toBe(200);
        const nativeUser = await fixture.admin.auth.admin.getUserById(authId);
        expect(nativeUser.data.user?.id).toBe(authId);
        expect(nativeUser.data.user?.phone?.replace(/^\+/, "")).toBe(newPhone.slice(1));
        expect(nativeUser.data.user?.email ?? "").toBe("");
      } finally { await recent.close().catch(() => {}); }
    } finally { await stale.close().catch(() => {}); }
    expect((await (await page.request.get("http://127.0.0.1:55428/stats")).json() as { requests: number }).requests).toBe(outboundBefore.requests);
    expect((await (await page.request.get("http://127.0.0.1:55424/api/v1/messages")).json() as { total: number }).total).toBe(authMailBefore.total);
  } finally {
    await employeeContext.close().catch(() => {});
    if (!profileId) {
      const remaining = await fixture.admin.from("employees").select("profile_id").eq("agency_id", fixture.agencyId).not("profile_id", "is", null).maybeSingle();
      profileId = remaining.data?.profile_id ?? "";
    }
    if (profileId) {
      authId ||= localAssistedSql(`select auth_user_id from private.assisted_access_accounts where profile_id=${sqlUuid(profileId)};`);
    }
    if (profileId) localAssistedSql(`delete from private.assisted_access_recovery_requests where agency_id=${agency}; delete from private.assisted_access_accounts where profile_id=${sqlUuid(profileId)};`);
    const settings = JSON.parse(initialSettings) as { enabled: boolean; agencies: string[] };
    localAssistedSql(`update private.assisted_access_settings set enrollment_enabled=${settings.enabled},agency_ids=ARRAY[${settings.agencies.map(sqlUuid).join(",")}]::uuid[] where singleton;`);
    await fixture.cleanup();
    if (profileId) expect((await fixture.admin.from("profiles").delete().eq("id", profileId)).error).toBeNull();
    if (authId && (await fixture.admin.auth.admin.getUserById(authId)).data.user) expect((await fixture.admin.auth.admin.deleteUser(authId)).error).toBeNull();
  }
});

test("native Airtel mixed payroll publishes both fiches and sends only the legacy email invitation", async ({ page }) => {
  test.setTimeout(120_000);
  const fixture = await createAgencyEmployeeFixture();
  const agency = sqlUuid(fixture.agencyId);
  const initialSettings = localAssistedSql("select json_build_object('enabled',enrollment_enabled,'agencies',agency_ids) from private.assisted_access_settings where singleton;");
  try {
    localAssistedSql(`update private.assisted_access_settings set enrollment_enabled=true,agency_ids=array_append(agency_ids,${agency}) where singleton;`);
    const emailMatricule = `EMAIL-${fixture.suffix.slice(-6).toUpperCase()}`;
    const manualMatricule = `MANUAL-${fixture.suffix.slice(-6).toUpperCase()}`;
    await seedMinimalEmployee(fixture, emailMatricule, "Legacy email recipient", fixture.employeeEmail);
    const manualId = await agencyRpc<string>(fixture, "agency_create_employee", {
      p_actor_id: fixture.manager.id, p_agency_id: fixture.agencyId, p_matricule: manualMatricule,
      p_full_name: "Manual recipient", p_email: null, p_requested_access_mode: "ASSISTED_PASSWORD", p_notification_mode: "MANUAL",
    });
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet("Recap global");
    sheet.addRow(["SYNTHETIC AIRTel PAYROLL"]);
    sheet.addRow([]); sheet.addRow([]);
    sheet.addRow(["NAME", "MATRICULE", "SALAIRE DE BASE", "SALAIRE BRUT", "SALAIRE NET", "CNAPS 1%", "OSTIE 1%", "IRSA", "DEDUCTION AVANCE", "BONUS", "JOURS TRAVAILLES"]);
    sheet.addRow(["Legacy email recipient", emailMatricule, 1000000, 1200000, 1121000, 12000, 12000, 30000, 25000, 200000, 22]);
    sheet.addRow(["Manual recipient", manualMatricule, 1000000, 1200000, 1121000, 12000, 12000, 30000, 25000, 200000, 22]);
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());
    const outboundBefore = await (await page.request.get("http://127.0.0.1:55428/stats")).json() as { requests: number; accepted: number };
    await signInAsE2EUser(page, { email: fixture.manager.email, password: fixture.password, targetPath: "/manager/imports", expectedPath: /\/manager\/imports$/ });
    await page.getByLabel("Début de période").fill(fixture.periodStart);
    await page.getByLabel("Fin de période").fill(fixture.periodEnd);
    await page.getByLabel("Fichier Excel").setInputFiles({ name: "synthetic-airtel-mixed.xlsx", mimeType: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", buffer });
    await page.getByRole("button", { name: "Importer", exact: true }).click();
    await expect(page).toHaveURL(/\/manager\/imports\/[0-9a-f-]+$/, { timeout: 30_000 });
    const importId = page.url().split("/").at(-1)!;
    await expect(page.getByLabel("100 % des lignes sont valides.")).toBeVisible();
    const imported = await fixture.admin.from("payroll_import_rows").select("employee_id,employee_email").eq("import_id", importId).order("employee_id");
    expect(imported.error).toBeNull();
    expect(imported.data).toEqual([{ employee_id: emailMatricule, employee_email: fixture.employeeEmail }, { employee_id: manualMatricule, employee_email: null }]);
    await page.getByRole("button", { name: "Publier", exact: true }).click();
    const review = page.getByRole("dialog", { name: "Vérifier avant publication" });
    await expect(review.getByText(fixture.employeeEmail, { exact: true })).toBeVisible();
    await expect(review.getByText("À informer manuellement", { exact: true })).toBeVisible();
    await review.getByRole("checkbox").check();
    const publication = page.waitForResponse(response => response.url().endsWith(`/api/imports/${importId}/publish`) && response.request().method() === "POST");
    await review.getByRole("button", { name: "Confirmer la publication", exact: true }).click();
    expect((await publication).status()).toBe(200);
    await expect(page.getByRole("button", { name: "Copier l’annonce", exact: true })).toBeVisible();
    const payslips = await fixture.admin.from("payslips").select("id,employee_id").eq("agency_id", fixture.agencyId);
    expect(payslips.error).toBeNull(); expect(payslips.data).toHaveLength(2);
    expect(payslips.data?.some(row => row.employee_id === manualId)).toBe(true);
    const invitations = await fixture.admin.from("employee_invitations").select("email").eq("agency_id", fixture.agencyId);
    expect(invitations.error).toBeNull(); expect(invitations.data).toEqual([{ email: fixture.employeeEmail }]);
    const manual = await fixture.admin.from("employees").select("profile_id,email").eq("id", manualId).single();
    expect(manual.data).toEqual({ profile_id: null, email: null });
    const outboundAfter = await (await page.request.get("http://127.0.0.1:55428/stats")).json() as { accepted: number };
    expect(outboundAfter.accepted - outboundBefore.accepted).toBe(1);
    const messages = await (await page.request.get(`http://127.0.0.1:55428/messages?to=${encodeURIComponent(fixture.employeeEmail)}`)).json() as { html: string }[];
    expect(messages).toHaveLength(1); expect(messages[0].html).toContain("/auth/invitation");
  } finally {
    const settings = JSON.parse(initialSettings) as { enabled: boolean; agencies: string[] };
    localAssistedSql(`update private.assisted_access_settings set enrollment_enabled=${settings.enabled},agency_ids=ARRAY[${settings.agencies.map(sqlUuid).join(",")}]::uuid[] where singleton;`);
    await fixture.cleanup();
  }
});
