"use client";

import { useState, type InputHTMLAttributes } from "react";
import { Eye, EyeOff } from "lucide-react";

import { fieldClass, labelClass } from "./Input";

type PasswordInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & {
  label: string;
  name: string;
  hint?: string;
};

/**
 * Password field with a visible show/hide toggle (useful on small phones where
 * typing errors are frequent). The toggle is a real button with a 44px target
 * whose name says what it will do next.
 */
export function PasswordInput({ className, hint, id, label, name, ...props }: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  const inputId = id ?? name;
  const hintId = hint ? `${inputId}-hint` : undefined;

  return (
    <div className="grid min-w-0 gap-2">
      <label className={labelClass} htmlFor={inputId}>
        {label}
      </label>
      <div className="relative">
        <input
          aria-describedby={hintId}
          className={[fieldClass, "pr-28", className].filter(Boolean).join(" ")}
          id={inputId}
          name={name}
          type={visible ? "text" : "password"}
          {...props}
        />
        <button
          aria-controls={inputId}
          aria-label={visible ? "Masquer le mot de passe" : "Afficher le mot de passe"}
          className="absolute inset-y-0 right-0 inline-flex min-h-11 min-w-11 cursor-pointer items-center gap-1.5 rounded-r-xl px-3 text-sm font-semibold text-primary transition-colors hover:bg-primary/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:cursor-not-allowed disabled:text-muted-foreground"
          onClick={() => setVisible((current) => !current)}
          type="button"
        >
          {visible ? <EyeOff className="size-4" aria-hidden="true" /> : <Eye className="size-4" aria-hidden="true" />}
          {visible ? "Masquer" : "Afficher"}
        </button>
      </div>
      {hint ? (
        <p className="text-xs text-muted-foreground" id={hintId}>
          {hint}
        </p>
      ) : null}
    </div>
  );
}
