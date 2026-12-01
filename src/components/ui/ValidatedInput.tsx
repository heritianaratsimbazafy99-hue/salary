"use client";

import { useState, type FormEvent, type InputHTMLAttributes } from "react";

import { fieldClass, labelClass } from "./Input";

export type ValidationMessages = Partial<Record<"valueMissing" | "patternMismatch" | "typeMismatch" | "tooLong" | "tooShort", string>>;

type ValidatedInputProps = InputHTMLAttributes<HTMLInputElement> & {
  label: string;
  name: string;
  hint?: string;
  /** French messages shown under the field instead of the browser bubble. */
  messages?: ValidationMessages;
};

/** First validity problem of a field, as a French message. */
export function validationMessage(validity: ValidityState, messages: ValidationMessages = {}) {
  if (validity.valueMissing) return messages.valueMissing ?? "Ce champ est obligatoire.";
  if (validity.typeMismatch) return messages.typeMismatch ?? "Le format saisi n’est pas valide.";
  if (validity.patternMismatch) return messages.patternMismatch ?? "Le format saisi n’est pas valide.";
  if (validity.tooLong) return messages.tooLong ?? "Le texte saisi est trop long.";
  if (validity.tooShort) return messages.tooShort ?? "Le texte saisi est trop court.";
  return "Vérifiez ce champ.";
}

/**
 * Input with inline, French validation: native constraints (required, type,
 * pattern, maxLength) still decide validity, but the message is shown under
 * the field, linked with aria-describedby, instead of a browser bubble in the
 * phone's language. Required fields carry a visible asterisk.
 */
export function ValidatedInput({ className, hint, id, label, messages, name, required, onInput, ...props }: ValidatedInputProps) {
  const [error, setError] = useState("");
  const inputId = id ?? name;
  const hintId = hint ? `${inputId}-hint` : null;
  const errorId = `${inputId}-error`;

  function handleInvalid(event: FormEvent<HTMLInputElement>) {
    const input = event.currentTarget;
    event.preventDefault();
    setError(validationMessage(input.validity, messages));
    // The browser bubble is suppressed, so bring the first wrong field into view ourselves.
    if (input.form?.querySelector(":invalid") === input) input.focus();
  }

  return (
    <div className="grid min-w-0 gap-2">
      {/* The asterisk stays outside the <label> so the field's accessible name is just the label. */}
      <span className="flex items-baseline gap-0.5">
        <label className={labelClass} htmlFor={inputId}>
          {label}
        </label>
        {required ? <span aria-hidden="true" className="text-sm font-semibold text-danger">*</span> : null}
      </span>
      <input
        aria-describedby={[hintId, error ? errorId : null].filter(Boolean).join(" ") || undefined}
        aria-invalid={error ? true : undefined}
        className={[fieldClass, error ? "border-danger focus:border-danger focus:ring-danger/15" : "", className].filter(Boolean).join(" ")}
        id={inputId}
        name={name}
        onInput={(event) => {
          if (error && event.currentTarget.validity.valid) setError("");
          onInput?.(event);
        }}
        onInvalid={handleInvalid}
        required={required}
        {...props}
      />
      {hint ? (
        <p className="text-xs text-muted-foreground" id={hintId ?? undefined}>
          {hint}
        </p>
      ) : null}
      {error ? (
        <p className="text-sm font-medium text-danger" id={errorId}>
          {error}
        </p>
      ) : null}
    </div>
  );
}
