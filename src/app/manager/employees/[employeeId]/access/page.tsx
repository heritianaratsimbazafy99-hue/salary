import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { KeyRound } from "lucide-react";
import { getAgencyPageActor } from "@/components/agency-employees/PageAccess";
import { AccessManagement } from "@/components/assisted-access/AccessManagement";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { buttonClasses } from "@/components/ui/Button";
import { getAgencyEmployee } from "@/lib/employees/agency-management";
import { assistedEnrollmentEnabled, getAssistedAccessStatus, listAssistedRecoveryRequests } from "@/lib/employees/assisted-access";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Accès accompagné du salarié" };
export default async function AgencyAccessPage({ params }: { params: Promise<{ employeeId: string }> }) {
  const actor = await getAgencyPageActor(); if (!actor) return <AccessDenied context="Accès accompagné" />;
  const { employeeId } = await params; const employee = await getAgencyEmployee(employeeId); if (!employee || employee.requested_access_mode === "NONE") notFound();
  const [status, requests, enabled] = await Promise.all([getAssistedAccessStatus(employee.id), listAssistedRecoveryRequests(), assistedEnrollmentEnabled(employee.agency_id)]);
  return <AppShell role={actor.role}><div className="grid gap-6"><PageHeader title="Accès accompagné" eyebrow={employee.full_name} icon={KeyRound} description={`Matricule ${employee.matricule}`} actions={<Link className={buttonClasses({ variant: "secondary" })} href={`/manager/employees/${employee.id}`}>Retour au dossier</Link>} /><AccessManagement employeeId={employee.id} status={status} requests={requests.filter((request) => request.employee_id === employee.id)} hr={false} enrollmentEnabled={enabled} /></div></AppShell>;
}
