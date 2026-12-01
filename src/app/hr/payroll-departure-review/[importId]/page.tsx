import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { AlertTriangle, ArrowLeft, CheckCircle2, FileCheck2, Info } from "lucide-react";
import type { Metadata } from "next";
import { z } from "zod";
import { getCurrentActor } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { createClient } from "@/lib/supabase/server";
import { PublicationReviewSchema } from "@/lib/payroll/manager-review";
import { DepartedPayrollApproval } from "@/components/imports/DepartedPayrollApproval";
import { formatApprovalDate, formatDepartureDate } from "@/lib/payroll/departure-format";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { Panel } from "@/components/ui/Surface";
import { buttonClasses } from "@/components/ui/Button";
import { formatDay, formatMga } from "@/components/ui/format";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Validation de paie après départ · MadajobPay" };
const ImportSchema = z.object({ agency_id: z.string(), source_filename: z.string(), period_start: z.string(), period_end: z.string(), status: z.string() });
const RowSchema = z.object({ id: z.string(), employee_id: z.string(), employee_name: z.string(), normalized_data: z.object({ grossAmount: z.number().finite(), deductionsTotal: z.number().finite(), netAmount: z.number().finite() }) });

export default async function Page({ params }: { params: Promise<{ importId: string }> }) {
  let actor: Awaited<ReturnType<typeof getCurrentActor>>;
  try { actor = await getCurrentActor(); }
  catch (error) {
    if (error instanceof Error && error.message === AUTH_REQUIRED_ERROR_MESSAGE) redirect("/auth/login");
    throw error;
  }
  if (!["hr_central", "super_admin"].includes(actor.role)) return <AccessDenied context="Validation de paie après départ (réservée à la RH centrale)" role={actor.role} />;
  const { importId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(importId)) notFound();
  const client = await createClient();
  const backLink = <Link href="/hr/payroll-validations" className="-mb-2 inline-flex min-h-11 w-fit items-center gap-1.5 rounded-lg text-sm font-semibold text-muted-foreground transition-colors hover:text-foreground"><ArrowLeft className="size-4" aria-hidden="true" />Toutes les validations de paie</Link>;
  // Read the reviewed version before loading the amounts, then verify it again.
  // The approval endpoint performs the same fingerprint check under locks.
  const first = await client.rpc("review_payroll_import", { p_import_id: importId });
  if (first.error?.code === "PT422") {
    return <AppShell role={actor.role}><div className="flex flex-col gap-6">{backLink}
      <PageHeader title="Validation RH de paie après départ" eyebrow="Paie" icon={FileCheck2} description="Cette paie ne peut pas être examinée pour le moment." />
      <Panel title="Conflit d’identité"><p role="alert" className="text-sm leading-6">Un matricule ou un email de cette paie ne correspond pas au dossier salarié. Corrigez le dossier (ou demandez un nouvel import à l’agence), puis revenez sur cette page.</p></Panel>
    </div></AppShell>;
  }
  const review = PublicationReviewSchema.safeParse(first.data);
  if (first.error || !review.success) notFound();
  const metadataResult = await client.from("payroll_imports").select("agency_id,source_filename,period_start,period_end,status").eq("id", importId).maybeSingle();
  const payrollImport = ImportSchema.safeParse(metadataResult.data);
  if (metadataResult.error || !payrollImport.success) notFound();
  const agency = await client.from("agencies").select("name").eq("id", payrollImport.data.agency_id).maybeSingle();
  if (agency.error || !agency.data || typeof agency.data.name !== "string") throw new Error("Impossible de charger l’agence de cet import.");
  const rows: z.infer<typeof RowSchema>[] = [];
  let validAmounts = true;
  for (let offset = 0; ; offset += 500) {
    const batch = await client.from("payroll_import_rows").select("id,employee_id,employee_name,normalized_data").eq("import_id", importId).eq("agency_id", payrollImport.data.agency_id).order("id", { ascending: true }).range(offset, offset + 499);
    if (batch.error) throw new Error("Impossible de charger les lignes de paie à examiner.");
    for (const row of batch.data ?? []) {
      const parsed = RowSchema.safeParse(row);
      if (parsed.success) rows.push(parsed.data); else validAmounts = false;
    }
    if (!batch.data || batch.data.length < 500) break;
  }
  const last = await client.rpc("review_payroll_import", { p_import_id: importId });
  const checkedReview = PublicationReviewSchema.safeParse(last.data);
  const coherent = !last.error && checkedReview.success && checkedReview.data.fingerprint === review.data.fingerprint;
  const departed = review.data.recipients.filter((recipient) => recipient.departed);
  const departedIds = new Set(departed.map((recipient) => recipient.employeeId));
  const displayedRows = rows.filter((row) => departedIds.has(row.employee_id));
  const complete = validAmounts && departed.every((recipient) => displayedRows.some((row) => row.employee_id === recipient.employeeId));
  const pending = payrollImport.data.status === "READY_FOR_PREVIEW";
  const approval = review.data.departureApproval;
  const alreadyApproved = approval?.approved === true;
  const ready = coherent && complete && departed.length > 0 && pending && !alreadyApproved;
  const periodStart = payrollImport.data.period_start;
  return <AppShell role={actor.role}><div className="grid gap-6">
    {backLink}
    <PageHeader title="Validation RH de paie après départ" eyebrow="Paie" icon={FileCheck2} description="Cette paie d’agence contient des salariés partis. Vérifiez leurs lignes : l’agence ne peut pas publier sans votre validation." />
    <Panel title={agency.data.name} description={payrollImport.data.source_filename}><dl className="grid gap-3 text-sm sm:grid-cols-2"><div><dt className="text-muted-foreground">Période de paie</dt><dd className="font-medium">{formatDay(periodStart)} → {formatDay(payrollImport.data.period_end)}</dd></div><div><dt className="text-muted-foreground">Lignes de salariés partis</dt><dd className="font-medium">{displayedRows.length}</dd></div></dl></Panel>
    {!coherent ? <Panel title="La version de paie a changé"><p role="alert" className="text-sm">Les données ont changé pendant le chargement. Rechargez la page pour examiner la nouvelle version.</p><Link href={`/hr/payroll-departure-review/${importId}`} className={buttonClasses({ variant: "secondary", className: "mt-4" })}>Rafraîchir la page</Link></Panel> : <>
      <Panel title="Lignes à vérifier" description="Noms et montants issus du fichier de paie de l’agence.">
        {displayedRows.length ? <ul className="grid gap-4">{displayedRows.map((row) => {
          const recipient = departed.find((candidate) => candidate.employeeId === row.employee_id);
          const departedOn = formatDepartureDate(recipient?.departedOn);
          const leftBeforePeriod = Boolean(recipient?.departedOn && recipient.departedOn.slice(0, 10) < periodStart);
          return <li key={row.id} className="grid gap-3 rounded-xl border border-border p-4">
            <div><h2 className="break-words text-sm font-semibold">{row.employee_name} · {row.employee_id}</h2><p className="text-sm text-muted-foreground">{departedOn ? `Parti le ${departedOn}` : "Parti (date non renseignée)"}{recipient?.email ? ` · ${recipient.email}` : ""}</p></div>
            {leftBeforePeriod ? <p className="flex items-start gap-2 rounded-xl bg-amber/10 px-3 py-2 text-sm leading-6 text-amber-foreground"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />Départ antérieur au début de la période payée : vérifiez qu’il s’agit bien d’un solde de tout compte ou d’un rappel, et non d’une erreur.</p> : null}
            <dl className="grid gap-3 text-sm sm:grid-cols-3"><div><dt className="text-muted-foreground">Brut</dt><dd className="font-semibold">{formatMga(row.normalized_data.grossAmount)}</dd></div><div><dt className="text-muted-foreground">Retenues</dt><dd className="font-semibold">{formatMga(row.normalized_data.deductionsTotal)}</dd></div><div><dt className="text-muted-foreground">Net</dt><dd className="font-semibold">{formatMga(row.normalized_data.netAmount)}</dd></div></dl>
            <p className="text-xs text-muted-foreground">{recipient?.hasAccount ? "Compte salarié existant : il recevra l’email de nouvelle fiche." : "Pas de compte activé : sa fiche sera publiée, sans email ni création de compte."}</p>
          </li>;
        })}</ul> : <p className="text-sm text-muted-foreground">Aucune ligne de salarié parti à valider.</p>}
      </Panel>
      {!complete ? <Panel><p role="alert" className="text-sm text-danger">Les montants ne peuvent pas tous être examinés. Demandez à l’agence de corriger l’import avant de valider.</p></Panel> : null}
      {alreadyApproved && pending ? <p role="status" className="flex items-start gap-2.5 rounded-2xl border border-success/40 bg-success/[0.06] px-4 py-3 text-sm leading-6"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />Déjà validée{approval?.approvedByName ? ` par ${approval.approvedByName}` : ""}{formatApprovalDate(approval?.approvedAt) ? ` le ${formatApprovalDate(approval?.approvedAt)}` : ""}. Le responsable d’agence peut publier. Toute modification de ces lignes demandera une nouvelle validation.</p> : null}
      {ready ? <Panel title="Valider ces lignes">
        <div className="grid gap-4">
          <div className="flex items-start gap-2.5 rounded-2xl bg-muted px-4 py-3 text-sm leading-6"><Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><p>Après votre validation, le responsable d’agence publie la paie. Cette validation ne crée pas de contrat, ne réembauche pas le salarié et ne lui crée aucun accès. Elle ne vaut que pour ces lignes : si l’agence les modifie, une nouvelle validation sera demandée.</p></div>
          <DepartedPayrollApproval importId={importId} fingerprint={review.data.fingerprint} />
        </div>
      </Panel> : !pending && departed.length > 0 ? <Panel><p className="text-sm text-muted-foreground">Cette paie n’attend plus de validation : elle a été publiée, remplacée ou annulée.</p></Panel> : null}
    </>}
  </div></AppShell>;
}
