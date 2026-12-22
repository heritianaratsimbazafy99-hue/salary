import type { SupabaseClient } from "@supabase/supabase-js";

import { formatPeriod } from "@/components/ui/format";
import {
  AUTH_REQUIRED_ERROR_MESSAGE,
  FORBIDDEN_ERROR_MESSAGE,
  isAppRole,
} from "@/lib/admin/permissions";
import type { ManagingEntity } from "@/lib/brand/brand";
import { loadBrandScope, type BrandScope } from "@/lib/brand/scope";

type SupabaseEmployeeClient = Pick<SupabaseClient, "auth" | "from" | "rpc">;

type EmployeeProfileRow = {
  id?: unknown;
  role?: unknown;
};

type EmployeePayslipDbRow = {
  agency_id?: unknown;
  current_version?: unknown;
  employee?: unknown;
  id?: unknown;
  period_end?: unknown;
  period_start?: unknown;
  published_at?: unknown;
};

type EmployeeRelation = {
  full_name?: unknown;
  profile_id?: unknown;
};

type PayslipVersionRelation = {
  pay_items?: unknown;
  snapshot_data?: unknown;
};

type SnapshotData = {
  deductionsTotal?: unknown;
  grossAmount?: unknown;
  netAmount?: unknown;
};

type PayItemRecord = {
  amount?: unknown;
  category?: unknown;
  id?: unknown;
  label?: unknown;
  text?: unknown;
};

export type EmployeePayslip = {
  deductionsTotal: number;
  employeeName: string;
  grossAmount: number;
  id: string;
  /**
   * Entity of the group that runs the payslip's agency, i.e. its issuer; null
   * when unknown, in which case the document carries the Groupe TRIO brand.
   * Read from the agency's current attribution, not snapshotted at publication.
   */
  managingEntity: ManagingEntity | null;
  netAmount: number;
  payItems: Array<
    | { id: string; label: string; category: string; amount: number }
    | { id: string; label: string; category: string; text: string }
  >;
  periodEnd: string;
  periodLabel: string;
  periodStart: string;
  publishedAt: string;
};

const EMPLOYEE_PAYSLIP_COLUMNS = `
  id,
  agency_id,
  period_start,
  period_end,
  published_at,
  employee:employees!inner(id,employee_id,full_name,profile_id),
  current_version:payslip_versions!payslips_current_version_fk(id,snapshot_data,pay_items)
`;

export async function loadCurrentEmployeePayslip(
  supabase: SupabaseEmployeeClient,
): Promise<EmployeePayslip | null> {
  const payslips = await loadEmployeePayslips(supabase);
  return payslips[0] ?? null;
}

export async function loadEmployeePayslips(
  supabase: SupabaseEmployeeClient,
): Promise<EmployeePayslip[]> {
  const profile = await loadCurrentEmployeeProfile(supabase);

  // Employees cannot read `agencies` under RLS: the issuer of each payslip comes
  // from the brand RPC. It is cosmetic and never throws, so a failed lookup
  // only downgrades the documents to the group brand.
  const [{ data, error }, brandScope] = await Promise.all([
    supabase
      .from("payslips")
      .select(EMPLOYEE_PAYSLIP_COLUMNS)
      .not("current_version_id", "is", null)
      .or(`expires_at.is.null,expires_at.gt.${new Date().toISOString()}`)
      .eq("employee.profile_id", profile.id)
      .order("period_start", { ascending: false })
      .order("published_at", { ascending: false }),
    loadBrandScope(supabase),
  ]);

  if (error) {
    throw new Error("Impossible de charger les fiches de paie.");
  }

  const rows = Array.isArray(data) ? (data as EmployeePayslipDbRow[]) : [];
  return rows.map((row) => mapEmployeePayslip(row, profile.id, brandScope.byAgency));
}

async function loadCurrentEmployeeProfile(supabase: SupabaseEmployeeClient) {
  const { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  const authUserId = claimsData?.claims.sub;

  if (claimsError || !authUserId) {
    throw new Error(AUTH_REQUIRED_ERROR_MESSAGE);
  }

  const { data, error } = await supabase
    .from("profiles")
    .select("id,role")
    .eq("auth_user_id", authUserId)
    .single();

  const profile = data as EmployeeProfileRow | null;
  if (error || typeof profile?.id !== "string" || !isAppRole(profile.role)) {
    throw new Error(FORBIDDEN_ERROR_MESSAGE);
  }

  if (profile.role !== "employee") {
    throw new Error(FORBIDDEN_ERROR_MESSAGE);
  }

  return {
    id: profile.id,
    role: profile.role,
  };
}

function mapEmployeePayslip(
  row: EmployeePayslipDbRow,
  profileId: string,
  entityByAgency: BrandScope["byAgency"],
): EmployeePayslip {
  const employee = oneRelation<EmployeeRelation>(row.employee);
  const currentVersion = oneRelation<PayslipVersionRelation>(row.current_version);
  const snapshot = recordValue(currentVersion.snapshot_data) as SnapshotData;

  if (employee.profile_id !== profileId) {
    throw new Error(FORBIDDEN_ERROR_MESSAGE);
  }

  return {
    deductionsTotal: requiredNumber(snapshot.deductionsTotal),
    employeeName: requiredString(employee.full_name),
    grossAmount: requiredNumber(snapshot.grossAmount),
    id: requiredString(row.id),
    managingEntity: (typeof row.agency_id === "string" ? entityByAgency.get(row.agency_id) : undefined) ?? null,
    netAmount: requiredNumber(snapshot.netAmount),
    payItems: mapPayItems(currentVersion.pay_items),
    periodEnd: requiredString(row.period_end),
    periodLabel: formatPeriod(requiredString(row.period_start), requiredString(row.period_end)),
    periodStart: requiredString(row.period_start),
    publishedAt: requiredString(row.published_at),
  };
}

function mapPayItems(value: unknown): EmployeePayslip["payItems"] {
  if (!Array.isArray(value)) return [];

  return value.flatMap((item, index): EmployeePayslip["payItems"] => {
    const record = recordValue(item) as PayItemRecord;
    const label = optionalString(record.label);
    const category = optionalString(record.category);

    if (!label || !category) return [];

    const id = optionalString(record.id) ?? `${index}-${label}`;
    const amount = optionalNumber(record.amount);
    if (amount !== undefined) {
      return [{ amount, category, id, label }];
    }

    const text = optionalString(record.text);
    if (text) {
      return [{ category, id, label, text }];
    }

    return [];
  });
}

function oneRelation<T>(value: unknown): T {
  const relation = Array.isArray(value) ? value[0] : value;

  if (relation && typeof relation === "object" && !Array.isArray(relation)) {
    return relation as T;
  }

  throw new Error("Fiche de paie invalide.");
}

function recordValue(value: unknown): Record<string, unknown> {
  if (value && typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }

  throw new Error("Fiche de paie invalide.");
}

function requiredString(value: unknown): string {
  if (typeof value === "string" && value.trim().length > 0) {
    return value;
  }

  throw new Error("Fiche de paie invalide.");
}

function optionalString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim().length > 0 ? value : undefined;
}

function requiredNumber(value: unknown): number {
  const number = optionalNumber(value);
  if (number !== undefined) return number;

  throw new Error("Fiche de paie invalide.");
}

function optionalNumber(value: unknown): number | undefined {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) {
      return parsed;
    }
  }

  return undefined;
}
