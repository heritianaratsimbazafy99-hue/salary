import type { SupabaseClient } from "@supabase/supabase-js";

type SupabaseReadClient = Pick<SupabaseClient, "from">;

type AuditLogDbRow = {
  action?: unknown;
  actor_profile_id?: unknown;
  actor_role?: unknown;
  agency_id?: unknown;
  created_at?: unknown;
  employee_id?: unknown;
  id?: unknown;
  resource_type?: unknown;
};

export type AuditLogRow = {
  id: string;
  actorRole: string | null;
  action: string;
  resourceType: string;
  createdAt: string;
  actorProfileId?: string | null;
  agencyId?: string | null;
  employeeId?: string | null;
  /** Display names resolved after loading, when the reader is allowed to see them. */
  actorName?: string | null;
  agencyName?: string | null;
  employeeName?: string | null;
};

const AUDIT_LOG_COLUMNS = "id,actor_role,action,resource_type,created_at,actor_profile_id,agency_id,employee_id";

/** "hr" = HR module actions (hr_*); "other" = payroll, access and platform actions. */
export type AuditDomain = "hr" | "other";

export async function loadRecentAuditLogs(
  supabase: SupabaseReadClient,
  limit = 50,
  domain?: AuditDomain,
): Promise<AuditLogRow[]> {
  let query = supabase
    .from("audit_logs")
    .select(AUDIT_LOG_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (domain === "hr") query = query.like("action", "hr\\_%");
  if (domain === "other") query = query.not("action", "like", "hr\\_%");
  const { data, error } = await query;

  if (error) {
    throw new Error("Impossible de charger le journal d'audit.");
  }

  const logs = ((data ?? []) as AuditLogDbRow[]).map(mapAuditLogRow);
  return withDisplayNames(supabase, logs);
}

/**
 * Adds actor, agency and employee names to the journal. Each lookup is a single
 * batched read under the reader's RLS; a refused or failed lookup simply leaves
 * the names out, so the journal itself always renders.
 */
async function withDisplayNames(supabase: SupabaseReadClient, logs: AuditLogRow[]): Promise<AuditLogRow[]> {
  const ids = (pick: (log: AuditLogRow) => string | null | undefined) =>
    [...new Set(logs.map(pick).filter((value): value is string => typeof value === "string"))];
  const [actors, agencies, employees] = await Promise.all([
    loadNames(supabase, "profiles", "id,full_name", "full_name", ids((log) => log.actorProfileId)),
    loadNames(supabase, "agencies", "id,name", "name", ids((log) => log.agencyId)),
    loadNames(supabase, "employees", "id,full_name", "full_name", ids((log) => log.employeeId)),
  ]);
  return logs.map((log) => ({
    ...log,
    actorName: log.actorProfileId ? actors.get(log.actorProfileId) ?? null : null,
    agencyName: log.agencyId ? agencies.get(log.agencyId) ?? null : null,
    employeeName: log.employeeId ? employees.get(log.employeeId) ?? null : null,
  }));
}

async function loadNames(
  supabase: SupabaseReadClient,
  table: string,
  columns: string,
  nameColumn: string,
  ids: string[],
): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (ids.length === 0) return names;
  try {
    const { data, error } = await supabase.from(table).select(columns).in("id", ids);
    if (error || !Array.isArray(data)) return names;
    for (const row of data as unknown as Array<Record<string, unknown>>) {
      const name = row[nameColumn];
      if (typeof row.id === "string" && typeof name === "string" && name.trim()) names.set(row.id, name);
    }
  } catch {
    // Names are a convenience: never fail the journal because of them.
  }
  return names;
}

function mapAuditLogRow(row: AuditLogDbRow): AuditLogRow {
  return {
    action: requiredString(row.action),
    actorProfileId: optionalId(row.actor_profile_id),
    actorRole: nullableString(row.actor_role),
    agencyId: optionalId(row.agency_id),
    createdAt: requiredString(row.created_at),
    employeeId: optionalId(row.employee_id),
    id: requiredString(row.id),
    resourceType: requiredString(row.resource_type),
  };
}

function optionalId(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function requiredString(value: unknown): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }

  throw new Error("Journal d'audit invalide.");
}

function nullableString(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return requiredString(value);
}
