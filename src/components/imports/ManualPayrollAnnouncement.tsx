"use client";
import { useState } from "react";
import { Button } from "@/components/ui/Button";
import { ENTITY_BRANDS, PRODUCT_NAME, type ManagingEntity } from "@/lib/brand/brand";

/** Text the manager copies to their own channel; names the issuing entity when known. */
export function buildManualPayrollAnnouncement(origin: string, entity?: ManagingEntity | null) {
  const loginUrl = new URL("/auth/login", origin).toString();
  const issuedBy = entity ? ` émises par ${ENTITY_BRANDS[entity].name}` : "";
  return `Les nouvelles fiches${issuedBy} sont disponibles dans votre espace ${PRODUCT_NAME} : ${loginUrl}. Connectez-vous avec votre accès personnel.`;
}

export function ManualPayrollAnnouncement({ entity }: { entity?: ManagingEntity | null } = {}) {
  const [status, setStatus] = useState("");
  async function copy() {
    try { await navigator.clipboard.writeText(buildManualPayrollAnnouncement(window.location.origin, entity)); setStatus("Annonce copiée. Vous pouvez la transmettre par votre canal habituel."); }
    catch { setStatus("Copie indisponible. Sélectionnez le texte ci-dessous pour le copier."); }
  }
  return <section className="grid gap-3 rounded-2xl border border-border p-4" aria-label="Annonce manuelle">
    <h3 className="font-semibold">Informer les salariés manuellement</h3>
    <p className="text-sm text-muted-foreground">Réservez cette annonce aux salariés disposant d’un accès. Pour un ancien collaborateur sans compte, organisez la remise individuelle de sa fiche avec les RH. La copie ne déclenche aucun envoi.</p>
    <Button type="button" variant="secondary" onClick={copy}>Copier l’annonce</Button>
    {status ? <p role="status" className="text-sm">{status}</p> : null}
    {status.startsWith("Copie indisponible") ? <p className="select-all text-sm">{buildManualPayrollAnnouncement(window.location.origin, entity)}</p> : null}
  </section>;
}
