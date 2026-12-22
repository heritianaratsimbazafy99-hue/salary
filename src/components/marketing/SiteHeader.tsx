"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

import { BrandLogo } from "@/components/brand/BrandLogo";

const NAV = [
  { href: "#groupe", label: "Le groupe" },
  { href: "#entites", label: "Entités" },
  { href: "#parcours", label: "Parcours" },
  { href: "#equipes", label: "Espaces" },
  { href: "#securite", label: "Sécurité" },
  { href: "#faq", label: "FAQ" },
];

/**
 * Public header. Sits flat on the paper over the hero, then condenses into a
 * floating frosted pill once the page scrolls.
 */
export function SiteHeader() {
  const [scrolled, setScrolled] = useState(false);

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 16);
    onScroll();
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  return (
    <header className="sticky top-0 z-40 px-3 sm:px-4">
      <div
        className={`mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 rounded-full border px-3 transition-all duration-500 sm:px-4 ${
          scrolled
            ? "mt-2 border-border/70 bg-surface/80 shadow-[var(--shadow-sm)] backdrop-blur-xl lg:max-w-5xl"
            : "border-transparent"
        }`}
      >
        <BrandLogo brand="trio" priority />
        <nav aria-label="Sections" className="hidden items-center gap-0.5 text-sm font-medium text-muted-foreground lg:flex">
          {NAV.map((item) => (
            <a
              className="rounded-full px-3 py-2 transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
              href={item.href}
              key={item.href}
            >
              {item.label}
            </a>
          ))}
        </nav>
        <Link
          className="group inline-flex h-11 items-center justify-center gap-1.5 rounded-full bg-ink px-5 text-sm font-semibold text-ink-foreground shadow-[var(--shadow-sm)] transition hover:bg-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
          href="/auth/login"
        >
          Connexion
          <ArrowUpRight className="size-4 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" />
        </Link>
      </div>
    </header>
  );
}
