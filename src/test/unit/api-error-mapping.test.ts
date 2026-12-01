import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

import { AUTH_REQUIRED_ERROR_MESSAGE, FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { hrRpcErrorMessage } from "@/lib/hr/errors";
import { managerErrorResponse, mapManagerError } from "@/lib/payroll/manager-route-errors";

const mocks = vi.hoisted(() => ({ actor: vi.fn(), hr: vi.fn(), client: vi.fn(), admin: vi.fn(), resolve: vi.fn() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/admin/auth", () => ({ getCurrentAgencyScopedActor: mocks.actor, requireCanManageHrReferential: mocks.hr }));
vi.mock("@/lib/supabase/server", () => ({ createClient: mocks.client }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mocks.admin }));
vi.mock("@/lib/audit/server", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/payroll/mapping-resolution", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/payroll/mapping-resolution")>()),
  resolveImportColumnMappings: mocks.resolve,
}));

const AGENCY = "00000000-0000-4000-8000-000000000002";
const ACTOR = "00000000-0000-4000-8000-000000000001";
const IMPORT = "00000000-0000-4000-8000-000000000003";

beforeEach(() => {
  vi.resetAllMocks();
  mocks.actor.mockResolvedValue({ id: ACTOR, role: "agency_manager", agencyId: AGENCY });
  mocks.hr.mockResolvedValue({ id: ACTOR, role: "hr_central" });
});

describe("manager route errors", () => {
  it.each([
    [{ code: "42501", message: "Import expiré." }, 410, "IMPORT_EXPIRED", /a expiré/],
    [{ code: "42501", message: "Une fiche publiée est immuable." }, 409, "IMPORT_LOCKED", /déjà publié/],
    [{ code: "42501", message: "Action non autorisee." }, 403, "FORBIDDEN", /^Accès refusé/],
    [{ code: "P0002", message: "Ligne introuvable." }, 404, "ROW_NOT_FOUND", /^Ligne introuvable/],
    [{ code: "P0002", message: "Import introuvable." }, 404, "IMPORT_NOT_FOUND", /^Import introuvable/],
    [{ code: "22023", message: "Montant invalide." }, 422, "INVALID_CORRECTION", /^Montant invalide/],
    [{ code: "22023", message: "Note invalide." }, 422, "INVALID_CORRECTION", /1 000 caractères/],
    [{ code: "PT409", message: "La ligne a changé." }, 409, "STALE_ROW", /modifiée entre-temps/],
    [{ code: "PT409", message: "Import non modifiable." }, 409, "IMPORT_LOCKED", /plus modifiable/],
    [{ code: "P0001", message: "Import is not ready for publication." }, 409, "IMPORT_LOCKED", /plus en attente/],
    [{ code: "PT422", message: "Conflit d’identité. Vérifiez le dossier salarié." }, 422, "IDENTITY_CONFLICT", /Conflit d’identité/],
    [{ code: "XX000", message: "relation secret does not exist" }, 500, "INTERNAL", /^Le serveur/],
  ])("maps %o to a precise French answer", async (error, status, reason, message) => {
    const mapped = mapManagerError(error);
    expect(mapped).toMatchObject({ status, reason });
    expect(mapped.message).toMatch(message);
    const response = managerErrorResponse(error);
    expect(response.status).toBe(status);
    const body = await response.json();
    expect(body.error).toMatchObject({ details: { reason } });
    expect(body.error.message).not.toMatch(/secret/);
  });

  it("maps the application auth guards", () => {
    expect(mapManagerError(new Error(AUTH_REQUIRED_ERROR_MESSAGE))).toMatchObject({ status: 401, reason: "AUTH_REQUIRED" });
    expect(mapManagerError(new Error(FORBIDDEN_ERROR_MESSAGE))).toMatchObject({ status: 403, reason: "FORBIDDEN" });
  });
});

describe("HR RPC conflicts", () => {
  it("explains identity dependencies instead of a stale page", () => {
    expect(hrRpcErrorMessage({ code: "PT409", message: "identity_dependencies" }, "x")).toMatch(/import de paie non publié.*Publiez ou annulez cet import avant de modifier le matricule/);
    expect(hrRpcErrorMessage({ code: "PT409", message: "stale_revision" }, "x")).toMatch(/Rechargez/);
  });

  it("surfaces the dedicated message when HR approves a matricule change", async () => {
    const { decideAgencyEmployeeChange } = await import("@/lib/employees/agency-management");
    mocks.admin.mockReturnValue({ rpc: vi.fn(async () => ({ error: { code: "PT409", message: "identity_dependencies" } })) });
    await expect(decideAgencyEmployeeChange({ requestId: IMPORT, revision: 1, decision: "APPROVE", reason: "Correction validée" }))
      .rejects.toThrow("Un import de paie non publié (ou une invitation en attente) contient ce salarié. Publiez ou annulez cet import avant de modifier le matricule.");
  });
});

describe("GET /api/imports/[importId]/review", () => {
  function reviewClient(rpcData: unknown) {
    const single = vi.fn(async () => ({ data: { id: IMPORT, status: "READY_FOR_PREVIEW" }, error: null }));
    const query = { select: () => query, eq: () => query, single };
    return { from: () => query, rpc: vi.fn(async () => ({ data: rpcData, error: null })) };
  }

  it("answers 404 in French when the RPC returns null for an expired import", async () => {
    mocks.client.mockResolvedValue(reviewClient(null));
    const { GET } = await import("@/app/api/imports/[importId]/review/route");
    const response = await GET(new Request("http://localhost"), { params: Promise.resolve({ importId: IMPORT }) });
    expect(response.status).toBe(404);
    await expect(response.json()).resolves.toMatchObject({ error: { message: "Import introuvable ou expiré. Revenez à la liste des imports." } });
  });
});

describe("POST /api/imports/[importId]/mappings", () => {
  function mappingRequest(body: unknown) {
    return { json: async () => body } as unknown as NextRequest;
  }

  it("accepts an empty list to finalise an import whose columns are all mapped", async () => {
    mocks.resolve.mockResolvedValue({ importId: IMPORT, mappedColumnCount: 0, status: "READY_FOR_PREVIEW" });
    const { POST } = await import("@/app/api/imports/[importId]/mappings/route");
    const response = await POST(mappingRequest({ mappings: [] }), { params: Promise.resolve({ importId: IMPORT }) });
    expect(response.status).toBe(200);
    expect(mocks.resolve).toHaveBeenCalledWith(expect.objectContaining({ mappings: [] }));
  });

  it("answers conflicts and validation errors in French", async () => {
    const { ResolveMappingConflictError, ResolveMappingValidationError } = await import("@/lib/payroll/mapping-resolution");
    const { POST } = await import("@/app/api/imports/[importId]/mappings/route");
    mocks.resolve.mockRejectedValueOnce(new ResolveMappingConflictError("READY_FOR_PREVIEW"));
    const conflict = await POST(mappingRequest({ mappings: [] }), { params: Promise.resolve({ importId: IMPORT }) });
    expect(conflict.status).toBe(409);
    await expect(conflict.json()).resolves.toMatchObject({ error: { message: "Cet import n’attend plus d’association de colonnes. Rechargez la page." } });

    mocks.resolve.mockRejectedValueOnce(new ResolveMappingValidationError("Associez chaque colonne non reconnue à une catégorie avant de continuer (1 restante)."));
    const invalid = await POST(mappingRequest({ mappings: [] }), { params: Promise.resolve({ importId: IMPORT }) });
    expect(invalid.status).toBe(422);
    await expect(invalid.json()).resolves.toMatchObject({ error: { message: expect.stringMatching(/^Associez chaque colonne/) } });

    const malformed = await POST(mappingRequest({ mappings: "x" }), { params: Promise.resolve({ importId: IMPORT }) });
    expect(malformed.status).toBe(422);
    await expect(malformed.json()).resolves.toMatchObject({ error: { message: expect.stringMatching(/^Associations invalides/) } });
  });
});
