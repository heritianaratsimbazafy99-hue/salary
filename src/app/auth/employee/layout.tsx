import Link from "next/link";
import type { ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { AuthHelpLink } from "@/components/auth/LoginModeSwitch";
import { BrandLogo } from "@/components/brand/BrandLogo";

export default function EmployeeAuthLayout({ children }: { children: ReactNode }) {
  return <main className="app-canvas flex min-h-dvh items-center justify-center p-4 text-foreground sm:p-8"><section className="w-full max-w-lg rounded-3xl border border-border bg-surface p-6 shadow-[var(--shadow-lg)] sm:p-8">
    <BrandLogo markSize={36} />{children}
    <div className="mt-7 flex flex-wrap items-center justify-between gap-x-4 gap-y-1 border-t border-border pt-4 text-sm">
      <Link href="/auth/login" className="inline-flex min-h-11 items-center gap-2 rounded-xl font-semibold text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
        <ArrowLeft className="size-4" aria-hidden="true" />
        Retour à la connexion
      </Link>
      <AuthHelpLink />
    </div>
  </section></main>;
}
