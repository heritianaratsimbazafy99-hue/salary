import type { LucideIcon } from "lucide-react";
import { Check, Eye, FileUp, Mail, Rocket, ShieldCheck, Shuffle } from "lucide-react";

type Step = {
  label: string;
  hint: string;
  /** Caption once the step is behind us. Must never claim more than the step really did. */
  doneHint: string;
  icon: LucideIcon;
};

export const UPLOAD_STEPS: readonly Step[] = [
  { label: "Fichier", hint: "Dépôt du fichier Excel", doneHint: "Terminé", icon: FileUp },
  { label: "Colonnes", hint: "Classement des colonnes", doneHint: "Terminé", icon: Shuffle },
  { label: "Contrôle", hint: "Contrôle des lignes", doneHint: "Terminé", icon: ShieldCheck },
  // The step only reviews who will be notified; it does not send anything by itself.
  { label: "Destinataires", hint: "Qui sera prévenu", doneHint: "Revus", icon: Mail },
  { label: "Vérification", hint: "Aperçu des fiches", doneHint: "Terminé", icon: Eye },
  { label: "Publication", hint: "Mise en ligne", doneHint: "Terminé", icon: Rocket },
];

/** Mobile caption: "Étape x sur 6 · Libellé", or a completion message once everything is done. */
export function stepperCaption(currentStep: number) {
  if (currentStep >= UPLOAD_STEPS.length) return { title: "Publication terminée", detail: null };
  const index = Math.max(0, currentStep);
  return { title: `Étape ${index + 1} sur ${UPLOAD_STEPS.length}`, detail: UPLOAD_STEPS[index]?.label ?? null };
}

/**
 * Six-step progress for a payroll import. `currentStep` is the 0-based active
 * step; a value equal to the number of steps means the whole flow is complete
 * (every step then reads as done). Desktop shows every label with a connecting
 * track; mobile shows the icons plus an explicit "Étape x sur 6" caption.
 */
export function UploadStepper({ currentStep, bare = false }: { currentStep: number; bare?: boolean }) {
  const lastIndex = UPLOAD_STEPS.length - 1;
  const done = Math.min(Math.max(currentStep, 0), lastIndex);
  const progress = (done / lastIndex) * 100;
  const caption = stepperCaption(currentStep);

  return (
    <div className={bare ? "" : "rounded-3xl border border-border/80 bg-surface p-4 shadow-[var(--shadow-sm)] sm:p-6"}>
      <div aria-hidden="true" className="mb-4 flex items-center justify-between gap-3 sm:hidden">
        <p className="text-sm font-semibold">
          {caption.title}
          {caption.detail ? <span className="text-muted-foreground"> · {caption.detail}</span> : null}
        </p>
        <span className="text-xs font-semibold text-primary">
          {Math.round(progress)} %
        </span>
      </div>
      <ol aria-label="Progression de l'import" className="relative grid grid-cols-6">
        {/* Track */}
        <span aria-hidden="true" className="absolute left-[8.33%] right-[8.33%] top-5 h-1 rounded-full bg-muted" />
        <span
          aria-hidden="true"
          className="chart-bar absolute left-[8.33%] top-5 h-1 rounded-full bg-gradient-to-r from-success via-teal to-primary"
          style={{ width: `${(progress / 100) * 83.34}%` }}
        />
        {UPLOAD_STEPS.map((step, index) => {
          const isDone = index < currentStep;
          const isCurrent = index === currentStep;
          const Icon = isDone ? Check : step.icon;
          const state = isDone ? step.doneHint : isCurrent ? "En cours" : "À venir";

          return (
            <li
              aria-current={isCurrent ? "step" : undefined}
              className="relative flex min-w-0 flex-col items-center text-center"
              key={step.label}
            >
              <span
                className={[
                  "relative z-10 flex size-11 items-center justify-center rounded-full border-4 border-surface transition-all duration-300",
                  isCurrent
                    ? "bg-primary text-primary-foreground shadow-[0_0_0_4px_hsl(var(--primary)/0.15)]"
                    : isDone
                      ? "bg-success text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                ].join(" ")}
              >
                <Icon className="size-4" aria-hidden="true" />
                {isCurrent ? (
                  <span aria-hidden="true" className="absolute inset-0 animate-ping rounded-full bg-primary/25 motion-reduce:hidden" />
                ) : null}
              </span>
              <span
                aria-hidden="true"
                className={`mt-2 hidden max-w-full text-xs font-semibold leading-4 [overflow-wrap:anywhere] sm:block ${
                  isCurrent ? "text-primary" : isDone ? "text-foreground" : "text-muted-foreground"
                }`}
              >
                {step.label}
              </span>
              <span className="hidden text-xs text-muted-foreground lg:block" aria-hidden="true">
                {isDone ? step.doneHint : isCurrent ? "En cours" : step.hint}
              </span>
              <span className="sr-only">
                {step.label} : {state}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}
