"use client";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { usePathname, useRouter } from "next/navigation";
import { AlertTriangle, Info, Loader2, RefreshCw, Rocket, X } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { InvitationConfirmation } from "./InvitationConfirmation";
import { DepartedPayrollNotice } from "./DepartedPayrollNotice";
import { fetchApi } from "@/lib/http/read-api-response";
import { PublicationReviewSchema, type PublicationReview } from "@/lib/payroll/manager-review";
const subscribe = () => () => {};

type PublishResult = { deliveryIncomplete?: boolean };

export function PublishImportButton({ importId }: { importId: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const hydrated = useSyncExternalStore(subscribe, () => true, () => false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [review, setReview] = useState<PublicationReview | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [staleAfterConflict, setStaleAfterConflict] = useState(false);
  useEffect(() => { if (review && !dialogRef.current?.open) dialogRef.current?.showModal(); }, [review]);

  const departureBlocked = Boolean(review?.departureApproval?.required && !review.departureApproval.approved);

  function closeDialog() {
    setReview(null);
    setConfirmed(false);
    // Give focus back to the action that opened the dialog.
    requestAnimationFrame(() => triggerRef.current?.focus());
  }

  async function loadReview() {
    const result = await fetchApi<unknown>(`/api/imports/${importId}/review`, { cache: "no-store" });
    if (!result.ok) throw new Error(result.message);
    const parsed = PublicationReviewSchema.safeParse(result.data);
    if (!parsed.success) throw new Error("La vérification des destinataires est illisible. Rechargez la page.");
    return parsed.data;
  }

  async function requestReview() {
    setBusy(true); setError(""); setConfirmed(false); setStaleAfterConflict(false);
    try { setReview(await loadReview()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : "Vérification impossible."); }
    finally { setBusy(false); }
  }

  async function publish() {
    if (!review || !confirmed || departureBlocked) return;
    setBusy(true); setError("");
    const result = await fetchApi<PublishResult>(`/api/imports/${importId}/publish`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: true, fingerprint: review.fingerprint }) });
    if (result.ok) {
      const outcome = result.data?.deliveryIncomplete ? "incomplete" : "ok";
      setReview(null);
      router.replace(`${pathname}?publication=${outcome}`);
      router.refresh();
      return;
    }
    if (result.reason === "DEPARTURE_APPROVAL_REQUIRED") {
      // Keep the dialog (and the HR link) open with a fresh review.
      try { setReview(await loadReview()); } catch { /* keep the current review */ }
      setConfirmed(false);
      setError(result.message);
    } else if (result.status === 409) {
      setReview(null);
      setConfirmed(false);
      setStaleAfterConflict(true);
      setError(result.message);
    } else {
      setError(result.message);
    }
    setBusy(false);
  }

  const periodNotices = review?.period ? [
    review.period.publishedImportCount > 0 ? "Une paie est déjà publiée pour cette période : publier créera une nouvelle version des fiches et un nouvel email sera envoyé aux salariés." : null,
    review.period.pendingImportCount > 0 ? `${review.period.pendingImportCount === 1 ? "Un autre import" : `${review.period.pendingImportCount} autres imports`} de cette période ${review.period.pendingImportCount === 1 ? "est en attente et sera remplacé" : "sont en attente et seront remplacés"} par celui-ci.` : null,
  ].filter((notice): notice is string => Boolean(notice)) : [];

  return <div className="grid gap-2">
    <Button ref={triggerRef} disabled={!hydrated || busy} onClick={requestReview} size="lg" type="button" variant="accent">
      {busy && !review ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Rocket className="size-4" aria-hidden="true" />}
      {busy && !review ? "Chargement…" : "Publier"}
    </Button>
    {review ? <dialog ref={dialogRef} onCancel={(event) => { event.preventDefault(); if (!busy) closeDialog(); }} aria-labelledby="publication-title" className="dialog-pop fixed inset-0 m-auto max-h-[92dvh] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-[1.75rem] border border-border bg-surface p-0 text-foreground shadow-[var(--shadow-lg)]">
      <div className="brand-gradient flex items-start justify-between gap-4 px-6 py-5 text-primary-foreground">
        <div className="flex items-center gap-3">
          <span className="flex size-11 items-center justify-center rounded-2xl bg-primary-foreground/12 text-accent"><Rocket className="size-5" aria-hidden="true" /></span>
          <div>
            <h2 id="publication-title" className="font-display text-xl font-semibold">Vérifier avant publication</h2>
            <p className="text-sm text-primary-foreground/75">Dernier contrôle avant la mise en ligne des fiches.</p>
          </div>
        </div>
        <button type="button" disabled={busy} onClick={closeDialog} className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-xl text-primary-foreground/80 hover:bg-primary-foreground/10 hover:text-primary-foreground" aria-label="Fermer la vérification"><X className="size-5" aria-hidden="true" /></button>
      </div>
      <div className="grid gap-5 p-6">
        <DepartedPayrollNotice importId={importId} review={review} />
        {periodNotices.map((notice) => <p key={notice} className="flex items-start gap-2.5 rounded-2xl bg-teal/10 px-4 py-3 text-sm leading-6"><Info className="mt-0.5 size-4 shrink-0 text-teal" aria-hidden="true" />{notice}</p>)}
        <InvitationConfirmation candidates={review.recipients} />
        {review.recipients.some(r => r.nameDiffers) && <p role="status" className="rounded-2xl bg-muted px-4 py-3 text-sm leading-6">Des noms diffèrent du dossier salarié. Le nom du dossier sera conservé ; les fiches utiliseront le nom de la source de paie.</p>}
        <label className={`flex items-start gap-3 rounded-2xl border p-4 text-sm font-medium transition-colors ${departureBlocked ? "cursor-not-allowed border-border bg-muted opacity-70" : confirmed ? "cursor-pointer border-success/40 bg-success/[0.06]" : "cursor-pointer border-border bg-surface-elevated hover:border-primary/30"}`}><input type="checkbox" checked={confirmed} disabled={busy || departureBlocked} onChange={(event) => setConfirmed(event.target.checked)} className="mt-0.5 size-5 accent-[hsl(var(--primary))]" />Je confirme les destinataires et la publication de toutes les fiches valides.</label>
        <p className="flex items-start gap-2.5 rounded-2xl bg-amber/10 px-4 py-3 text-sm leading-6 text-amber-foreground"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />Les fiches publiées ne seront plus modifiables. Une correction ultérieure exige un nouvel import.</p>
        {error ? <p role="alert" className="rounded-xl bg-danger/[0.06] px-3 py-2 text-sm text-danger">{error}</p> : null}
        <div className="flex flex-col-reverse gap-3 sm:flex-row sm:justify-end"><Button type="button" variant="secondary" disabled={busy} onClick={closeDialog}>Annuler</Button><Button type="button" disabled={!confirmed || busy || departureBlocked || review.recipients.length === 0} onClick={publish}>{busy ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Rocket className="size-4" aria-hidden="true" />}{departureBlocked ? "En attente de la validation RH" : "Confirmer la publication"}</Button></div>
      </div>
    </dialog> : null}
    {error && !review ? <div role="alert" className="grid max-w-xs gap-2 rounded-xl bg-danger px-3 py-2 text-sm font-medium text-primary-foreground shadow-[var(--shadow-sm)]">
      <p>{error}</p>
      {staleAfterConflict ? <button type="button" onClick={() => window.location.reload()} className="inline-flex min-h-11 w-fit cursor-pointer items-center gap-1.5 rounded-lg bg-primary-foreground/15 px-3 font-semibold hover:bg-primary-foreground/25"><RefreshCw className="size-4" aria-hidden="true" />Recharger la page</button> : null}
    </div> : null}
  </div>;
}
