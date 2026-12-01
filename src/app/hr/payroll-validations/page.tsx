import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CheckCircle2, UserCheck } from "lucide-react";
import type { Metadata } from "next";

import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { buttonClasses } from "@/components/ui/Button";
import { EmptyState, Panel } from "@/components/ui/Surface";
import { formatDay } from "@/components/ui/format";
import { getCurrentActor } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { listPendingDepartureApprovals } from "@/lib/payroll/departure-approvals";
import { departureReviewPath } from "@/lib/payroll/manager-review";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Validations de paie · MadajobPay" };

export default async function PayrollValidationsPage() {
  let actor: Awaited<ReturnType<typeof getCurrentActor>>;
  try { actor = await getCurrentActor(); }
  catch (error) {
    if (error instanceof Error && error.message === AUTH_REQUIRED_ERROR_MESSAGE) redirect("/auth/login");
    throw error;
  }
  if (!["hr_central", "super_admin"].includes(actor.role)) return <AccessDenied context="Validations de paie" role={actor.role} />;
  const pending = await listPendingDepartureApprovals();
  return <AppShell role={actor.role}><div className="flex flex-col gap-6 sm:gap-8">
    <PageHeader eyebrow="Paie" title="Validations de paie" icon={UserCheck} description="Paies d’agence qui contiennent des salariés partis : elles ne peuvent pas être publiées sans votre validation." />
    {pending.length ? <Panel title={pending.length === 1 ? "1 paie attend votre validation" : `${pending.length} paies attendent votre validation`} description="Ouvrez chaque paie pour vérifier les lignes des salariés partis.">
      <ul className="grid gap-3">
        {pending.map((item) => <li key={item.importId} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border bg-surface p-4">
          <div className="min-w-0">
            <p className="font-semibold">{item.agencyName}</p>
            <p className="text-sm text-muted-foreground">Période du {formatDay(item.periodStart)} au {formatDay(item.periodEnd)} · {item.departedCount === 1 ? "1 salarié parti" : `${item.departedCount} salariés partis`}</p>
            <p className="break-all text-xs text-muted-foreground">{item.sourceFilename} · importé le {formatDay(item.createdAt)}</p>
          </div>
          <Link href={departureReviewPath(item.importId)} className={buttonClasses({ variant: "primary", size: "sm" })}>Examiner<ArrowRight className="size-4" aria-hidden="true" /></Link>
        </li>)}
      </ul>
    </Panel> : <EmptyState icon={CheckCircle2} title="Aucune paie en attente de validation." description="Quand une agence importe une paie contenant un salarié parti, elle apparaît ici." />}
  </div></AppShell>;
}
