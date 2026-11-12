"use client";

import Link from "next/link";
import { startTransition, useActionState, useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { parseAssistedAccessFragment, type AssistedAccessLinkCredentials } from "@/lib/auth/assisted-access-link";
import { employeeChoosePassword, type EmployeePasswordFormState } from "./actions";

type LinkContext = { ready: boolean; credentials: AssistedAccessLinkCredentials | null; revision: number };

export function ActivationForm() {
  const initialized = useRef(false);
  const [context, setContext] = useState<LinkContext>({ ready: false, credentials: null, revision: 0 });
  const clearCredentials = useCallback(() => {
    setContext((current) => current.revision === context.revision ? { ...current, credentials: null } : current);
  }, [context.revision]);

  useEffect(() => {
    function readLink() {
      const fragment = window.location.hash;
      // Remove even malformed fragments before parsing. Link previews and GET
      // requests cannot reserve or consume a ticket; only the password POST can.
      if (fragment) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
      const credentials = parseAssistedAccessFragment(fragment);
      startTransition(() => setContext((current) => ({ ready: true, credentials, revision: current.revision + 1 })));
    }
    function clearPage() {
      setContext((current) => ({ ready: true, credentials: null, revision: current.revision + 1 }));
    }
    if (!initialized.current) { initialized.current = true; readLink(); }
    // WhatsApp may reopen a link in this same tab without a document reload.
    window.addEventListener("hashchange", readLink);
    window.addEventListener("pagehide", clearPage);
    return () => { window.removeEventListener("hashchange", readLink); window.removeEventListener("pagehide", clearPage); };
  }, []);

  if (!context.ready) return <p role="status" className="mt-6 text-sm text-muted-foreground">Ouverture du lien individuel…</p>;
  return <ChoosePasswordForm key={context.revision} credentials={context.credentials} clearCredentials={clearCredentials} />;
}

function ChoosePasswordForm({ credentials, clearCredentials }: { credentials: AssistedAccessLinkCredentials | null; clearCredentials: () => void }) {
  const [state, submit, pending] = useActionState<EmployeePasswordFormState, FormData>(async (previous, data) => {
    if (!credentials) return { error: "Ouvrez le lien individuel transmis par les RH pour choisir votre mot de passe." };
    // Keep credentials in component memory, not DOM fields, browser storage or
    // cookies. A fresh link remounts this form, clearing previous action results.
    data.set("identifier", credentials.identifier); data.set("ticket", credentials.ticket);
    const result = await employeeChoosePassword(previous, data);
    if (result.success || result.requiresAssistance) clearCredentials();
    return result;
  }, {});
  useEffect(() => {
    if (!credentials) return;
    const timer = setTimeout(clearCredentials, 2 * 60 * 60_000);
    return () => clearTimeout(timer);
  }, [credentials, clearCredentials]);

  if (state.success) return <div role="status" className="mt-6 rounded-xl border border-success/25 bg-success/5 p-4 text-sm"><p>{state.success}</p><p className="mt-4">Votre identifiant pour les prochaines connexions :</p><p className="mt-1 break-all font-mono font-bold" data-testid="activated-employee-identifier">{state.identifier}</p><p className="mt-3">Conservez cet identifiant. Vous utiliserez le mot de passe que vous venez de choisir.</p><Link href="/auth/employee/login" className="mt-4 inline-block font-semibold underline">Se connecter</Link></div>;
  if (!credentials) return <div className="mt-6 text-sm leading-7"><p role="status">Ouvrez le lien individuel transmis par les RH pour choisir votre mot de passe. S’il a expiré ou a déjà été utilisé, demandez un nouveau lien à votre agence.</p>{state.error ? <p role="alert" className="mt-3 text-danger">{state.error}</p> : null}</div>;
  return <form action={submit} className="mt-6 grid gap-5" aria-label="Choisir mon mot de passe">
    <fieldset disabled={pending} className="grid min-w-0 gap-5">
      <Input label="Votre nouveau mot de passe" name="password" type="password" required minLength={15} maxLength={1024} autoComplete="new-password" hint="Au moins 15 caractères, 72 octets maximum : les accents et emoji occupent plusieurs octets. Une phrase personnelle convient ; collage et gestionnaires autorisés." />
      <Input label="Confirmer le mot de passe" name="confirmation" type="password" required minLength={15} maxLength={1024} autoComplete="new-password" />
      <Button type="submit">{pending ? "Vérification…" : "Enregistrer mon mot de passe"}</Button>
    </fieldset>{state.error ? <p role="alert" className="text-sm text-danger">{state.error}</p> : null}
  </form>;
}
