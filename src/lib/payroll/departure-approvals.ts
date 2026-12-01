import "server-only";

import { z } from "zod";

import { createClient } from "@/lib/supabase/server";

const PendingDepartureApprovalSchema = z.object({
  import_id: z.string(),
  agency_id: z.string(),
  agency_name: z.string(),
  source_filename: z.string(),
  period_start: z.string(),
  period_end: z.string(),
  departed_count: z.number().int().nonnegative(),
  created_at: z.string(),
});

export type PendingDepartureApproval = {
  importId: string;
  agencyId: string;
  agencyName: string;
  sourceFilename: string;
  periodStart: string;
  periodEnd: string;
  departedCount: number;
  createdAt: string;
};

/** Imports waiting for an HR validation of their departed-employee lines (HR session only). */
export async function listPendingDepartureApprovals(): Promise<PendingDepartureApproval[]> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("hr_pending_departure_approvals");
  if (error) throw new Error("Impossible de charger les validations de paie en attente.");
  return z.array(PendingDepartureApprovalSchema).parse(data ?? []).map((row) => ({
    importId: row.import_id,
    agencyId: row.agency_id,
    agencyName: row.agency_name,
    sourceFilename: row.source_filename,
    periodStart: row.period_start,
    periodEnd: row.period_end,
    departedCount: row.departed_count,
    createdAt: row.created_at,
  }));
}
