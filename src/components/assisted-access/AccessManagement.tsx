import Link from "next/link";
import { LockKeyhole } from "lucide-react";
import { Callout, Panel } from "@/components/ui/Surface";
import type { AssistedAccessStatus, AssistedRecoveryRequest } from "@/lib/employees/assisted-access";
import { formatDate } from "@/components/ui/format";
import { IssueTicketForm, ReconcileAccessForm, RecoveryRequestForm } from "./OperatorForms";

const labels: Record<string, string> = { NOT_ENROLLED: "Non préparé", PENDING: "En attente d’activation", READY: "Lien préparé — mot de passe à choisir", CONFIGURING: "Configuration en cours", ACTIVE: "Actif", RECOVERY: "Récupération en cours", BLOCKED: "Bloqué", FAILED: "Configuration refusée", INDETERMINATE: "Résultat Auth à vérifier" };
export function AccessManagement({ employeeId, status, requests, hr, enrollmentEnabled }: {
  employeeId: string; status: AssistedAccessStatus; requests: AssistedRecoveryRequest[]; hr: boolean; enrollmentEnabled: boolean;
}) {
  // Managers can only prepare a first activation: when activations are closed there is nothing to fill in.
  const managerFormClosed = !hr && !enrollmentEnabled;
  return <div className="grid gap-6">
    {!enrollmentEnabled ? <Callout icon={LockKeyhole} tone="amber" role="status" title="Nouvelles activations par identifiant fermées">
      {hr ? "Aucune première activation ne peut être préparée pour le moment. La récupération et le changement de numéro restent possibles pour les accès déjà activés." : "Aucun lien d’activation ne peut être préparé pour le moment. Si ce salarié en a besoin, transmettez une demande aux RH."}
    </Callout> : null}
    <Panel title="État de l’accès accompagné" description="L’identifiant appartient au titulaire. Le téléphone d’authentification est privé et distinct du contact RH.">
      <dl className="grid gap-4 text-sm sm:grid-cols-3"><div><dt className="text-muted-foreground">État</dt><dd className="font-semibold">{labels[status.state] ?? "À vérifier avec les RH"}</dd></div><div><dt className="text-muted-foreground">Identifiant salarié</dt><dd className="break-all font-mono font-semibold">{status.login_identifier ?? "Attribué à la préparation du premier lien"}</dd></div><div><dt className="text-muted-foreground">Numéro vérifié</dt><dd>{status.masked_phone ?? "Non vérifié"}</dd></div></dl>
      <p className="mt-5 text-sm text-muted-foreground">Le salarié choisit lui-même son mot de passe. Le lien individuel est copié puis envoyé manuellement sur le WhatsApp personnel vérifié du salarié. Aucun envoi automatique. Les numéros partagés, conflits de titulaire et conversions de comptes email actifs nécessitent une décision RH ; aucune fusion automatique.</p>
      {hr ? <p className="mt-3 text-sm"><Link href="/hr/employees/access-requests" className="underline">Toutes les demandes de récupération</Link></p> : null}
    </Panel>
    <Panel title={hr ? "Préparer ou récupérer l’accès" : "Préparer la première activation"} description={hr ? "La récupération et le changement de numéro nécessitent une nouvelle vérification du titulaire. Le même compte et ses fiches sont conservés." : "Première activation uniquement. Pour un titulaire déjà lié, global ou multiemplois, transmettez une demande aux RH."}>
      {status.pending_attempt_id ? <p className="text-sm text-muted-foreground">Une configuration est en cours ou son résultat doit être vérifié par les RH. Aucun nouveau lien ne peut être émis avant sa réconciliation.</p> : !hr && status.state === "ACTIVE" ? <p className="text-sm text-muted-foreground">Cet accès est déjà actif. Pour une récupération ou un changement de numéro, transmettez une demande aux RH.</p> : managerFormClosed ? <p className="text-sm text-muted-foreground">Les activations sont fermées : aucun formulaire à remplir pour l’instant.</p> : <IssueTicketForm employeeId={employeeId} hr={hr} enrolled={status.state !== "NOT_ENROLLED"} enrollmentEnabled={enrollmentEnabled} />}
    </Panel>
    {!hr ? <Panel title="Demander une récupération" description="Le responsable signale la demande ; les RH seuls vérifient l’identité et autorisent un nouveau lien."><RecoveryRequestForm employeeId={employeeId} /></Panel> : null}
    {hr && status.pending_attempt_id ? <Panel title="Vérifier une configuration incertaine" description="Cette vérification relit la preuve Auth de la tentative courante. Elle ne rejoue aucune création ni aucun changement de mot de passe."><ReconcileAccessForm employeeId={employeeId} attemptId={status.pending_attempt_id} /></Panel> : null}
    <Panel title="Suivi des demandes RH">{requests.length ? <ul className="grid gap-3">{requests.map((request) => <li className="rounded-xl border border-border p-4 text-sm" key={request.id}><p className="font-semibold">{request.status === "OPEN" ? "En attente des RH" : "Traitée"} · {formatDate(request.created_at)}</p><p className="mt-1 break-words">{request.reason}</p></li>)}</ul> : <p className="text-sm text-muted-foreground">Aucune demande enregistrée pour ce salarié.</p>}</Panel>
  </div>;
}
