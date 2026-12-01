import { beforeEach, describe, expect, it, vi } from "vitest";
vi.mock("server-only", () => ({}));
vi.mock("@/lib/env.server", () => ({ requireSupabaseServiceRoleKey: () => "private-test-signing-key" }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabaseClient: vi.fn() }));
import { hashAccessTicket, loginEmployeeWithPassword, normalizeLoginIdentifier, setEmployeePasswordWithTicket, validEmployeePassword } from "@/lib/auth/employee-password";

const identifier = "MP-0123456789ABCDEF";
const input = { identifier, ticket: "a".repeat(64), password: "Une longue phrase personnelle", ip: "local" };
const attempt = { attempt_id: "attempt-1", auth_user_id: "auth-1", profile_id: "profile-1", phone: "261340000001", revision: 1, is_new_user: true };
function clients() {
  const admin = { rpc: vi.fn(async (name: string) => {
    if (name === "assisted_access_rate_limit") return { data: { allowed: true }, error: null };
    if (name === "assisted_access_reserve") return { data: attempt, error: null };
    if (name === "assisted_access_login_target") return { data: { auth_user_id: attempt.auth_user_id, phone: attempt.phone }, error: null };
    return { data: true, error: null };
  }), auth: { admin: {
    createUser: vi.fn().mockResolvedValue({ data: { user: { id: "auth-1" } }, error: null }),
    updateUserById: vi.fn().mockResolvedValue({ data: { user: { id: "auth-1" } }, error: null }),
  } } };
  const session = { auth: {
    signInWithPassword: vi.fn().mockResolvedValue({ data: { user: { id: "auth-1" }, session: { access_token: "token" } }, error: null }),
    getClaims: vi.fn().mockResolvedValue({ data: { claims: { session_id: "session-1" } }, error: null }),
    signOut: vi.fn().mockResolvedValue({ error: null }),
  } };
  return { admin, session,
    typedAdmin: admin as unknown as Parameters<typeof setEmployeePasswordWithTicket>[1],
    sessionFactory: async () => session as unknown as Awaited<ReturnType<NonNullable<Parameters<typeof loginEmployeeWithPassword>[2]>>> };
}
beforeEach(() => vi.clearAllMocks());
describe("employee password native Auth orchestration", () => {
  it("rejects malformed identifiers before creating rate-limit keys", async () => {
    const c = clients();
    await expect(loginEmployeeWithPassword({ identifier: "random-value", password: "x", ip: "local" }, c.typedAdmin, c.sessionFactory)).resolves.toBe(false);
    await expect(setEmployeePasswordWithTicket({ ...input, identifier: "MP-NOTHEX" }, c.typedAdmin)).resolves.toBe("unavailable");
    expect(c.admin.rpc).not.toHaveBeenCalled();
  });
  it("validates 15 Unicode characters without trimming the password", () => {
    expect(validEmployeePassword("a".repeat(14))).toBe(false);
    expect(validEmployeePassword("😀".repeat(14))).toBe(false);
    expect(validEmployeePassword("😀".repeat(15))).toBe(true);
    expect(validEmployeePassword(" ".repeat(15))).toBe(true);
    expect(validEmployeePassword("a".repeat(72))).toBe(true);
    expect(validEmployeePassword("a".repeat(73))).toBe(false);
    expect(validEmployeePassword("é".repeat(36))).toBe(true);
    expect(validEmployeePassword("é".repeat(37))).toBe(false);
    expect(normalizeLoginIdentifier(" mp-0123456789abcdef ")).toBe(identifier);
  });
  it("rejects short passwords before the admin CREATE endpoint that bypasses native policy", async () => {
    const c = clients();
    expect(await setEmployeePasswordWithTicket({ ...input, password: "short12" }, c.typedAdmin)).toBe("unavailable");
    expect(c.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(c.admin.rpc).not.toHaveBeenCalledWith("assisted_access_reserve", expect.anything());
  });
  it("rejects >72 UTF-8 bytes before consuming the ticket without truncating a passphrase", async () => {
    const c = clients();
    expect(await setEmployeePasswordWithTicket({ ...input, password: "😀".repeat(19) }, c.typedAdmin)).toBe("unavailable");
    expect(c.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(c.admin.rpc).not.toHaveBeenCalledWith("assisted_access_reserve", expect.anything());
  });
  it("hashes the one-time ticket and creates the reserved UUID with an atomic private attempt marker", async () => {
    const c = clients(); expect(await setEmployeePasswordWithTicket(input, c.typedAdmin)).toBe("success");
    expect(c.admin.rpc).toHaveBeenCalledWith("assisted_access_reserve", { p_login_identifier: identifier, p_ticket_hash: hashAccessTicket(input.ticket) });
    expect(c.admin.auth.admin.createUser).toHaveBeenCalledWith({ id: "auth-1", phone: attempt.phone, phone_confirm: true, password: input.password, app_metadata: { assisted_access_attempt_id: "attempt-1" } });
    expect(c.admin.rpc).toHaveBeenLastCalledWith("assisted_access_finish", { p_attempt_id: "attempt-1", p_outcome: "SUCCEEDED" });
    expect(c.session.auth.signInWithPassword).not.toHaveBeenCalled();
    expect(JSON.stringify(c.admin.rpc.mock.calls)).not.toContain(input.ticket);
    expect(JSON.stringify(c.admin.rpc.mock.calls)).not.toContain(input.password);
  });
  it("updates the existing account without changing email or identity", async () => {
    const c = clients(); c.admin.rpc.mockImplementation(async (name) => ({ data: name === "assisted_access_rate_limit" ? { allowed: true } : name === "assisted_access_reserve" ? { ...attempt, is_new_user: false } : true, error: null }));
    expect(await setEmployeePasswordWithTicket(input, c.typedAdmin)).toBe("success");
    expect(c.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(c.admin.auth.admin.updateUserById).toHaveBeenCalledWith("auth-1", expect.not.objectContaining({ email: expect.anything() }));
  });
  it("does not reserve or configure after an exhausted persistent quota", async () => {
    const c = clients(); c.admin.rpc.mockResolvedValue({ data: { allowed: false }, error: null });
    expect(await setEmployeePasswordWithTicket(input, c.typedAdmin)).toBe("unavailable");
    expect(c.admin.rpc).toHaveBeenCalledTimes(1); expect(c.admin.auth.admin.createUser).not.toHaveBeenCalled();
  });
  it("keeps an ambiguous Auth response blocked and never replays its mutation", async () => {
    const c = clients(); c.admin.auth.admin.createUser.mockRejectedValue(new Error("timeout"));
    expect(await setEmployeePasswordWithTicket(input, c.typedAdmin)).toBe("indeterminate");
    expect(c.admin.auth.admin.createUser).toHaveBeenCalledTimes(1);
    expect(c.admin.rpc).toHaveBeenLastCalledWith("assisted_access_finish", { p_attempt_id: "attempt-1", p_outcome: "INDETERMINATE" });
  });
  it("does not declare success when database finalization is unconfirmed", async () => {
    const c = clients(); c.admin.rpc.mockImplementation(async (name) => ({ data: name === "assisted_access_rate_limit" ? { allowed: true } : name === "assisted_access_reserve" ? attempt : false, error: null }));
    expect(await setEmployeePasswordWithTicket(input, c.typedAdmin)).toBe("indeterminate");
    expect(c.admin.auth.admin.createUser).toHaveBeenCalledTimes(1);
  });
  it("classifies definitive Auth rejection without activating the account", async () => {
    const c = clients(); c.admin.auth.admin.createUser.mockResolvedValue({ data: { user: null }, error: { status: 422, message: "private" } });
    expect(await setEmployeePasswordWithTicket(input, c.typedAdmin)).toBe("unavailable");
    expect(c.admin.rpc).toHaveBeenLastCalledWith("assisted_access_finish", { p_attempt_id: "attempt-1", p_outcome: "FAILED" });
  });
  it("resolves the private phone only after quota and installs only a permitted SSR session", async () => {
    const c = clients(); expect(await loginEmployeeWithPassword(input, c.typedAdmin, c.sessionFactory)).toBe(true);
    expect(c.admin.rpc.mock.calls.map(([name]) => name)).toEqual(["assisted_access_rate_limit", "assisted_access_login_target", "assisted_access_session_allowed"]);
    expect(c.session.auth.signInWithPassword).toHaveBeenCalledWith({ phone: attempt.phone, password: input.password });
    expect(c.admin.rpc).toHaveBeenLastCalledWith("assisted_access_session_allowed", { p_auth_user_id: "auth-1", p_session_id: "session-1" });
  });
  it("removes cookies when the native session fails the database gate", async () => {
    const c = clients(); c.admin.rpc.mockImplementation(async (name) => ({ data: name === "assisted_access_rate_limit" ? { allowed: true } : name === "assisted_access_login_target" ? { auth_user_id: "auth-1", phone: attempt.phone } : false, error: null }));
    expect(await loginEmployeeWithPassword(input, c.typedAdmin, c.sessionFactory)).toBe(false);
    expect(c.session.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
  it("clears the newly created session on a network failure while checking authorization", async () => {
    const c = clients(); c.session.auth.getClaims.mockRejectedValue(new Error("network"));
    expect(await loginEmployeeWithPassword(input, c.typedAdmin, c.sessionFactory)).toBe(false);
    expect(c.session.auth.signOut).toHaveBeenCalledWith({ scope: "local" });
  });
  it("fails closed when the quota store is unreachable", async () => {
    const c = clients(); c.admin.rpc.mockRejectedValue(new Error("unavailable"));
    expect(await loginEmployeeWithPassword(input, c.typedAdmin, c.sessionFactory)).toBe(false);
    expect(c.session.auth.signInWithPassword).not.toHaveBeenCalled();
  });
  it("refuses login password suffixes past bcrypt's 72-byte limit", async () => {
    const c = clients();
    expect(await loginEmployeeWithPassword({ ...input, password: "a".repeat(72) + "ignored-suffix" }, c.typedAdmin, c.sessionFactory)).toBe(false);
    expect(c.session.auth.signInWithPassword).not.toHaveBeenCalled();
  });
});
