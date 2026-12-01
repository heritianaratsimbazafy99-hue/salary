"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Ban, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { fetchApi } from "@/lib/http/read-api-response";

/** Two-step withdrawal of an unpublished import (nothing is sent to employees). */
export function CancelImportButton({ importId }: { importId: string }) {
  const router = useRouter();
  const [step, setStep] = useState<"idle" | "confirm">("idle");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function cancel() {
    setBusy(true); setError("");
    const result = await fetchApi(`/api/imports/${importId}/cancel`, { method: "POST" });
    if (result.ok) { router.push("/manager/imports"); router.refresh(); return; }
    setError(result.message);
    setBusy(false);
  }
  if (step === "idle") return <Button type="button" variant="secondary" size="sm" onClick={() => setStep("confirm")} className="w-fit"><Ban className="size-4" aria-hidden="true" />Annuler cet import</Button>;
  return <div role="group" aria-label="Confirmer l’annulation" className="grid gap-2 rounded-2xl border border-danger/30 bg-danger/[0.04] p-3 text-sm">
    <p>Annuler cet import ? Aucune fiche ne sera publiée et il ne pourra plus être publié. Vous pourrez réimporter un fichier.</p>
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="danger" size="sm" disabled={busy} onClick={cancel}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Ban className="size-4" aria-hidden="true" />}Oui, annuler l’import</Button>
      <Button type="button" variant="secondary" size="sm" disabled={busy} onClick={() => { setStep("idle"); setError(""); }}>Garder l’import</Button>
    </div>
    {error ? <p role="alert" className="text-danger">{error}</p> : null}
  </div>;
}
