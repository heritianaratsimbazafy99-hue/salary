import { PayrollPublicationSummarySchema, PublicationReviewSchema, type PublicationReview } from "@/lib/payroll/manager-review";
import { CancelImportButton } from "@/components/imports/CancelImportButton";
import { DepartedPayrollNotice } from "@/components/imports/DepartedPayrollNotice";
import { ManualPayrollAnnouncement } from "@/components/imports/ManualPayrollAnnouncement";
import Link from "next/link";
import type { Metadata } from "next";
import { AlertTriangle, ArrowLeft, CheckCircle2, Eye, FileSpreadsheet, Info, Send, Shuffle } from "lucide-react";

import { ExportDownload } from "@/components/exports/ExportDownload";
import { notFound, redirect } from "next/navigation";

import { ColumnMappingForm } from "@/components/imports/ColumnMappingForm";
import { ImportReport } from "@/components/imports/ImportReport";
import { PayslipPreviewTable } from "@/components/imports/PayslipPreviewTable";
import { PublicationTracking, TRACKING_SECTION_ID } from "@/components/imports/PublicationTracking";
import { RetryNotificationsButton } from "@/components/imports/RetryNotificationsButton";
import { ResendInvitationsButton } from "@/components/imports/ResendInvitationsButton";
import { PublishImportButton } from "@/components/imports/PublishImportButton";
import { UploadStepper } from "@/components/imports/UploadStepper";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatPeriod } from "@/components/ui/format";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { Panel } from "@/components/ui/Surface";
import { getCurrentAgencyScopedActor } from "@/lib/admin/auth";
import { loadBrandScope } from "@/lib/brand/scope";
import {
  AUTH_REQUIRED_ERROR_MESSAGE,
  FORBIDDEN_ERROR_MESSAGE,
  assertCanManagePayrollForAgency,
} from "@/lib/admin/permissions";
import {
  loadPublicationTracking,
  parsePageNumber,
  parseTrackingFilter,
  type TrackingFilter,
  type TrackingRow,
} from "@/lib/payroll/publication-tracking";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Rapport d’import" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PageProps = {
  params: Promise<{ importId: string }>;
  searchParams?: Promise<{ publication?: string; filtre?: string; page?: string }>;
};

const PENDING_STATUSES = ["UPLOADED", "NEEDS_MAPPING", "READY_FOR_PREVIEW"];
type ImportRecord = {
  agency_id?: unknown;
  id?: unknown;
  invalid_row_count?: unknown;
  period_end?: unknown;
  period_start?: unknown;
  source_filename?: unknown;
  status?: unknown;
  superseded_reason?: unknown;
  unknown_employee_count?: unknown;
  valid_row_count?: unknown;
};

type ImportErrorRecord = {
  error_code?: unknown;
  field_name?: unknown;
  message?: unknown;
  row_number?: unknown;
};

type ImportRowRecord = {
  employee_id?: unknown;
  employee_name?: unknown;
  has_manual_adjustments?: unknown;
  id?: unknown;
  normalized_data?: unknown;
  raw_unknown_columns?: unknown;
  updated_at?: unknown;
};

type ImportDetail = {
  agencyId: string;
  id: string;
  invalidRowCount: number;
  periodEnd: string;
  periodStart: string;
  sourceFilename: string;
  status: string;
  supersededReason: string | null;
  unknownEmployeeCount: number;
  validRowCount: number;
};

type ImportReportError = {
  errorCode?: string;
  fieldName: string;
  message: string;
  rowNumber: number;
};

type PreviewRow = {
  updatedAt?: string;
  notes?: string;
  deductionsTotal: number;
  employeeId: string;
  employeeName: string;
  grossAmount: number;
  hasManualAdjustments: boolean;
  id: string;
  netAmount: number;
  rawUnknownColumns: Record<string, unknown>;
};

export default async function ImportDetailPage({ params, searchParams }: PageProps) {
  const { importId } = await params;
  const query = await searchParams;
  const publicationOutcome = query?.publication;
  const trackingFilter = parseTrackingFilter(query?.filtre);
  const trackingPage = parsePageNumber(query?.page);
  const normalizedImportId = importId.trim();
  if (!UUID_PATTERN.test(normalizedImportId)) {
    notFound();
  }

  const actor = await requireManagerActor();
  if (!actor) return <ForbiddenManagerAccess />;

  const supabase = await createClient();
  const payrollImport = await loadPayrollImportDetail(supabase, {
    agencyId: actor.agencyId,
    importId: normalizedImportId,
  });

  if (!payrollImport) {
    notFound();
  }

  const [errors, previewRows] = await Promise.all([
    loadPayrollImportErrors(supabase, normalizedImportId),
    loadPayrollImportRows(supabase, {
      agencyId: actor.agencyId,
      importId: normalizedImportId,
    }),
  ]);
  const allUnknownColumns = uniqueSortedColumns(
    previewRows.flatMap((row) => Object.keys(row.rawUnknownColumns)),
  );
  const mappedColumns = await loadMappedColumns(supabase, actor.agencyId, allUnknownColumns);
  // Names the issuing entity in the announcement the manager copies; null (neutral wording) if unknown.
  const issuer = (await loadBrandScope(supabase)).byAgency.get(actor.agencyId) ?? null;
  const unknownColumns = allUnknownColumns.filter((column) => !mappedColumns.has(column));

  const isPublished = ["PUBLISHED", "SUPERSEDED"].includes(payrollImport.status);
  const summaryResponse = isPublished ? await supabase.rpc("payroll_publication_summary", { p_import_id: payrollImport.id }) : null;
  const parsedSummary = PayrollPublicationSummarySchema.safeParse(summaryResponse?.error ? null : summaryResponse?.data);
  const summary = parsedSummary.success ? parsedSummary.data : null;
  const tracking = isPublished ? await loadTrackingSafely(supabase, payrollImport.id, payrollImport.agencyId) : null;
  const trackingHref = ({ filter, page }: { filter: TrackingFilter; page: number }) => {
    const params = new URLSearchParams();
    if (filter !== "all") params.set("filtre", filter);
    if (page > 1) params.set("page", String(page));
    const search = params.toString();
    return `/manager/imports/${payrollImport.id}${search ? `?${search}` : ""}#${TRACKING_SECTION_ID}`;
  };
  const isPending = PENDING_STATUSES.includes(payrollImport.status);
  const review = payrollImport.status === "READY_FOR_PREVIEW" ? await loadReview(supabase, payrollImport.id) : null;

  return (
    <AppShell role={actor.role}>
      <div className="flex flex-col gap-6 sm:gap-8">
        <Link
          className="-mb-2 inline-flex w-fit items-center gap-1.5 rounded-lg text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
          href="/manager/imports"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Tous les imports
        </Link>
        <PageHeader
          eyebrow="Espace manager"
          title="Rapport d'import"
          icon={FileSpreadsheet}
          description={`${payrollImport.sourceFilename} · ${formatPeriod(payrollImport.periodStart, payrollImport.periodEnd)}`}
          actions={
            payrollImport.status === "READY_FOR_PREVIEW" ? (
              <PublishImportButton importId={payrollImport.id} />
            ) : (
              <span className="rounded-full bg-surface p-1 shadow-[var(--shadow-sm)]">
                <StatusBadge status={payrollImport.status} />
              </span>
            )
          }
        />

        <UploadStepper currentStep={currentStepForStatus(payrollImport.status)} />
        {payrollImport.status === "PUBLISHED" && publicationOutcome === "ok" ? <p role="status" className="flex items-start gap-2.5 rounded-2xl border border-success/40 bg-success/[0.06] px-4 py-3 text-sm leading-6"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />Publication terminée. Le détail des envois figure ci-dessous.</p> : null}
        {payrollImport.status === "PUBLISHED" && publicationOutcome === "incomplete" ? <p role="alert" className="flex items-start gap-2.5 rounded-2xl border border-amber/50 bg-amber/10 px-4 py-3 text-sm leading-6"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />Les fiches sont publiées, mais certains emails n’ont pas pu être préparés. Utilisez « Réessayer les emails en échec » ci-dessous.</p> : null}
        {payrollImport.status === "SUPERSEDED" ? <p role="status" className="flex items-start gap-2.5 rounded-2xl bg-muted px-4 py-3 text-sm leading-6"><Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />{payrollImport.supersededReason === "CANCELLED" ? "Cet import a été annulé : il ne sera pas publié." : "Cet import a été remplacé par un autre import publié pour la même période."}</p> : null}
        {review ? <DepartedPayrollNotice importId={payrollImport.id} review={review} /> : null}
        {review?.period && (review.period.publishedImportCount > 0 || review.period.pendingImportCount > 0) ? <div className="flex items-start gap-2.5 rounded-2xl border border-teal/30 bg-teal/[0.06] px-4 py-3 text-sm leading-6"><Info className="mt-0.5 size-4 shrink-0 text-teal" aria-hidden="true" /><p>{review.period.publishedImportCount > 0 ? "Une paie est déjà publiée pour cette période. Publier celle-ci créera une nouvelle version des fiches et renverra un email aux salariés. " : ""}{review.period.pendingImportCount > 0 ? `${review.period.pendingImportCount === 1 ? "Un autre import de cette période est" : `${review.period.pendingImportCount} autres imports de cette période sont`} en attente : il${review.period.pendingImportCount === 1 ? " sera remplacé" : "s seront remplacés"} à la publication de celui-ci, ou annulez celui qui est en trop.` : ""}</p></div> : null}
        {isPending ? <CancelImportButton importId={payrollImport.id} /> : null}
        <ImportReport
          errors={errors}
          invalidRowCount={payrollImport.invalidRowCount}
          unknownEmployeeCount={payrollImport.unknownEmployeeCount}
          validRowCount={payrollImport.validRowCount}
        />

        {isPublished ? (
          <Panel
            icon={Send}
            tone="teal"
            title="Après publication"
            description="Relancez les salariés qui n'ont pas encore reçu ou ouvert leur accès."
          >
            {summary ? <dl aria-label="Résultat de publication" className="mb-4 grid gap-3 text-sm sm:grid-cols-3">
              <div><dt>Fiches publiées</dt><dd>{summary.publishedCount}</dd></div>
              <div><dt>Emails acceptés</dt><dd>{summary.emailAcceptedCount}</dd></div>
              <div><dt>Emails en échec</dt><dd>{summary.emailFailedCount}</dd></div>
              <div><dt>Emails en attente</dt><dd>{summary.emailPendingCount}</dd></div>
              <div><dt>Salariés à informer manuellement</dt><dd>{summary.manualNotificationCount}</dd></div>
              {summary.departedWithoutAccountCount ? <div><dt>Salariés partis non notifiés (sans compte)</dt><dd>{summary.departedWithoutAccountCount}</dd></div> : null}
            </dl> : <p className="mb-4 text-sm">Le résumé des notifications est temporairement indisponible.</p>}
            <div className="grid gap-4 md:grid-cols-2">
              <ManualPayrollAnnouncement entity={issuer} /><ResendInvitationsButton importId={payrollImport.id} />
              <RetryNotificationsButton importId={payrollImport.id} />
            </div>
            <div className="mt-6 border-t border-border pt-5">
              <h3 className="font-display text-base font-semibold">Suivi par salarié</h3>
              <p className="mb-4 mt-1 text-sm text-muted-foreground">Notification, activation du compte et consultation de chaque fiche publiée par cet import.</p>
              {tracking ? (
                <PublicationTracking
                  exportScope={{ agencyId: payrollImport.agencyId, importId: payrollImport.id }}
                  filter={trackingFilter}
                  hrefFor={trackingHref}
                  page={trackingPage}
                  rows={tracking}
                />
              ) : <p className="text-sm">Le suivi par salarié est temporairement indisponible. Rechargez la page dans un instant.</p>}
            </div>
          </Panel>
        ) : null}

        {payrollImport.status === "NEEDS_MAPPING" ? (
          <Panel
            icon={Shuffle}
            tone="amber"
            title="Classement des colonnes"
            titleId="mapping-title"
            description="Indiquez à quoi correspond chaque colonne inconnue du fichier. Ce choix est mémorisé pour les prochains imports de l'agence."
          >
            <ColumnMappingForm importId={payrollImport.id} unknownColumns={unknownColumns} />
          </Panel>
        ) : null}

        <Panel
          icon={Eye}
          title="Prévisualisation"
          titleId="preview-title"
          description="Aperçu des lignes valides rattachées à cet import."
          actions={<ExportDownload agencyId={payrollImport.agencyId} importId={payrollImport.id} exportType="IMPORT_REPORT" />}
        >
          <PayslipPreviewTable rows={previewRows} importId={payrollImport.status === "READY_FOR_PREVIEW" ? payrollImport.id : undefined} />
        </Panel>
      </div>
    </AppShell>
  );
}

async function requireManagerActor() {
  try {
    const actor = await getCurrentAgencyScopedActor();
    assertCanManagePayrollForAgency({
      actorAgencyId: actor.agencyId,
      requestedAgencyId: actor.agencyId,
      role: actor.role,
    });

    return actor;
  } catch (error) {
    if (hasErrorMessage(error, AUTH_REQUIRED_ERROR_MESSAGE)) {
      redirect("/auth/login");
    }

    if (hasErrorMessage(error, FORBIDDEN_ERROR_MESSAGE)) {
      return null;
    }

    throw error;
  }
}

async function loadPayrollImportDetail(
  supabase: { from: (table: string) => unknown },
  input: { agencyId: string; importId: string },
): Promise<ImportDetail | null> {
  const query = supabase.from("payroll_imports") as {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        eq: (
          column: string,
          value: string,
        ) => { single: () => Promise<{ data: unknown; error: unknown }> };
      };
    };
  };
  const { data, error } = await query
    .select(
      "id,agency_id,period_start,period_end,status,source_filename,valid_row_count,invalid_row_count,unknown_employee_count,superseded_reason",
    )
    .eq("id", input.importId)
    .eq("agency_id", input.agencyId)
    .single();

  if (error || !data) {
    return null;
  }

  const record = data as ImportRecord;
  if (
    typeof record.id !== "string" ||
    typeof record.agency_id !== "string" ||
    typeof record.period_start !== "string" ||
    typeof record.period_end !== "string" ||
    typeof record.status !== "string" ||
    typeof record.source_filename !== "string"
  ) {
    throw new Error("Import invalide.");
  }

  return {
    agencyId: record.agency_id,
    id: record.id,
    invalidRowCount: toCount(record.invalid_row_count),
    periodEnd: record.period_end,
    periodStart: record.period_start,
    sourceFilename: record.source_filename,
    status: record.status,
    supersededReason: typeof record.superseded_reason === "string" ? record.superseded_reason : null,
    unknownEmployeeCount: toCount(record.unknown_employee_count),
    validRowCount: toCount(record.valid_row_count),
  };
}

async function loadPayrollImportErrors(
  supabase: { from: (table: string) => unknown },
  importId: string,
): Promise<ImportReportError[]> {
  const query = supabase.from("payroll_import_errors") as {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        order: (
          column: string,
          options: { ascending: boolean },
        ) => Promise<{ data: unknown; error: unknown }>;
      };
    };
  };
  const { data, error } = await query
    .select("row_number,field_name,error_code,message")
    .eq("import_id", importId)
    .order("row_number", { ascending: true });

  if (error) {
    throw new Error("Impossible de charger les erreurs d'import.");
  }

  return ((data ?? []) as ImportErrorRecord[]).flatMap((row): ImportReportError[] => {
    if (
      typeof row.row_number !== "number" ||
      typeof row.field_name !== "string" ||
      typeof row.message !== "string"
    ) {
      return [];
    }

    return [
      {
        fieldName: row.field_name,
        errorCode: typeof row.error_code === "string" ? row.error_code : undefined,
        message: row.message,
        rowNumber: row.row_number,
      },
    ];
  });
}

async function loadPayrollImportRows(
  supabase: { from: (table: string) => unknown },
  input: { agencyId: string; importId: string },
): Promise<PreviewRow[]> {
  type RowQuery = { select: (columns: string) => RowQuery; eq: (column: string, value: string) => RowQuery; order: (column: string, options: { ascending: boolean }) => RowQuery; range: (start: number, end: number) => Promise<{ data: ImportRowRecord[] | null; error: unknown }> };
  const data: ImportRowRecord[] = [];
  for (let offset = 0; ; offset += 500) {
    const query = supabase.from("payroll_import_rows") as RowQuery;
    const { data: batch, error } = await query
      .select("id,employee_id,employee_name,normalized_data,has_manual_adjustments,raw_unknown_columns,updated_at")
      .eq("import_id", input.importId).eq("agency_id", input.agencyId)
      .order("employee_name", { ascending: true }).order("id", { ascending: true })
      .range(offset, offset + 499);
    if (error) throw new Error("Impossible de charger les lignes d'import.");
    data.push(...(batch ?? []));
    if (!batch || batch.length < 500) break;
  }

  return ((data ?? []) as ImportRowRecord[]).flatMap((row): PreviewRow[] => {
    if (
      typeof row.id !== "string" ||
      typeof row.employee_id !== "string" ||
      typeof row.employee_name !== "string"
    ) {
      return [];
    }

    const normalizedData = toRecord(row.normalized_data);

    return [
      {
        updatedAt: typeof row.updated_at === "string" ? row.updated_at : undefined,
        notes: typeof normalizedData.notes === "string" ? normalizedData.notes : undefined,
        deductionsTotal: toCount(normalizedData.deductionsTotal),
        employeeId: row.employee_id,
        employeeName: row.employee_name,
        grossAmount: toCount(normalizedData.grossAmount),
        hasManualAdjustments: row.has_manual_adjustments === true,
        id: row.id,
        netAmount: toCount(normalizedData.netAmount),
        rawUnknownColumns: toRecord(row.raw_unknown_columns),
      },
    ];
  });
}

async function loadMappedColumns(
  supabase: { from: (table: string) => unknown },
  agencyId: string,
  columns: string[],
): Promise<Set<string>> {
  if (columns.length === 0) return new Set();

  const query = supabase.from("column_mappings") as {
    select: (selectColumns: string) => {
      eq: (
        column: string,
        value: string,
      ) => { in: (column: string, values: string[]) => Promise<{ data: unknown; error: unknown }> };
    };
  };
  const { data, error } = await query
    .select("source_column")
    .eq("agency_id", agencyId)
    .in("source_column", columns);

  if (error) {
    throw new Error("Impossible de charger les mappings de colonnes.");
  }

  return new Set(
    ((data ?? []) as Array<{ source_column?: unknown }>).flatMap((row) =>
      typeof row.source_column === "string" ? [row.source_column] : [],
    ),
  );
}

function ForbiddenManagerAccess() {
  return <AccessDenied context="Espace manager" />;
}

function hasErrorMessage(error: unknown, message: string): error is Error {
  return error instanceof Error && error.message === message;
}

function toRecord(value: unknown): Record<string, unknown> {
  return value != null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function toCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

function uniqueSortedColumns(columns: string[]) {
  return Array.from(new Set(columns)).sort((left, right) => left.localeCompare(right));
}

async function loadTrackingSafely(
  supabase: Awaited<ReturnType<typeof createClient>>,
  importId: string,
  agencyId: string,
): Promise<TrackingRow[] | null> {
  try {
    return (await loadPublicationTracking(supabase, { agencyId, importId })).rows;
  } catch {
    return null;
  }
}

async function loadReview(supabase: Awaited<ReturnType<typeof createClient>>, importId: string): Promise<PublicationReview | null> {
  const { data, error } = await supabase.rpc("review_payroll_import", { p_import_id: importId });
  if (error) return null;
  const parsed = PublicationReviewSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

function currentStepForStatus(status: string): number {
  // Past the last step: every step reads as done once published.
  if (status === "PUBLISHED") return 6;
  if (status === "SUPERSEDED") return 5;
  if (status === "READY_FOR_PREVIEW") return 4;
  if (status === "NEEDS_MAPPING") return 1;
  return 2;
}
