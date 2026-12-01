import Link from "next/link";
import { redirect } from "next/navigation";
import type { Metadata } from "next";
import { ArrowRight, Building2, CalendarRange, LayoutDashboard, UserCheck } from "lucide-react";
import { HrDashboardView } from "@/components/hr/HrDashboardView";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { Button } from "@/components/ui/Button";
import { Input, fieldClass, labelClass } from "@/components/ui/Input";
import { EmptyState } from "@/components/ui/Surface";
import { listAgencies } from "@/lib/admin/agencies";
import { requireCanManageHrReferential } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE, FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { getDashboard } from "@/lib/hr/reporting";
import { listPendingDepartureApprovals } from "@/lib/payroll/departure-approvals";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Tableau de bord RH · MadajobPay" };
export default async function HrDashboardPage({ searchParams }: { searchParams?: Promise<{ agencyId?: string; month?: string }> }) {
  let actor: Awaited<ReturnType<typeof requireCanManageHrReferential>>;
  try { actor = await requireCanManageHrReferential(); }
  catch (error) {
    if (error instanceof Error && error.message === AUTH_REQUIRED_ERROR_MESSAGE) redirect("/auth/login");
    if (error instanceof Error && error.message === FORBIDDEN_ERROR_MESSAGE) return <AccessDenied context="Tableau de bord RH" />;
    throw error;
  }
  const params = await searchParams ?? {};
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(params.month ?? "") ? params.month : new Date().toISOString().slice(0, 7);
  const [agencies, dashboard, pendingValidations] = await Promise.all([
    listAgencies(),
    getDashboard({ agencyId: params.agencyId, month }),
    ["hr_central", "super_admin"].includes(actor.role) ? listPendingDepartureApprovals().catch(() => null) : Promise.resolve(null),
  ]);
  const exportQuery = new URLSearchParams({ ...(params.agencyId ? { agencyId: params.agencyId } : {}), ...(dashboard ? { from: dashboard.period.start, to: dashboard.period.end } : {}) }).toString();
  return <AppShell role={actor.role}><div className="flex flex-col gap-6 sm:gap-8">
    <PageHeader eyebrow="Ressources humaines" title="Tableau de bord RH" icon={LayoutDashboard} description="Effectifs, couverture, absences, remplacements, échéances de contrat et suivi administratif, par agence et par mois." />
    {pendingValidations?.length ? <Link href="/hr/payroll-validations" className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber/50 bg-amber/10 p-4 text-sm transition-colors hover:border-amber focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
      <span className="flex items-start gap-3"><span className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-amber/20 text-amber-foreground"><UserCheck className="size-5" aria-hidden="true" /></span><span><span className="block font-semibold text-foreground">{pendingValidations.length === 1 ? "1 paie attend votre validation" : `${pendingValidations.length} paies attendent votre validation`}</span><span className="text-muted-foreground">Des salariés partis figurent dans ces paies : l’agence ne peut pas publier sans vous.</span></span></span>
      <span className="inline-flex items-center gap-1.5 font-semibold text-foreground">Examiner<ArrowRight className="size-4" aria-hidden="true" /></span>
    </Link> : null}
    <form className="grid min-w-0 grid-cols-1 gap-3 rounded-2xl border border-border bg-surface p-4 sm:grid-cols-[1fr_12rem_auto] sm:items-end" aria-label="Filtrer le tableau de bord">
      <div className="grid min-w-0 gap-2"><label htmlFor="dashboard-agency" className={labelClass}>Agence</label>
        <select id="dashboard-agency" name="agencyId" defaultValue={params.agencyId ?? ""} className={fieldClass}><option value="">Toutes les agences</option>{agencies.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></div>
      <Input id="dashboard-month" label="Mois" name="month" type="month" defaultValue={month} />
      <Button type="submit" variant="secondary"><CalendarRange className="size-4" aria-hidden="true" />Afficher</Button>
    </form>
    {dashboard ? <HrDashboardView dashboard={dashboard} exportQuery={exportQuery} exports={[
      { kind: "workforce", label: "Effectifs et contrats" }, { kind: "leaves", label: "Congés approuvés (pour la paie)" }, { kind: "replacements", label: "Remplacements" },
    ]} /> : <EmptyState icon={Building2} title="Indicateurs indisponibles." />}
  </div></AppShell>;
}
