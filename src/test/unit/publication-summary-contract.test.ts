import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
import { NOTIFICATION_FAILURE_REASONS } from "@/lib/payroll/publish";

describe("publication summary SQL contract", () => {
  it("excludes departed employees without account using the exact journaled reason", () => {
    const sql = readFileSync(path.join(process.cwd(), "supabase/migrations/20261201120000_payroll_departure_publication_ux.sql"), "utf8");
    expect(sql).toContain(`v_departed_reason constant text := '${NOTIFICATION_FAILURE_REASONS.departedWithoutAccount}'`);
  });
});
