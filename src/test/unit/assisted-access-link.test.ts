import { describe, expect, it } from "vitest";
import { buildAssistedAccessLink, buildAssistedAccessWhatsAppMessage, parseAssistedAccessFragment } from "@/lib/auth/assisted-access-link";
const credentials = { identifier: "MP-0123456789ABCDEF", ticket: "a".repeat(64) };
describe("individual access link contract", () => {
  it("puts credentials only in the fragment on the exact activation path", () => {
    const link = new URL(buildAssistedAccessLink("https://salary.example/hr/employees?view=access", credentials));
    expect(link.origin).toBe("https://salary.example");
    expect(link.pathname).toBe("/auth/employee/activate");
    expect(link.search).toBe("");
    expect(parseAssistedAccessFragment(link.hash)).toEqual(credentials);
    expect(buildAssistedAccessWhatsAppMessage(link.href)).toContain("2 heures après sa création");
    expect(buildAssistedAccessWhatsAppMessage(link.href)).toMatch(/^Voici votre lien individuel TrioPay pour choisir votre mot de passe : https:\/\/salary\.example\/auth\/employee\/activate#/);
    expect(buildAssistedAccessWhatsAppMessage(link.href)).not.toMatch(/MadajobPay|Madajob|Smilebox/);
  });
  it("rejects malformed, duplicate, extra and oversized fragment values", () => {
    const good = new URL(buildAssistedAccessLink("https://salary.example", credentials)).hash;
    for (const invalid of ["", good.slice(1), good.replace("identifier=MP-", "identifier=mp-"), good.replace(credentials.ticket, "short"), good + "&ticket=" + credentials.ticket, good + "&redirect=https://other.example", good + "x".repeat(201)]) {
      expect(parseAssistedAccessFragment(invalid)).toBeNull();
    }
  });
});
