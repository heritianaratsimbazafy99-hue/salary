"use client";

import { useEffect } from "react";

/**
 * Journals the opening of a displayed payslip once per page view. Runs after
 * hydration only, so link prefetching never counts as a consultation.
 */
export function PayslipViewTracker({ payslipId }: { payslipId: string }) {
  useEffect(() => {
    if (typeof fetch !== "function") return;
    void fetch(`/api/employee/payslips/${encodeURIComponent(payslipId)}/view`, {
      method: "POST",
      cache: "no-store",
      keepalive: true,
    }).catch(() => undefined);
  }, [payslipId]);
  return null;
}
