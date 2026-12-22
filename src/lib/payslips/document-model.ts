import { brandDisplayName } from "@/lib/brand/brand";

import type { EmployeePayslip } from "./employee";

export type PayslipDocumentModel = EmployeePayslip & {
  /** Document title naming its issuer, e.g. "Fiche de paie interne · Madajob". */
  companyLabel: string;
  /** Issuer as written in running text: the managing entity, or the group. */
  issuerName: string;
};

export function toPayslipDocumentModel(payslip: EmployeePayslip): PayslipDocumentModel {
  for (const value of [payslip.grossAmount, payslip.deductionsTotal, payslip.netAmount]) {
    if (!Number.isFinite(value)) throw new Error("Montant de fiche invalide.");
  }
  // Fixtures and older callers may omit the field: unknown means the group.
  const managingEntity = payslip.managingEntity ?? null;
  const issuerName = brandDisplayName(managingEntity);
  return {
    ...payslip,
    managingEntity,
    payItems: payslip.payItems.map((item) => ({ ...item })),
    companyLabel: `Fiche de paie interne · ${issuerName}`,
    issuerName,
  };
}
