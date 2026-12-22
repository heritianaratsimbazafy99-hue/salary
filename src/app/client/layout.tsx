import type { ReactNode } from "react";

import { BrandBoundary } from "@/components/brand/BrandBoundary";

// Agency-scoped space: carries the brand of the entity that runs the agency.
export default function Layout({ children }: { children: ReactNode }) {
  return <BrandBoundary>{children}</BrandBoundary>;
}
