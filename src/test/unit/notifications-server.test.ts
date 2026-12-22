import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const resendMocks = vi.hoisted(() => ({ send: vi.fn(), batch: vi.fn(), env: { RESEND_API_KEY: "test-key", RESEND_FROM_EMAIL: "payroll@example.com" } }));
vi.mock("server-only", () => ({}));
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: resendMocks.send };
    batch = { send: resendMocks.batch };
  },
}));
vi.mock("@/lib/env.server", () => ({ serverEnv: resendMocks.env }));
vi.mock("@/lib/env.public", () => ({
  publicEnv: { NEXT_PUBLIC_APP_URL: "https://salary.example.com" },
}));

import { sendEmployeeActivationEmail, sendHrNotificationEmail, sendPayslipPublishedEmail, sendPayslipPublishedEmails } from "@/lib/notifications/resend-server";

describe("sendPayslipPublishedEmail", () => {
  beforeEach(() => { resendMocks.send.mockReset(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("delivers the generated activation URL through the provider", async () => {
    resendMocks.send.mockResolvedValue({ data: { id: "provider-id" }, error: null });
    await expect(sendPayslipPublishedEmail({
      to: "worker@example.com", employeeName: "Worker One", invitationToken: "personal-token",
    })).resolves.toEqual({ data: { id: "provider-id" }, error: null });
    expect(resendMocks.send).toHaveBeenCalledWith(expect.objectContaining({
      to: "worker@example.com",
      html: expect.stringContaining("https://salary.example.com/auth/invitation?token=personal-token"),
    }), expect.objectContaining({ idempotencyKey: expect.any(String) }));
  });

  it("rejects structured provider errors without exposing its request details", async () => {
    resendMocks.send.mockResolvedValue({ data: null, error: { message: "Rejected personal-token" } });
    await expect(sendPayslipPublishedEmail({
      to: "worker@example.com", employeeName: "Worker One", invitationToken: "personal-token",
    })).rejects.toThrow("Le fournisseur email a refusé l'envoi.");
  });
});

describe("sendEmployeeActivationEmail", () => {
  beforeEach(() => { resendMocks.send.mockReset(); vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it("delivers the supplied confirmation link without payroll information", async () => {
    resendMocks.send.mockResolvedValue({ data: { id: "activation-id" }, error: null });
    await expect(sendEmployeeActivationEmail({
      to: "worker@example.com",
      confirmationUrl: "https://salary.example.com/auth/callback?token_hash=verification-token&type=email",
    })).resolves.toEqual({ data: { id: "activation-id" }, error: null });
    expect(resendMocks.send).toHaveBeenCalledWith(expect.objectContaining({
      to: "worker@example.com",
      subject: "Confirmez votre accès à TrioPay",
      html: expect.stringContaining('href="https://salary.example.com/auth/callback?token_hash=verification-token&amp;type=email"'),
    }), expect.objectContaining({ idempotencyKey: expect.any(String) }));
    expect(resendMocks.send.mock.calls[0][0].html).toContain("Confirmer mon accès");
    expect(resendMocks.send.mock.calls[0][0].html).not.toMatch(/MGA|montant|salaire/);
  });

  it.each([false, true])("sanitizes provider failure details (exception: %s)", async (exception) => {
    if (exception) resendMocks.send.mockRejectedValue(new Error("Leaked verification-token"));
    else resendMocks.send.mockResolvedValue({ data: null, error: { message: "Leaked verification-token" } });
    const assertion = expect(sendEmployeeActivationEmail({
      to: "worker@example.com",
      confirmationUrl: "https://salary.example.com/auth/callback?token_hash=verification-token",
    })).rejects.toThrow("Le fournisseur email a refusé l'envoi.");
    await vi.runAllTimersAsync();
    await assertion;
  });

  it.each([
    "javascript:alert(1)",
    "http://salary.example.com/auth/callback?token_hash=secret",
    "https://salary.example.com/other?token_hash=secret",
    "https://salary.example.com/auth/callback",
  ])("rejects an invalid confirmation URL: %s", async (confirmationUrl) => {
    await expect(sendEmployeeActivationEmail({ to: "worker@example.com", confirmationUrl }))
      .rejects.toThrow("Lien de confirmation invalide.");
    expect(resendMocks.send).not.toHaveBeenCalled();
  });
});

describe("sender and brand per message", () => {
  beforeEach(() => {
    resendMocks.send.mockReset(); resendMocks.batch.mockReset();
    resendMocks.send.mockResolvedValue({ data: { id: "provider-id" }, error: null });
    resendMocks.env.RESEND_FROM_EMAIL = "payroll@example.com";
  });
  afterEach(() => { resendMocks.env.RESEND_FROM_EMAIL = "payroll@example.com"; });

  it.each([
    ["madajob", "Madajob · TrioPay <payroll@example.com>", "#255988", "émise par Madajob"],
    ["smilebox", "Smilebox · TrioPay <payroll@example.com>", "#c24904", "émise par Smilebox"],
  ] as const)("sends a %s payslip notification under its own sender name and look", async (entity, from, colour, issuer) => {
    await sendPayslipPublishedEmail({ to: "worker@example.com", employeeName: "Worker One", periodStart: "2026-11-01", entity });
    const message = resendMocks.send.mock.calls[0][0];
    expect(message.from).toBe(from);
    expect(message.html).toContain(`bgcolor="${colour}"`);
    expect(message.html).toContain(issuer);
    expect(message.text).toContain(issuer);
  });

  it.each([null, undefined])("uses the product name alone when the entity is %s", async (entity) => {
    await sendPayslipPublishedEmail({ to: "worker@example.com", employeeName: "Worker One", entity });
    const message = resendMocks.send.mock.calls[0][0];
    expect(message.from).toBe("TrioPay <payroll@example.com>");
    expect(message.html).not.toMatch(/Madajob|Smilebox/);
  });

  it("replaces only the display name of a configured `Name <address>` sender", async () => {
    resendMocks.env.RESEND_FROM_EMAIL = "MadajobPay <no-reply@send.example.org>";
    await sendPayslipPublishedEmail({ to: "worker@example.com", employeeName: "Worker One", entity: "smilebox" });
    await sendEmployeeActivationEmail({ to: "worker@example.com", confirmationUrl: "https://salary.example.com/auth/callback?token_hash=proof", entity: "madajob" });
    await sendHrNotificationEmail({ to: "hr@example.com", subject: "Sujet", html: "<p>Corps</p>", idempotencyKey: "digest-1" });
    expect(resendMocks.send.mock.calls.map((call) => call[0].from)).toEqual([
      "Smilebox · TrioPay <no-reply@send.example.org>",
      "Madajob · TrioPay <no-reply@send.example.org>",
      "TrioPay <no-reply@send.example.org>",
    ]);
  });

  it("leaves an unparseable configured sender untouched rather than guessing", async () => {
    resendMocks.env.RESEND_FROM_EMAIL = "Paie <no-reply@send.example.org> (interne)";
    await sendPayslipPublishedEmail({ to: "worker@example.com", employeeName: "Worker One", entity: "smilebox" });
    expect(resendMocks.send.mock.calls[0][0].from).toBe("Paie <no-reply@send.example.org> (interne)");
  });

  it("brands the activation proof and an employee message rendered by its caller", async () => {
    await sendEmployeeActivationEmail({ to: "worker@example.com", confirmationUrl: "https://salary.example.com/auth/callback?token_hash=proof", entity: "smilebox" });
    await sendHrNotificationEmail({ to: "worker@example.com", subject: "Sujet", html: "<p>Corps</p>", idempotencyKey: "job-1", entity: "smilebox" });
    const [activation, rendered] = resendMocks.send.mock.calls.map((call) => call[0]);
    expect(activation.from).toBe("Smilebox · TrioPay <payroll@example.com>");
    expect(activation.html).toContain("proposé par Smilebox");
    expect(rendered).toEqual({ from: "Smilebox · TrioPay <payroll@example.com>", to: "worker@example.com", subject: "Sujet", html: "<p>Corps</p>" });
  });

  it("gives each recipient of a batch the sender of their own entity", async () => {
    resendMocks.batch.mockResolvedValue({ data: { data: [{ id: "a" }, { id: "b" }] }, error: null });
    await sendPayslipPublishedEmails([
      { to: "a@example.com", employeeName: "A", entity: "madajob", idempotencyKey: "payslip-notification/a" },
      { to: "b@example.com", employeeName: "B", idempotencyKey: "payslip-notification/b" },
    ]);
    expect(resendMocks.batch.mock.calls[0][0].map((message: { from: string }) => message.from)).toEqual([
      "Madajob · TrioPay <payroll@example.com>", "TrioPay <payroll@example.com>",
    ]);
  });
});

describe("provider idempotency keys and branding", () => {
  beforeEach(() => {
    resendMocks.send.mockReset();
    resendMocks.send.mockResolvedValue({ data: { id: "provider-id" }, error: null });
  });
  const key = (call: number) => resendMocks.send.mock.calls[call][1].idempotencyKey as string;

  it("never derives an explicit per-notification key from the rendered message", async () => {
    const base = { to: "worker@example.com", employeeName: "Worker One", periodStart: "2026-11-01", idempotencyKey: "payslip-notification/n1/retry-1" };
    await sendPayslipPublishedEmail(base);
    await sendPayslipPublishedEmail({ ...base, entity: "smilebox" });
    expect(key(0)).toBe("payslip-notification/n1/retry-1");
    expect(key(1)).toBe("payslip-notification/n1/retry-1");
    // Same key, different rendering: the provider refuses the second request.
    expect(resendMocks.send.mock.calls[0][0].html).not.toBe(resendMocks.send.mock.calls[1][0].html);
  });

  it("reports a key replayed with another rendering as unconfirmed, never as a definite failure to resend", async () => {
    resendMocks.send.mockResolvedValue({ data: null, error: { name: "invalid_idempotent_request", statusCode: 409, message: "Payload changed" } });
    await expect(sendPayslipPublishedEmail({ to: "worker@example.com", employeeName: "Worker One", entity: "smilebox", idempotencyKey: "payslip-notification/n1" }))
      .rejects.toMatchObject({ deliveryUnconfirmed: true });
    expect(resendMocks.send).toHaveBeenCalledOnce();
  });

  it("keeps the caller-supplied key of caller-rendered messages independent of the entity", async () => {
    await sendHrNotificationEmail({ to: "worker@example.com", subject: "Sujet", html: "<p>Corps</p>", idempotencyKey: "agency-invitation/job-1" });
    await sendHrNotificationEmail({ to: "worker@example.com", subject: "Sujet", html: "<p>Corps</p>", idempotencyKey: "agency-invitation/job-1", entity: "madajob" });
    expect(key(0)).toBe(key(1));
    expect(key(0)).not.toContain("worker@example.com");
  });
});
