"use client";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { fetchApi } from "@/lib/http/read-api-response";
export function AgencyInvitationButton({ employeeIds }: { employeeIds: string[] }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const operation = useRef<string | null>(null);
  async function send() {
    setBusy(true); setMessage("");
    operation.current ??= crypto.randomUUID();
    // The idempotency key is kept after a failure so a retry cannot send twice.
    const result = await fetchApi<{ sent: number; pending: number; failed: number; skipped: number }>("/api/manager/employees/invitations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ employeeIds, idempotencyKey: operation.current }) });
    setBusy(false);
    if (!result.ok) { setMessage(result.message); return; }
    setMessage(`${result.data.sent} invitation(s) envoyée(s), ${result.data.pending} en attente de traitement, ${result.data.failed} en échec récupérable, ${result.data.skipped} ignorée(s) (déjà activé, départ ou délai de renvoi).`);
    if (result.data.failed === 0) operation.current = null;
  }
  return <div className="grid gap-2"><p className="text-sm text-muted-foreground">{employeeIds.length === 1 ? "Vérifiez que l’adresse affichée est correcte, puis confirmez l’envoi de l’invitation à ce salarié." : `Vérifiez que les adresses affichées sont correctes, puis confirmez l’envoi aux ${employeeIds.length} salariés sélectionnés.`} Aucune fiche de paie n’est nécessaire.</p><Button type="button" disabled={busy || !employeeIds.length} onClick={send}>{busy ? "Envoi…" : employeeIds.length === 1 ? "Confirmer et envoyer l’invitation" : "Confirmer et envoyer les invitations"}</Button>{message && <p role="status" className="text-sm">{message}</p>}</div>;
}
