import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLogo } from "@/components/brand/BrandLogo";

export default function EmployeeAuthLayout({ children }: { children: ReactNode }) {
  return <main className="app-canvas flex min-h-dvh items-center justify-center p-4 text-foreground sm:p-8"><section className="w-full max-w-lg rounded-3xl border border-border bg-surface p-6 shadow-[var(--shadow-lg)] sm:p-8">
    <BrandLogo markSize={36} />{children}<p className="mt-7 border-t border-border pt-5 text-sm"><Link href="/auth/login" className="underline">Recevoir un lien par email</Link></p>
  </section></main>;
}
