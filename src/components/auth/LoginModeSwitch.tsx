import Link from "next/link";
import { KeyRound, LifeBuoy, Mail } from "lucide-react";

import { PRODUCT_NAME } from "@/lib/brand/brand";

type LoginMode = "email" | "password";

const MODES: Array<{ mode: LoginMode; href: string; title: string; detail: string; icon: typeof Mail }> = [
  {
    mode: "email",
    href: "/auth/login",
    title: "Je reçois mes fiches par email",
    detail: "Connexion par lien envoyé à votre adresse",
    icon: Mail,
  },
  {
    mode: "password",
    href: "/auth/employee/login",
    title: `J’ai un identifiant ${PRODUCT_NAME}`,
    detail: "Identifiant remis par l’agence et mot de passe",
    icon: KeyRound,
  },
];

/**
 * Two-choice switch between the email-link login and the assisted
 * identifier/password login. The current mode is visibly selected and exposed
 * with aria-current, so nobody fills the wrong form.
 */
export function LoginModeSwitch({ current }: { current: LoginMode }) {
  return (
    <nav aria-label="Choisir mon mode de connexion" className="mt-5">
      <p className="text-sm font-semibold text-foreground">Comment vous connectez-vous ?</p>
      <ul className="mt-2 grid gap-2 sm:grid-cols-2">
        {MODES.map((item) => {
          const selected = item.mode === current;
          return (
            <li key={item.mode}>
              <Link
                aria-current={selected ? "page" : undefined}
                className={`flex h-full min-h-11 items-start gap-3 rounded-2xl border-2 px-3.5 py-3 text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  selected
                    ? "border-primary bg-primary/[0.07] text-foreground"
                    : "border-border bg-surface text-foreground hover:border-primary/40"
                }`}
                href={item.href}
              >
                <span
                  className={`mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-lg ${
                    selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground"
                  }`}
                >
                  <item.icon className="size-4" aria-hidden="true" />
                </span>
                <span className="min-w-0">
                  <span className="block font-semibold leading-5">{item.title}</span>
                  <span className="mt-0.5 block text-xs leading-4 text-muted-foreground">
                    {item.detail}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}

/** "Besoin d'aide ?" link to the public guide, shown on every sign-in screen. */
export function AuthHelpLink({ className = "" }: { className?: string }) {
  return (
    <Link
      className={`inline-flex min-h-11 items-center gap-2 rounded-xl text-sm font-semibold text-primary underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${className}`}
      href="/help"
    >
      <LifeBuoy className="size-4" aria-hidden="true" />
      Besoin d&apos;aide ?
    </Link>
  );
}
