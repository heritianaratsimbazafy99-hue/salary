import { z } from "zod";
import { EmployeeIdSchema } from "./identity";

export class EmployeeImportInputError extends Error {}

export const EMPLOYEE_IMPORT_MAX_BYTES = 4 * 1024 * 1024;
export const EMPLOYEE_IMPORT_MAX_ROWS = 1000;
export const EmployeeAccessModeSchema = z.enum(["EMAIL_LINK", "ASSISTED_PASSWORD"]);
export const EmployeeNotificationModeSchema = z.enum(["EMAIL", "MANUAL"]);
export const EmployeeOptionalEmailSchema = z.preprocess((value) => value === "" || value == null ? null : value, z.string().trim().toLowerCase().max(254).pipe(z.email("L’email est invalide.")).nullable());
export const EmployeeImportIdentitySchema = z.object({
  matricule: EmployeeIdSchema,
  nom_complet: z.string().trim().min(1, "Le nom complet est obligatoire.").max(160),
  email: EmployeeOptionalEmailSchema,
  requested_access_mode: EmployeeAccessModeSchema.default("EMAIL_LINK"),
  notification_mode: EmployeeNotificationModeSchema.default("EMAIL"),
}).strict().superRefine((row, ctx) => {
  if (!row.email && (row.requested_access_mode === "EMAIL_LINK" || row.notification_mode === "EMAIL")) ctx.addIssue({ code: "custom", path: ["email"], message: "Un email est obligatoire pour l’accès ou les notifications par email." });
});
export type EmployeeImportRow = {
  row_number: number;
  matricule: string;
  nom_complet: string;
  email: string | null;
  requested_access_mode?: "EMAIL_LINK" | "ASSISTED_PASSWORD";
  notification_mode?: "EMAIL" | "MANUAL";
  issues: string[];
};
export type EmployeeImportReportRow = EmployeeImportRow & {
  classification: "CREATE" | "IDENTICAL" | "CONFLICT" | "DUPLICATE" | "ARCHIVED" | "DISABLED" | "INVALID" | "EXCLUDED";
  employee_uuid: string | null;
  expected_revision: number | null;
};
export type EmployeeImportReport = {
  id: string; status: "READY" | "INVALID" | "COMMITTED"; fingerprint: string;
  created_at: string; expires_at: string; committed_at: string | null;
  created_count: number; rows: EmployeeImportReportRow[];
};
export const EmployeeImportReviewSchema = z.object({
  excluded: z.array(z.number().int().min(2)).max(1000),
  fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
}).strict();
