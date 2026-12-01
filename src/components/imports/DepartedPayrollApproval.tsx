"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, Loader2, RefreshCw } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { fetchApi } from "@/lib/http/read-api-response";

/** HR confirmation of the departed-employee lines of one payroll version. */
export function DepartedPayrollApproval({ importId, fingerprint }: { importId: string; fingerprint: string }) {
  const router = useRouter();
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState<{ message: string; stale: boolean } | null>(null);
  async function approve() {
    if (!confirmed) return;
    setBusy(true); setError(null);
    const result = await fetchApi(`/api/hr/imports/${importId}/departure-approval`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirmed: true, fingerprint }) });
    setBusy(false);
    if (result.ok) { setDone(true); router.refresh(); return; }
    setError({ message: result.message, stale: result.reason === "STALE_REVIEW" || result.reason === "NOT_PENDING" });
  }
  if (done) return <p role="status" className="flex items-start gap-2.5 rounded-2xl border border-success/40 bg-success/[0.06] px-4 py-3 text-sm leading-6"><CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-hidden="true" />Validation enregistrée. Le responsable d’agence peut maintenant publier cette paie ; il le voit dans son rapport d’import.</p>;
  return <div className="grid gap-4">
    <label className={`flex cursor-pointer items-start gap-3 rounded-2xl border p-4 text-sm font-medium transition-colors ${confirmed ? "border-success/40 bg-success/[0.06]" : "border-border bg-surface-elevated hover:border-primary/30"}`}>
      <input type="checkbox" checked={confirmed} disabled={busy} onChange={(event) => setConfirmed(event.target.checked)} className="mt-0.5 size-5 accent-[hsl(var(--primary))]" />
      J’ai vérifié les dates de départ et les montants : ces lignes peuvent être publiées.
    </label>
    <Button type="button" disabled={!confirmed || busy} onClick={approve} className="w-full sm:w-fit">
      {busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <CheckCircle2 className="size-4" aria-hidden="true" />}
      Valider ces lignes
    </Button>
    {error ? <div role="alert" className="grid gap-2 rounded-xl bg-danger/[0.06] px-3 py-2 text-sm text-danger">
      <p>{error.message}</p>
      {error.stale ? <button type="button" onClick={() => router.refresh()} className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-1.5 font-semibold underline"><RefreshCw className="size-4" aria-hidden="true" />Recharger la page</button> : null}
    </div> : null}
  </div>;
}
