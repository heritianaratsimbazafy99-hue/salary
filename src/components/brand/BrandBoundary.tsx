import type { ReactNode } from "react";

import { brandKeyFor, type ManagingEntity } from "@/lib/brand/brand";
import { getCurrentBrandScope } from "@/lib/brand/server";

/**
 * Themes its subtree with the brand of the entity that runs the signed-in
 * user's agency (Groupe TRIO when there is none or several). Used by the
 * layouts of the agency-scoped spaces; `display: contents` keeps it out of the
 * page layout.
 */
export async function BrandBoundary({ children }: { children: ReactNode }) {
  const { entity } = await getCurrentBrandScope();
  return <BrandScope entity={entity}>{children}</BrandScope>;
}

/** Themes its subtree with an explicit brand (e.g. one payslip's issuer). */
export function BrandScope({ entity, children }: { entity: ManagingEntity | null; children: ReactNode }) {
  return (
    <div data-brand={brandKeyFor(entity)} className="contents">
      {children}
    </div>
  );
}
