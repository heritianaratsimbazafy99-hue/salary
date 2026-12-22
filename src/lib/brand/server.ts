import "server-only";

import { cache } from "react";
import { cookies } from "next/headers";

import { createClient } from "../supabase/server";
import { GROUP_SCOPE, loadBrandScope, type BrandScope } from "./scope";

/** Brand scope of the signed-in user, resolved once per request. */
export const getCurrentBrandScope = cache(async (): Promise<BrandScope> => {
  // The brand depends on the session: read the cookies outside the try block so
  // that Next.js renders the caller per request instead of prerendering it with
  // the fallback brand (the dynamic-rendering signal must not be swallowed).
  await cookies();
  try {
    return await loadBrandScope(await createClient());
  } catch {
    return GROUP_SCOPE;
  }
});
