/**
 * Single source of truth for the platform's brands.
 *
 * The product is a Groupe TRIO solution. Each agency (client company) is
 * managed by one entity of the group — today Madajob or Smilebox — and that
 * attribution drives the colours, wordmark and wording shown to the agency's
 * employees and managers, on screen, in the PDF and in emails.
 *
 * Pure data and helpers only: safe to import from client components, server
 * code and tests alike.
 */

/** Product name. Change it here only; every surface reads this constant. */
export const PRODUCT_NAME = "TrioPay";

export const GROUP_BRAND = {
  key: "trio",
  name: "Groupe TRIO",
  shortName: "TRIO",
  tagline: "L'agilité du Capital Humain.",
  url: "https://trio.mg",
} as const;

/** Mirrors the `public.managing_entity` Postgres enum. */
export const MANAGING_ENTITIES = ["madajob", "smilebox"] as const;
export type ManagingEntity = (typeof MANAGING_ENTITIES)[number];

/** Agencies created before the attribution existed were all run by Madajob. */
export const DEFAULT_MANAGING_ENTITY: ManagingEntity = "madajob";

/** A theme key: one managing entity, or the group itself (cross-entity roles). */
export type BrandKey = ManagingEntity | typeof GROUP_BRAND.key;

export type EntityBrand = {
  key: ManagingEntity;
  /** Name as written in running text. */
  name: string;
  tagline: string;
  /** What the entity does within the group, in a few words. */
  activity: string;
  url: string;
  /** Solid brand colour for PDF/email chrome, as sRGB 0–255. */
  rgb: readonly [number, number, number];
  /** Secondary highlight for PDF/email chrome, as sRGB 0–255. */
  accentRgb: readonly [number, number, number];
};

export const ENTITY_BRANDS: Record<ManagingEntity, EntityBrand> = {
  madajob: {
    key: "madajob",
    name: "Madajob",
    tagline: "Créateur d'opportunités",
    activity: "Recrutement & capital humain",
    url: "https://www.madajob.mg",
    rgb: [37, 89, 136],
    accentRgb: [143, 184, 30],
  },
  smilebox: {
    key: "smilebox",
    name: "Smilebox",
    tagline: "Ensemble, cultivons ce qui vous rend unique.",
    activity: "Externalisation RH, offshoring & formation",
    url: "https://www.smilebox.mg",
    rgb: [194, 73, 4],
    accentRgb: [242, 183, 5],
  },
};

/** Colours of the group itself, used when no single entity applies. */
export const GROUP_RGB = { rgb: [0, 105, 180], accentRgb: [0, 166, 81] } as const;

export function isManagingEntity(value: unknown): value is ManagingEntity {
  return typeof value === "string" && (MANAGING_ENTITIES as readonly string[]).includes(value);
}

/** Tolerant parse for values coming from the database or a form. */
export function parseManagingEntity(value: unknown): ManagingEntity | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim().toLowerCase();
  return isManagingEntity(normalized) ? normalized : null;
}

export function brandKeyFor(entity: ManagingEntity | null | undefined): BrandKey {
  return entity ?? GROUP_BRAND.key;
}

/**
 * The single entity shared by a set of agencies, or null when they are run by
 * different entities (or there are none): the caller then shows the group.
 */
export function commonManagingEntity(entities: Iterable<ManagingEntity>): ManagingEntity | null {
  let common: ManagingEntity | null = null;
  for (const entity of entities) {
    if (common === null) common = entity;
    else if (common !== entity) return null;
  }
  return common;
}

/** "Madajob · Groupe TRIO" for an entity, "Groupe TRIO" otherwise. */
export function brandSignature(entity: ManagingEntity | null | undefined): string {
  return entity ? `${ENTITY_BRANDS[entity].name} · ${GROUP_BRAND.name}` : GROUP_BRAND.name;
}

/** Name to show as the issuer of a payslip or a message. */
export function brandDisplayName(entity: ManagingEntity | null | undefined): string {
  return entity ? ENTITY_BRANDS[entity].name : GROUP_BRAND.name;
}

export const MANAGING_ENTITY_OPTIONS: ReadonlyArray<{ value: ManagingEntity; label: string; description: string }> =
  MANAGING_ENTITIES.map((value) => ({
    value,
    label: ENTITY_BRANDS[value].name,
    description: ENTITY_BRANDS[value].activity,
  }));
