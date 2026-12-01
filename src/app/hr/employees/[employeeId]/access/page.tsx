import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { KeyRound } from "lucide-react";
import { AccessManagement } from "@/components/assisted-access/AccessManagement";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { buttonClasses } from "@/components/ui/Button";
import { requireCanManageHrReferential } from "@/lib/admin/auth";
import { AUTH_REQUIRED_ERROR_MESSAGE, FORBIDDEN_ERROR_MESSAGE } from "@/lib/admin/permissions";
import { assistedEnrollmentEnabled, getAssistedAccessStatus, listAssistedRecoveryRequests } from "@/lib/employees/assisted-access";
import { getEmployeeFileForHr } from "@/lib/hr/employees";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Accès accompagné du collaborateur" };
export default async function HrAccessPage({ params }: { params: Promise<{ employeeId: string }> }) {
  let actor;
  try { actor = await requireCanManageHrReferential(); } catch (error) {
    if (error instanceof Error && error.message === AUTH_REQUIRED_ERROR_MESSAGE) redirect("/auth/login");
    if (error instanceof Error && error.message === FORBIDDEN_ERROR_MESSAGE) return <AccessDenied context="Accès accompagné" />;
    throw error;
  }
  const { employeeId } = await params; const file = await getEmployeeFileForHr(employeeId); if (!file) notFound();
  const identity = file.identity;
  const [status, requests, enabled] = await Promise.all([getAssistedAccessStatus(identity.id), listAssistedRecoveryRequests(), assistedEnrollmentEnabled(identity.agency_id)]);
  return <AppShell role={actor.role}><div className="grid gap-6"><PageHeader title="Accès accompagné" eyebrow={identity.full_name} icon={KeyRound} description={`Matricule ${identity.employee_id}`} actions={<Link className={buttonClasses({ variant: "secondary" })} href={`/hr/employees/${identity.id}`}>Retour au dossier</Link>} /><AccessManagement employeeId={identity.id} status={status} requests={requests.filter((request) => request.employee_id === identity.id)} hr enrollmentEnabled={enabled} /></div></AppShell>;
}
