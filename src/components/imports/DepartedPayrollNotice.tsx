"use client";
import { useState } from "react";
import { CheckCircle2, Copy, UserX } from "lucide-react";

import { Button } from "@/components/ui/Button";
import { departureReviewPath, type PublicationReview } from "@/lib/payroll/manager-review";
import { formatApprovalDate, formatDepartureDate } from "@/lib/payroll/departure-format";

/**
 * Departed employees found in a payroll import, with the HR validation state.
 * Shown in the import report and in the publication dialog.
 */
export function DepartedPayrollNotice({ importId, review, compact = false }: { importId: string; review: PublicationReview; compact?: boolean }) {
  const departed = review.recipients.filter((recipient) => recipient.departed);
  if (!departed.length) return null;
  const approval = review.departureApproval;
  const approved = approval?.approved === true;
  const approvedAt = formatApprovalDate(approval?.approvedAt);
  return <section
    aria-labelledby={`departed-${importId}`}
    className={`grid gap-3 rounded-2xl border p-4 text-sm leading-6 ${approved ? "border-success/40 bg-success/[0.06]" : "border-amber/50 bg-amber/10"}`}
  >
    <div className="flex items-start gap-3">
      <span className={`flex size-9 shrink-0 items-center justify-center rounded-xl ${approved ? "bg-success/15 text-success" : "bg-amber/20 text-amber-foreground"}`}>
        {approved ? <CheckCircle2 className="size-5" aria-hidden="true" /> : <UserX className="size-5" aria-hidden="true" />}
      </span>
      <div className="min-w-0">
        <h3 id={`departed-${importId}`} className="font-semibold text-foreground">
          {departed.length === 1 ? "1 salarié parti figure dans cette paie" : `${departed.length} salariés partis figurent dans cette paie`}
        </h3>
        <p className="text-muted-foreground">
          {approved
            ? `Validation RH accordée${approval?.approvedByName ? ` par ${approval.approvedByName}` : ""}${approvedAt ? ` le ${approvedAt}` : ""}. Vous pouvez publier.`
            : "Les RH doivent valider ces lignes avant la publication. Leur demande apparaît dans leur espace « Validations de paie » ; vous pouvez aussi leur envoyer le lien."}
        </p>
      </div>
    </div>
    <ul className="grid gap-1.5">
      {departed.map((recipient) => {
        const departedOn = formatDepartureDate(recipient.departedOn);
        return <li key={recipient.employeeId} className="flex flex-wrap items-baseline gap-x-2 rounded-xl bg-surface px-3 py-2">
          <span className="font-medium text-foreground">{recipient.employeeName}</span>
          <span className="text-muted-foreground">· {recipient.employeeId}</span>
          <span className="text-muted-foreground">· {departedOn ? `parti le ${departedOn}` : "parti"}</span>
          {!compact && recipient.hasAccount === false ? <span className="w-full text-xs text-muted-foreground">Sans compte activé : sa fiche sera publiée mais il ne recevra pas d’email.</span> : null}
        </li>;
      })}
    </ul>
    {!approved ? <CopyReviewLink importId={importId} /> : null}
  </section>;
}

function CopyReviewLink({ importId }: { importId: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");
  const path = departureReviewPath(importId);
  async function copy() {
    try {
      await navigator.clipboard.writeText(new URL(path, window.location.origin).toString());
      setState("copied");
    } catch {
      setState("failed");
    }
  }
  return <div className="grid gap-1.5">
    <Button type="button" size="sm" variant="secondary" onClick={copy} className="w-fit"><Copy className="size-4" aria-hidden="true" />Copier le lien de validation pour les RH</Button>
    <p role="status" className="text-xs text-muted-foreground">
      {state === "copied" ? "Lien copié. Collez-le dans votre message aux RH." : state === "failed" ? `Copie impossible. Lien à transmettre : ${path}` : "Ce lien ne s’ouvre que pour un compte RH centrale."}
    </p>
  </div>;
}
