import { z } from "zod";

export const PublicationConfirmationSchema = z.object({
  confirmed: z.literal(true),
  fingerprint: z.string().regex(/^[a-f0-9]{32}$/),
}).strict();

export const ManualCorrectionSchema = z.object({
  expectedUpdatedAt: z.iso.datetime({ offset: true }),
  reason: z.string().trim().min(5).max(500),
  changes: z.object({
    grossAmount: z.number().finite().min(0).max(999999999999).optional(),
    deductionsTotal: z.number().finite().min(0).max(999999999999).optional(),
    netAmount: z.number().finite().min(-999999999999).max(999999999999).optional(),
    notes: z.string().max(1000).optional(),
  }).strict().refine((value) => Object.keys(value).length > 0),
}).strict();

export const PublicationReviewSchema = z.object({
  fingerprint: z.string().regex(/^[a-f0-9]{32}$/),
  recipients: z.array(z.object({
    employeeId: z.string(),
    employeeName: z.string(),
    email: z.email().nullable(),
    notificationMode: z.enum(["EMAIL", "MANUAL"]).optional(),
    departed: z.boolean().optional(),
    /** ISO date (YYYY-MM-DD) of the recorded departure, when departed. */
    departedOn: z.string().nullable().optional(),
    lifecycleState: z.enum(["CURRENT", "DEPARTED", "TO_REVIEW"]).nullable().optional(),
    hasAccount: z.boolean().optional(),
    nameDiffers: z.boolean().optional(),
  })),
  /** HR validation of the departed lines, bound to those lines only. */
  departureApproval: z.object({
    required: z.boolean(),
    approved: z.boolean(),
    approvedAt: z.string().nullable(),
    approvedByName: z.string().nullable(),
  }).optional(),
  /** Other imports of the same agency and period. */
  period: z.object({
    publishedImportCount: z.number().int().nonnegative(),
    pendingImportCount: z.number().int().nonnegative(),
  }).optional(),
});
export type PublicationReview = z.infer<typeof PublicationReviewSchema>;
export type PublicationRecipient = PublicationReview["recipients"][number];

/** HR page where departed payroll lines are validated. */
export function departureReviewPath(importId: string) {
  return `/hr/payroll-departure-review/${importId}`;
}

export const PayrollPublicationSummarySchema = z.object({
  publishedCount: z.number().int().nonnegative(),
  manualNotificationCount: z.number().int().nonnegative(),
  emailAcceptedCount: z.number().int().nonnegative(),
  emailFailedCount: z.number().int().nonnegative(),
  emailPendingCount: z.number().int().nonnegative(),
  departedWithoutAccountCount: z.number().int().nonnegative().optional(),
});
