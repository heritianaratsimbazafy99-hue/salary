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
  const form = page.getByRole("form", { name: "Préparer un ticket accompagné" });
  if (recovery) await form.getByLabel("Opération", { exact: true }).selectOption(recovery === "PHONE_CHANGE" ? "PHONE_CHANGE" : "RECOVERY");
  await form.getByLabel("Numéro personnel vérifié").fill(phone);
  await form.getByLabel("Motif de l’opération").fill("Identité et possession vérifiées en présence pour la recette locale");
  for (const checkbox of await form.getByRole("checkbox").all()) await checkbox.check();
  const previousTicket = await page.getByTestId("assisted-ticket").count() ? await page.getByTestId("assisted-ticket").innerText() : null;
  await form.getByRole("button", { name: "Préparer le ticket confidentiel" }).click();
  await expect(page.getByTestId("assisted-ticket")).toBeVisible();
  if (previousTicket) await expect(page.getByTestId("assisted-ticket")).not.toHaveText(previousTicket);
  const ticket = (await page.getByTestId("assisted-ticket").innerText()).trim();
  const receipt = page.getByRole("status").filter({ has: page.getByTestId("assisted-ticket") });
  const identifier = (await receipt.innerText()).match(/MP-[0-9A-F]{16}/)?.[0];
  expect(identifier).toBeTruthy();
  expect(page.url()).not.toContain(ticket);
  return { identifier: identifier!, ticket };
}
export async function choosePassword(page: Page, identifier: string, ticket: string, password: string) {
  await page.goto("/auth/employee/activate");
  await page.getByLabel("Identifiant salarié").fill(identifier);
  await page.getByLabel("Ticket confidentiel").fill(ticket);
  await page.getByLabel("Votre nouveau mot de passe").fill(password);
  await page.getByLabel("Confirmer le mot de passe").fill(password);
  await page.getByRole("button", { name: "Enregistrer mon mot de passe" }).click();
  await expect(page.getByRole("status")).toContainText("Votre mot de passe est enregistré");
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
