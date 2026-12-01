import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), manager: vi.fn(), rpc: vi.fn(), audit: vi.fn() }));
vi.mock("@/lib/env.public", () => ({ getPublicSupabaseConfig: () => ({ appUrl: "https://salary.example.test" }) }));
vi.mock("@/lib/admin/auth", () => ({ getCurrentActor: mocks.actor, getCurrentAgencyScopedActor: mocks.manager }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
vi.mock("@/lib/audit/server", () => ({ recordAuditEvent: mocks.audit }));

import { POST as approve } from "@/app/api/hr/imports/[importId]/departure-approval/route";
import { POST as cancel } from "@/app/api/imports/[importId]/cancel/route";
import { AUTH_REQUIRED_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { departureReviewPath } from "@/lib/payroll/manager-review";

const id = "00000000-0000-4000-8000-000000000001";
const context = { params: Promise.resolve({ importId: id }) };
function post(body: unknown = { confirmed: true, fingerprint: "a".repeat(32) }) {
  return new Request("http://internal/api", { method: "POST", headers: { "content-type": "application/json", origin: "https://salary.example.test" }, body: JSON.stringify(body) });
}
async function json(response: Response) { return await response.json() as { error?: { message: string; details?: { reason?: string } }; data?: unknown }; }

beforeEach(() => {
  vi.clearAllMocks();
  mocks.actor.mockResolvedValue({ id, role: "hr_central" });
  mocks.manager.mockResolvedValue({ id, agencyId: id, role: "agency_manager" });
  mocks.rpc.mockResolvedValue({ data: null, error: null });
  mocks.audit.mockResolvedValue(undefined);
});

describe("HR departure approval route", () => {
  it.each([
    ["PT409", 409, "STALE_REVIEW", /a changé/],
    ["P0002", 404, "NOT_PENDING", /n’attend plus de validation/],
    ["PT410", 409, "NO_DEPARTED", /ne contient plus de salarié parti/],
    ["PT422", 409, "IDENTITY_CONFLICT", /conflit d’identité/i],
  ])("maps %s to a distinct French message", async (code, status, reason, message) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "db" } });
    const response = await approve(post(), context);
    const body = await json(response);
    expect(response.status).toBe(status);
    expect(body.error?.details?.reason).toBe(reason);
    expect(body.error?.message).toMatch(message);
    expect(mocks.audit).not.toHaveBeenCalled();
  });

  it("records an audit event and still succeeds when auditing fails", async () => {
    mocks.audit.mockRejectedValueOnce(new Error("audit down"));
    const response = await approve(post(), context);
    expect(response.status).toBe(200);
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "PAYROLL_DEPARTURE_APPROVED", resourceId: id }));
  });

  it("requires the confirmation and an HR role, and reports an expired session", async () => {
    expect((await approve(post({ fingerprint: "a".repeat(32) }), context)).status).toBe(422);
    mocks.actor.mockResolvedValueOnce({ id, role: "agency_manager" });
    expect((await approve(post(), context)).status).toBe(403);
    mocks.actor.mockRejectedValueOnce(new Error(AUTH_REQUIRED_ERROR_MESSAGE));
    expect((await approve(post(), context)).status).toBe(401);
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});

describe("payroll import cancellation route", () => {
  it("cancels through the RPC and audits", async () => {
    const response = await cancel(post({}) as never, context);
    expect(response.status).toBe(200);
    expect(mocks.rpc).toHaveBeenCalledWith("cancel_payroll_import", { p_actor_id: id, p_import_id: id });
    expect(mocks.audit).toHaveBeenCalledWith(expect.objectContaining({ action: "PAYROLL_IMPORT_CANCELLED" }));
  });

  it.each([["PT409", 409], ["P0002", 404], ["42501", 403], ["XX000", 500]])("maps %s", async (code, status) => {
    mocks.rpc.mockResolvedValue({ data: null, error: { code, message: "db" } });
    expect((await cancel(post({}) as never, context)).status).toBe(status);
  });

  it("rejects foreign origins before authentication", async () => {
    const request = new Request("http://internal/api", { method: "POST", headers: { origin: "https://evil.example.test" } });
    expect((await cancel(request as never, context)).status).toBe(403);
    expect(mocks.manager).not.toHaveBeenCalled();
  });
});

describe("departure review path", () => {
  it("points HR to the review page of the import", () => {
    expect(departureReviewPath(id)).toBe(`/hr/payroll-departure-review/${id}`);
  });
});
