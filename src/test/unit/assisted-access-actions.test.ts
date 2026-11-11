import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ reconcile: vi.fn(), revalidate: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: mocks.revalidate }));
vi.mock("@/lib/employees/assisted-access", () => ({ reconcileAssistedAccess: mocks.reconcile, issueAssistedAccessTicket: vi.fn(), requestAssistedRecovery: vi.fn() }));
import { reconcileAccessAction } from "@/components/assisted-access/actions";
beforeEach(() => { vi.clearAllMocks(); });
function form() { const data = new FormData(); data.set("employeeId", "employee-1"); data.set("attemptId", "attempt-1"); return data; }
describe("assisted reconciliation operator result", () => {
  it("reports finalization only when the native mutation is proven complete", async () => {
    mocks.reconcile.mockResolvedValue("completed");
    expect(await reconcileAccessAction({}, form())).toEqual({ success: "Configuration vérifiée et finalisée." });
    expect(mocks.reconcile).toHaveBeenCalledWith("attempt-1", "employee-1");
  });
  it("refreshes the blocked dossier for reissue without claiming activation after a proven non-mutation", async () => {
    mocks.reconcile.mockResolvedValue("not_applied");
    const result = await reconcileAccessAction({}, form());
    expect(result.success).toBeUndefined(); expect(result.error).toBeUndefined();
    expect(result.notice).toContain("sans modification Auth"); expect(result.notice).toContain("nouveau ticket");
    expect(result.notice).toContain("aucune activation");
    expect(mocks.revalidate).toHaveBeenCalledWith("/manager/employees/employee-1/access");
    expect(mocks.revalidate).toHaveBeenCalledWith("/hr/employees/employee-1/access");
  });
  it("keeps an uncertain operation blocked without promising a fresh ticket", async () => {
    mocks.reconcile.mockResolvedValue("indeterminate");
    const result = await reconcileAccessAction({}, form());
    expect(result.success).toBeUndefined(); expect(result.notice).toContain("Aucune réémission n’est autorisée");
  });
});
