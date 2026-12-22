import Image from "next/image";
import Link from "next/link";

import { ENTITY_BRANDS, GROUP_BRAND, PRODUCT_NAME, type BrandKey } from "@/lib/brand/brand";

type BrandLogoProps = {
  /** Optional line under the wordmark, e.g. "Espace salarié". */
  subtitle?: string;
  /** Use light text for placement on the dark `--ink` surface. */
  inverted?: boolean;
  /** Wrap in a link. Pass null to render inline (e.g. inside a mock window). */
  href?: string | null;
  /** Edge length of the logo mark in px. */
  markSize?: number;
  /** Hint the loader this is above the fold. */
  priority?: boolean;
  /** Hide the wordmark, showing only the mark. */
  markOnly?: boolean;
  /**
   * Which brand to draw. "auto" (default) follows the nearest `data-brand`
   * boundary: the user's managing entity inside the app, the group elsewhere.
   */
  brand?: BrandKey | "auto";
  className?: string;
};

const BRAND_KEYS: readonly BrandKey[] = ["trio", "madajob", "smilebox"];

const SIGNATURE: Record<BrandKey, string> = {
  trio: GROUP_BRAND.name,
  madajob: ENTITY_BRANDS.madajob.name,
  smilebox: ENTITY_BRANDS.smilebox.name,
};

/**
 * Platform lockup: a brand mark + the product wordmark, signed by the entity
 * that runs the user's agency (or by the group). Single source of truth so the
 * logo stays identical across the public site, the app shell and the login.
 */
export function BrandLogo({
  subtitle,
  inverted = false,
  href = "/",
  markSize = 40,
  priority = false,
  markOnly = false,
  brand = "auto",
  className,
}: BrandLogoProps) {
  const keys = brand === "auto" ? BRAND_KEYS : [brand];
  // In "auto" mode every variant is in the markup and CSS shows exactly one.
  const scope = (key: BrandKey) => (brand === "auto" ? `brand-only-${key}` : "contents");

  const content = (
    <>
      <span
        className="relative block shrink-0 transition-transform duration-300 group-hover:-translate-y-0.5"
        style={{ width: markSize, height: markSize }}
      >
        {keys.map((key) => (
          <span className={scope(key)} key={key}>
            <BrandMark brand={key} size={markSize} priority={priority && brand !== "auto"} />
          </span>
        ))}
      </span>
      {markOnly ? (
        <span className="sr-only">{PRODUCT_NAME}</span>
      ) : (
        <span className="min-w-0 leading-tight">
          <span
            className={`block font-display text-[0.95rem] font-bold tracking-tight ${
              inverted ? "text-ink-foreground" : "text-foreground"
            }`}
          >
            Trio<span className={inverted ? "text-accent" : "text-primary"}>Pay</span>
          </span>
          <span className={`block truncate text-xs ${inverted ? "text-ink-muted" : "text-muted-foreground"}`}>
            {subtitle ? <>{subtitle} · </> : null}
            {keys.map((key) => (
              <span className={scope(key)} key={key}>
                {SIGNATURE[key]}
              </span>
            ))}
          </span>
        </span>
      )}
    </>
  );

  if (href === null) {
    return <span className={`flex items-center gap-2.5 ${className ?? ""}`}>{content}</span>;
  }

  return (
    <Link
      href={href}
      aria-label={`${PRODUCT_NAME} — accueil`}
      className={`group flex items-center gap-2.5 ${className ?? ""}`}
    >
      {content}
    </Link>
  );
}

/** Square brand mark. Decorative: the lockup's text names the product. */
export function BrandMark({ brand, size, priority = false }: { brand: BrandKey; size: number; priority?: boolean }) {
  if (brand === "madajob") {
    return (
      <Image
        src="/madajob-logo.png"
        alt=""
        width={size}
        height={size}
        priority={priority}
        className="size-full object-contain"
      />
    );
  }

  // Inline marks avoid SVG <defs>: several copies of a mark can sit in one page
  // (some hidden by the brand switch), and shared gradient ids would then break.
  if (brand === "smilebox") {
    // The smiling box: Smilebox's sun-yellow cube, reduced to a glyph.
    return (
      <span
        aria-hidden="true"
        className="block size-full rounded-[26%]"
        style={{ background: "linear-gradient(135deg, #f7cb3a 0%, #f2b705 55%, #e3a904 100%)" }}
      >
        <svg viewBox="0 0 40 40" className="block size-full">
          <circle cx="14.5" cy="16.5" r="2.4" fill="#12100c" />
          <circle cx="25.5" cy="16.5" r="2.4" fill="#12100c" />
          <path d="M12.5 23.5c2 3.6 4.6 5.2 7.5 5.2s5.5-1.6 7.5-5.2" fill="none" stroke="#12100c" strokeWidth="2.6" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  // TrioPay: three points of a triangle — the group's "triangle de prospérité".
  return (
    <span
      aria-hidden="true"
      className="block size-full rounded-[26%]"
      style={{ background: "linear-gradient(135deg, #0069b4 0%, #0069b4 30%, #00a651 100%)" }}
    >
      <svg viewBox="0 0 40 40" className="block size-full">
        <path d="M20 12.5 28 26.5H12Z" fill="none" stroke="#fff" strokeOpacity="0.45" strokeWidth="1.6" strokeLinejoin="round" />
        <circle cx="20" cy="12.5" r="3.4" fill="#fff" />
        <circle cx="12" cy="26.5" r="3.4" fill="#fff" />
        <circle cx="28" cy="26.5" r="3.4" fill="#fff" />
      </svg>
    </span>
  );
}
