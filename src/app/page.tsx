import Link from "next/link";
import type { CSSProperties, ReactNode } from "react";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Clock,
  Download,
  FileText,
  Fingerprint,
  History,
  KeyRound,
  Lock,
  LogIn,
  Mail,
  Palette,
  ShieldCheck,
  Wallet,
} from "lucide-react";

import { BrandLogo, BrandMark } from "@/components/brand/BrandLogo";
import { HeroShowcase } from "@/components/marketing/HeroShowcase";
import { Reveal } from "@/components/marketing/Reveal";
import { RoleShowcase } from "@/components/marketing/RoleShowcase";
import { RotatingWord } from "@/components/marketing/RotatingWord";
import { ScrollWords } from "@/components/marketing/ScrollWords";
import { SiteHeader } from "@/components/marketing/SiteHeader";
import { ENTITY_BRANDS, GROUP_BRAND, MANAGING_ENTITIES, PRODUCT_NAME, type ManagingEntity } from "@/lib/brand/brand";

type Tint = "teal" | "accent" | "amber" | "primary";

const tintTile: Record<Tint, string> = {
  teal: "bg-teal/10 text-teal",
  accent: "bg-accent/15 text-accent-foreground",
  amber: "bg-amber/12 text-amber-foreground",
  primary: "bg-primary/10 text-primary",
};

const lineIndex = (index: number) => ({ ["--i" as string]: index }) as CSSProperties;

/** Emphasised word of a headline: the group's italic serif, in brand blue. */
function Em({ children }: { children: ReactNode }) {
  return <em className="font-serif font-medium italic text-primary">{children}</em>;
}

export default function HomePage() {
  return (
    <div className="min-h-dvh bg-background text-foreground" data-brand="trio">
      <a
        href="#contenu"
        className="sr-only focus:not-sr-only focus:absolute focus:left-4 focus:top-4 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink-foreground focus:shadow-[var(--shadow-md)]"
      >
        Aller au contenu
      </a>
      <SiteHeader />
      <main id="contenu">
        <Hero />
        <KeyFigures />
        <GroupSection />
        <EntitiesSection />
        <ParcoursSection />
        <RolesSection />
        <FeaturesSection />
        <SecuritySection />
        <FaqSection />
        <FinalCta />
      </main>
      <SiteFooter />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Hero                                                                       */
/* -------------------------------------------------------------------------- */

const HERO_WORDS = ["limpide.", "privée.", "à l'heure.", "unifiée."] as const;

function Hero() {
  return (
    <section className="relative -mt-16 overflow-hidden pt-16">
      <div aria-hidden="true" className="paper-grid pointer-events-none absolute inset-0 -z-10" />
      <div aria-hidden="true" className="brand-mesh pointer-events-none absolute inset-0 -z-10" />

      <div className="relative mx-auto grid max-w-7xl items-center gap-14 px-5 pb-16 pt-12 sm:px-6 md:pb-24 md:pt-20 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12">
        <div className="max-w-2xl">
          <p className="animate-rise inline-flex items-center gap-2.5 rounded-full border border-border bg-surface/80 py-1.5 pl-2 pr-4 text-xs font-semibold text-foreground shadow-[var(--shadow-xs)] backdrop-blur">
            <span className="inline-flex items-center gap-1.5 rounded-full bg-accent/15 px-2.5 py-1 text-accent-foreground">
              <span aria-hidden="true" className="pulse-dot size-1.5 rounded-full bg-accent" />
              {GROUP_BRAND.name}
            </span>
            La paie des sociétés qu&apos;il accompagne
          </p>

          <h1 className="mt-7 font-display text-[2.5rem] font-bold leading-[1.02] tracking-[-0.035em] text-foreground sm:text-6xl lg:text-[4.5rem]">
            <span className="line-mask">
              <span className="line-rise" style={lineIndex(0)}>
                Votre paie,
              </span>
            </span>
            <span className="line-mask">
              <span className="line-rise" style={lineIndex(1)}>
                enfin{" "}
                <RotatingWord className="font-serif font-medium italic tracking-[-0.02em] text-primary" words={HERO_WORDS} />
              </span>
            </span>
          </h1>

          <Reveal as="p" delay={260} className="mt-7 max-w-xl text-pretty text-base leading-7 text-muted-foreground md:text-lg md:leading-8">
            {PRODUCT_NAME} réunit les fiches de paie des collaborateurs accompagnés par Madajob et
            Smilebox dans un espace personnel et confidentiel. Un lien dans votre boîte mail, et votre
            dernière fiche s&apos;affiche — aux couleurs de l&apos;entité qui vous gère.
          </Reveal>

          <Reveal delay={340} className="mt-9 flex flex-col gap-3 sm:flex-row">
            <Link
              className="group inline-flex h-14 items-center justify-center gap-2 rounded-full bg-ink px-7 text-sm font-semibold text-ink-foreground shadow-[var(--shadow-md)] transition duration-300 hover:bg-primary hover:shadow-[var(--shadow-lg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/50 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              href="/auth/login"
            >
              Accéder à mes fiches
              <span className="flex size-7 items-center justify-center rounded-full bg-ink-foreground/15 transition-transform duration-300 group-hover:translate-x-1">
                <ArrowRight className="size-4" aria-hidden="true" />
              </span>
            </Link>
            <a
              className="inline-flex h-14 items-center justify-center rounded-full border border-border bg-surface/70 px-7 text-sm font-semibold text-foreground backdrop-blur transition hover:border-foreground/30 hover:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/40 focus-visible:ring-offset-2 focus-visible:ring-offset-background"
              href="#groupe"
            >
              Découvrir la plateforme
            </a>
          </Reveal>

          <Reveal delay={420} className="mt-10 flex flex-wrap items-center gap-x-5 gap-y-3 border-t border-border pt-6">
            <span className="text-xs font-semibold uppercase tracking-[0.16em] text-muted-foreground">Opéré par</span>
            {MANAGING_ENTITIES.map((entity) => (
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-foreground" key={entity}>
                <span className="block size-6">
                  <BrandMark brand={entity} size={24} />
                </span>
                {ENTITY_BRANDS[entity].name}
              </span>
            ))}
            <span className="inline-flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <ShieldCheck className="size-4 text-success" aria-hidden="true" />
              Données privées
            </span>
          </Reveal>
        </div>

        <Reveal delay={200} className="relative">
          <HeroShowcase />
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Key figures                                                                */
/* -------------------------------------------------------------------------- */

const FIGURES: Array<{ value: string; label: string }> = [
  { value: "2", label: "entités du groupe au service de vos sociétés" },
  { value: "12 mois", label: "d'historique, classé par période" },
  { value: "1 clic", label: "pour ouvrir votre espace depuis votre email" },
  { value: "24/7", label: "sur téléphone comme sur ordinateur" },
];

function KeyFigures() {
  return (
    <section aria-label="En bref" className="border-y border-border bg-surface px-5 sm:px-6">
      <dl className="mx-auto grid max-w-7xl grid-cols-2 lg:grid-cols-4">
        {FIGURES.map((item, index) => (
          <Reveal
            className={`flex flex-col gap-1 py-8 pr-4 lg:py-10 ${index % 2 === 1 ? "pl-5 max-lg:border-l max-lg:border-border" : ""} ${index > 0 ? "lg:border-l lg:border-border lg:pl-8" : ""} ${index > 1 ? "max-lg:border-t max-lg:border-border" : ""}`}
            delay={index * 90}
            key={item.label}
          >
            <dt className="order-2 text-sm leading-snug text-muted-foreground">{item.label}</dt>
            <dd className="order-1 font-display text-4xl font-bold tracking-[-0.03em] text-foreground tabular-nums sm:text-5xl">
              {item.value}
            </dd>
          </Reveal>
        ))}
      </dl>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Shared section heading                                                     */
/* -------------------------------------------------------------------------- */

function SectionHeading({
  index,
  label,
  children,
  description,
  inverted = false,
}: {
  index: string;
  label: string;
  children: ReactNode;
  description?: string;
  inverted?: boolean;
}) {
  return (
    <div className="max-w-3xl">
      <Reveal as="p" className={`section-index ${inverted ? "!text-ink-muted" : ""}`}>
        {index} — {label}
      </Reveal>
      <Reveal
        as="h2"
        delay={70}
        className="mt-5 font-display text-[2rem] font-bold leading-[1.06] tracking-[-0.03em] text-balance sm:text-5xl"
      >
        {children}
      </Reveal>
      {description ? (
        <Reveal
          as="p"
          delay={140}
          className={`mt-5 max-w-2xl text-pretty text-base leading-7 md:text-lg ${inverted ? "text-ink-muted" : "text-muted-foreground"}`}
        >
          {description}
        </Reveal>
      ) : null}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* 01 — Le groupe                                                             */
/* -------------------------------------------------------------------------- */

function GroupSection() {
  return (
    <section className="px-5 py-24 sm:px-6 md:py-36" id="groupe">
      <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[1fr_17rem] lg:gap-16">
        <div>
          <Reveal as="p" className="section-index">
            01 — Le groupe
          </Reveal>
          <ScrollWords
            as="h2"
            className="mt-8 font-display text-[1.9rem] font-bold leading-[1.12] tracking-[-0.03em] sm:text-5xl sm:leading-[1.08] lg:text-[3.6rem]"
            segments={[
              "Une fiche de paie n'est pas un fichier qu'on envoie. C'est une",
              { em: "promesse" },
              "tenue chaque mois : claire, privée, à l'heure. Le Groupe TRIO la tient pour chaque société qu'il accompagne,",
              { em: "aux couleurs" },
              "de l'entité qui vous gère.",
            ]}
          />
        </div>
        <Reveal delay={120} className="flex flex-col justify-end gap-5 border-t border-border pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
          <p className="font-serif text-xl italic leading-snug text-foreground">« {GROUP_BRAND.tagline} »</p>
          <p className="text-sm leading-6 text-muted-foreground">
            Né à Antananarivo, le {GROUP_BRAND.name} réunit des entités complémentaires autour du
            capital humain. Avec {PRODUCT_NAME}, il diffuse la paie des sociétés dont Madajob et
            Smilebox gèrent le personnel.
          </p>
          <a
            className="group inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-primary underline-offset-4 hover:underline"
            href={GROUP_BRAND.url}
            rel="noopener noreferrer"
            target="_blank"
          >
            Découvrir le {GROUP_BRAND.name}
            <ArrowUpRight className="size-4 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" />
            <span className="sr-only">(nouvel onglet)</span>
          </a>
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 02 — Les entités                                                           */
/* -------------------------------------------------------------------------- */

const ENTITY_COPY: Record<ManagingEntity, { pitch: string; net: string; points: string[] }> = {
  madajob: {
    pitch:
      "Le premier métier du groupe. Les collaborateurs des sociétés gérées par Madajob retrouvent leurs fiches dans un espace bleu acier et vert lime, signé Madajob.",
    net: "1 096 500",
    points: ["Fiche à l'écran et PDF signés Madajob", "Emails envoyés au nom de Madajob", "Mêmes fonctions, même confidentialité"],
  },
  smilebox: {
    pitch:
      "Les collaborateurs gérés par Smilebox ouvrent un espace solaire, chaleureux, signé Smilebox — avec exactement les mêmes garanties.",
    net: "842 300",
    points: ["Fiche à l'écran et PDF signés Smilebox", "Emails envoyés au nom de Smilebox", "Mêmes fonctions, même confidentialité"],
  },
};

function EntitiesSection() {
  return (
    <section className="relative px-5 pb-24 sm:px-6 md:pb-32" id="entites">
      <div className="mx-auto max-w-7xl">
        <SectionHeading
          index="02"
          label="Les entités"
          description="Chaque société accompagnée par le groupe est rattachée à l'entité qui gère son personnel. Votre espace, vos fiches et vos emails en prennent l'identité."
        >
          Deux entités, <Em>une même</Em> exigence.
        </SectionHeading>

        <div className="mt-14 grid gap-5 lg:grid-cols-2">
          {MANAGING_ENTITIES.map((entity, index) => (
            <Reveal delay={index * 120} key={entity}>
              <EntityCard entity={entity} />
            </Reveal>
          ))}
        </div>

        <Reveal delay={160} className="mt-6 flex items-start gap-3 rounded-2xl border border-border bg-surface px-5 py-4 text-sm leading-6 text-muted-foreground">
          <Palette className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden="true" />
          <p>
            L&apos;attribution est faite par les RH du groupe, société par société. Elle change
            l&apos;habillage et les textes — <strong className="font-semibold text-foreground">jamais vos droits d&apos;accès ni vos données</strong>.
          </p>
        </Reveal>
      </div>
    </section>
  );
}

function EntityCard({ entity }: { entity: ManagingEntity }) {
  const brand = ENTITY_BRANDS[entity];
  const copy = ENTITY_COPY[entity];
  return (
    <article
      className="entity-card relative flex h-full flex-col overflow-hidden rounded-[2rem] border border-border bg-background p-6 shadow-[var(--shadow-sm)] sm:p-9"
      data-brand={entity}
    >
      <div aria-hidden="true" className="brand-mesh pointer-events-none absolute inset-0" />
      <div className="relative flex items-center gap-4">
        <span className="entity-mark block size-14 shrink-0 drop-shadow-sm">
          <BrandMark brand={entity} size={56} />
        </span>
        <div className="min-w-0">
          <h3 className="font-display text-2xl font-bold tracking-tight">{brand.name}</h3>
          <p className="text-sm font-medium text-muted-foreground">{brand.activity}</p>
        </div>
      </div>

      <p className="relative mt-7 font-serif text-2xl italic leading-snug text-primary">« {brand.tagline} »</p>
      <p className="relative mt-4 text-sm leading-6 text-muted-foreground">{copy.pitch}</p>

      {/* What this entity's employees see */}
      <div aria-hidden="true" className="relative mt-7 overflow-hidden rounded-2xl border border-border bg-surface shadow-[var(--shadow-md)]">
        <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5 text-[0.7rem] font-semibold text-muted-foreground">
          <span>Fiche émise par {brand.name}</span>
          <span>{GROUP_BRAND.name}</span>
        </div>
        <div className="brand-gradient flex items-end justify-between gap-4 px-4 py-4 text-primary-foreground">
          <div>
            <p className="text-[0.62rem] font-semibold uppercase tracking-[0.16em] text-primary-foreground/75">Net à payer</p>
            <p className="mt-1 font-display text-2xl font-bold tabular-nums">{copy.net} MGA</p>
          </div>
          <span className="rounded-full bg-accent px-2.5 py-1 text-[0.66rem] font-bold text-accent-foreground">Publiée</span>
        </div>
      </div>

      <ul className="relative mt-7 grid gap-2.5 text-sm font-medium">
        {copy.points.map((point) => (
          <li className="flex items-center gap-2.5" key={point}>
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent/20 text-accent-foreground">
              <Check className="size-3.5" aria-hidden="true" />
            </span>
            {point}
          </li>
        ))}
      </ul>

      <a
        className="group relative mt-8 inline-flex min-h-11 items-center gap-1.5 self-start text-sm font-semibold text-primary underline-offset-4 hover:underline"
        href={brand.url}
        rel="noopener noreferrer"
        target="_blank"
      >
        {brand.url.replace(/^https?:\/\/(www\.)?/, "")}
        <ArrowUpRight className="size-4 transition-transform duration-300 group-hover:-translate-y-0.5 group-hover:translate-x-0.5" aria-hidden="true" />
        <span className="sr-only">(nouvel onglet)</span>
      </a>
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/* 03 — Le parcours                                                           */
/* -------------------------------------------------------------------------- */

const STEPS: Array<{ title: string; description: string; icon: LucideIcon }> = [
  {
    title: "Recevez votre accès",
    description: "Votre agence vous invite avec votre adresse email. Rien à installer.",
    icon: Mail,
  },
  {
    title: "Connectez-vous",
    description: "Un lien à usage unique arrive dans votre boîte mail. Un clic, et vous êtes connecté.",
    icon: KeyRound,
  },
  {
    title: "Consultez votre fiche",
    description: "Votre dernière fiche s'affiche, lisible et détaillée, dès sa publication.",
    icon: FileText,
  },
  {
    title: "Retrouvez l'historique",
    description: "Vos fiches publiées restent disponibles un an, classées par période, prêtes à télécharger.",
    icon: History,
  },
];

function ParcoursSection() {
  return (
    <section className="border-t border-border bg-surface px-5 py-24 sm:px-6 md:py-32" id="parcours">
      <div className="mx-auto max-w-7xl">
        <SectionHeading
          index="03"
          label="Le parcours"
          description="De l'invitation à la consultation, tout est pensé pour être immédiat. Aucune compétence technique requise."
        >
          Quatre étapes, <Em>et c&apos;est réglé.</Em>
        </SectionHeading>

        <ol className="mt-16 grid gap-x-8 gap-y-12 sm:grid-cols-2 lg:grid-cols-4">
          {STEPS.map((step, index) => (
            <Reveal as="li" className="relative" delay={index * 110} key={step.title}>
              <div aria-hidden="true" className="draw-line flow-line h-px w-full" />
              <div className="mt-6 flex items-center justify-between">
                <span className="font-display text-5xl font-bold tracking-[-0.04em] text-foreground/15 tabular-nums">
                  0{index + 1}
                </span>
                <span className="flex size-12 items-center justify-center rounded-2xl bg-ink text-ink-foreground shadow-[var(--shadow-md)]">
                  <step.icon className="size-5" aria-hidden="true" />
                </span>
              </div>
              <h3 className="mt-6 font-display text-xl font-bold tracking-tight">{step.title}</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">{step.description}</p>
            </Reveal>
          ))}
        </ol>

        <Reveal delay={200} className="mt-12 text-sm text-muted-foreground">
          Pas d&apos;adresse email ? Votre agence peut vous remettre un identifiant {PRODUCT_NAME} et vous
          accompagner pour la première connexion.
        </Reveal>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 04 — Les espaces                                                           */
/* -------------------------------------------------------------------------- */

function RolesSection() {
  return (
    <section className="relative overflow-hidden px-5 py-24 sm:px-6 md:py-32" id="equipes">
      <div aria-hidden="true" className="paper-grid pointer-events-none absolute inset-0 -z-10" />
      <div className="mx-auto max-w-7xl">
        <SectionHeading
          index="04"
          label="Les espaces"
          description="Votre rôle ouvre automatiquement le bon espace. Chacun ne voit que ce qui le concerne."
        >
          Une plateforme, <Em>trois espaces.</Em>
        </SectionHeading>
        <RoleShowcase />
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 05 — L'essentiel                                                           */
/* -------------------------------------------------------------------------- */

function FeaturesSection() {
  return (
    <section className="border-t border-border bg-surface px-5 py-24 sm:px-6 md:py-32" id="fonctionnalites">
      <div className="mx-auto max-w-7xl">
        <SectionHeading
          index="05"
          label="L'essentiel"
          description="Pas de tableaux de bord surchargés. Juste vos fiches, lisibles et disponibles quand vous en avez besoin."
        >
          Un espace qui va <Em>à l&apos;essentiel.</Em>
        </SectionHeading>

        <div className="mt-14 grid gap-4 md:grid-cols-6">
          <Reveal className="md:col-span-4">
            <article className="group relative h-full overflow-hidden rounded-[1.75rem] border border-border bg-background p-6 transition duration-500 hover:-translate-y-1 hover:shadow-[var(--shadow-md)] sm:p-8">
              <span className={`flex size-12 items-center justify-center rounded-xl ${tintTile.primary}`}>
                <Wallet className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-5 font-display text-2xl font-bold tracking-tight">Tout est clair</h3>
              <p className="mt-2 max-w-md text-sm leading-6 text-muted-foreground">
                Brut, net, retenues et primes présentés simplement, sans jargon — avec la part de
                chaque élément en un coup d&apos;œil.
              </p>
              <div aria-hidden="true" className="mt-7 grid gap-3">
                <div className="flex h-4 overflow-hidden rounded-full bg-muted">
                  <span className="chart-bar h-full w-[78%] bg-gradient-to-r from-primary to-accent" />
                  <span className="chart-bar h-full w-[14%] border-l-2 border-background bg-amber" style={{ animationDelay: "120ms" }} />
                  <span className="chart-bar h-full w-[8%] border-l-2 border-background bg-danger/70" style={{ animationDelay: "240ms" }} />
                </div>
                <div className="flex flex-wrap gap-x-5 gap-y-2 text-xs font-medium text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-accent" />Net perçu</span>
                  <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-amber" />Cotisations</span>
                  <span className="inline-flex items-center gap-1.5"><span className="size-2.5 rounded-full bg-danger/70" />Impôt</span>
                </div>
              </div>
            </article>
          </Reveal>
          <Reveal delay={80} className="md:col-span-2">
            <article className="relative h-full overflow-hidden rounded-[1.75rem] bg-ink p-6 text-ink-foreground shadow-[var(--shadow-md)] sm:p-8">
              <div aria-hidden="true" className="brand-mesh-dark pointer-events-none absolute inset-0" />
              <div className="relative">
                <span className="flex size-12 items-center justify-center rounded-xl bg-accent/15 text-accent">
                  <Clock className="size-5" aria-hidden="true" />
                </span>
                <p className="mt-5 font-display text-6xl font-bold tracking-[-0.04em]">24/7</p>
                <h3 className="mt-2 font-display text-lg font-semibold">Disponible à tout moment</h3>
                <p className="mt-2 text-sm leading-6 text-ink-muted">
                  Depuis votre téléphone ou votre ordinateur, de jour comme de nuit.
                </p>
              </div>
            </article>
          </Reveal>
          <Reveal delay={120} className="md:col-span-2">
            <article className="h-full rounded-[1.75rem] border border-border bg-background p-6 transition duration-500 hover:-translate-y-1 hover:shadow-[var(--shadow-md)] sm:p-8">
              <span className={`flex size-12 items-center justify-center rounded-xl ${tintTile.teal}`}>
                <Download className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-5 font-display text-lg font-semibold">Téléchargeable</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Pour un crédit, un bail ou vos archives : PDF, CSV ou impression.
              </p>
              <div aria-hidden="true" className="mt-6 flex flex-wrap gap-2">
                {[["PDF", "bg-danger/10 text-danger"], ["CSV", "bg-success/12 text-success"], ["Impression", "bg-primary/10 text-primary"]].map(([label, tone]) => (
                  <span className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold ${tone}`} key={label}>
                    <FileText className="size-3.5" />
                    {label}
                  </span>
                ))}
              </div>
            </article>
          </Reveal>
          <Reveal delay={160} className="md:col-span-2">
            <article className="h-full rounded-[1.75rem] border border-border bg-background p-6 transition duration-500 hover:-translate-y-1 hover:shadow-[var(--shadow-md)] sm:p-8">
              <span className={`flex size-12 items-center justify-center rounded-xl ${tintTile.amber}`}>
                <History className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-5 font-display text-lg font-semibold">Un an d&apos;historique</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Chaque fiche publiée reste consultable pendant un an, classée par période.
              </p>
              <div aria-hidden="true" className="mt-6 flex h-16 items-end gap-1.5">
                {[48, 56, 52, 60, 58, 66, 62, 70, 68, 74, 72, 84].map((value, index) => (
                  <span
                    className={`chart-col flex-1 rounded-t ${index === 11 ? "bg-gradient-to-b from-accent to-primary" : "bg-primary/20"}`}
                    key={index}
                    style={{ height: `${value}%`, animationDelay: `${index * 40}ms` }}
                  />
                ))}
              </div>
            </article>
          </Reveal>
          <Reveal delay={200} className="md:col-span-2">
            <article className="h-full rounded-[1.75rem] border border-border bg-background p-6 transition duration-500 hover:-translate-y-1 hover:shadow-[var(--shadow-md)] sm:p-8">
              <span className={`flex size-12 items-center justify-center rounded-xl ${tintTile.accent}`}>
                <Palette className="size-5" aria-hidden="true" />
              </span>
              <h3 className="mt-5 font-display text-lg font-semibold">À vos couleurs</h3>
              <p className="mt-2 text-sm leading-6 text-muted-foreground">
                Madajob ou Smilebox : votre espace reprend l&apos;identité de l&apos;entité qui vous gère.
              </p>
              <div aria-hidden="true" className="mt-6 flex items-center gap-3">
                {(["trio", "madajob", "smilebox"] as const).map((brand) => (
                  <span className="block size-11 transition-transform duration-500 hover:-translate-y-1" key={brand}>
                    <BrandMark brand={brand} size={44} />
                  </span>
                ))}
              </div>
            </article>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 06 — La confiance                                                          */
/* -------------------------------------------------------------------------- */

const TRUST: Array<{ title: string; description: string; icon: LucideIcon }> = [
  {
    title: "Vous, et vous seul",
    description: "Vos fiches sont strictement privées. La sécurité au niveau des lignes garantit que personne d'autre n'y accède.",
    icon: Lock,
  },
  {
    title: "Un accès personnel",
    description: "Lien à usage unique envoyé à votre adresse, ou identifiant remis en main propre par votre agence.",
    icon: Fingerprint,
  },
  {
    title: "Chaque action tracée",
    description: "Les opérations RH sensibles sont journalisées, pour une paie transparente et auditable.",
    icon: ShieldCheck,
  },
];

function SecuritySection() {
  return (
    <section className="px-3 py-6 sm:px-6" id="securite">
      <div className="mx-auto max-w-7xl">
        <div className="relative overflow-hidden rounded-[2.25rem] bg-ink px-6 py-20 text-ink-foreground shadow-[var(--shadow-lg)] sm:px-12 md:py-24">
          <div aria-hidden="true" className="brand-mesh-dark pointer-events-none absolute inset-0" />
          <div aria-hidden="true" className="aurora-blob -left-10 top-0 h-72 w-72 bg-primary/40" style={{ ["--aurora-dur" as string]: "24s" }} />
          <div
            aria-hidden="true"
            className="aurora-blob -bottom-16 right-0 h-72 w-72 bg-accent/25"
            style={{ ["--aurora-dur" as string]: "30s", animationDelay: "-10s" }}
          />

          <div className="relative">
            <SectionHeading
              index="06"
              label="La confiance"
              description={`La paie touche à ce qu'il y a de plus personnel. ${PRODUCT_NAME} est construit autour d'un principe simple : chacun ne voit que ce qui le concerne.`}
              inverted
            >
              Vos données restent <em className="font-serif font-medium italic text-accent">les vôtres.</em>
            </SectionHeading>

            <div className="mt-14 grid gap-4 md:grid-cols-3">
              {TRUST.map((item, index) => (
                <Reveal delay={index * 110} key={item.title}>
                  <article className="group h-full rounded-3xl border border-ink-foreground/10 bg-ink-foreground/[0.05] p-7 transition-colors duration-500 hover:bg-ink-foreground/[0.09]">
                    <span className="flex size-12 items-center justify-center rounded-2xl bg-accent/15 text-accent transition-transform duration-500 group-hover:-translate-y-1">
                      <item.icon className="size-5" aria-hidden="true" />
                    </span>
                    <h3 className="mt-6 font-display text-xl font-semibold">{item.title}</h3>
                    <p className="mt-2 text-sm leading-6 text-ink-muted">{item.description}</p>
                  </article>
                </Reveal>
              ))}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* 07 — Questions                                                             */
/* -------------------------------------------------------------------------- */

const FAQ: Array<{ question: string; answer: string }> = [
  {
    question: "Pourquoi mon espace est-il aux couleurs de Madajob ou de Smilebox ?",
    answer: `${PRODUCT_NAME} est la plateforme avec laquelle le ${GROUP_BRAND.name} gère la paie de plusieurs sociétés. Votre société est rattachée à l'entité du groupe qui gère son personnel : votre espace, vos fiches et vos emails en reprennent l'identité. Les fonctions et la confidentialité sont identiques.`,
  },
  {
    question: "Dois-je créer un mot de passe ?",
    answer: "Non si vous avez une adresse email : vous la saisissez et recevez un lien de connexion à usage unique. Si vous n'utilisez pas d'email, votre agence vous remet un identifiant et vous choisissez votre mot de passe.",
  },
  {
    question: "Mon lien de connexion ne fonctionne plus, que faire ?",
    answer: "Les liens sont valables un court instant et un nouveau lien remplace le précédent. Demandez-en simplement un nouveau depuis la page de connexion et ouvrez-le dans le même navigateur.",
  },
  {
    question: "Combien de temps mes fiches restent-elles disponibles ?",
    answer: "Chaque fiche reste consultable pendant un an à compter de sa publication. Pensez à télécharger celles que vous souhaitez conserver.",
  },
  {
    question: "Qui peut voir ma fiche de paie ?",
    answer: "Vous seul dans votre espace salarié. Les équipes RH et managers n'accèdent qu'aux données de leur périmètre, et leurs actions sensibles sont journalisées.",
  },
  {
    question: "Cette fiche remplace-t-elle mon bulletin officiel ?",
    answer: `${PRODUCT_NAME} diffuse des fiches internes issues d'une paie déjà validée par votre employeur. Il ne calcule pas les obligations réglementaires de paie.`,
  },
];

function FaqSection() {
  return (
    <section className="px-5 py-24 sm:px-6 md:py-32" id="faq">
      <div className="mx-auto grid max-w-7xl gap-12 lg:grid-cols-[0.85fr_1.15fr] lg:gap-16">
        <div className="self-start lg:sticky lg:top-28">
        <SectionHeading
          index="07"
          label="Questions"
          description="Les réponses aux questions les plus courantes. Le guide intégré détaille chaque étape une fois connecté."
        >
          Vous vous posez <Em>la question ?</Em>
        </SectionHeading>
        </div>
        <div className="border-t border-border">
          {FAQ.map((item, index) => (
            <Reveal delay={index * 50} key={item.question}>
              <details className="group border-b border-border">
                <summary className="flex min-h-16 cursor-pointer list-none items-center justify-between gap-4 py-5 font-display text-lg font-semibold tracking-tight transition-colors hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary">
                  {item.question}
                  <span className="flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground transition duration-300 group-open:border-ink group-open:bg-ink group-open:text-ink-foreground">
                    <ChevronDown className="details-chevron size-4 transition-transform duration-300" aria-hidden="true" />
                  </span>
                </summary>
                <p className="max-w-2xl pb-6 text-sm leading-7 text-muted-foreground">{item.answer}</p>
              </details>
            </Reveal>
          ))}
        </div>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* Final call to action + footer                                              */
/* -------------------------------------------------------------------------- */

function FinalCta() {
  return (
    <section className="px-3 pb-6 sm:px-6">
      <div className="brand-gradient relative mx-auto max-w-7xl overflow-hidden rounded-[2.25rem] px-6 py-20 text-primary-foreground shadow-[var(--shadow-lg)] sm:px-12 md:py-28">
        <div aria-hidden="true" className="aurora-blob -right-8 -top-10 h-72 w-72 bg-accent/40" style={{ ["--aurora-dur" as string]: "26s" }} />
        <div aria-hidden="true" className="pointer-events-none absolute -bottom-24 -left-16 size-80 rounded-full border-[30px] border-primary-foreground/[0.07]" />
        <div className="relative grid items-end gap-10 lg:grid-cols-[1.3fr_auto]">
          <div>
            <Reveal as="h2" className="font-display text-4xl font-bold leading-[1.02] tracking-[-0.035em] text-balance sm:text-6xl">
              Votre fiche <em className="font-serif font-medium italic">vous attend.</em>
            </Reveal>
            <Reveal as="p" delay={80} className="mt-5 max-w-xl text-base leading-7 text-primary-foreground/85 md:text-lg">
              Connectez-vous avec l&apos;adresse email à laquelle vous recevez vos fiches. Un lien
              sécurisé vous attend dans votre boîte mail.
            </Reveal>
          </div>
          <Reveal delay={140}>
            <Link
              className="group inline-flex h-14 items-center justify-center gap-2 rounded-full bg-surface px-8 text-sm font-semibold text-foreground shadow-[var(--shadow-md)] transition duration-300 hover:shadow-[var(--shadow-lg)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface focus-visible:ring-offset-2 focus-visible:ring-offset-primary"
              href="/auth/login"
            >
              <LogIn className="size-4" aria-hidden="true" />
              Me connecter
              <ArrowRight className="size-4 transition-transform duration-300 group-hover:translate-x-1" aria-hidden="true" />
            </Link>
          </Reveal>
        </div>
      </div>
    </section>
  );
}

function SiteFooter() {
  const external = [
    { label: GROUP_BRAND.name, href: GROUP_BRAND.url },
    ...MANAGING_ENTITIES.map((entity) => ({ label: ENTITY_BRANDS[entity].name, href: ENTITY_BRANDS[entity].url })),
  ];
  return (
    <footer className="px-5 pb-10 pt-16 sm:px-6">
      <div className="mx-auto grid max-w-7xl gap-10 md:grid-cols-[1.5fr_1fr_1fr_1fr]">
        <div className="max-w-sm">
          <BrandLogo brand="trio" />
          <p className="mt-5 text-sm leading-6 text-muted-foreground">
            Vos fiches de paie, gérées par le {GROUP_BRAND.name}. Accès réservé aux collaborateurs invités par leur
            agence.
          </p>
        </div>
        <nav aria-label="Découvrir" className="grid content-start gap-3 text-sm">
          <p className="font-display font-semibold">Découvrir</p>
          <a className="text-muted-foreground transition hover:text-foreground" href="#groupe">Le groupe</a>
          <a className="text-muted-foreground transition hover:text-foreground" href="#entites">Les entités</a>
          <a className="text-muted-foreground transition hover:text-foreground" href="#parcours">Le parcours</a>
          <a className="text-muted-foreground transition hover:text-foreground" href="#securite">Sécurité</a>
          <a className="text-muted-foreground transition hover:text-foreground" href="#faq">Questions fréquentes</a>
        </nav>
        <nav aria-label="Le groupe" className="grid content-start gap-3 text-sm">
          <p className="font-display font-semibold">Le groupe</p>
          {external.map((item) => (
            <a
              className="inline-flex items-center gap-1 text-muted-foreground transition hover:text-foreground"
              href={item.href}
              key={item.href}
              rel="noopener noreferrer"
              target="_blank"
            >
              {item.label}
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
              <span className="sr-only">(nouvel onglet)</span>
            </a>
          ))}
        </nav>
        <div className="grid content-start gap-3 text-sm">
          <p className="font-display font-semibold">Accès</p>
          <Link className="inline-flex items-center gap-2 text-muted-foreground transition hover:text-foreground" href="/auth/login">
            <LogIn className="size-4" aria-hidden="true" />
            Me connecter
          </Link>
          <p className="inline-flex items-center gap-2 text-muted-foreground">
            <Lock className="size-4" aria-hidden="true" />
            Données privées
          </p>
        </div>
      </div>
      <div className="mx-auto mt-12 flex max-w-7xl flex-wrap items-center justify-between gap-3 border-t border-border pt-6 text-xs text-muted-foreground">
        <p>
          © {new Date().getFullYear()} {PRODUCT_NAME} · {GROUP_BRAND.name} · Fiches internes issues d&apos;une paie validée.
        </p>
        <p className="font-serif text-sm italic">{GROUP_BRAND.tagline}</p>
      </div>
    </footer>
  );
}
