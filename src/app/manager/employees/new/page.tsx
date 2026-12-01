import type { Metadata } from "next";
import { isAssistedEmployeeCreationEnabled } from "@/lib/employees/agency-management";
import { EmployeeAccessFields } from "@/components/employees/EmployeeAccessFields";
import Link from "next/link";
import { UserPlus } from "lucide-react";
import { getAgencyPageActor } from "@/components/agency-employees/PageAccess";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { Panel } from "@/components/ui/Surface";
import { ValidatedInput } from "@/components/ui/ValidatedInput";
import { Button, buttonClasses } from "@/components/ui/Button";
import { AdminForm } from "@/lib/admin/AdminForm";
import { createEmployeeAction } from "../actions";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Nouveau salarié" };
export default async function NewAgencyEmployeePage() {
  const actor = await getAgencyPageActor(); if (!actor) return <AccessDenied context="Salariés de l’agence" />;
  const assistedEnabled = await isAssistedEmployeeCreationEnabled(actor.id, actor.agencyId);
  return <AppShell role={actor.role}><div className="grid gap-6"><PageHeader title="Nouveau salarié" eyebrow="Mon agence" icon={UserPlus} description="Créez une identité indépendante de la paie. Le dossier RH pourra être complété ensuite." actions={<Link href="/manager/employees" className={buttonClasses({ variant: "secondary" })}>Retour aux salariés</Link>} />
    <Panel title="Identité du salarié" description="Vérifiez le matricule, le nom et l’adresse de connexion avant de créer la fiche. Aucune invitation n’est envoyée automatiquement.">
      <AdminForm action={createEmployeeAction} label="Créer un salarié" className="grid gap-4 sm:grid-cols-2">
        <p className="text-sm text-muted-foreground sm:col-span-2"><span aria-hidden="true" className="font-semibold text-danger">*</span> Champ obligatoire</p>
        <ValidatedInput name="matricule" label="Matricule" required maxLength={80} pattern=".*\S.*" hint="Les lettres a–z sont enregistrées en majuscules." messages={{ valueMissing: "Saisissez le matricule du salarié.", patternMismatch: "Le matricule ne peut pas contenir uniquement des espaces.", tooLong: "Le matricule ne doit pas dépasser 80 caractères." }} />
        <ValidatedInput name="fullName" label="Nom complet" required maxLength={160} pattern=".*\S.*" messages={{ valueMissing: "Saisissez le nom complet du salarié.", patternMismatch: "Le nom ne peut pas contenir uniquement des espaces." }} />
        <ValidatedInput name="email" label={assistedEnabled ? "Email (facultatif pour l’accès accompagné)" : "Email de connexion"} type="email" required={!assistedEnabled} maxLength={254} messages={{ valueMissing: "Saisissez l’adresse email du salarié.", typeMismatch: "Saisissez une adresse email valide, par exemple nom@entreprise.com." }} /><EmployeeAccessFields enabled={assistedEnabled} />
        <div className="sm:col-span-2"><Button type="submit">Créer le salarié</Button></div>
      </AdminForm>
    </Panel></div></AppShell>;
}
