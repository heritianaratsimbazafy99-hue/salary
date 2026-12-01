import { NextResponse } from "next/server";
import { getCurrentAgencyScopedActor } from "@/lib/admin/auth";
import { assertCanManagePayrollForAgency } from "@/lib/admin/permissions";
import { createClient } from "@/lib/supabase/server";
import { PublicationReviewSchema } from "@/lib/payroll/manager-review";
import { managerErrorResponse } from "@/lib/payroll/manager-route-errors";
import { z } from "zod";

const IMPORT_GONE_MESSAGE = "Import introuvable ou expiré. Revenez à la liste des imports.";

export async function GET(_request: Request, context: { params: Promise<{ importId: string }> }) {
  try {
    const actor = await getCurrentAgencyScopedActor();
    assertCanManagePayrollForAgency({ actorAgencyId: actor.agencyId, requestedAgencyId: actor.agencyId, role: actor.role });
    const { importId } = await context.params;
    if (!z.uuid().safeParse(importId).success) return NextResponse.json({ error: { message: "Import invalide." } }, { status: 422 });
    const client = await createClient();
    const { data: payrollImport } = await client.from("payroll_imports").select("id,status").eq("id", importId).eq("agency_id", actor.agencyId).single();
    if (!payrollImport) return NextResponse.json({ error: { message: IMPORT_GONE_MESSAGE, details: { reason: "IMPORT_NOT_FOUND" } } }, { status: 404 });
    if (payrollImport.status !== "READY_FOR_PREVIEW") return NextResponse.json({ error: { message: "Cet import n’est plus en attente de publication. Rechargez la page.", details: { reason: "IMPORT_LOCKED" } } }, { status: 409 });
    const { data, error } = await client.rpc("review_payroll_import", { p_import_id: importId });
    if (error) throw error;
    // The RPC returns null once the import passed its one-year retention.
    if (data == null) return NextResponse.json({ error: { message: IMPORT_GONE_MESSAGE, details: { reason: "IMPORT_NOT_FOUND" } } }, { status: 404 });
    return NextResponse.json({ data: PublicationReviewSchema.parse(data) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) { return managerErrorResponse(error); }
}
