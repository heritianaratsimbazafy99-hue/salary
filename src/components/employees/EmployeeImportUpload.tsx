"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { buttonClasses } from "@/components/ui/Button";
import { fetchApi } from "@/lib/http/read-api-response";
export function EmployeeImportUpload() {
  const router = useRouter(); const [pending, setPending] = useState(false); const [error, setError] = useState("");
  return <form className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4" onSubmit={async (event) => {
    event.preventDefault(); if (pending) return; setPending(true); setError("");
    const result = await fetchApi<{ id?: unknown }>("/api/manager/employee-imports", { method: "POST", body: new FormData(event.currentTarget) });
    if (result.ok && typeof result.data?.id === "string") { router.push(`/manager/employees/imports/${result.data.id}`); return; }
    setError(result.ok ? "Le rapport a été créé mais n’a pas pu s’ouvrir. Rechargez la page." : result.message);
    setPending(false);
  }}>
    <label htmlFor="employee-import-file" className="font-medium">Fichier Excel des salariés (.xlsx)</label>
    <input id="employee-import-file" name="file" type="file" accept=".xlsx" required disabled={pending} className="w-full min-w-0 max-w-full rounded-lg border border-border p-3" />
    <p className="text-sm text-muted-foreground">4 Mo et 1 000 lignes maximum. Saisissez les matricules au format texte pour garder les zéros du début, remplacez les formules par des valeurs et supprimez les lignes d’exemple du modèle.</p>
    <p className="text-sm text-muted-foreground">Le modèle actuel contient deux colonnes pour le mode de connexion et la façon de prévenir le salarié ; l’ancien modèle à trois colonnes (matricule, nom, email) reste accepté. Pour un salarié sans email, suivez les indications du modèle (agences autorisées uniquement).</p>
    <p className="text-sm text-muted-foreground">Ce fichier sert uniquement à créer des salariés : il n’est pas conservé et n’envoie ni fiche de paie ni invitation. Les rapports restent consultables 30 jours.</p>
    {error ? <p role="alert" className="text-destructive">{error}</p> : null}
    <button type="submit" disabled={pending} className={buttonClasses({ className: "w-full min-w-0 scroll-mb-32 scroll-mt-20 whitespace-normal" })}>{pending ? "Analyse du fichier…" : "Prévisualiser le fichier"}</button>
  </form>;
}
