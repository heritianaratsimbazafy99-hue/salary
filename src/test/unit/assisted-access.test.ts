import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ actor: vi.fn(), rpc: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/auth", () => ({ getCurrentActor: mocks.actor }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));
import { assistedEnrollmentEnabled, getAssistedAccessStatus, issueAssistedAccessTicket, reconcileAssistedAccess, requestAssistedRecovery } from "@/lib/employees/assisted-access";
const employeeId = "11111111-1111-4111-8111-111111111111";
const agencyId = "22222222-2222-4222-8222-222222222222";
const input = { employeeId, phone: "+261340000001", verificationMethod: "IN_PERSON_UNLOCKED_PHONE", reason: "Titulaire présent", purpose: "ACTIVATION", identityVerified: true, possessionVerified: true, personalNumber: true };
beforeEach(() => { vi.clearAllMocks(); mocks.actor.mockResolvedValue({ id: "actor-1", role: "agency_manager" }); mocks.rpc.mockResolvedValue({ data: { ticket: "secret", login_identifier: "MP-0123456789ABCDEF", expires_at: "2026-11-12T00:00:00Z", revision: 1 }, error: null }); });
describe("assisted access operator boundaries", () => {
  it("requires all three manual attestations and a real international phone", async () => {
    await expect(issueAssistedAccessTicket({ ...input, possessionVerified: false })).rejects.toThrow();
    await expect(issueAssistedAccessTicket({ ...input, phone: "0340000001" })).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("forwards the authenticated operator and proof without changing requested access mode itself", async () => {
    await expect(issueAssistedAccessTicket(input)).resolves.toHaveProperty("ticket", "secret");
    expect(mocks.rpc).toHaveBeenCalledWith("assisted_access_issue", { p_actor_id: "actor-1", p_employee_id: employeeId, p_phone: input.phone, p_verification_method: input.verificationMethod, p_reason: input.reason, p_purpose: "ACTIVATION" });
  });
  it("prevents an agency operator issuing recovery or phone-change tickets", async () => {
    for (const purpose of ["RECOVERY", "PHONE_CHANGE"]) await expect(issueAssistedAccessTicket({ ...input, purpose })).rejects.toThrow();
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
  it("allows RH recovery even when first enrollment is disabled", async () => {
    mocks.actor.mockResolvedValue({ id: "hr-1", role: "hr_central" });
    await issueAssistedAccessTicket({ ...input, purpose: "RECOVERY" });
    expect(mocks.rpc).toHaveBeenCalledTimes(1);
    expect(mocks.rpc).toHaveBeenCalledWith("assisted_access_issue", expect.objectContaining({ p_actor_id: "hr-1", p_purpose: "RECOVERY" }));
  });
  it("never exposes another person's contact through a collision error", async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: "phone collision +261340000999" } });
    await expect(issueAssistedAccessTicket(input)).rejects.not.toThrow("+261340000999");
  });
  it("exposes only masked contact fields from the operator status DTO", async () => {
    mocks.rpc.mockResolvedValue({ data: { state: "ACTIVE", phone: "+261340000001", masked_phone: "+261••••0001", ticket_hash: "private", login_identifier: "MP-0123456789ABCDEF", revision: 2 }, error: null });
    expect(await getAssistedAccessStatus(employeeId)).toEqual({ state: "ACTIVE", masked_phone: "+261••••0001", login_identifier: "MP-0123456789ABCDEF", revision: 2, pending_attempt_id: null });
  });
  it("reads the agency pilot flag from the database and fails closed", async () => {
    mocks.rpc.mockResolvedValue({ data: true, error: null });
    expect(await assistedEnrollmentEnabled(agencyId)).toBe(true);
    expect(mocks.rpc).toHaveBeenCalledWith("assisted_access_enrollment_enabled", { p_actor_id: "actor-1", p_agency_id: agencyId });
    mocks.rpc.mockResolvedValue({ data: true, error: { message: "unavailable" } });
    expect(await assistedEnrollmentEnabled(agencyId)).toBe(false);
  });
  it("agency recovery only files a scoped request", async () => {
    await requestAssistedRecovery(employeeId, "Mot de passe perdu");
    expect(mocks.rpc).toHaveBeenCalledWith("assisted_access_request_recovery", { p_actor_id: "actor-1", p_employee_id: employeeId, p_reason: "Mot de passe perdu" });
  });
  it("reconciliation is RH-only and never replays Auth", async () => {
    await expect(reconcileAssistedAccess(employeeId, employeeId)).rejects.toThrow(); expect(mocks.rpc).not.toHaveBeenCalled();
    mocks.actor.mockResolvedValue({ id: "hr-1", role: "hr_central" });
    mocks.rpc.mockResolvedValueOnce({ data: { pending_attempt_id: employeeId }, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: { state: "BLOCKED", pending_attempt_id: employeeId }, error: null });
    expect(await reconcileAssistedAccess(employeeId, employeeId)).toBe("indeterminate");
    expect(mocks.rpc).toHaveBeenCalledWith("assisted_access_reconcile", { p_actor_id: "hr-1", p_attempt_id: employeeId });
  });
  it("distinguishes a safely closed unapplied attempt from a still-uncertain result", async () => {
    mocks.actor.mockResolvedValue({ id: "hr-1", role: "hr_central" });
    mocks.rpc.mockResolvedValueOnce({ data: { pending_attempt_id: employeeId }, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: { state: "BLOCKED", pending_attempt_id: null }, error: null });
    expect(await reconcileAssistedAccess(employeeId, employeeId)).toBe("not_applied");
    expect(mocks.rpc).toHaveBeenLastCalledWith("assisted_access_status", { p_actor_id: "hr-1", p_employee_id: employeeId });
  });
  it("does not interpret failed status reads as proof that no Auth mutation was applied", async () => {
    mocks.actor.mockResolvedValue({ id: "hr-1", role: "hr_central" });
    mocks.rpc.mockResolvedValueOnce({ data: { pending_attempt_id: employeeId }, error: null })
      .mockResolvedValueOnce({ data: false, error: null })
      .mockResolvedValueOnce({ data: null, error: { message: "network" } });
    expect(await reconcileAssistedAccess(employeeId, employeeId)).toBe("indeterminate");
  });
  it("refuses to classify a reconciliation against another displayed employee", async () => {
    mocks.actor.mockResolvedValue({ id: "hr-1", role: "hr_central" });
    mocks.rpc.mockResolvedValueOnce({ data: { state: "ACTIVE", pending_attempt_id: null }, error: null });
    await expect(reconcileAssistedAccess(employeeId, employeeId)).rejects.toThrow("tentative");
    expect(mocks.rpc).not.toHaveBeenCalledWith("assisted_access_reconcile", expect.anything());
  });
  it("refuses employee and scoped roles as assisted-access operators", async () => {
    for (const role of ["employee", "team_manager", "client_viewer"]) {
      mocks.actor.mockResolvedValue({ id: "unprivileged", role });
      await expect(issueAssistedAccessTicket(input)).rejects.toThrow();
    }
    expect(mocks.rpc).not.toHaveBeenCalled();
  });
});
