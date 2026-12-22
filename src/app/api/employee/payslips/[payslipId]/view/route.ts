import { NextResponse } from "next/server";

import { recordPayslipView } from "@/lib/payslips/views";
import { createClient } from "@/lib/supabase/server";

export const runtime = "nodejs";

/**
 * Sent by the employee payslip page once a payslip is actually displayed (never on
 * prefetch). The session cookie is SameSite, and the database only journals the
 * caller's own current payslip. Always answers 204 so it reveals nothing.
 */
export async function POST(_request: Request, { params }: { params: Promise<{ payslipId: string }> }) {
  const { payslipId } = await params;
  const supabase = await createClient();
  await recordPayslipView(supabase, payslipId);
  return new NextResponse(null, { status: 204, headers: { "cache-control": "private, no-store" } });
}
