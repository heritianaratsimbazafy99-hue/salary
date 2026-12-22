import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  CheckCircle2,
  CircleAlert,
  FileSpreadsheet,
  FileUp,
  History,
  Inbox,
  Layers,
  UploadCloud,
} from "lucide-react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";

import { PayrollImportUploadForm } from "@/components/imports/PayrollImportUploadForm";
import { UploadStepper } from "@/components/imports/UploadStepper";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { HeaderStat, PageHeader } from "@/components/shell/PageHeader";
import { StatusBadge } from "@/components/ui/StatusBadge";
import { buttonClasses } from "@/components/ui/Button";
import { EmptyState, Panel } from "@/components/ui/Surface";
import { formatDateTime, formatPeriod } from "@/components/ui/format";
import { getCurrentAgencyScopedActor } from "@/lib/admin/auth";
import {
  AUTH_REQUIRED_ERROR_MESSAGE,
  FORBIDDEN_ERROR_MESSAGE,
  assertCanManagePayrollForAgency,
} from "@/lib/admin/permissions";
import { createClient } from "@/lib/supabase/server";
import { brandDisplayName } from "@/lib/brand/brand";
import { getCurrentBrandScope } from "@/lib/brand/server";

export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Imports de paie" };

type ImportListRow = {
  created_at?: unknown;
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

type ManagerImportListItem = {
  createdAt: string;
  id: string;
  invalidRowCount: number;
  periodEnd: string;
  periodStart: string;
  sourceFilename: string;
  status: string;
  supersededReason: "REPLACED" | "CANCELLED" | null;
  unknownEmployeeCount: number;
  validRowCount: number;
};

export default async function ManagerImportsPage() {
  const actor = await requireManagerActor();
  if (!actor) return <ForbiddenManagerAccess />;

  const supabase = await createClient();
  const [imports, scope] = await Promise.all([loadManagerImports(supabase, actor.agencyId), getCurrentBrandScope()]);
  const entity = scope.byAgency.get(actor.agencyId);

  const pending = imports.filter(needsAction);
  const published = imports.filter((item) => item.status === "PUBLISHED");
  // Imports are sorted newest first, so the first published one is the latest publication.
  const lastPublished = published[0];

  return (
    <AppShell role={actor.role}>
      <div className="flex flex-col gap-6 sm:gap-8">
        <PageHeader
          eyebrow="Espace manager"
          title="Imports de paie"
          icon={FileUp}
          description={entity
            ? `Importez la paie validée de votre agence. Les fiches et les notifications seront émises par ${brandDisplayName(entity)}.`
            : "Importez la paie validée de votre agence et vérifiez les destinataires avant publication."}
          actions={
            <Link className={buttonClasses({ variant: "secondary" })} href="/api/payroll-template" prefetch={false}>
              <FileSpreadsheet className="size-4" aria-hidden="true" />
              Modèle Excel
            </Link>
          }
        >
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
            <HeaderStat icon={Layers} label="Imports" value={imports.length} />
            <HeaderStat icon={CircleAlert} label="À terminer" value={pending.length} />
            <HeaderStat icon={CheckCircle2} label="Publiés" value={published.length} />
            <HeaderStat
              icon={CalendarDays}
              label="Dernière paie publiée"
              value={lastPublished ? formatPeriod(lastPublished.periodStart, lastPublished.periodEnd) : "Aucune"}
            />
          </div>
        </PageHeader>

        {pending.length > 0 ? (
          <section
            aria-labelledby="manager-imports-pending-title"
            className="rounded-3xl border border-amber/40 bg-amber/[0.05] p-4 sm:p-5"
          >
            <h2 className="flex items-center gap-2 font-display text-base font-semibold" id="manager-imports-pending-title">
              <CircleAlert className="size-5 text-amber-foreground" aria-hidden="true" />
              {pending.length === 1 ? "1 import à terminer" : `${pending.length} imports à terminer`}
            </h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Reprenez ces imports avant d&apos;en déposer un nouveau pour la même période.
            </p>
            <ul className="mt-3 grid gap-2">
              {pending.map((item) => (
                <li key={item.id}>
                  <Link
                    className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-surface px-4 py-2.5 text-sm transition-colors hover:border-primary/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
                    href={`/manager/imports/${item.id}`}
                  >
                    <span className="min-w-0">
                      <span className="block font-semibold [overflow-wrap:anywhere]">
                        {formatPeriod(item.periodStart, item.periodEnd)}
                      </span>
                      <span className="block text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {item.sourceFilename} · {NEXT_STEP[item.status]}
                      </span>
                    </span>
                    <span className="inline-flex items-center gap-1 font-semibold text-primary">
                      Reprendre
                      <ArrowRight className="size-4" aria-hidden="true" />
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
          <Panel
            icon={UploadCloud}
            title="Nouvel import"
            description="Déposez le fichier de la période : les colonnes sont reconnues et les lignes contrôlées. Vous vérifiez ensuite les destinataires et les fiches avant de publier."
          >
            <div className="grid gap-5">
              <UploadStepper bare currentStep={0} />
              <PayrollImportUploadForm agencyId={actor.agencyId} />
            </div>
          </Panel>

          <Panel
            icon={History}
            tone="teal"
            title="Derniers imports"
            titleId="manager-imports-list-title"
            description="Les données affichées sont limitées à votre agence."
          >
            {imports.length > 0 ? (
              <ul className="stagger grid grid-cols-1 gap-3">
                {imports.map((payrollImport) => (
                  <ImportCard key={payrollImport.id} item={payrollImport} />
                ))}
              </ul>
            ) : (
              <EmptyState
                headingLevel={3}
                icon={Inbox}
                title="Aucun import"
                description="Aucun import n'a encore été chargé pour votre agence."
              />
            )}
          </Panel>
        </div>
      </div>
    </AppShell>
  );
}

const NEXT_STEP: Record<string, string> = {
  NEEDS_MAPPING: "Classez les colonnes inconnues",
  READY_FOR_PREVIEW: "Vérifiez puis publiez",
  PUBLISHED: "Fiches en ligne",
  SUPERSEDED: "Remplacé ou annulé",
  FAILED: "Import à recommencer",
  UPLOADED: "Analyse en cours",
};

const SUPERSEDED_LABEL = {
  REPLACED: { badge: "Remplacé", detail: "Remplacé par un import plus récent" },
  CANCELLED: { badge: "Annulé", detail: "Annulé" },
} as const;

function needsAction(item: ManagerImportListItem) {
  return item.status === "NEEDS_MAPPING" || item.status === "READY_FOR_PREVIEW";
}

function ImportCard({ item }: { item: ManagerImportListItem }) {
  const errors = item.invalidRowCount + item.unknownEmployeeCount;
  const total = item.validRowCount + errors;
  const isPending = needsAction(item);
  const superseded = item.status === "SUPERSEDED" && item.supersededReason ? SUPERSEDED_LABEL[item.supersededReason] : null;

  return (
    <li
      className={`group relative rounded-2xl border bg-surface p-4 transition-all duration-200 hover:-translate-y-0.5 hover:shadow-[var(--shadow-md)] ${
        isPending ? "border-amber/40 bg-amber/[0.03]" : "border-border"
      }`}
    >
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-success/10 text-success">
          <FileSpreadsheet className="size-5" aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="min-w-0 break-all text-sm font-semibold text-foreground">{item.sourceFilename}</p>
            <StatusBadge status={item.status} label={superseded?.badge} />
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="size-3.5" aria-hidden="true" />
              {formatPeriod(item.periodStart, item.periodEnd)}
            </span>
            <span>Déposé le {formatDateTime(item.createdAt)}</span>
          </p>
          <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-muted" aria-hidden="true">
            <span className="chart-bar h-full bg-success" style={{ width: `${total ? (item.validRowCount / total) * 100 : 0}%` }} />
            <span className="chart-bar h-full bg-danger/70" style={{ width: `${total ? (errors / total) * 100 : 0}%` }} />
          </div>
          <p className={`mt-2 text-xs font-semibold ${isPending ? "text-amber-foreground" : "text-muted-foreground"}`}>
            {superseded?.detail ?? NEXT_STEP[item.status] ?? ""}
          </p>
          <div className="mt-1 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="text-muted-foreground">
              <span className="font-semibold text-success">{item.validRowCount}</span> lignes valides ·{" "}
              <span className={`font-semibold ${errors ? "text-danger" : "text-muted-foreground"}`}>{errors}</span> erreur(s)
            </span>
            <Link
              className="inline-flex min-h-10 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-primary transition-colors after:absolute after:inset-0 after:rounded-2xl hover:bg-primary/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              href={`/manager/imports/${item.id}`}
            >
              Ouvrir
              <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>
    </li>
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

async function loadManagerImports(
  supabase: { from: (table: string) => unknown },
  agencyId: string,
): Promise<ManagerImportListItem[]> {
  const query = supabase.from("payroll_imports") as {
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        order: (
          column: string,
          options: { ascending: boolean },
        ) => { limit: (count: number) => Promise<{ data: unknown; error: unknown }> };
      };
    };
  };
  const { data, error } = await query
    .select(
      "id,period_start,period_end,status,superseded_reason,source_filename,valid_row_count,invalid_row_count,unknown_employee_count,created_at",
    )
    .eq("agency_id", agencyId)
    .order("created_at", { ascending: false })
    .limit(20);

  if (error) {
    throw new Error("Impossible de charger les imports.");
  }

  return ((data ?? []) as ImportListRow[]).flatMap((row): ManagerImportListItem[] => {
    if (
      typeof row.id !== "string" ||
      typeof row.period_start !== "string" ||
      typeof row.period_end !== "string" ||
      typeof row.status !== "string" ||
      typeof row.source_filename !== "string"
    ) {
      return [];
    }

    return [
      {
        createdAt: typeof row.created_at === "string" ? row.created_at : "",
        id: row.id,
        invalidRowCount: toCount(row.invalid_row_count),
        periodEnd: row.period_end,
        periodStart: row.period_start,
        sourceFilename: row.source_filename,
        status: row.status,
        supersededReason:
          row.superseded_reason === "REPLACED" || row.superseded_reason === "CANCELLED" ? row.superseded_reason : null,
        unknownEmployeeCount: toCount(row.unknown_employee_count),
        validRowCount: toCount(row.valid_row_count),
      },
    ];
  });
}

function ForbiddenManagerAccess() {
  return <AccessDenied context="Espace manager" />;
}

function hasErrorMessage(error: unknown, message: string): error is Error {
  return error instanceof Error && error.message === message;
}

function toCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
