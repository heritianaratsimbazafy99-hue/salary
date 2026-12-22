import { describe, expect, it, vi } from "vitest";

import {
  DEFAULT_MANAGING_ENTITY,
  ENTITY_BRANDS,
  MANAGING_ENTITIES,
  MANAGING_ENTITY_OPTIONS,
  PRODUCT_NAME,
  brandDisplayName,
  brandKeyFor,
  brandSignature,
  commonManagingEntity,
  isManagingEntity,
  parseManagingEntity,
} from "@/lib/brand/brand";
import { loadBrandScope } from "@/lib/brand/scope";

describe("brand registry", () => {
  it("names the product and describes every managing entity", () => {
    expect(PRODUCT_NAME).toBe("TrioPay");
    expect(MANAGING_ENTITIES).toEqual(["madajob", "smilebox"]);
    expect(DEFAULT_MANAGING_ENTITY).toBe("madajob");
    for (const entity of MANAGING_ENTITIES) {
      const brand = ENTITY_BRANDS[entity];
      expect(brand.key).toBe(entity);
      expect(brand.name.trim()).not.toBe("");
      expect(brand.url).toMatch(/^https:\/\//);
      for (const channel of [...brand.rgb, ...brand.accentRgb]) {
        expect(channel).toBeGreaterThanOrEqual(0);
        expect(channel).toBeLessThanOrEqual(255);
      }
    }
    expect(MANAGING_ENTITY_OPTIONS.map((option) => option.value)).toEqual([...MANAGING_ENTITIES]);
  });

  it("parses database and form values tolerantly, and rejects anything else", () => {
    expect(parseManagingEntity("smilebox")).toBe("smilebox");
    expect(parseManagingEntity("  Madajob ")).toBe("madajob");
    for (const value of ["trio", "", "madajob;drop", null, undefined, 1, {}]) {
      expect(parseManagingEntity(value)).toBeNull();
    }
    expect(isManagingEntity("madajob")).toBe(true);
    expect(isManagingEntity("Madajob")).toBe(false);
  });

  it("falls back to the group when no single entity applies", () => {
    expect(brandKeyFor(null)).toBe("trio");
    expect(brandKeyFor("smilebox")).toBe("smilebox");
    expect(brandSignature("madajob")).toBe("Madajob · Groupe TRIO");
    expect(brandSignature(null)).toBe("Groupe TRIO");
    expect(brandDisplayName("smilebox")).toBe("Smilebox");
    expect(brandDisplayName(undefined)).toBe("Groupe TRIO");
  });

  it("finds the entity shared by a set of agencies", () => {
    expect(commonManagingEntity([])).toBeNull();
    expect(commonManagingEntity(["smilebox"])).toBe("smilebox");
    expect(commonManagingEntity(["madajob", "madajob"])).toBe("madajob");
    expect(commonManagingEntity(["madajob", "smilebox"])).toBeNull();
  });
});

describe("loadBrandScope", () => {
  const client = (result: { data: unknown; error: unknown } | Error) => ({
    rpc: vi.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
  });

  it("maps the caller's agencies and exposes their common entity", async () => {
    const supabase = client({
      data: [
        { agency_id: "a1", managing_entity: "smilebox" },
        { agency_id: "a2", managing_entity: "smilebox" },
      ],
      error: null,
    });
    const scope = await loadBrandScope(supabase);
    expect(supabase.rpc).toHaveBeenCalledWith("current_brand_entities");
    expect(scope.entity).toBe("smilebox");
    expect(Object.fromEntries(scope.byAgency)).toEqual({ a1: "smilebox", a2: "smilebox" });
  });

  it("shows the group when agencies are run by different entities", async () => {
    const scope = await loadBrandScope(client({
      data: [
        { agency_id: "a1", managing_entity: "madajob" },
        { agency_id: "a2", managing_entity: "smilebox" },
      ],
      error: null,
    }));
    expect(scope.entity).toBeNull();
    expect(scope.byAgency.get("a2")).toBe("smilebox");
  });

  it("themes from current ties only, but keeps past agencies for their payslips", async () => {
    const scope = await loadBrandScope(client({
      data: [
        { agency_id: "current", managing_entity: "madajob", is_current: true },
        { agency_id: "former", managing_entity: "smilebox", is_current: false },
      ],
      error: null,
    }));
    expect(scope.entity).toBe("madajob");
    expect(scope.byAgency.get("former")).toBe("smilebox");
  });

  it("keeps the last brand of someone who only has past ties", async () => {
    const scope = await loadBrandScope(client({
      data: [{ agency_id: "former", managing_entity: "smilebox", is_current: false }],
      error: null,
    }));
    expect(scope.entity).toBe("smilebox");
  });

  it("ignores malformed rows", async () => {
    const scope = await loadBrandScope(client({
      data: [null, { agency_id: 4, managing_entity: "madajob" }, { agency_id: "a1", managing_entity: "other" }, { agency_id: "a3", managing_entity: "madajob" }],
      error: null,
    }));
    expect(Object.fromEntries(scope.byAgency)).toEqual({ a3: "madajob" });
    expect(scope.entity).toBe("madajob");
  });

  it("never throws: errors, bad payloads and exceptions fall back to the group", async () => {
    for (const result of [
      { data: null, error: { message: "boom" } },
      { data: "nope", error: null },
      { data: [], error: null },
      new Error("network"),
    ]) {
      const scope = await loadBrandScope(client(result));
      expect(scope.entity).toBeNull();
      expect(scope.byAgency.size).toBe(0);
    }
  });
});
