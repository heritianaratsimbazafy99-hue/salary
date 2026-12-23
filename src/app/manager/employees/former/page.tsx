import type { Metadata } from "next";
import Link from "next/link";
import { Archive, FileSpreadsheet } from "lucide-react";
import { DepartureReason } from "@/components/agency-employees/DepartureReason";
import { getAgencyPageActor } from "@/components/agency-employees/PageAccess";
import { AccessDenied } from "@/components/shell/AccessDenied";
import { AppShell } from "@/components/shell/AppShell";
import { PageHeader } from "@/components/shell/PageHeader";
import { Button, buttonClasses } from "@/components/ui/Button";
import { Callout, Panel } from "@/components/ui/Surface";
import { ValidatedInput } from "@/components/ui/ValidatedInput";
import { AdminForm } from "@/lib/admin/AdminForm";
import { agencyToday } from "@/lib/employees/agency-schemas";
import { createFormerEmployeeAction } from "../actions";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Ajouter un ancien collaborateur" };

export default async function FormerAgencyEmployeePage() {
  const actor = await getAgencyPageActor();
  if (!actor) return <AccessDenied context="Salariés de l’agence" />;
  return (
    <AppShell role={actor.role}>
      <div className="grid gap-6">
        <PageHeader
          title="Ajouter un ancien collaborateur"
          eyebrow="Mon agence"
          icon={Archive}
          description="Pour régulariser une paie après un départ, créez un dossier directement dans les archives. Il restera hors de l’effectif actuel, sans compte ni envoi d’email."
          actions={<Link href="/manager/employees?state=DEPARTED" className={buttonClasses({ variant: "secondary" })}>Consulter les archives</Link>}
        />
        <Panel title="Identité et départ" description="Vérifiez que le dossier n’existe pas déjà dans l’effectif ou les archives. Tous les champs sont obligatoires.">
          <AdminForm action={createFormerEmployeeAction} label="Ajouter un ancien collaborateur" className="grid items-start gap-5 sm:grid-cols-2">
            <ValidatedInput
              name="matricule" label="Matricule" required maxLength={80} pattern=".*\S.*"
              hint="Utilisez le matricule d’origine, avec les éventuels zéros au début."
              messages={{ valueMissing: "Saisissez le matricule d’origine.", patternMismatch: "Vérifiez le matricule d’origine." }}
            />
            <ValidatedInput
              name="fullName" label="Nom complet" required maxLength={160} pattern=".*\S.*"
              hint="Reprenez l’identité vérifiée dans le dossier de l’époque."
              messages={{ valueMissing: "Saisissez le nom complet.", patternMismatch: "Vérifiez le nom complet." }}
            />
            <ValidatedInput name="departedOn" label="Date de départ" type="date" required max={agencyToday()} hint="Date effective de fin de collaboration, aujourd’hui ou dans le passé." />
            <DepartureReason />
            <div className="sm:col-span-2">
              <Callout icon={FileSpreadsheet} title="Import de la paie">
                Pour Huawei, conservez le matricule d’origine dans « ID » et laissez « Matricule actuel » vide pour cette ligne. Les RH devront valider la régularisation avant publication.
              </Callout>
            </div>
            <label className="flex min-h-11 items-center gap-3 text-sm sm:col-span-2">
              <input className="size-5 shrink-0 accent-[hsl(var(--primary))]" type="checkbox" name="confirm" value="yes" required />
              Je confirme que cette personne a quitté l’agence et que j’ai vérifié son identité et sa date de départ.
            </label>
            <div className="flex flex-wrap items-center gap-3 sm:col-span-2">
              <Button type="submit">Créer le dossier hors effectif</Button>
              <Link href="/manager/employees" className={buttonClasses({ variant: "ghost" })}>Annuler</Link>
            </div>
          </AdminForm>
        </Panel>
      </div>
    </AppShell>
  );
}
