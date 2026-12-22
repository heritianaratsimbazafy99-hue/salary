import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ send: vi.fn(), load: vi.fn(), markSent: vi.fn(), markFailed: vi.fn(), deliveryAllowed: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@sentry/nextjs", () => ({ captureException: vi.fn() }));
vi.mock("@/lib/employees/linking", () => ({}));
vi.mock("@/lib/payroll/publish", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/payroll/publish")>()),
  isPayrollEmailDeliveryAllowed: mocks.deliveryAllowed, loadPublishedPayslipNotifications: mocks.load, markNotificationSent: mocks.markSent, markNotificationFailed: mocks.markFailed,
}));
vi.mock("@/lib/notifications/resend-server", () => ({
  EMAIL_DELIVERY_UNCONFIRMED: "EMAIL_DELIVERY_UNCONFIRMED",
  EmailDeliveryError: class extends Error { constructor(readonly deliveryUnconfirmed = false, readonly quotaExceeded = false) { super("Provider error"); } },
  sendPayslipPublishedEmail: mocks.send,
  sendPayslipPublishedEmails: vi.fn(),
}));
import { retryImportNotifications } from "@/lib/payroll/retry-notifications";
import { EmailDeliveryError } from "@/lib/notifications/resend-server";

type Row = Record<string, unknown>;
const NOW = Date.parse("2026-12-01T12:00:00.000Z");
const FAILED_AT = "2026-12-01T09:00:00.000Z";

function fixture(count = 1) {
  const rows: Record<string, Row[]> = {
    payroll_imports: [{ id: "import", agency_id: "agency", status: "PUBLISHED", period_start: "2026-11-01" }],
    agencies: [{ id: "agency", is_active: true }],
    payslips: [{ id: "payslip", agency_id: "agency", employee_id: "00000000-0000-4000-8000-000000000101" }],
    employees: [{ id: "00000000-0000-4000-8000-000000000101", agency_id: "agency", employee_id: "EMP", profile_id: "profile", email: "worker@example.com", full_name: "Worker", is_active: true }],
    profiles: [{ id: "profile", role: "employee", is_active: true }],
    notifications: Array.from({ length: count }, (_, index) => ({
      id: `notification-${index}`, resource_id: "payslip", recipient_email: "worker@example.com",
      status: "FAILED", failure_reason: "Échec d’envoi de l’email.", failed_at: FAILED_AT, created_at: "2026-12-01T08:00:00.000Z",
    })),
  };
  // Mirrors loadPublishedPayslipNotifications over the journal columns.
  mocks.load.mockImplementation(async () => rows.notifications.filter((row) => row.status !== "SENT").map((row) => ({
    id: row.id, resourceId: row.resource_id, recipientEmail: row.recipient_email,
    createdAt: row.created_at ?? null, failedAt: row.failed_at ?? null, failureReason: row.failure_reason ?? null,
    deliveryUnconfirmed: row.failure_reason === "EMAIL_DELIVERY_UNCONFIRMED",
    sendInProgress: row.failure_reason === "EMAIL_SEND_IN_PROGRESS",
    queued: row.status === "PENDING" && row.failure_reason === "EMAIL_SEND_QUEUED",
    pending: row.status === "PENDING",
  })));
  const find = (id: string) => rows.notifications.find((row) => row.id === id)!;
  mocks.markSent.mockImplementation(async (_admin, { notificationId }) => { Object.assign(find(notificationId), { status: "SENT", failure_reason: null, failed_at: null }); });
  mocks.markFailed.mockImplementation(async (_admin, { notificationId, failureReason }) => { Object.assign(find(notificationId), { status: "FAILED", failure_reason: failureReason, failed_at: new Date(NOW).toISOString() }); });
  const client = { from: (table: string) => {
    const filters: Array<(row: Row) => boolean> = [];
    let update: Row | undefined;
    const run = () => {
      const matched = rows[table].filter((row) => filters.every((filter) => filter(row)));
      if (update) matched.forEach((row) => Object.assign(row, update));
      return matched;
    };
    const query = {
      select: () => query,
      update: (value: Row) => { update = value; return query; },
      eq: (key: string, value: unknown) => { filters.push((row) => row[key] === value); return query; },
      is: (key: string, value: unknown) => { filters.push((row) => (row[key] ?? null) === value); return query; },
      single: async () => ({ data: run()[0], error: null }),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    };
    return query;
  } };
  const createWriteSupabase = vi.fn(() => client);
  const input = { actor: { id: "manager", role: "agency_manager", agencyId: "agency" }, importId: "import", readSupabase: client, createWriteSupabase, now: () => NOW } as unknown as Parameters<typeof retryImportNotifications>[0];
  return { input, rows, createWriteSupabase };
}

beforeEach(() => { vi.resetAllMocks(); mocks.deliveryAllowed.mockResolvedValue(true); mocks.send.mockResolvedValue({ data: { id: "provider" }, error: null }); });
describe("safe manual notification recovery", () => {
  it("retries twenty definite failures, then only remaining records, without resending SENT notifications", async () => {
    const { input } = fixture(25);
    expect(await retryImportNotifications(input)).toMatchObject({ sent: 20, remaining: 5 });
    expect(await retryImportNotifications(input)).toMatchObject({ sent: 5, remaining: 0 });
    expect(await retryImportNotifications(input)).toMatchObject({ sent: 0, remaining: 0 });
    expect(mocks.send).toHaveBeenCalledTimes(25);
    expect(mocks.send.mock.calls[0][0]).toMatchObject({
      idempotencyKey: `payslip-notification/notification-0/retry-${Date.parse(FAILED_AT)}`,
      periodStart: "2026-11-01",
    });
  });
  it.each(["madajob", "smilebox"])("brands a retried notification as %s without changing its provider key", async (entity) => {
    const { input, rows } = fixture(3); rows.agencies[0].managing_entity = entity;
    const from = vi.spyOn(input.readSupabase as unknown as { from: (table: string) => unknown }, "from");
    expect(await retryImportNotifications(input)).toMatchObject({ sent: 3 });
    for (const [message] of mocks.send.mock.calls) expect(message.entity).toBe(entity);
    expect(mocks.send.mock.calls[0][0].idempotencyKey).toBe(`payslip-notification/notification-0/retry-${Date.parse(FAILED_AT)}`);
    // The entity is read once per retry, not once per recipient (the other read checks is_active).
    expect(from.mock.calls.filter(([table]) => table === "agencies")).toHaveLength(2);
  });
  it("retries under the group brand when the agency has no readable entity", async () => {
    const { input, rows } = fixture(); rows.agencies[0].managing_entity = "unknown";
    expect(await retryImportNotifications(input)).toMatchObject({ sent: 1 });
    expect(mocks.send.mock.calls[0][0]).not.toHaveProperty("entity");
  });
  it("leaves the failed notification recoverable when Auth proof has moved to a new mailbox", async () => {
    const { input } = fixture(); mocks.deliveryAllowed.mockResolvedValue(false);
    expect(await retryImportNotifications(input)).toMatchObject({ sent: 0, failed: 1 });
    expect(mocks.send).not.toHaveBeenCalled();
    mocks.deliveryAllowed.mockResolvedValue(true);
    expect(await retryImportNotifications(input)).toMatchObject({ sent: 1, failed: 0 });
  });
  it.each([
    ["unconfirmed delivery", { failure_reason: "EMAIL_DELIVERY_UNCONFIRMED" }],
    ["a claimed send that was never journaled", { status: "PENDING", failure_reason: "EMAIL_SEND_IN_PROGRESS", failed_at: null }],
    ["a pending notification without the queue journal", { status: "PENDING", failure_reason: null, failed_at: null }],
  ])("never blindly retries %s", async (_label, state) => {
    const { input, rows } = fixture(); Object.assign(rows.notifications[0], state);
    expect(await retryImportNotifications(input)).toMatchObject({ unconfirmed: 1, sent: 0 });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("waits before resuming a queued notification of a recent publication", async () => {
    const { input, rows } = fixture();
    Object.assign(rows.notifications[0], { status: "PENDING", failure_reason: "EMAIL_SEND_QUEUED", failed_at: null, created_at: new Date(NOW - 14 * 60_000).toISOString() });
    expect(await retryImportNotifications(input)).toMatchObject({ pending: 1, sent: 0, unconfirmed: 0 });
    expect(mocks.send).not.toHaveBeenCalled();
    expect(rows.notifications[0].failure_reason).toBe("EMAIL_SEND_QUEUED");
  });
  it("resumes a queued notification after the delay with its stable per-notification key", async () => {
    const { input, rows } = fixture();
    Object.assign(rows.notifications[0], { status: "PENDING", failure_reason: "EMAIL_SEND_QUEUED", failed_at: null, created_at: new Date(NOW - 16 * 60_000).toISOString() });
    mocks.send.mockImplementationOnce(async () => {
      // Claimed before the provider call.
      expect(rows.notifications[0]).toMatchObject({ status: "PENDING", failure_reason: "EMAIL_SEND_IN_PROGRESS" });
      return { data: { id: "provider" }, error: null };
    });
    expect(await retryImportNotifications(input)).toMatchObject({ sent: 1, pending: 0 });
    expect(mocks.send).toHaveBeenCalledWith(expect.objectContaining({ idempotencyKey: "payslip-notification/notification-0", to: "worker@example.com" }));
    expect(rows.notifications[0].status).toBe("SENT");
  });
  it("does not send a notification another retry claimed first", async () => {
    const { input, rows } = fixture();
    Object.assign(rows.notifications[0], { status: "PENDING", failure_reason: "EMAIL_SEND_QUEUED", failed_at: null });
    mocks.deliveryAllowed.mockImplementationOnce(async () => {
      rows.notifications[0].failure_reason = "EMAIL_SEND_IN_PROGRESS";
      return true;
    });
    expect(await retryImportNotifications(input)).toMatchObject({ skipped: 1, sent: 0 });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it("leaves a crashed retry unconfirmed instead of resending it", async () => {
    const { input, rows } = fixture(); mocks.markSent.mockRejectedValueOnce(new Error("DB unavailable")); mocks.markFailed.mockRejectedValueOnce(new Error("DB unavailable"));
    expect(await retryImportNotifications(input)).toMatchObject({ unconfirmed: 1, sent: 0 });
    expect(rows.notifications[0].failure_reason).toBe("EMAIL_SEND_IN_PROGRESS");
    expect(await retryImportNotifications(input)).toMatchObject({ unconfirmed: 1, sent: 0 });
    expect(mocks.send).toHaveBeenCalledOnce();
  });
  it("skips departed employees without an account", async () => {
    const { input, rows } = fixture(); rows.notifications[0].failure_reason = "Salarié parti sans compte activé : non notifié.";
    expect(await retryImportNotifications(input)).toMatchObject({ skipped: 1, failed: 0 });
    expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(["inactive", "unactivated", "changed-email", "disabled-profile"])("skips %s employees using current identity", async (condition) => {
    const { input, rows } = fixture();
    if (condition === "inactive") rows.employees[0].is_active = false;
    if (condition === "unactivated") rows.employees[0].profile_id = null;
    if (condition === "changed-email") rows.employees[0].email = "changed@example.com";
    if (condition === "disabled-profile") rows.profiles[0].is_active = false;
    expect(await retryImportNotifications(input)).toMatchObject({ skipped: 1 }); expect(mocks.send).not.toHaveBeenCalled();
  });
  it.each(["employee", "hr_central", "super_admin"])("rejects %s before privileged reads", async (role) => {
    const { input, createWriteSupabase } = fixture(); input.actor.role = role as typeof input.actor.role;
    await expect(retryImportNotifications(input)).rejects.toThrow(); expect(createWriteSupabase).not.toHaveBeenCalled();
  });
  it("rejects another agency before privileged reads", async () => {
    const { input, rows, createWriteSupabase } = fixture(); rows.payroll_imports[0].agency_id = "another";
    await expect(retryImportNotifications(input)).rejects.toThrow(); expect(createWriteSupabase).not.toHaveBeenCalled();
  });
  it("stops immediately when the daily quota is exhausted and preserves remaining failures", async () => {
    const { input } = fixture(25); mocks.send.mockRejectedValue(new EmailDeliveryError(false, true));
    expect(await retryImportNotifications(input)).toMatchObject({ failed: 1, remaining: 24, sent: 0 });
    expect(mocks.send).toHaveBeenCalledOnce();
  });
  it("records uncertainty if delivery succeeds but journal persistence fails", async () => {
    const { input } = fixture(); mocks.markSent.mockRejectedValueOnce(new Error("DB unavailable"));
    expect(await retryImportNotifications(input)).toMatchObject({ unconfirmed: 1, sent: 0 });
    expect(mocks.markFailed).toHaveBeenCalledWith(expect.anything(), { notificationId: "notification-0", failureReason: "EMAIL_DELIVERY_UNCONFIRMED" });
  });
  it("stops the lot at its first uncertain delivery instead of chaining timeouts", async () => {
    const { input } = fixture(25); mocks.send.mockRejectedValue(new EmailDeliveryError(true));
    expect(await retryImportNotifications(input)).toMatchObject({ unconfirmed: 1, remaining: 24, sent: 0 });
    expect(mocks.send).toHaveBeenCalledOnce();
  });

});
