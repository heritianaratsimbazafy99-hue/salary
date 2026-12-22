import { commonManagingEntity, parseManagingEntity, type ManagingEntity } from "./brand";

export type BrandScope = {
  /**
   * The entity that runs every agency the signed-in user currently belongs to
   * (active employment, manager's agency, HR scope), or null when there is none
   * or several (group roles, anonymous visitors): the interface then carries
   * the Groupe TRIO brand.
   */
  entity: ManagingEntity | null;
  /** Attribution per agency, past ones included, for documents tied to one agency (payslips). */
  byAgency: ReadonlyMap<string, ManagingEntity>;
};

export const GROUP_SCOPE: BrandScope = { entity: null, byAgency: new Map() };

/** The one Supabase capability this needs; any server or test client fits. */
export type BrandRpcClient = {
  rpc: (fn: "current_brand_entities") => PromiseLike<{ data: unknown; error: unknown }>;
};

/**
 * Reads the caller's own attributions through `public.current_brand_entities()`.
 * Branding is cosmetic: any failure falls back to the group, never to an error.
 */
export async function loadBrandScope(supabase: BrandRpcClient): Promise<BrandScope> {
  try {
    const { data, error } = await supabase.rpc("current_brand_entities");
    if (error || !Array.isArray(data)) return GROUP_SCOPE;

    const byAgency = new Map<string, ManagingEntity>();
    const current: ManagingEntity[] = [];
    for (const row of data as Array<{ agency_id?: unknown; managing_entity?: unknown; is_current?: unknown } | null>) {
      const entity = parseManagingEntity(row?.managing_entity);
      if (typeof row?.agency_id !== "string" || !entity) continue;
      byAgency.set(row.agency_id, entity);
      if (row.is_current !== false) current.push(entity);
    }
    // Theme from live ties; someone with only past ones keeps their last brand.
    return { entity: commonManagingEntity(current.length ? current : byAgency.values()), byAgency };
  } catch {
    return GROUP_SCOPE;
  }
}
