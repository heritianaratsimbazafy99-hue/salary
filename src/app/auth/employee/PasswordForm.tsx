"use client";

import Link from "next/link";
import { useActionState } from "react";
import { Button } from "@/components/ui/Button";
import { Input } from "@/components/ui/Input";
import { PasswordInput } from "@/components/ui/PasswordInput";
import { employeePasswordLogin } from "./actions";

export function PasswordForm() {
  const [state, action, pending] = useActionState(employeePasswordLogin, {});
  return <form action={action} className="mt-6 grid gap-5" aria-label="Connexion salarié">
    <fieldset disabled={pending} className="grid min-w-0 gap-5">
      <Input label="Identifiant salarié" name="identifier" autoComplete="username" required maxLength={40} placeholder="MP-0123456789ABCDEF" autoCapitalize="characters" spellCheck={false} />
      <PasswordInput label="Mot de passe" name="password" required maxLength={1024} autoComplete="current-password" />
      <Button type="submit">{pending ? "Vérification…" : "Me connecter"}</Button>
    </fieldset>
    {state.error ? <p role="alert" className="text-sm text-danger">{state.error}</p> : null}
    <div className="flex flex-wrap gap-x-4 text-sm"><Link className="inline-flex min-h-11 items-center underline" href="/auth/employee/activate">Activer mon accès</Link><Link className="inline-flex min-h-11 items-center underline" href="/auth/employee/recovery">Mot de passe oublié</Link></div>
  </form>;
}
