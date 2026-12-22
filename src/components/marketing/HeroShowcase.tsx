"use client";

import { useEffect, useState } from "react";
import { ArrowUpRight, BadgeCheck, Check, Download, Lock, Sparkles } from "lucide-react";

import { BrandMark } from "@/components/brand/BrandLogo";
import { useCountUp, useInView, usePointerParallax } from "@/components/marketing/useMotion";
import { ENTITY_BRANDS, GROUP_BRAND, MANAGING_ENTITIES, type ManagingEntity } from "@/lib/brand/brand";

/**
 * Hero visual: the same payslip, shown in the colours of each entity of the
 * group. Two cards share one stage; choosing an entity (or letting the stage
 * cycle) deals the other card to the front, so the visitor sees the promise
 * of the platform — one space, the brand of whoever runs your agency.
 *
 * Accessibility:
 * - The entity switch is a real button group (aria-pressed); the cards are a
 *   presentational illustration summarised by one label on the stage.
 * - Auto-cycling stops for good at the first interaction, never runs under
 *   reduced motion, and pauses while the stage is off screen or the tab hidden.
 */

type Slip = {
  employee: string;
  net: number;
  variation: string;
  lines: Array<{ label: string; amount: string; width: number; tone: "pos" | "neg" }>;
};

const SLIPS: Record<ManagingEntity, Slip> = {
  madajob: {
    employee: "Hery R.",
    net: 1_096_500,
    variation: "+6,3 % vs mai",
    lines: [
      { label: "Salaire de base", amount: "1 250 000", width: 94, tone: "pos" },
      { label: "Prime d'ancienneté", amount: "+ 85 000", width: 36, tone: "pos" },
      { label: "Cotisations sociales", amount: "− 142 000", width: 48, tone: "neg" },
      { label: "Impôt sur le revenu", amount: "− 96 500", width: 40, tone: "neg" },
    ],
  },
  smilebox: {
    employee: "Miora A.",
    net: 842_300,
    variation: "+2,1 % vs mai",
    lines: [
      { label: "Salaire de base", amount: "920 000", width: 90, tone: "pos" },
      { label: "Prime de performance", amount: "+ 60 000", width: 30, tone: "pos" },
      { label: "Cotisations sociales", amount: "− 98 700", width: 44, tone: "neg" },
      { label: "Impôt sur le revenu", amount: "− 39 000", width: 26, tone: "neg" },
    ],
  },
};

const CYCLE_MS = 5200;

export function HeroShowcase() {
  const { ref: inViewRef, inView } = useInView<HTMLDivElement>();
  const parallaxRef = usePointerParallax<HTMLDivElement>();
  const [active, setActive] = useState<ManagingEntity>("madajob");
  const [auto, setAuto] = useState(true);

  useEffect(() => {
    if (!auto || !inView) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      setActive((current) => (current === "madajob" ? "smilebox" : "madajob"));
    }, CYCLE_MS);
    return () => window.clearInterval(timer);
  }, [auto, inView]);

  const choose = (entity: ManagingEntity) => {
    setAuto(false);
    setActive(entity);
  };

  return (
    <div ref={inViewRef} className="relative">
      <div ref={parallaxRef} className="hero-stage relative mx-auto w-full max-w-md">
        {/* Drifting colour aurora in the group's blue and green */}
        <div aria-hidden="true" className="pointer-events-none absolute -inset-10 -z-10">
          <span className="aurora-blob left-[4%] top-[4%] h-44 w-44 bg-primary/30" style={{ ["--aurora-dur" as string]: "19s" }} />
          <span
            className="aurora-blob right-[0%] top-[18%] h-48 w-48 bg-accent/35"
            style={{ ["--aurora-dur" as string]: "23s", animationDelay: "-6s" }}
          />
          <span
            className="aurora-blob bottom-[2%] left-[26%] h-52 w-52 bg-teal/20"
            style={{ ["--aurora-dur" as string]: "27s", animationDelay: "-12s" }}
          />
        </div>

        {/* Entity switch */}
        <div className="relative z-30 mb-4 flex items-center justify-between gap-3">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">
            Votre espace, à ses couleurs
          </p>
          <div
            aria-label="Aperçu selon l'entité gestionnaire"
            className="flex rounded-full border border-border bg-surface/90 p-1 shadow-[var(--shadow-xs)] backdrop-blur"
            role="group"
          >
            {MANAGING_ENTITIES.map((entity) => (
              <button
                aria-pressed={active === entity}
                className={`relative inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-colors duration-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                  active === entity ? "bg-ink text-ink-foreground" : "text-muted-foreground hover:text-foreground"
                }`}
                key={entity}
                onClick={() => choose(entity)}
                type="button"
              >
                <span className="block size-4">
                  <BrandMark brand={entity} size={16} />
                </span>
                {ENTITY_BRANDS[entity].name}
                {active === entity && auto ? (
                  <span aria-hidden="true" className="cycle-progress absolute inset-x-3 bottom-1 h-px origin-left bg-ink-foreground/60" key={`${entity}-progress`} />
                ) : null}
              </button>
            ))}
          </div>
        </div>

        {/* Two payslips on one stage */}
        <div
          aria-label={`Aperçu d'une fiche de paie ${ENTITY_BRANDS[active].name} de juin 2026, publiée, avec son net à payer et le détail des rubriques.`}
          className="hero-card relative grid"
          role="img"
        >
          {MANAGING_ENTITIES.map((entity) => (
            <SlipCard active={active === entity} entity={entity} key={entity} start={inView} />
          ))}
        </div>

        {/* Floating status chips */}
        <div
          aria-hidden="true"
          className="hero-chip hero-parallax absolute -right-5 top-[15.5rem] z-20 hidden items-center gap-2 rounded-2xl border border-border bg-surface px-3.5 py-2.5 text-xs font-semibold shadow-[var(--shadow-lg)] sm:flex"
          style={{ ["--depth" as string]: "20px", animationDelay: "0.6s" }}
        >
          <span className="flex size-6 items-center justify-center rounded-full bg-success/15 text-success">
            <Check className="size-3.5" />
          </span>
          Lien de connexion envoyé
        </div>

        <div
          aria-hidden="true"
          className="hero-chip hero-parallax absolute -bottom-6 -left-5 z-20 hidden items-center gap-2 rounded-2xl border border-border bg-surface px-3.5 py-2.5 text-xs font-semibold shadow-[var(--shadow-lg)] sm:flex"
          style={{ ["--depth" as string]: "30px", animationDelay: "0.9s" }}
        >
          <span className="pulse-dot inline-block size-2 rounded-full bg-success" />
          Nouvelle fiche publiée
        </div>

        <div
          aria-hidden="true"
          className="hero-chip hero-parallax absolute -bottom-4 right-8 z-20 hidden items-center gap-1.5 rounded-full border border-border bg-ink px-3 py-1.5 text-[0.7rem] font-bold text-ink-foreground shadow-[var(--shadow-md)] sm:flex"
          style={{ ["--depth" as string]: "24px", animationDelay: "1.2s" }}
        >
          <Lock className="size-3.5 text-accent" />
          Visible par vous seul
        </div>
      </div>
    </div>
  );
}

function SlipCard({ entity, active, start }: { entity: ManagingEntity; active: boolean; start: boolean }) {
  const slip = SLIPS[entity];
  const brand = ENTITY_BRANDS[entity];
  const net = useCountUp(slip.net, start, 1600);
  const formattedNet = net.toLocaleString("fr-FR");

  return (
    <div
      aria-hidden="true"
      className="swap-card col-start-1 row-start-1 overflow-hidden rounded-[1.75rem] border border-border/80 bg-surface shadow-[var(--shadow-glow)]"
      data-active={active ? "true" : "false"}
      data-brand={entity}
    >
      {/* Issuer bar */}
      <div className="flex items-center justify-between gap-3 border-b border-border/70 bg-surface-elevated px-5 py-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="block size-7 shrink-0">
            <BrandMark brand={entity} size={28} />
          </span>
          <span className="min-w-0 leading-tight">
            <span className="block truncate font-display text-sm font-bold">{brand.name}</span>
            <span className="block truncate text-[0.66rem] text-muted-foreground">{GROUP_BRAND.name}</span>
          </span>
        </div>
        <span className="hero-shimmer relative inline-flex shrink-0 items-center gap-1.5 overflow-hidden rounded-full bg-success/12 px-3 py-1.5 text-[0.68rem] font-bold text-success">
          <BadgeCheck className="size-3.5" />
          Publiée
        </span>
      </div>

      <div className="px-5 py-5">
        <div className="flex items-end justify-between gap-3">
          <div>
            <p className="text-[0.62rem] font-semibold uppercase tracking-[0.18em] text-muted-foreground">Fiche de paie</p>
            <p className="mt-1 font-display text-base font-bold">Juin 2026</p>
          </div>
          <p className="text-xs font-medium text-muted-foreground">{slip.employee}</p>
        </div>

        {/* Net pay — counts up */}
        <div className="brand-gradient mt-4 rounded-2xl px-5 py-4 text-primary-foreground shadow-[var(--shadow-md)]">
          <p className="text-[0.66rem] font-semibold uppercase tracking-[0.16em] text-primary-foreground/75">Net à payer</p>
          <p className="mt-1 flex items-baseline gap-1.5 font-display text-[2.1rem] font-bold leading-none tabular-nums">
            {formattedNet}
            <span className="text-sm font-semibold text-primary-foreground/75">MGA</span>
          </p>
          <span className="mt-2.5 inline-flex items-center gap-1 rounded-full bg-primary-foreground/15 px-2 py-0.5 text-[0.66rem] font-bold">
            <ArrowUpRight className="size-3" />
            {slip.variation}
          </span>
        </div>

        {/* Breakdown bars */}
        <div className="mt-4 space-y-2.5">
          {slip.lines.map((line, position) => (
            <div className="space-y-1" key={line.label}>
              <div className="flex items-center justify-between text-[0.72rem]">
                <span className="text-muted-foreground">{line.label}</span>
                <span className={`font-semibold tabular-nums ${line.tone === "neg" ? "text-danger" : "text-foreground"}`}>
                  {line.amount}
                </span>
              </div>
              <div className="h-1.5 overflow-hidden rounded-full bg-muted">
                <div
                  className={`hero-bar h-full rounded-full ${
                    line.tone === "neg" ? "bg-danger/55" : position === 0 ? "bg-primary" : "bg-accent"
                  }`}
                  style={{ width: `${start ? line.width : 0}%`, animationDelay: `${0.3 + position * 0.12}s` }}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="mt-5 flex items-center justify-between gap-3 border-t border-border/70 pt-4">
          <span className="inline-flex items-center gap-1.5 text-[0.68rem] font-medium text-muted-foreground">
            <Sparkles className="badge-twinkle size-3.5 text-amber" />
            12 mois d&apos;historique
          </span>
          <span className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border bg-surface px-3 text-xs font-semibold shadow-[var(--shadow-xs)]">
            <Download className="size-3.5 text-primary" />
            PDF
          </span>
        </div>
      </div>
    </div>
  );
}
