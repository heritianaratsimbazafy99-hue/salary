import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MailCheck } from "lucide-react";

import { PublicationTracking, TRACKING_SECTION_ID } from "@/components/imports/PublicationTracking";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { Button } from "@/components/ui/Button";
import { fieldClass, labelClass } from "@/components/ui/Input";
import { formatMonthLong } from "@/components/ui/format";
import { Panel } from "@/components/ui/Surface";
import { listAgencies } from "@/lib/admin/agencies";
import { requireCanReadPayrollAnalytics } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE, FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import {
  loadPublicationTracking,
  monthBounds,
  parseMonth,
  parsePageNumber,
  parseTrackingFilter,
  type TrackingFilter,
} from "@/lib/payroll/publication-tracking";
import { createClient } from "@/lib/supabase/server";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Suivi des envois" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type PageProps = { searchParams?: Promise<{ agence?: string; mois?: string; filtre?: string; page?: string }> };

export default async function PayrollTrackingPage({ searchParams }: PageProps) {
  let actor;
  try {
    actor = await requireCanReadPayrollAnalytics();
  } catch (error) {
    if (error instanceof Error && error.message === AUTH_REQUIRED_ERROR_MESSAGE) redirect("/auth/login");
    if (error instanceof Error && error.message === FORBIDDEN_ERROR_MESSAGE) return <AccessDenied context="Administration RH" />;
    throw error;
  }

  const query = await searchParams;
  const supabase = await createClient();
  const agencies = (await listAgencies()).filter((agency) => agency.is_active);
  const agencyId = typeof query?.agence === "string" && UUID_PATTERN.test(query.agence) && agencies.some((agency) => agency.id === query.agence) ? query.agence : "";
  const month = parseMonth(query?.mois) ?? (await latestPublishedMonth(supabase)) ?? new Date().toISOString().slice(0, 7);
  const { periodStart, periodEnd } = monthBounds(month);
  const filter = parseTrackingFilter(query?.filtre);
  const page = parsePageNumber(query?.page);

  let tracking: Awaited<ReturnType<typeof loadPublicationTracking>> | null = null;
  try {
    tracking = await loadPublicationTracking(supabase, { agencyId: agencyId || undefined, periodStart, periodEnd });
  } catch {
    tracking = null;
  }

  const hrefFor = ({ filter: nextFilter, page: nextPage }: { filter: TrackingFilter; page: number }) => {
    const params = new URLSearchParams({ mois: month });
    if (agencyId) params.set("agence", agencyId);
    if (nextFilter !== "all") params.set("filtre", nextFilter);
    if (nextPage > 1) params.set("page", String(nextPage));
    return `/hr/payroll-tracking?${params.toString()}#${TRACKING_SECTION_ID}`;
  };
  const agencyName = agencies.find((agency) => agency.id === agencyId)?.name;

  return (
    <AppShell role={actor.role}>
      <div className="flex flex-col gap-6 sm:gap-8">
        <PageHeader
          eyebrow="Administration RH"
          title="Suivi des envois"
          icon={MailCheck}
          description="Pour chaque fiche publiée : notification, activation du compte salarié et consultation, toutes agences confondues."
        />
        <Panel title="Sélection" titleId="tracking-selection">
          <form className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_minmax(0,12rem)_auto] sm:items-end" method="get" action="/hr/payroll-tracking">
            <div className="grid min-w-0 gap-2">
              <label className={labelClass} htmlFor="tracking-agency">Agence</label>
              <select className={fieldClass} defaultValue={agencyId} id="tracking-agency" name="agence">
                <option value="">Toutes les agences</option>
                {agencies.map((agency) => <option key={agency.id} value={agency.id}>{agency.name}</option>)}
              </select>
            </div>
            <div className="grid min-w-0 gap-2">
              <label className={labelClass} htmlFor="tracking-month">Mois de paie</label>
              <input className={fieldClass} defaultValue={month} id="tracking-month" name="mois" pattern="\d{4}-\d{2}" placeholder="AAAA-MM" required type="month" />
            </div>
            <Button type="submit" variant="secondary">Afficher</Button>
          </form>
        </Panel>
        <Panel
          title={`Fiches de ${formatMonthLong(periodStart)}${agencyName ? ` · ${agencyName}` : " · toutes les agences"}`}
          titleId="tracking-title"
          description="Version actuelle de chaque fiche de la période. Le détail d’un import, avec les relances, reste dans son rapport côté agence."
        >
          {tracking ? (
            <PublicationTracking
              exportScope={{ agencyId: agencyId || undefined, periodStart, periodEnd }}
              filter={filter}
              hrefFor={hrefFor}
              page={page}
              rows={tracking.rows}
              showAgency
              truncated={tracking.truncated}
            />
          ) : <p role="alert" className="text-sm">Le suivi des envois est temporairement indisponible. Rechargez la page dans un instant.</p>}
        </Panel>
      </div>
    </AppShell>
  );
}

async function latestPublishedMonth(supabase: Awaited<ReturnType<typeof createClient>>): Promise<string | null> {
  const { data, error } = await supabase
    .from("payroll_imports")
    .select("period_start")
    .eq("status", "PUBLISHED")
    .order("period_start", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error || typeof data?.period_start !== "string") return null;
  return parseMonth(data.period_start.slice(0, 7));
}
