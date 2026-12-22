import { beforeEach, describe, expect, it, vi } from "vitest";

import { GET } from "@/app/api/notifications/test/route";
import * as resendNotifications from "@/lib/notifications/resend";
import {
  brandedSender,
  buildAgencyInvitationEmail,
  buildContractAlertEmail,
  buildEmailChangeVerificationEmail,
  buildEmployeeActivationEmail,
  buildMonthlyReportEmail,
  buildPayslipPublishedEmail,
  loadAgencyManagingEntity,
  senderDisplayName,
} from "@/lib/notifications/resend";

const supabaseMocks = vi.hoisted(() => ({
  createClient: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: supabaseMocks.createClient,
}));

function createSupabaseClientWithUser(user: { id: string } | null, role: string | null = "hr_central") {
  return {
    auth: {
      getUser: vi.fn(async () => ({
        data: { user },
        error: null,
      })),
    },
    from: vi.fn(() => ({
      select: vi.fn(() => ({
        eq: vi.fn(() => ({
          single: vi.fn(async () => ({
            data: role ? { role } : null,
            error: role ? null : { code: "PGRST116" },
          })),
        })),
      })),
    })),
  };
}

describe("buildPayslipPublishedEmail", () => {
  it("includes the personal activation link for an unlinked employee without payroll amounts", () => {
    const email = buildPayslipPublishedEmail({
      employeeName: "<Worker>",
      appUrl: "https://salary.example.com/ignored-path",
      invitationToken: "secret+token&value",
    });
    expect(email.html).toContain("&lt;Worker&gt;");
    expect(email.html).toContain('href="https://salary.example.com/auth/invitation?token=secret%2Btoken%26value"');
    expect(email.html).toContain("Activer mon espace salarié");
    expect(email.html).toContain("14 jours");
    expect(email.html).not.toContain("/employee/payslips");
    expect(email.html).not.toMatch(/\d+\s*MGA/);
  });

  it("does not include payroll amounts", () => {
    const email = buildPayslipPublishedEmail({
      employeeName: "Employee One",
      appUrl: "https://example.com",
    });

    expect(email.subject).toContain("fiche de paie");
    expect(email.html).toContain("Employee One");
    expect(email.html).not.toMatch(/\d+\s*MGA/);
  });

  it("escapes employee names in HTML", () => {
    const email = buildPayslipPublishedEmail({
      employeeName: "<script>alert('xss')</script>",
      appUrl: "https://example.com",
    });

    expect(email.html).toContain("&lt;script&gt;alert(&#039;xss&#039;)&lt;/script&gt;");
    expect(email.html).not.toContain("<script>");
  });

  it("falls back to a safe payslip link for invalid app URLs", () => {
    const email = buildPayslipPublishedEmail({
      employeeName: "Employee One",
      appUrl: "javascript:alert(1)",
    });

    expect(email.html).toContain('href="http://localhost:3000/employee/payslips"');
    expect(email.html).not.toContain("javascript:");
  });

  it("falls back for non-local HTTP app URLs", () => {
    const email = buildPayslipPublishedEmail({
      employeeName: "Employee One",
      appUrl: "http://evil.example.com",
    });

    expect(email.html).toContain('href="http://localhost:3000/employee/payslips"');
    expect(email.html).not.toContain("evil.example.com");
  });

  it("allows local HTTP app URLs for development", () => {
    const email = buildPayslipPublishedEmail({
      employeeName: "Employee One",
      appUrl: "http://localhost:3000",
    });

    expect(email.html).toContain('href="http://localhost:3000/employee/payslips"');
  });

  it("keeps server email sending out of the template module", () => {
    expect(resendNotifications).not.toHaveProperty("sendPayslipPublishedEmail");
  });

  it("names the pay period in the subject and body with correct accents", () => {
    const email = buildPayslipPublishedEmail({ employeeName: "Employee One", appUrl: "https://salary.example.com", periodStart: "2026-11-01" });

    expect(email.subject).toBe("Nouvelle fiche de paie disponible — novembre 2026");
    expect(email.html).toContain("Votre fiche de paie interne de novembre 2026 est disponible dans votre espace sécurisé.");
    expect(email.html).not.toContain("securise");
    expect(email.html).toContain("TrioPay ne vous demandera jamais votre mot de passe par email.");
    expect(email.html).not.toContain("MadajobPay");
    expect(email.html).toContain('href="https://salary.example.com/employee/payslips"');
  });

  it("keeps a plain-text alternative with the same link and reassurance", () => {
    const email = buildPayslipPublishedEmail({ employeeName: "<Worker>", appUrl: "https://salary.example.com", periodStart: "2026-08-01" });

    expect(email.text).toContain("Bonjour <Worker>,");
    expect(email.text).toContain("août 2026");
    expect(email.text).toContain("https://salary.example.com/employee/payslips");
    expect(email.text).toContain("ne vous demandera jamais votre mot de passe");
    expect(email.text).not.toContain("<p>");
  });

  it("falls back to the neutral wording when the period is unknown or malformed", () => {
    for (const periodStart of [undefined, "", "2026-13-01", "novembre"]) {
      const email = buildPayslipPublishedEmail({ employeeName: "Employee One", appUrl: "https://example.com", periodStart });
      expect(email.subject).toBe("Nouvelle fiche de paie disponible");
      expect(email.html).toContain("Une nouvelle fiche de paie interne est disponible dans votre espace sécurisé.");
    }
  });

  it("announces the first payslip only when no earlier payslip exists", () => {
    const first = buildPayslipPublishedEmail({ employeeName: "Worker", appUrl: "https://example.com", invitationToken: "token", periodStart: "2026-10-01", hasEarlierPayslips: false });
    expect(first.html).toContain("Votre première fiche de paie (octobre 2026) est disponible.");
    expect(first.text).toContain("Votre première fiche de paie (octobre 2026) est disponible.");

    for (const hasEarlierPayslips of [true, undefined]) {
      const later = buildPayslipPublishedEmail({ employeeName: "Worker", appUrl: "https://example.com", invitationToken: "token", periodStart: "2026-11-01", hasEarlierPayslips });
      expect(later.html).toContain("Une nouvelle fiche de paie (novembre 2026) est disponible.");
      expect(later.html).not.toContain("première");
      expect(later.subject).toBe("Activez votre espace salarié TrioPay");
      expect(later.html).toContain("Activer mon espace salarié");
      expect(later.html).toContain("TrioPay ne vous demandera jamais votre mot de passe par email.");
      expect(later.text).toContain("https://example.com/auth/invitation?token=token");
    }
  });
});

const BRANDS = [
  { entity: "madajob", name: "Madajob", colour: "#255988", accent: "#8fb81e", signature: "Madajob · Groupe TRIO" },
  { entity: "smilebox", name: "Smilebox", colour: "#c24904", accent: "#f2b705", signature: "Smilebox · Groupe TRIO" },
] as const;
const GROUP = { colour: "#0069b4", accent: "#00a651" };
const hrefs = (html: string) => [...html.matchAll(/href="([^"]*)"/g)].map((match) => match[1]);

describe("entity branding of employee emails", () => {
  it.each(BRANDS)("names $name as the issuer and carries its look", ({ entity, name, colour, accent, signature }) => {
    const email = buildPayslipPublishedEmail({ employeeName: "Employee One", appUrl: "https://salary.example.com", periodStart: "2026-11-01", entity });

    // The subject stays short and identical for every entity; the sender name carries the brand.
    expect(email.subject).toBe("Nouvelle fiche de paie disponible — novembre 2026");
    expect(email.html).toContain(`Votre fiche de paie interne de novembre 2026, émise par ${name}, est disponible dans votre espace sécurisé.`);
    expect(email.text).toContain(`Votre fiche de paie interne de novembre 2026, émise par ${name}, est disponible dans votre espace sécurisé.`);
    expect(email.html).toContain(`bgcolor="${colour}"`);
    expect(email.html).toContain(`bgcolor="${accent}"`);
    expect(email.html).not.toContain(GROUP.colour);
    expect(email.html).toContain(`font-weight:bold;">${name}</div>`);
    expect(email.html).toContain(`${signature}<br>TrioPay`);
    expect(email.text).toContain(`\n${signature}\nTrioPay\n`);
    expect(email.html).toContain("TrioPay ne vous demandera jamais votre mot de passe par email.");
  });

  it.each([null, undefined])("uses the Groupe TRIO brand and names no issuer when the entity is %s", (entity) => {
    const email = buildPayslipPublishedEmail({ employeeName: "Employee One", appUrl: "https://salary.example.com", periodStart: "2026-11-01", entity });

    expect(email.html).toContain("Votre fiche de paie interne de novembre 2026 est disponible dans votre espace sécurisé.");
    expect(email.html).not.toContain("émise par");
    expect(email.html).toContain(`bgcolor="${GROUP.colour}"`);
    expect(email.html).toContain(`bgcolor="${GROUP.accent}"`);
    expect(email.html).toContain("Groupe TRIO<br>TrioPay");
    expect(email.html).not.toMatch(/Madajob|Smilebox/);
    expect(email.text).toContain("\nGroupe TRIO\nTrioPay\n");
  });

  it("names the issuer in every payslip wording", () => {
    const base = { employeeName: "Worker", appUrl: "https://example.com", entity: "smilebox" } as const;
    expect(buildPayslipPublishedEmail(base).html).toContain("Une nouvelle fiche de paie interne, émise par Smilebox, est disponible dans votre espace sécurisé.");
    const first = buildPayslipPublishedEmail({ ...base, invitationToken: "token", periodStart: "2026-10-01", hasEarlierPayslips: false });
    expect(first.html).toContain("Votre première fiche de paie (octobre 2026), émise par Smilebox, est disponible.");
    expect(first.text).toContain("Votre première fiche de paie (octobre 2026), émise par Smilebox, est disponible.");
    expect(first.subject).toBe("Activez votre espace salarié TrioPay");
    const later = buildPayslipPublishedEmail({ ...base, invitationToken: "token" });
    expect(later.html).toContain("Une nouvelle fiche de paie, émise par Smilebox, est disponible.");
  });

  it("keeps the exact call to action and a single link, whatever the brand", () => {
    for (const entity of ["madajob", "smilebox", null] as const) {
      const notification = buildPayslipPublishedEmail({ employeeName: "Worker", appUrl: "https://salary.example.com/ignored", entity });
      expect(hrefs(notification.html)).toEqual(["https://salary.example.com/employee/payslips"]);
      expect(notification.html).toMatch(/<a href="[^"]+" style="[^"]*">Ouvrir mon espace<\/a>/);
      const invitation = buildPayslipPublishedEmail({ employeeName: "Worker", appUrl: "https://salary.example.com", invitationToken: "a+b&c", entity });
      expect(hrefs(invitation.html)).toEqual(["https://salary.example.com/auth/invitation?token=a%2Bb%26c"]);
      expect(invitation.html).toMatch(/<a href="[^"]+" style="[^"]*">Activer mon espace salarié<\/a>/);
      expect(invitation.text).toContain("Activer mon espace salarié : https://salary.example.com/auth/invitation?token=a%2Bb%26c");
    }
  });

  it("escapes interpolated values inside the branded layout", () => {
    const hostile = `"><img src=x onerror=alert(1)><script>alert('x')</script>&`;
    for (const entity of ["madajob", "smilebox", null] as const) {
      const email = buildPayslipPublishedEmail({ employeeName: hostile, appUrl: "https://salary.example.com", invitationToken: `"><script>`, entity });
      expect(email.html).toContain("Bonjour &quot;&gt;&lt;img src=x onerror=alert(1)&gt;&lt;script&gt;alert(&#039;x&#039;)&lt;/script&gt;&amp;,");
      expect(email.html).not.toMatch(/<script|<img|onerror="|javascript:/i);
      expect(hrefs(email.html)).toEqual(["https://salary.example.com/auth/invitation?token=%22%3E%3Cscript%3E"]);
      // The plain-text alternative is not HTML: the name stays as typed.
      expect(email.text).toContain(`Bonjour ${hostile},`);
    }
  });

  it("is a self-contained table layout: no script, stylesheet, image, font or remote resource", () => {
    const emails = [
      buildPayslipPublishedEmail({ employeeName: "Worker", appUrl: "https://salary.example.com", entity: "smilebox" }),
      buildPayslipPublishedEmail({ employeeName: "Worker", appUrl: "https://salary.example.com", invitationToken: "token", entity: "madajob" }),
      buildEmployeeActivationEmail({ confirmationUrl: "https://salary.example.com/auth/callback?token_hash=proof", entity: "smilebox" }),
      buildAgencyInvitationEmail({ appUrl: "https://salary.example.com", invitationToken: "token", entity: "madajob" }),
      buildEmailChangeVerificationEmail({ verificationUrl: "https://salary.example.com/auth/email-change#request=r&token=t", entity: null }),
      buildContractAlertEmail({ recipientName: "RH", appUrl: "https://salary.example.com", items: [] }),
      buildMonthlyReportEmail({ recipientName: "RH", appUrl: "https://salary.example.com", agencyName: "Airtel", monthLabel: "novembre 2026", summary: [], dashboardPath: "/hr/dashboard" }),
    ];
    for (const { html } of emails) {
      expect(html).toMatch(/^<!doctype html><html lang="fr">/);
      expect(html).toContain('<table role="presentation"');
      expect(html).not.toMatch(/<script|<style|<link|<img|<iframe|<form|@import|@font-face|url\(|src=|class=/i);
      // One link only, on the application's own origin: nothing points to a third-party domain.
      expect(hrefs(html)).toHaveLength(1);
      expect(new URL(hrefs(html)[0].replaceAll("&amp;", "&")).origin).toBe("https://salary.example.com");
      expect(html).not.toMatch(/\d+\s*MGA/);
    }
  });

  it("brands the activation proof and keeps its link checks", () => {
    const confirmationUrl = "https://salary.example.com/auth/callback?token_hash=proof&type=email";
    const smilebox = buildEmployeeActivationEmail({ confirmationUrl, entity: "smilebox" });
    expect(smilebox.subject).toBe("Confirmez votre accès à TrioPay");
    expect(smilebox.html).toContain("activer votre espace salarié sécurisé TrioPay, proposé par Smilebox.");
    expect(smilebox.html).toContain('bgcolor="#c24904"');
    expect(hrefs(smilebox.html)).toEqual(["https://salary.example.com/auth/callback?token_hash=proof&amp;type=email"]);
    const group = buildEmployeeActivationEmail({ confirmationUrl });
    expect(group.html).toContain("activer votre espace salarié sécurisé TrioPay.");
    expect(group.html).toContain(`bgcolor="${GROUP.colour}"`);
    for (const invalid of ["javascript:alert(1)", "http://salary.example.com/auth/callback?token_hash=x", "https://user:pass@salary.example.com/auth/callback?token_hash=x", "https://salary.example.com/auth/callback"]) {
      expect(() => buildEmployeeActivationEmail({ confirmationUrl: invalid, entity: "madajob" })).toThrow("Lien de confirmation invalide.");
    }
  });

  it("brands the agency invitation and validates the application origin", () => {
    const madajob = buildAgencyInvitationEmail({ appUrl: "https://salary.example.com/path", invitationToken: "secret+token", entity: "madajob" });
    expect(madajob.subject).toBe("Bienvenue dans votre espace salarié TrioPay");
    expect(madajob.html).toContain("Votre espace salarié TrioPay, proposé par Madajob, est prêt à être activé.");
    expect(madajob.html).toContain("Vos fiches apparaîtront après leur publication.");
    expect(madajob.html).not.toContain("première fiche");
    expect(hrefs(madajob.html)).toEqual(["https://salary.example.com/auth/invitation?token=secret%2Btoken"]);
    expect(buildAgencyInvitationEmail({ appUrl: "https://salary.example.com", invitationToken: "t" }).html).toContain("Votre espace salarié TrioPay est prêt à être activé.");
    expect(hrefs(buildAgencyInvitationEmail({ appUrl: "http://evil.example.com", invitationToken: "t" }).html)).toEqual(["http://localhost:3000/auth/invitation?token=t"]);
    // The same job always renders the same message: the provider key relies on it.
    expect(buildAgencyInvitationEmail({ appUrl: "https://salary.example.com/path", invitationToken: "secret+token", entity: "madajob" })).toEqual(madajob);
  });

  it("brands the address verification and keeps the proof in the fragment", () => {
    const email = buildEmailChangeVerificationEmail({ verificationUrl: "https://salary.example.com/auth/email-change#request=r1&token=t1", entity: "smilebox" });
    expect(email.subject).toBe("Confirmez votre nouvelle adresse TrioPay");
    expect(hrefs(email.html)).toEqual(["https://salary.example.com/auth/email-change#request=r1&amp;token=t1"]);
    expect(email.html).not.toContain("?token=");
    expect(email.html).toContain("Smilebox · Groupe TRIO");
    for (const invalid of ["javascript:alert(1)", "not a url", "https://user:pass@salary.example.com/auth/email-change"]) {
      expect(() => buildEmailChangeVerificationEmail({ verificationUrl: invalid })).toThrow("Lien de vérification invalide.");
    }
  });

  it("keeps HR digests on the group brand, with escaped content", () => {
    const alert = buildContractAlertEmail({ recipientName: "<b>RH</b>", appUrl: "https://app.example", items: [{ fullName: "A", matricule: "M1", siteName: "S", agencyName: "Airtel", contractType: "CDD", contractEnd: "2026-12-24", daysLeft: 7 }] });
    const report = buildMonthlyReportEmail({ recipientName: "RH", appUrl: "https://app.example", agencyName: "<i>Airtel</i>", monthLabel: "novembre 2026", summary: [{ label: "Effectif", value: "4" }], dashboardPath: "/hr/dashboard" });
    for (const { html } of [alert, report]) {
      expect(html).toContain(`bgcolor="${GROUP.colour}"`);
      expect(html).toContain("Groupe TRIO<br>TrioPay");
      expect(html).not.toMatch(/Madajob|Smilebox|émise par/);
    }
    expect(alert.html).toContain("Bonjour &lt;b&gt;RH&lt;/b&gt;,");
    expect(alert.html).toContain("<td>J-7</td>");
    expect(report.html).toContain("pour &lt;i&gt;Airtel&lt;/i&gt;, limité à votre périmètre.");
    expect(hrefs(alert.html)).toEqual(["https://app.example/hr/dashboard"]);
  });
});

describe("brandedSender", () => {
  it.each([
    ["TrioPay <no-reply@send.example.org>", "madajob", "Madajob · TrioPay <no-reply@send.example.org>"],
    ["MadajobPay <no-reply@send.example.org>", "smilebox", "Smilebox · TrioPay <no-reply@send.example.org>"],
    ["MadajobPay <no-reply@send.example.org>", null, "TrioPay <no-reply@send.example.org>"],
    ["no-reply@send.example.org", "smilebox", "Smilebox · TrioPay <no-reply@send.example.org>"],
    ["no-reply@send.example.org", undefined, "TrioPay <no-reply@send.example.org>"],
    ["  \"Paie, Interne\"  < no-reply+paie@send.example.org >  ", "madajob", "Madajob · TrioPay <no-reply+paie@send.example.org>"],
    ["<no-reply@send.example.org>", null, "TrioPay <no-reply@send.example.org>"],
  ] as const)("keeps the configured address of %j for %s", (configured, entity, expected) => {
    expect(brandedSender(configured, entity)).toBe(expected);
  });

  it.each([
    "",
    "Paie Interne",
    "Paie <no-reply@send.example.org",
    "Paie <no-reply@send.example.org> extra",
    "Paie <a@send.example.org> <b@send.example.org>",
    "Paie <no-reply@send.example.org\r\nBcc: attacker@example.org>",
    "no-reply@send.example.org\nBcc: attacker@example.org",
    "a@send.example.org, b@send.example.org",
    "no reply@send.example.org",
    "no-reply@localhost",
    "no-reply@@send.example.org",
    "Paie <\"quoted\"@send.example.org>",
  ])("returns the configured value unchanged when it cannot be parsed safely: %j", (configured) => {
    for (const entity of ["madajob", "smilebox", null] as const) expect(brandedSender(configured, entity)).toBe(configured);
  });

  it("never emits a character that could break or forge the header", () => {
    for (const entity of ["madajob", "smilebox", null, undefined] as const) {
      const display = senderDisplayName(entity);
      expect(display).not.toMatch(/[\p{Cc}\p{Cf}"<>\\,;:()[\]@]/u);
      expect(display.trim()).toBe(display);
      expect(display.length).toBeGreaterThan(0);
      const header = brandedSender("TrioPay <no-reply@send.example.org>", entity);
      expect(header).toMatch(/^[^<>\r\n]+ <no-reply@send\.example\.org>$/);
    }
    expect(senderDisplayName("smilebox")).toBe("Smilebox · TrioPay");
    expect(senderDisplayName(null)).toBe("TrioPay");
  });
});

describe("loadAgencyManagingEntity", () => {
  function client(result: unknown) {
    const maybeSingle = vi.fn(async () => result);
    const eq = vi.fn(() => ({ maybeSingle }));
    const select = vi.fn(() => ({ eq }));
    const from = vi.fn(() => ({ select }));
    return { from, select, eq } as unknown as Parameters<typeof loadAgencyManagingEntity>[0] & { from: typeof from; select: typeof select; eq: typeof eq };
  }

  it.each(["madajob", "smilebox"])("reads the %s attribution of one agency", async (entity) => {
    const supabase = client({ data: { managing_entity: entity }, error: null });
    await expect(loadAgencyManagingEntity(supabase, "agency-1")).resolves.toBe(entity);
    expect(supabase.from).toHaveBeenCalledExactlyOnceWith("agencies");
    expect(supabase.select).toHaveBeenCalledWith("managing_entity");
    expect(supabase.eq).toHaveBeenCalledWith("id", "agency-1");
  });

  it.each([
    ["an unknown entity", { data: { managing_entity: "other" }, error: null }],
    ["a missing agency", { data: null, error: null }],
    ["a database error (column not migrated yet)", { data: null, error: { code: "42703" } }],
  ])("falls back to the group brand for %s", async (_label, result) => {
    await expect(loadAgencyManagingEntity(client(result), "agency-1")).resolves.toBeNull();
  });

  it("never throws and never queries without an agency", async () => {
    const failing = { from: vi.fn(() => { throw new Error("network"); }) } as unknown as Parameters<typeof loadAgencyManagingEntity>[0];
    await expect(loadAgencyManagingEntity(failing, "agency-1")).resolves.toBeNull();
    const supabase = client({ data: { managing_entity: "smilebox" }, error: null });
    for (const agencyId of [undefined, null, "", 42]) await expect(loadAgencyManagingEntity(supabase, agencyId)).resolves.toBeNull();
    expect(supabase.from).not.toHaveBeenCalled();
  });
});

describe("GET /api/notifications/test", () => {
  beforeEach(() => {
    supabaseMocks.createClient.mockReset();
    vi.unstubAllEnvs();
  });

  it("returns 401 and UNAUTHORIZED for unauthenticated requests", async () => {
    supabaseMocks.createClient.mockResolvedValue(createSupabaseClientWithUser(null));

    const response = await GET();

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "UNAUTHORIZED" },
    });
  });

  it("returns 403 and FORBIDDEN for authenticated non-HR requests", async () => {
    supabaseMocks.createClient.mockResolvedValue(
      createSupabaseClientWithUser({ id: "00000000-0000-0000-0000-000000000001" }, "employee"),
    );

    const response = await GET();

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "FORBIDDEN" },
    });
  });

  it("returns a sample notification email for authenticated HR requests", async () => {
    supabaseMocks.createClient.mockResolvedValue(
      createSupabaseClientWithUser({ id: "00000000-0000-0000-0000-000000000001" }),
    );

    const response = await GET();

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      data: {
        subject: expect.stringContaining("fiche de paie"),
        html: expect.stringContaining("Exemple"),
      },
    });
  });

  it("returns 404 in production before touching Supabase", async () => {
    vi.stubEnv("NODE_ENV", "production");

    const response = await GET();

    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "NOT_FOUND" },
    });
    expect(supabaseMocks.createClient).not.toHaveBeenCalled();
  });
});
