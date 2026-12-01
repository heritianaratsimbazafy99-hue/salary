import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { KeyRound } from "lucide-react";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { Panel } from "@/components/ui/Surface";
import { requireCanManageHrReferential } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE, FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { listAssistedRecoveryRequests } from "@/lib/employees/assisted-access";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Récupérations accompagnées" };
export default async function AssistedRecoveryRequestsPage() {
  let actor;
  try { actor = await requireCanManageHrReferential(); } catch (error) {
    if (error instanceof Error && error.message === AUTH_REQUIRED_ERROR_MESSAGE) redirect("/auth/login");
    if (error instanceof Error && error.message === FORBIDDEN_ERROR_MESSAGE) return <AccessDenied context="Récupérations accompagnées" />;
    throw error;
  }
  const requests = await listAssistedRecoveryRequests();
  return <AppShell role={actor.role}><div className="grid gap-6"><PageHeader icon={KeyRound} title="Récupérations accompagnées" description="Demandes transmises par les agences. Vérifiez le titulaire avant de préparer un nouveau ticket." /><Panel title="Demandes RH">{requests.length ? <ul className="grid gap-3">{requests.map((request) => <li key={request.id} className="rounded-xl border border-border p-4 text-sm"><h2 className="font-semibold">{request.employee_name} · {request.matricule}</h2><p className="mt-1 text-muted-foreground">{request.agency_name}</p><p className="mt-2">{request.status === "OPEN" ? "En attente" : "Traitée"} · {new Date(request.created_at).toLocaleDateString("fr-MG")}</p><p className="mt-1 break-words">{request.reason}</p><Link className="mt-3 inline-block font-semibold underline" href={`/hr/employees/${request.employee_id}/access`}>Vérifier le dossier et traiter la demande</Link></li>)}</ul> : <p className="text-sm text-muted-foreground">Aucune demande.</p>}</Panel></div></AppShell>;
}
