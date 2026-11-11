"use client";

import { useActionState, useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input, fieldClass, labelClass } from "@/components/ui/Input";
import { buildAssistedAccessLink, buildAssistedAccessWhatsAppMessage } from "@/lib/auth/assisted-access-link";
import { issueAccessAction, reconcileAccessAction, requestRecoveryAction, type AssistedOperatorResult } from "./actions";

function Feedback({ state }: { state: AssistedOperatorResult }) {
  return <>{state.error ? <p role="alert" className="mt-4 text-sm text-danger">{state.error}</p> : null}{state.success ? <p role="status" className="mt-4 text-sm text-success">{state.success}</p> : null}{state.notice ? <p role="status" className="mt-4 text-sm text-muted-foreground">{state.notice}</p> : null}</>;
}
function TicketReceipt({ issued, onDismiss }: { issued: NonNullable<AssistedOperatorResult["issued"]>; onDismiss: () => void }) {
  const [feedback, setFeedback] = useState("");
  const [fallbackLink, setFallbackLink] = useState("");
  useEffect(() => {
    const timeout = setTimeout(onDismiss, 120_000);
    // Switching to WhatsApp must not discard the receipt before the operator
    // can return. Navigating away and the short display timeout still clear it.
    window.addEventListener("pagehide", onDismiss);
    return () => { clearTimeout(timeout); window.removeEventListener("pagehide", onDismiss); };
  }, [onDismiss]);
  async function copy(message: boolean) {
    if (Date.now() >= Date.parse(issued.expires_at)) { setFeedback("Ce lien a expiré. Préparez un nouveau lien individuel."); setFallbackLink(""); return; }
    const link = buildAssistedAccessLink(window.location.origin, { identifier: issued.login_identifier, ticket: issued.ticket });
    try {
      await navigator.clipboard.writeText(message ? buildAssistedAccessWhatsAppMessage(link) : link);
      setFallbackLink(""); setFeedback(message ? "Message copié. Collez-le dans la conversation WhatsApp individuelle vérifiée." : "Lien copié. Collez-le dans la conversation WhatsApp individuelle vérifiée.");
    } catch {
      setFallbackLink(link); setFeedback("La copie automatique est indisponible. Sélectionnez et copiez le lien ci-dessous.");
    }
  }
  return <div className="mt-5 rounded-2xl border border-warning/40 bg-warning/5 p-4" data-testid="assisted-link-receipt">
    <p className="font-semibold">Lien individuel prêt à transmettre</p><p className="mt-2 text-sm">Copiez le lien ou le message et envoyez-le vous-même sur le WhatsApp personnel déjà vérifié du salarié. Vérifiez le numéro du destinataire avant l’envoi. Ne l’envoyez jamais dans un groupe.</p>
    <dl className="mt-4 grid gap-3"><div><dt className="text-sm">Identifiant salarié</dt><dd className="break-all font-mono font-bold">{issued.login_identifier}</dd></div><div><dt className="text-sm">Valable jusqu’au</dt><dd>{new Date(issued.expires_at).toLocaleString("fr-MG")}</dd></div></dl>
    <div className="mt-4 flex flex-wrap gap-3"><Button type="button" onClick={() => void copy(false)}>Copier le lien</Button><Button type="button" variant="secondary" onClick={() => void copy(true)}>Copier le message WhatsApp</Button></div>
    {feedback ? <p role="status" className="mt-3 text-sm">{feedback}</p> : null}
    {fallbackLink ? <div className="mt-3 grid gap-2"><label className={labelClass} htmlFor="assisted-link-copy">Lien individuel à copier</label><textarea id="assisted-link-copy" className={fieldClass} readOnly value={fallbackLink} rows={4} onFocus={(event) => event.currentTarget.select()} /></div> : null}
    <p className="mt-3 text-sm">Le salarié clique sur le lien et choisit seul son mot de passe, sans recopier de code. Le lien est à usage unique, valable 10 minutes après sa création. Ces boutons disparaissent après deux minutes ou en quittant la page. Une réémission invalide le précédent.</p><p className="mt-2 text-sm">La copie n’envoie aucun message. Après l’envoi manuel, remplacez le contenu de votre presse-papiers.</p><Button type="button" className="mt-4" variant="secondary" onClick={onDismiss}>Masquer définitivement le lien</Button>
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
  return <div><form action={action} aria-label="Préparer un lien individuel" className="grid gap-4">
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
      <div className="sm:col-span-2"><Button type="submit" disabled={blocked}>{pending ? "Préparation…" : "Préparer le lien individuel"}</Button></div>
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
