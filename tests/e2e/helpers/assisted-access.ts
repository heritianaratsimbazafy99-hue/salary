import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { expect, type Page } from "@playwright/test";

export function localAssistedSql(sql: string) {
  return execFileSync("docker", ["exec", "-i", "supabase_db_salary-platform", "psql", "-U", "postgres", "-d", "postgres", "-v", "ON_ERROR_STOP=1", "-At"], { input: sql, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] }).trim();
}
export function sqlUuid(id: string) {
  if (!/^[0-9a-f-]{36}$/.test(id)) throw new Error("Invalid local fixture UUID");
  return `'${id}'::uuid`;
}
export async function issueTicket(page: Page, phone: string, recovery: boolean | "PHONE_CHANGE" = false) {
  const form = page.getByRole("form", { name: "Préparer un lien individuel" });
  if (recovery) await form.getByLabel("Opération", { exact: true }).selectOption(recovery === "PHONE_CHANGE" ? "PHONE_CHANGE" : "RECOVERY");
  await form.getByLabel("Numéro personnel vérifié").fill(phone);
  await form.getByLabel("Motif de l’opération").fill("Identité et possession vérifiées en présence pour la recette locale");
  for (const checkbox of await form.getByRole("checkbox").all()) await checkbox.check();
  await page.evaluate(() => {
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text: string) => { document.documentElement.dataset.copiedAssistedAccess = text; } } });
  });
  const previousCopy = await page.locator("html").getAttribute("data-copied-assisted-access") ?? "";
  const previousLink = previousCopy.match(/https?:\/\/\S+/)?.[0];
  await form.getByRole("button", { name: "Préparer le lien individuel" }).click();
  const copyLink = page.getByRole("button", { name: "Copier le lien", exact: true });
  await expect(copyLink).toBeVisible();
  let link = "";
  await expect.poll(async () => {
    await copyLink.click();
    link = await page.locator("html").getAttribute("data-copied-assisted-access") ?? "";
    return link.startsWith("http") && link !== previousLink;
  }).toBe(true);
  const url = new URL(link);
  expect(url.pathname).toBe("/auth/employee/activate");
  expect(url.search).toBe("");
  const fragment = new URLSearchParams(url.hash.slice(1));
  const identifier = fragment.get("identifier") ?? "";
  const ticket = fragment.get("ticket") ?? "";
  expect(identifier).toMatch(/^MP-[A-F0-9]{16}$/);
  expect(ticket).toMatch(/^[a-f0-9]{64}$/);
  await page.getByRole("button", { name: "Copier le message WhatsApp", exact: true }).click();
  const message = await page.locator("html").getAttribute("data-copied-assisted-access") ?? "";
  expect(message).toContain(link);
  expect(message).not.toContain(phone);
  expect(message).not.toContain("1250000");
  expect(page.url()).not.toContain(ticket);
  await expect(page.getByRole("link", { name: /WhatsApp/i })).toHaveCount(0);
  return { identifier, ticket, link, message };
}
export async function openActivationLink(page: Page, identifier: string, ticket: string) {
  const fragment = new URLSearchParams({ identifier, ticket }).toString();
  const response = await page.goto(`/auth/employee/activate#${fragment}`);
  if (response) {
    expect(response.headers()["referrer-policy"]).toBe("no-referrer");
    expect(response.headers()["cache-control"]).toContain("no-store");
    expect(response.headers()["x-robots-tag"]).toContain("noindex");
  }
  await expect(page.getByLabel("Votre nouveau mot de passe")).toBeVisible();
  await expect.poll(() => new URL(page.url()).hash).toBe("");
  await expect(page.getByLabel("Identifiant salarié", { exact: true })).toHaveCount(0);
  await expect(page.getByLabel("Ticket confidentiel", { exact: true })).toHaveCount(0);
  expect(await page.evaluate(() => JSON.stringify({ local: { ...localStorage }, session: { ...sessionStorage } }))).not.toContain(ticket);
  expect(await page.evaluate(() => JSON.stringify(history.state))).not.toContain(ticket);
  expect((await page.context().cookies()).some(cookie => cookie.value.includes(ticket))).toBe(false);
}
export async function choosePassword(page: Page, identifier: string, ticket: string, password: string) {
  const ticketHash = createHash("sha256").update(ticket).digest("hex");
  const stateSql = `select (consumed_at is null)::text || ':' || (revoked_at is null)::text from private.assisted_access_tickets where ticket_hash='${ticketHash}';`;
  const before = localAssistedSql(stateSql);
  expect(before).toBe("true:true");
  // A scanner GET cannot consume the secret: fragments are never sent to HTTP.
  expect((await page.request.get("/auth/employee/activate")).status()).toBe(200);
  expect(localAssistedSql(stateSql)).toBe(before);
  await openActivationLink(page, identifier, ticket);
  expect(localAssistedSql(stateSql)).toBe(before);
  await page.getByLabel("Votre nouveau mot de passe").fill(password);
  await page.getByLabel("Confirmer le mot de passe").fill(password);
  await page.getByRole("button", { name: "Enregistrer mon mot de passe" }).click();
  await expect(page.getByRole("status")).toContainText("Votre mot de passe est enregistré");
  await expect(page.getByRole("status")).toContainText(identifier);
  expect(localAssistedSql(stateSql)).toBe("false:true");
}
export async function employeeLogin(page: Page, identifier: string, password: string) {
  await page.goto("/auth/employee/login");
  await page.getByLabel("Identifiant salarié").fill(identifier);
  await page.getByLabel("Mot de passe", { exact: true }).fill(password);
  await page.getByRole("button", { name: "Me connecter", exact: true }).click();
  await expect(page).toHaveURL(/\/employee\/payslips$/);
}

export function capturedAccessToken(cookies: { name: string; value: string }[]) {
  const chunks = cookies.filter(cookie => /^sb-.+-auth-token(?:\.\d+)?$/.test(cookie.name)).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const raw = chunks.map(cookie => cookie.value).join("");
  const json = raw.startsWith("base64-") ? Buffer.from(raw.slice(7), "base64url").toString("utf8") : raw;
  const session = JSON.parse(json) as { access_token?: string };
  if (!session.access_token) throw new Error("Browser did not receive a real Supabase session");
  return session.access_token;
}
export function localPublicAuthConfig() {
  const status = JSON.parse(execFileSync("supabase", ["status", "-o", "json"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })) as Record<string, string>;
  const url = new URL(status.API_URL);
  if (!["127.0.0.1", "localhost"].includes(url.hostname)) throw new Error("Supabase REST assertion must be local");
  return { url: url.origin, key: status.PUBLISHABLE_KEY ?? status.ANON_KEY };
}
