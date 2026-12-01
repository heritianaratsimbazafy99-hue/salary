"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";

import { buttonClasses } from "./Button";

type ConfirmSubmitButtonProps = {
  /** First-step button label, e.g. "Désactiver l’accès". */
  children: ReactNode;
  /** Explains the consequence before the user confirms. */
  message: ReactNode;
  /** Label of the button that really submits the enclosing form. */
  confirmLabel: string;
  cancelLabel?: string;
  size?: "sm" | "md";
};

/**
 * Two-step submit for destructive actions inside a form: the first click only
 * reveals the consequence and a "confirm" button; nothing is submitted until
 * that second, explicit click. Keyboard and screen-reader friendly (focus moves
 * to the confirmation, Escape or "Annuler" goes back).
 */
export function ConfirmSubmitButton({
  children,
  message,
  confirmLabel,
  cancelLabel = "Annuler",
  size = "md",
}: ConfirmSubmitButtonProps) {
  const [confirming, setConfirming] = useState(false);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const wasConfirming = useRef(false);
  const messageId = useId();

  useEffect(() => {
    if (confirming) confirmRef.current?.focus();
    else if (wasConfirming.current) triggerRef.current?.focus();
    wasConfirming.current = confirming;
  }, [confirming]);

  if (!confirming) {
    return (
      <button
        className={buttonClasses({ size, variant: "danger" })}
        onClick={() => setConfirming(true)}
        ref={triggerRef}
        type="button"
      >
        {children}
      </button>
    );
  }

  return (
    <div
      className="grid max-w-sm gap-2 rounded-2xl border border-danger/30 bg-danger/[0.05] p-3"
      onKeyDown={(event) => {
        if (event.key === "Escape") setConfirming(false);
      }}
      role="group"
      aria-labelledby={messageId}
    >
      <p className="text-sm leading-5 text-foreground" id={messageId}>
        {message}
      </p>
      <div className="flex flex-wrap gap-2">
        <button className={buttonClasses({ size, variant: "danger" })} ref={confirmRef} type="submit">
          {confirmLabel}
        </button>
        <button className={buttonClasses({ size, variant: "ghost" })} onClick={() => setConfirming(false)} type="button">
          {cancelLabel}
        </button>
      </div>
    </div>
  );
}
