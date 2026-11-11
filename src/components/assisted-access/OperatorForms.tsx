"use client";

import { useActionState, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input, fieldClass, labelClass } from "@/components/ui/Input";
import { issueAccessAction, reconcileAccessAction, requestRecoveryAction, type AssistedOperatorResult } from "./actions";

function Feedback({ state }: { state: AssistedOperatorResult }) {
  return <>{state.error ? <p role="alert" className="mt-4 text-sm text-danger">{state.error}</p> : null}{state.success ? <p role="status" className="mt-4 text-sm text-success">{state.success}</p> : null}{state.notice ? <p role="status" className="mt-4 text-sm text-muted-foreground">{state.notice}</p> : null}</>;
}
function TicketReceipt({ issued, onDismiss }: { issued: NonNullable<AssistedOperatorResult["issued"]>; onDismiss: () => void }) {
  useEffect(() => {
    const timeout = setTimeout(onDismiss, 120_000);
    const hide = () => { if (document.hidden) onDismiss(); };
    window.addEventListener("pagehide", onDismiss); document.addEventListener("visibilitychange", hide);
    return () => { clearTimeout(timeout); window.removeEventListener("pagehide", onDismiss); document.removeEventListener("visibilitychange", hide); };
  }, [onDismiss]);
  return <div className="mt-5 rounded-2xl border border-warning/40 bg-warning/5 p-4" role="status">
    <p className="font-semibold">Ticket confidentiel — affichage unique</p><p className="mt-2 text-sm">Remettez-le individuellement au salarié. Cet affichage disparaît après deux minutes. Aucune copie collective, aucun envoi WhatsApp ou email.</p>
    <dl className="mt-4 grid gap-3"><div><dt className="text-sm">Identifiant salarié</dt><dd className="break-all font-mono font-bold">{issued.login_identifier}</dd></div><div><dt className="text-sm">Ticket confidentiel</dt><dd className="break-all font-mono font-bold" data-testid="assisted-ticket">{issued.ticket}</dd></div><div><dt className="text-sm">Valable jusqu’au</dt><dd>{new Date(issued.expires_at).toLocaleString("fr-MG")}</dd></div></dl>
    <p className="mt-3 text-sm">Le salarié ouvre /auth/employee/activate et choisit seul son mot de passe. Si le ticket est perdu, une réémission invalide le précédent.</p><Button className="mt-4" variant="secondary" onClick={onDismiss}>Masquer définitivement le ticket</Button>
  </div>;
}

export function IssueTicketForm({ employeeId, hr, enrollmentEnabled, enrolled }: { employeeId: string; hr: boolean; enrollmentEnabled: boolean; enrolled: boolean }) {
  // Store the one-time receipt only in transient component state, never in URL,
  // cookies, browser storage or the persistent ActionState returned to children.
  const [receipt, setReceipt] = useState<AssistedOperatorResult["issued"]>();
  const dismissReceipt = useCallback(() => setReceipt(undefined), []);
  const [state, action, pending] = useActionState<AssistedOperatorResult, FormData>(async (previous, data) => {
    setReceipt(undefined);
    const result = await issueAccessAction(previous, data);
    if (result.issued) setReceipt(result.issued);
    return { error: result.error, success: result.success };
  }, {});
  const [purpose, setPurpose] = useState(enrolled && hr ? "RECOVERY" : "ACTIVATION");
  const blocked = purpose === "ACTIVATION" && !enrollmentEnabled;
  return <div><form action={action} aria-label="Préparer un ticket accompagné" className="grid gap-4">
    <input type="hidden" name="employeeId" value={employeeId} />
    <fieldset disabled={pending} className="grid min-w-0 gap-4 sm:grid-cols-2">
      <div className="grid gap-2"><label className={labelClass} htmlFor="access-purpose">Opération</label><select className={fieldClass} id="access-purpose" name="purpose" value={purpose} onChange={(e) => setPurpose(e.target.value)}><option value="ACTIVATION">Première activation</option>{hr ? <><option value="RECOVERY">Récupération du mot de passe</option><option value="PHONE_CHANGE">Changement du numéro personnel</option></> : null}</select></div>
      <Input id="access-phone" label="Numéro personnel vérifié" name="phone" type="tel" autoComplete="off" required pattern="\+[1-9][0-9]{7,14}" maxLength={16} placeholder="+261…" hint="Format international avec +. Le numéro de contact du dossier ne prouve pas sa possession." />
      <div className="grid gap-2"><label className={labelClass} htmlFor="access-verification">Méthode de vérification</label><select className={fieldClass} id="access-verification" name="verificationMethod"><option value="IN_PERSON_UNLOCKED_PHONE">Téléphone personnel déverrouillé en présence</option><option value="IN_PERSON_WHATSAPP_ACCOUNT">Compte WhatsApp constaté en présence</option></select></div>
      <Input id="access-reason" label="Motif de l’opération" name="reason" required minLength={3} maxLength={300} hint="Ne saisissez ni ticket, mot de passe, document d’identité ni contenu de conversation." />
      <label className="flex min-h-11 items-start gap-3 text-sm sm:col-span-2"><input className="mt-1" type="checkbox" name="identityVerified" value="yes" required />J’ai vérifié l’identité du titulaire selon le protocole RH.</label>
      <label className="flex min-h-11 items-start gap-3 text-sm sm:col-span-2"><input className="mt-1" type="checkbox" name="possessionVerified" value="yes" required />J’ai constaté en personne la possession de ce numéro ; une capture ou un numéro dicté ne suffit pas.</label>
      <label className="flex min-h-11 items-start gap-3 text-sm sm:col-span-2"><input className="mt-1" type="checkbox" name="personalNumber" value="yes" required />Ce numéro est personnel et distinct de celui d’un autre titulaire.</label>
      {purpose !== "ACTIVATION" ? <p className="text-sm text-muted-foreground sm:col-span-2">L’émission bloque immédiatement les anciennes sessions. Le compte reste bloqué jusqu’au choix du nouveau mot de passe et à la vérification Auth. Les emplois suspendus ou partis ne sont pas réactivés.</p> : null}
      {blocked ? <p className="text-sm text-muted-foreground sm:col-span-2">Les nouvelles activations accompagnées sont temporairement fermées.</p> : null}
      <div className="sm:col-span-2"><Button type="submit" disabled={blocked}>{pending ? "Préparation…" : "Préparer le ticket confidentiel"}</Button></div>
    </fieldset><Feedback state={state} />
  </form>{receipt ? <TicketReceipt issued={receipt} onDismiss={dismissReceipt} /> : null}</div>;
}

export function RecoveryRequestForm({ employeeId }: { employeeId: string }) {
  const [state, action, pending] = useActionState(requestRecoveryAction, {});
  return <form action={action} aria-label="Demander une récupération RH" className="grid gap-4"><input type="hidden" name="employeeId" value={employeeId} /><Input id="recovery-reason" name="reason" label="Motif de la demande RH" required minLength={3} maxLength={300} /><Button type="submit" variant="secondary" disabled={pending}>{pending ? "Transmission…" : "Transmettre la demande aux RH"}</Button><Feedback state={state} /></form>;
}
export function ReconcileAccessForm({ employeeId, attemptId }: { employeeId: string; attemptId: string }) {
  const [state, action, pending] = useActionState(reconcileAccessAction, {});
  return <form action={action} aria-label="Réconcilier une configuration incertaine"><input type="hidden" name="employeeId" value={employeeId} /><input type="hidden" name="attemptId" value={attemptId} /><Button type="submit" variant="secondary" disabled={pending}>{pending ? "Vérification…" : "Vérifier le résultat Auth"}</Button><Feedback state={state} /></form>;
}
