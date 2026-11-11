"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { employeeChoosePassword, employeePasswordLogin } from "./actions";

export function PasswordForm({ activation = false }: { activation?: boolean }) {
  const [state, action, pending] = useActionState(activation ? employeeChoosePassword : employeePasswordLogin, {});
  return <form action={action} className="mt-6 grid gap-5" aria-label={activation ? "Choisir mon mot de passe" : "Connexion salarié"}>
    {state.success ? <div role="status" className="rounded-xl border border-success/25 bg-success/5 p-4 text-sm"><p>{state.success}</p><Link href="/auth/employee/login" className="mt-3 inline-block font-semibold underline">Se connecter</Link></div> : <>
      <fieldset disabled={pending} className="grid min-w-0 gap-5">
        <Input label="Identifiant salarié" name="identifier" autoComplete="username" required maxLength={40} placeholder="MP-0123456789ABCDEF" autoCapitalize="characters" spellCheck={false} />
        {activation ? <Input label="Ticket confidentiel" name="ticket" autoComplete="off" required minLength={32} maxLength={256} spellCheck={false} hint="Remis individuellement par votre agence ou les RH. Ne le partagez pas." /> : null}
        <Input label={activation ? "Votre nouveau mot de passe" : "Mot de passe"} name="password" type="password" required minLength={activation ? 15 : undefined} maxLength={1024} autoComplete={activation ? "new-password" : "current-password"} hint={activation ? "Au moins 15 caractères, 72 octets maximum : les accents et emoji occupent plusieurs octets. Une phrase personnelle convient ; collage et gestionnaires autorisés." : undefined} />
        {activation ? <Input label="Confirmer le mot de passe" name="confirmation" type="password" required minLength={15} maxLength={1024} autoComplete="new-password" /> : null}
        <Button type="submit">{pending ? "Vérification…" : activation ? "Enregistrer mon mot de passe" : "Me connecter"}</Button>
      </fieldset>
      {state.error ? <p role="alert" className="text-sm text-danger">{state.error}</p> : null}
    </>}
    {!activation ? <div className="flex flex-wrap gap-4 text-sm"><Link className="underline" href="/auth/employee/activate">Activer mon accès</Link><Link className="underline" href="/auth/employee/recovery">Mot de passe oublié</Link></div> : null}
  </form>;
}
