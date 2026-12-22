import * as Sentry from "@sentry/nextjs";
import type { SupabaseClient } from "@supabase/supabase-js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Journals that the signed-in employee opened (or downloaded) one of their own
 * payslips: first and last consultation of the current version only, without pay
 * data or IP address. The database ignores any payslip that is not the caller's.
 * Never blocks the employee: a journaling failure is only reported to monitoring.
 */
export async function recordPayslipView(supabase: Pick<SupabaseClient, "rpc">, payslipId: string): Promise<boolean> {
  if (!UUID_PATTERN.test(payslipId)) return false;
  try {
    const { data, error } = await supabase.rpc("record_payslip_view", { p_payslip_id: payslipId });
    if (error) {
      Sentry.captureMessage("Payslip view journaling failed", { level: "warning", tags: { area: "payslip-views" }, extra: { code: error.code } });
      return false;
    }
    return data === true;
  } catch (error) {
    Sentry.captureException(error, { tags: { area: "payslip-views" } });
    return false;
  }
}
