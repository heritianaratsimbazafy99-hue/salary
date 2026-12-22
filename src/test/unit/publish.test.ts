import { beforeEach, describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

import { POST } from "@/app/api/imports/[importId]/publish/route";
import { nextVersionNumber } from "@/lib/payroll/publish";
import type { AppRole } from "@/lib/roles";

const AGENCY_ID = "00000000-0000-0000-0000-000000000101";
const OTHER_AGENCY_ID = "00000000-0000-0000-0000-000000000202";
const ACTOR_PROFILE_ID = "00000000-0000-0000-0000-000000000301";
const ACTOR_AUTH_USER_ID = "00000000-0000-0000-0000-000000000401";
const IMPORT_ID = "00000000-0000-0000-0000-000000000501";

const supabaseMocks = vi.hoisted(() => ({
  createClient: vi.fn(),
}));

const adminMocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
}));

const auditMocks = vi.hoisted(() => ({
  recordAuditEvent: vi.fn(),
}));

const notificationMocks = vi.hoisted(() => ({
  sendPayslipPublishedEmail: vi.fn(),
}));

const sentryMocks = vi.hoisted(() => ({
  captureException: vi.fn(),
}));

vi.mock("server-only", () => ({}));

vi.mock("@sentry/nextjs", () => ({
  captureException: sentryMocks.captureException,
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: supabaseMocks.createClient,
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: adminMocks.createAdminClient,
}));

vi.mock("@/lib/audit/server", () => ({
  recordAuditEvent: auditMocks.recordAuditEvent,
}));

vi.mock("@/lib/notifications/resend-server", () => ({
  EMAIL_DELIVERY_UNCONFIRMED: "EMAIL_DELIVERY_UNCONFIRMED",
  sendPayslipPublishedEmail: notificationMocks.sendPayslipPublishedEmail,
  sendPayslipPublishedEmails: async (inputs: unknown[]) => Promise.all(inputs.map(async (input) => {
    try { return await notificationMocks.sendPayslipPublishedEmail(input); }
    catch { return { data: null, error: { message: "Email delivery failed." } }; }
  })),
}));

type PublishTableRow = Record<string, unknown>;

type PublishTestDb = {
  agencies: PublishTableRow[];
  agency_employee_change_requests: PublishTableRow[];
  profiles: PublishTableRow[];
  agency_memberships: PublishTableRow[];
  payroll_imports: PublishTableRow[];
  payroll_import_rows: PublishTableRow[];
  employee_invitations: PublishTableRow[];
  employees: PublishTableRow[];
  payslips: PublishTableRow[];
  payslip_versions: PublishTableRow[];
  notifications: PublishTableRow[];
};

function createPublishDb(): PublishTestDb {
  return {
    agencies: [],
    agency_employee_change_requests: [],
    agency_memberships: [],
    employee_invitations: [],
    employees: [],
    notifications: [],
    payroll_import_rows: [],
    payroll_imports: [],
    payslip_versions: [],
    payslips: [],
    profiles: [],
  };
}

function createSupabaseClient(options: {
  db: PublishTestDb;
  authUserId?: string | null;
  actorRole?: AppRole;
  actorAgencyId?: string | null;
}) {
  const authUserId = "authUserId" in options ? options.authUserId : ACTOR_AUTH_USER_ID;

  if (authUserId && options.actorRole) {
    options.db.profiles.push({
      auth_user_id: authUserId,
      id: ACTOR_PROFILE_ID,
      role: options.actorRole,
    });

    if (options.actorAgencyId) {
      options.db.agency_memberships.push({
        agency_id: options.actorAgencyId,
        profile_id: ACTOR_PROFILE_ID,
      });
    }
  }

  return {
    auth: {
      getClaims: vi.fn(async () => ({
        data: { claims: authUserId ? { sub: authUserId } : {} },
        error: null,
      })),
      getUser: vi.fn(async () => ({
        data: { user: authUserId ? { id: authUserId } : null },
        error: null,
      })),
    },
    from: vi.fn((table: keyof PublishTestDb) => createTableQuery(options.db, table)),
  };
}

function createTableQuery(db: PublishTestDb, table: keyof PublishTestDb) {
  return {
    delete() {
      return createDeleteQuery(db[table]);
    },
    insert(payload: PublishTableRow | PublishTableRow[]) {
      const payloadRows = Array.isArray(payload) ? payload : [payload];
      const insertedRows = payloadRows.map((row, index) => ({
        ...row,
        id: row.id ?? generatedIdFor(table, db[table].length + index + 1),
      }));

      db[table].push(...insertedRows);

      return createMutationResult(insertedRows);
    },
    select() {
      return createSelectQuery(db[table]);
    },
    update(payload: PublishTableRow) {
      return createUpdateQuery(db[table], payload);
    },
    upsert(payload: PublishTableRow, options?: { onConflict?: string }) {
      const conflictColumns = options?.onConflict?.split(",").map((column) => column.trim()) ?? [];
      const existingRow = db[table].find((row) =>
        conflictColumns.length > 0 && conflictColumns.every((column) => row[column] === payload[column]),
      );

      if (existingRow) {
        Object.assign(existingRow, payload);
        return createMutationResult([existingRow]);
      }

      const insertedRow = {
        ...(table === "employees" ? { is_active: true } : {}),
        ...payload,
        id: payload.id ?? generatedIdFor(table, db[table].length + 1),
      };
      db[table].push(insertedRow);
      return createMutationResult([insertedRow]);
    },
  };
}

function createDeleteQuery(rows: PublishTableRow[]) {
  const filters: Array<(row: PublishTableRow) => boolean> = [];
  function removeMatchingRows() {
    const removed = rows.filter((row) => filters.every((filter) => filter(row)));
    for (let index = rows.length - 1; index >= 0; index -= 1) {
      if (removed.includes(rows[index])) rows.splice(index, 1);
    }
    return removed;
  }
  const query = {
    eq(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      return query;
    },
    is(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      return query;
    },
    select() {
      return { maybeSingle: async () => ({ data: removeMatchingRows()[0] ?? null, error: null }) };
    },
    then(resolve: (value: { data: null; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
      removeMatchingRows();
      return Promise.resolve({ data: null, error: null }).then(resolve, reject);
    },
  };
  return query;
}

function createMutationResult(rows: PublishTableRow[]) {
  const result = Promise.resolve({ data: null, error: null });

  return {
    select() {
      return {
        single: async () => ({ data: rows[0] ?? null, error: null }),
      };
    },
    then: result.then.bind(result),
    catch: result.catch.bind(result),
    finally: result.finally.bind(result),
  };
}

function createSelectQuery(rows: PublishTableRow[]) {
  let offset = 0; let end = 999;
  const filters: Array<(row: PublishTableRow) => boolean> = [];

  const query = {
    eq(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      return query;
    },
    in(column: string, values: unknown[]) {
      filters.push((row) => values.includes(row[column]));
      return query;
    },
    is(column: string, value: unknown) {
      filters.push((row) => (row[column] ?? null) === value);
      return query;
    },
    lt(column: string, value: string) {
      filters.push((row) => typeof row[column] === "string" && (row[column] as string) < value);
      return query;
    },
    limit(count: number) { end = offset + count - 1; return query; },
    order() { return query; },
    range(start: number, last: number) { offset = start; end = last; return query; },
    maybeSingle: async () => ({ data: filteredRows()[0] ? { ...filteredRows()[0] } : null, error: null }),
    single: async () => {
      const row = filteredRows()[0];
      return {
        data: row ?? null,
        error: row ? null : { code: "PGRST116", message: "No rows" },
      };
    },
    then(resolve: (value: { data: PublishTableRow[]; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
      return Promise.resolve({ data: filteredRows(), error: null }).then(resolve, reject);
    },
  };

  function filteredRows() {
    return rows.filter((row) => filters.every((filter) => filter(row))).slice(offset, end + 1);
  }

  return query;
}

function createUpdateQuery(rows: PublishTableRow[], payload: PublishTableRow) {
  const filters: Array<(row: PublishTableRow) => boolean> = [];

  const query = {
    eq(column: string, value: unknown) {
      filters.push((row) => row[column] === value);
      return query;
    },
    in(column: string, values: unknown[]) {
      filters.push((row) => values.includes(row[column]));
      return query;
    },
    is(column: string, value: unknown) {
      filters.push((row) => (row[column] ?? null) === value);
      return query;
    },
    select() {
      const mutateAll = () => {
        const matched = rows.filter((row) => filters.every((filter) => filter(row)));
        matched.forEach((row) => Object.assign(row, payload));
        return matched;
      };
      const mutate = async () => ({ data: mutateAll()[0] ?? null, error: null });
      return {
        single: mutate,
        maybeSingle: mutate,
        then(resolve: (value: { data: PublishTableRow[]; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
          return Promise.resolve({ data: mutateAll(), error: null }).then(resolve, reject);
        },
      };
    },
    then(resolve: (value: { data: null; error: null }) => unknown, reject?: (reason: unknown) => unknown) {
      rows.filter((row) => filters.every((filter) => filter(row))).forEach((row) => {
        Object.assign(row, payload);
      });
      return Promise.resolve({ data: null, error: null }).then(resolve, reject);
    },
  };

  return query;
}

function generatedIdFor(table: keyof PublishTestDb, index: number) {
  if (table === "employees") return `00000000-0000-0000-0000-60000000000${index}`;
  if (table === "employee_invitations") return `00000000-0000-0000-0000-65000000000${index}`;
  if (table === "payslips") return `00000000-0000-0000-0000-70000000000${index}`;
  if (table === "payslip_versions") return `00000000-0000-0000-0000-80000000000${index}`;
  if (table === "notifications") return `00000000-0000-0000-0000-90000000000${index}`;
  return `00000000-0000-0000-0000-50000000000${index}`;
}

function createAuthorizedPublishClient(options: {
  actorRole?: AppRole;
  actorAgencyId?: string | null;
  db?: PublishTestDb;
  authUserId?: string | null;
} = {}) {
  const db = options.db ?? createPublishDb();
  const client = createSupabaseClient({
    actorAgencyId: options.actorAgencyId ?? AGENCY_ID,
    actorRole: options.actorRole ?? "agency_manager",
    authUserId: "authUserId" in options ? options.authUserId : ACTOR_AUTH_USER_ID,
    db,
  });
  supabaseMocks.createClient.mockResolvedValue(client);
  return { client, db };
}

function createPublishRequest() {
  return new Request("http://localhost/api/imports/test/publish", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ confirmed: true, fingerprint: "a".repeat(32) }) }) as NextRequest;
}

function createAdminPublishClient(db: PublishTestDb) {
  return {
    auth: {
      admin: {
        createUser: vi.fn(async (payload: Record<string, unknown>) => ({
          data: {
            user: {
              email: payload.email,
              id: "00000000-0000-0000-0000-000000000701",
            },
          },
          error: null,
        })),
        deleteUser: vi.fn(async () => ({ data: { user: null }, error: null })),
      },
    },
    from: vi.fn((table: keyof PublishTestDb) => createTableQuery(db, table)),
    rpc: vi.fn(async (name = "publish_payroll_import_reviewed"): Promise<{ data: unknown; error: unknown }> => name === "payroll_email_delivery_allowed" ? { data: true, error: null } : ({
      data: [
        {
          agency_id: AGENCY_ID,
          import_id: IMPORT_ID,
          period_end: "2026-06-30",
          period_start: "2026-06-01",
          published_count: 1,
          status: "PUBLISHED",
        },
      ],
      error: null,
    })),
  };
}

function createPublishContext(importId: string) {
  return {
    params: Promise.resolve({ importId }),
  };
}

function seedPublishImport(
  db: PublishTestDb,
  agencyId = AGENCY_ID,
  status: string = "READY_FOR_PREVIEW",
) {
  db.payroll_imports.push({
    agency_id: agencyId,
    id: IMPORT_ID,
    period_end: "2026-06-30",
    period_start: "2026-06-01",
    status,
  });
}

function seedPublishedNotification(db: PublishTestDb, input: {
  importId?: string;
  notificationId?: string;
  payslipId?: string;
  recipientEmail?: string;
} = {}) {
  const payslipId = input.payslipId ?? "00000000-0000-0000-0000-000000000801";

  db.payslip_versions.push({
    agency_id: AGENCY_ID,
    id: "00000000-0000-0000-0000-000000000802",
    import_id: input.importId ?? IMPORT_ID,
    payslip_id: payslipId,
    version_number: 1,
  });
  db.notifications.push({
    created_at: "2026-07-01T08:00:00.000Z",
    id: input.notificationId ?? "00000000-0000-0000-0000-000000000901",
    notification_type: "PAYSLIP_PUBLISHED",
    payroll_import_id: input.importId ?? IMPORT_ID,
    recipient_email: input.recipientEmail ?? "employee@example.com",
    resource_id: payslipId,
    resource_type: "payslip",
    status: "PENDING",
  });
}

describe("nextVersionNumber", () => {
  it("starts at version one", () => {
    expect(nextVersionNumber([])).toBe(1);
  });

  it("increments from highest existing version", () => {
    expect(nextVersionNumber([1, 3, 2])).toBe(4);
  });
});

describe("POST /api/imports/:importId/publish", () => {
  beforeEach(() => {
    adminMocks.createAdminClient.mockReset();
    supabaseMocks.createClient.mockReset();
    auditMocks.recordAuditEvent.mockReset();
    notificationMocks.sendPayslipPublishedEmail.mockReset();
    sentryMocks.captureException.mockReset();
    notificationMocks.sendPayslipPublishedEmail.mockResolvedValue({
      data: { id: "email-message-id" },
      error: null,
    });
  });

  it("returns 401 and UNAUTHORIZED for unauthenticated requests", async () => {
    createAuthorizedPublishClient({ authUserId: null });

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(401);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "UNAUTHORIZED" },
    });
    expect(adminMocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each(["", "   ", "not-a-uuid"])(
    "returns 422 and VALIDATION_ERROR when the import id is invalid: %j",
    async (importId) => {
      createAuthorizedPublishClient();

      const response = await POST(createPublishRequest(), createPublishContext(importId));

      expect(response.status).toBe(422);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "VALIDATION_ERROR" },
      });
      expect(adminMocks.createAdminClient).not.toHaveBeenCalled();
    },
  );

  it.each(["employee", "hr_central"] as const)(
    "returns 403 and does not publish when the actor is %s",
    async (actorRole) => {
      const { db } = createAuthorizedPublishClient({ actorRole });
      seedPublishImport(db);

      const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

      expect(response.status).toBe(403);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "FORBIDDEN" },
      });
      expect(db.payslip_versions).toHaveLength(0);
      expect(db.notifications).toHaveLength(0);
      expect(auditMocks.recordAuditEvent).not.toHaveBeenCalled();
      expect(adminMocks.createAdminClient).not.toHaveBeenCalled();
    },
  );

  it("returns 403 and does not publish when the import belongs to another agency", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db, OTHER_AGENCY_ID);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(403);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "FORBIDDEN" },
    });
    expect(db.payslip_versions).toHaveLength(0);
    expect(db.notifications).toHaveLength(0);
    expect(auditMocks.recordAuditEvent).not.toHaveBeenCalled();
    expect(adminMocks.createAdminClient).not.toHaveBeenCalled();
  });

  it.each(["NEEDS_MAPPING", "FAILED", "PUBLISHED"] as const)(
    "returns 409 and does not publish when the import status is %s",
    async (status) => {
      const { db } = createAuthorizedPublishClient();
      seedPublishImport(db, AGENCY_ID, status);
      db.payroll_import_rows.push({
        agency_id: AGENCY_ID,
        employee_email: "employee@example.com",
        employee_id: "EMP-001",
        employee_name: "Employee One",
        import_id: IMPORT_ID,
        normalized_data: { employeeId: "EMP-001", netAmount: 1100000 },
        pay_items: [],
      });

      const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

      expect(response.status).toBe(409);
      await expect(response.json()).resolves.toMatchObject({
        error: { code: "CONFLICT" },
      });
      expect(adminMocks.createAdminClient).not.toHaveBeenCalled();
      expect(db.payslip_versions).toHaveLength(0);
      expect(db.notifications).toHaveLength(0);
      expect(db.payroll_imports[0]).toMatchObject({ status });
      expect(auditMocks.recordAuditEvent).not.toHaveBeenCalled();
    },
  );

  it("publishes a manual dossier without invitation, Auth provisioning or email", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({ agency_id: AGENCY_ID, employee_id: "MANUAL-001", employee_email: null, employee_name: "Manual worker", import_id: IMPORT_ID });
    db.employees.push({ agency_id: AGENCY_ID, employee_id: "MANUAL-001", email: null, full_name: "Manual worker", requested_access_mode: "ASSISTED_PASSWORD", notification_mode: "MANUAL", is_active: true, profile_id: null });
    const admin = createAdminPublishClient(db); adminMocks.createAdminClient.mockReturnValue(admin);
    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ data: { publishedCount: 1, manualNotificationCount: 1, emailSentCount: 0, emailFailedCount: 0, notificationCount: 0 } });
    expect(notificationMocks.sendPayslipPublishedEmail).not.toHaveBeenCalled();
    expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(db.employee_invitations).toHaveLength(0);
  });
  it("notifies an active assisted account by real email without issuing an invitation", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({ agency_id: AGENCY_ID, employee_id: "EMP-001", employee_email: "employee@example.com", employee_name: "Assisted worker", import_id: IMPORT_ID });
    db.employees.push({ agency_id: AGENCY_ID, employee_id: "EMP-001", email: "employee@example.com", full_name: "Assisted worker", requested_access_mode: "ASSISTED_PASSWORD", notification_mode: "EMAIL", is_active: true, profile_id: "assisted-profile" });
    seedPublishedNotification(db);
    const admin = createAdminPublishClient(db); adminMocks.createAdminClient.mockReturnValue(admin);
    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));
    expect(response.status).toBe(200);
    expect(notificationMocks.sendPayslipPublishedEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "employee@example.com" }));
    expect(notificationMocks.sendPayslipPublishedEmail.mock.calls[0][0]).not.toHaveProperty("invitationToken");
    expect(admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(db.employee_invitations).toHaveLength(0);
  });

  it("publishes through one transactional admin RPC after manager authorization", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({
      agency_id: AGENCY_ID,
      employee_email: "employee@example.com",
      employee_id: "EMP-001",
      employee_name: "Employee One",
      import_id: IMPORT_ID,
      normalized_data: { employeeId: "EMP-001", netAmount: 1100000 },
      pay_items: [],
    });
    seedPublishedNotification(db);
    const adminClient = createAdminPublishClient(db);
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: {
        importId: IMPORT_ID,
        publishedCount: 1,
        status: "PUBLISHED",
        emailSentCount: 1,
        emailFailedCount: 0,
        notificationCount: 1,
        manualNotificationCount: 0,
        departedWithoutAccountCount: 0,
        deliveryIncomplete: false,
      },
    });
    expect(adminClient.rpc).toHaveBeenCalledWith("publish_payroll_import_reviewed", {
      p_fingerprint: "a".repeat(32),
      p_actor_agency_id: AGENCY_ID,
      p_actor_profile_id: ACTOR_PROFILE_ID,
      p_import_id: IMPORT_ID,
    });
    expect(adminClient.auth.admin.createUser).not.toHaveBeenCalled();
    expect(db.employee_invitations).toContainEqual(
      expect.objectContaining({
        agency_id: AGENCY_ID,
        email: "employee@example.com",
        employee_id: "EMP-001",
        status: "PENDING",
      }),
    );
    expect(db.employees).toContainEqual(
      expect.objectContaining({
        agency_id: AGENCY_ID,
        email: "employee@example.com",
        employee_id: "EMP-001",
        full_name: "Employee One",
        is_active: true,
        profile_id: null,
      }),
    );
    expect(auditMocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "PAYROLL_IMPORT_PUBLISHED",
        metadata: expect.objectContaining({
          emailFailedCount: 0,
          emailSentCount: 1,
          notificationCount: 1,
        manualNotificationCount: 0,
          rowCount: 1,
          status: "PUBLISHED",
        }),
      }),
    );
    expect(notificationMocks.sendPayslipPublishedEmail).toHaveBeenCalledWith(expect.objectContaining({
      employeeName: "Employee One",
      invitationToken: expect.any(String),
      to: "employee@example.com",
      idempotencyKey: "payslip-notification/00000000-0000-0000-0000-000000000901",
      periodStart: "2026-06-01",
    }));
    expect(db.notifications[0]).toMatchObject({
      failed_at: null,
      failure_reason: null,
      provider_message_id: "email-message-id",
      status: "SENT",
    });
    expect(db.notifications[0].sent_at).toEqual(expect.any(String));
  });

  it.each(["activation", "deactivation"])("preserves a concurrent employee %s during access preparation", async (change) => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({ agency_id: AGENCY_ID, employee_email: "employee@example.com", employee_id: "EMP-001", employee_name: "Employee One", import_id: IMPORT_ID });
    db.employees.push({ agency_id: AGENCY_ID, email: "employee@example.com", employee_id: "EMP-001", full_name: "Employee One", is_active: true, profile_id: null });
    seedPublishedNotification(db);
    const adminClient = createAdminPublishClient(db);
    adminClient.from.mockImplementation((table) => {
      const query = createTableQuery(db, table);
      if (table === "employees") {
        const update = query.update;
        query.update = (payload) => {
          if (change === "activation") db.employees[0].profile_id = "activated-concurrently";
          else db.employees[0].is_active = false;
          return update(payload);
        };
      }
      return query;
    });
    adminMocks.createAdminClient.mockReturnValue(adminClient);
    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));
    expect(response.status).toBe(200);
    expect(db.employees[0]).toMatchObject(change === "activation" ? { profile_id: "activated-concurrently" } : { is_active: false });
    expect(db.employee_invitations).toHaveLength(0);
    expect(notificationMocks.sendPayslipPublishedEmail).not.toHaveBeenCalled();
    expect(db.notifications[0].status).toBe("FAILED");
  });

  it("provisions the committed reviewed identity, even when it changes before the RPC", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({ agency_id: AGENCY_ID, employee_email: "old@example.com", employee_id: "EMP-001", employee_name: "Old Worker", import_id: IMPORT_ID });
    seedPublishedNotification(db, { recipientEmail: "reviewed@example.com" });
    const adminClient = createAdminPublishClient(db);
    const committed = await adminClient.rpc();
    adminClient.rpc.mockClear();
    adminClient.rpc.mockImplementationOnce(async () => {
      Object.assign(db.payroll_import_rows[0], { employee_email: "reviewed@example.com", employee_name: "Reviewed Worker" });
      return committed;
    });
    adminMocks.createAdminClient.mockReturnValue(adminClient);
    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));
    expect(response.status).toBe(200);
    expect(notificationMocks.sendPayslipPublishedEmail).toHaveBeenCalledWith(expect.objectContaining({ to: "reviewed@example.com", employeeName: "Reviewed Worker" }));
    expect(db.employees[0].email).toBe("reviewed@example.com");
  });

  it("delivers every notification for an import larger than the API page size", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    for (let index = 0; index < 1001; index += 1) {
      const employeeId = `EMP-${index}`;
      const email = `worker-${index}@example.com`;
      db.payroll_import_rows.push({ id: `row-${index}`, agency_id: AGENCY_ID, employee_email: email, employee_id: employeeId, employee_name: employeeId, import_id: IMPORT_ID });
      db.employees.push({ agency_id: AGENCY_ID, email, employee_id: employeeId, full_name: employeeId, is_active: true, profile_id: `profile-${index}` });
      seedPublishedNotification(db, { payslipId: `payslip-${index}`, notificationId: `notification-${index}`, recipientEmail: email });
    }
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));
    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));
    expect(response.status).toBe(200);
    expect(notificationMocks.sendPayslipPublishedEmail).toHaveBeenCalledTimes(1001);
    expect(db.notifications.every((notification) => notification.status === "SENT")).toBe(true);
  });

  it("marks notification delivery failures without failing publication", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({
      agency_id: AGENCY_ID,
      employee_email: "employee@example.com",
      employee_id: "EMP-001",
      employee_name: "Employee One",
      import_id: IMPORT_ID,
      normalized_data: { employeeId: "EMP-001", netAmount: 1100000 },
      pay_items: [],
    });
    seedPublishedNotification(db);
    notificationMocks.sendPayslipPublishedEmail.mockRejectedValueOnce(new Error("Resend unavailable"));
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      data: {
        importId: IMPORT_ID,
        publishedCount: 1,
        status: "PUBLISHED",
        emailSentCount: 0,
        emailFailedCount: 1,
        notificationCount: 1,
        manualNotificationCount: 0,
        departedWithoutAccountCount: 0,
        deliveryIncomplete: false,
      },
    });
    expect(db.notifications[0]).toMatchObject({
      failure_reason: "Échec d’envoi de l’invitation : utilisez « Renvoyer les invitations ».",
      status: "FAILED",
    });
    expect(db.notifications[0].failed_at).toEqual(expect.any(String));
    expect(auditMocks.recordAuditEvent).toHaveBeenCalledWith(
      expect.objectContaining({
        metadata: expect.objectContaining({
          emailFailedCount: 1,
          emailSentCount: 0,
          notificationCount: 1,
        manualNotificationCount: 0,
        }),
      }),
    );
  });

  it("keeps the ordinary payslip email for an already linked employee", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({
      agency_id: AGENCY_ID, employee_email: "employee@example.com", employee_id: "EMP-001",
      employee_name: "Employee One", import_id: IMPORT_ID,
    });
    db.employees.push({
      agency_id: AGENCY_ID, email: "employee@example.com", employee_id: "EMP-001",
      full_name: "Employee One", is_active: true, profile_id: "existing-profile",
    });
    seedPublishedNotification(db);
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    expect(db.employee_invitations).toHaveLength(0);
    expect(notificationMocks.sendPayslipPublishedEmail).toHaveBeenCalledWith(expect.objectContaining({
      employeeName: "Employee One", to: "employee@example.com",
    }));
  });

  it("records a returned provider error as failure and never stores the invitation token", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({
      agency_id: AGENCY_ID, employee_email: "employee@example.com", employee_id: "EMP-001",
      employee_name: "Employee One", import_id: IMPORT_ID,
    });
    seedPublishedNotification(db);
    notificationMocks.sendPayslipPublishedEmail.mockImplementationOnce(async (input) => ({
      data: null, error: { message: `Rejected https://example.com/auth/invitation?token=${input.invitationToken}` },
    }));
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    expect(db.notifications[0]).toMatchObject({ status: "FAILED", failure_reason: "Échec d’envoi de l’invitation : utilisez « Renvoyer les invitations »." });
    const token = notificationMocks.sendPayslipPublishedEmail.mock.calls[0][0].invitationToken;
    expect(token).toEqual(expect.any(String));
    expect(JSON.stringify(db)).not.toContain(token);
    expect(JSON.stringify(await response.json())).not.toContain(token);
    expect(JSON.stringify(auditMocks.recordAuditEvent.mock.calls)).not.toContain(token);
  });

  it.each([false, true])("does not rotate an invitation before commit and preserves concurrent rotation: %s", async (concurrentRotation) => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({
      agency_id: AGENCY_ID, employee_email: "employee@example.com", employee_id: "EMP-001",
      employee_name: "Employee One", import_id: IMPORT_ID,
    });
    const previousInvitation = {
      id: "old-invitation", agency_id: AGENCY_ID, email: "employee@example.com",
      employee_id: "EMP-001", full_name: "Employee One", invited_by: ACTOR_PROFILE_ID,
      token_hash: "old-hash", expires_at: "2026-06-10T00:00:00.000Z",
      updated_at: "2026-06-01T00:00:00.000Z", status: "PENDING",
    };
    db.employee_invitations.push({ ...previousInvitation });
    const adminClient = createAdminPublishClient(db);
    adminClient.rpc.mockImplementationOnce(async () => {
      expect(db.employee_invitations[0].token_hash).toBe(previousInvitation.token_hash);
      if (concurrentRotation) db.employee_invitations[0].token_hash = "concurrently-rotated";
      return { data: null, error: { message: "transaction failed" } };
    });
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(500);
    if (concurrentRotation) {
      expect(db.employee_invitations[0].token_hash).toBe("concurrently-rotated");
    } else {
      expect(db.employee_invitations[0]).toEqual(previousInvitation);
    }
    expect(notificationMocks.sendPayslipPublishedEmail).not.toHaveBeenCalled();
  });

  it("does not undo a concurrent activation when publication fails", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({
      agency_id: AGENCY_ID, employee_email: "employee@example.com", employee_id: "EMP-001",
      employee_name: "Employee One", import_id: IMPORT_ID,
    });
    db.employees.push({ agency_id: AGENCY_ID, employee_id: "EMP-001", email: "employee@example.com", full_name: "Employee One", is_active: true, profile_id: null });
    db.employee_invitations.push({ id: "pending", status: "PENDING" });
    const adminClient = createAdminPublishClient(db);
    adminClient.rpc.mockImplementationOnce(async () => {
      db.employees[0].profile_id = "activated-profile";
      db.employee_invitations[0].status = "ACCEPTED";
      return { data: null, error: { message: "transaction failed" } };
    });
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(500);
    expect(db.employees[0].profile_id).toBe("activated-profile");
    expect(db.employee_invitations[0].status).toBe("ACCEPTED");
  });

  it("returns 409 for an application conflict without a PostgreSQL serialization retry", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    const adminClient = createAdminPublishClient(db);
    adminClient.rpc.mockResolvedValueOnce({ data: null, error: { code: "PT409", message: "La revue est périmée." } });
    adminMocks.createAdminClient.mockReturnValue(adminClient);
    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));
    expect(response.status).toBe(409);
    expect(notificationMocks.sendPayslipPublishedEmail).not.toHaveBeenCalled();
  });

  it("returns 500 and does not audit when the transactional publish RPC fails", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    db.payroll_import_rows.push({
      agency_id: AGENCY_ID,
      employee_email: "employee@example.com",
      employee_id: "EMP-001",
      employee_name: "Employee One",
      import_id: IMPORT_ID,
      normalized_data: { employeeId: "EMP-001", netAmount: 1100000 },
      pay_items: [],
    });
    const adminClient = createAdminPublishClient(db);
    adminClient.rpc.mockResolvedValueOnce({
      data: null,
      error: { message: "transaction failed" },
    });
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: "INTERNAL_ERROR" },
    });
    expect(adminClient.rpc).toHaveBeenCalledOnce();
    expect(adminClient.auth.admin.createUser).not.toHaveBeenCalled();
    expect(db.profiles).not.toContainEqual(expect.objectContaining({ email: "employee@example.com" }));
    expect(db.employees).toHaveLength(0);
    expect(db.employee_invitations).toHaveLength(0);
    expect(adminClient.auth.admin.deleteUser).not.toHaveBeenCalled();
    expect(auditMocks.recordAuditEvent).not.toHaveBeenCalled();
  });
});

describe("POST /api/imports/:importId/publish after the transaction commits", () => {
  beforeEach(() => {
    adminMocks.createAdminClient.mockReset();
    supabaseMocks.createClient.mockReset();
    auditMocks.recordAuditEvent.mockReset();
    sentryMocks.captureException.mockReset();
    notificationMocks.sendPayslipPublishedEmail.mockReset();
    notificationMocks.sendPayslipPublishedEmail.mockResolvedValue({ data: { id: "email-message-id" }, error: null });
  });

  const EMPLOYEE_UUID = "00000000-0000-0000-0000-000000000611";
  const committedRpc = { data: [{ agency_id: AGENCY_ID, import_id: IMPORT_ID, period_end: "2026-06-30", period_start: "2026-06-01", published_count: 1, status: "PUBLISHED" }], error: null };

  function seedLinkedEmployee(db: PublishTestDb, overrides: PublishTableRow = {}) {
    db.payroll_import_rows.push({ agency_id: AGENCY_ID, employee_email: "employee@example.com", employee_id: "EMP-001", employee_name: "Employee One", import_id: IMPORT_ID });
    db.employees.push({
      id: EMPLOYEE_UUID, agency_id: AGENCY_ID, email: "employee@example.com", employee_id: "EMP-001",
      full_name: "Employee One", is_active: true, profile_id: "existing-profile", ...overrides,
    });
    seedPublishedNotification(db);
  }

  function denyDelivery(adminClient: ReturnType<typeof createAdminPublishClient>) {
    adminClient.rpc.mockImplementation(async (name = "publish_payroll_import_reviewed") => name === "payroll_email_delivery_allowed"
      ? { data: false, error: null } : committedRpc);
  }

  it("returns 409 DEPARTURE_APPROVAL_REQUIRED with the HR review path for PT428", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    const adminClient = createAdminPublishClient(db);
    adminClient.rpc.mockResolvedValueOnce({ data: null, error: { code: "PT428", message: "departure approval" } });
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.error).toMatchObject({ code: "CONFLICT", details: { reason: "DEPARTURE_APPROVAL_REQUIRED", reviewPath: expect.stringContaining(IMPORT_ID) } });
    expect(notificationMocks.sendPayslipPublishedEmail).not.toHaveBeenCalled();
    expect(auditMocks.recordAuditEvent).not.toHaveBeenCalled();
  });

  it("answers 200 with deliveryIncomplete and still audits when loading recipients fails after commit", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db);
    const adminClient = createAdminPublishClient(db);
    adminClient.from.mockImplementation((table) => {
      if (table === "payroll_import_rows") throw new Error("connection reset");
      return createTableQuery(db, table);
    });
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ importId: IMPORT_ID, publishedCount: 1, status: "PUBLISHED", deliveryIncomplete: true, emailSentCount: 0 });
    expect(notificationMocks.sendPayslipPublishedEmail).not.toHaveBeenCalled();
    // Never handed to the provider: journaled as queued, so a later retry may send it.
    expect(db.notifications[0]).toMatchObject({ status: "PENDING", failure_reason: "EMAIL_SEND_QUEUED" });
    expect(auditMocks.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({
      action: "PAYROLL_IMPORT_PUBLISHED",
      metadata: expect.objectContaining({ deliveryIncomplete: true, rowCount: 1 }),
    }));
    expect(sentryMocks.captureException).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ tags: expect.objectContaining({ stage: "notifications" }) }));
  });

  it("flags deliveryIncomplete instead of failing when a delivery result cannot be journaled", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db);
    notificationMocks.sendPayslipPublishedEmail.mockResolvedValueOnce({ data: null, error: { message: "rejected" } });
    const adminClient = createAdminPublishClient(db);
    adminClient.from.mockImplementation((table) => {
      const query = createTableQuery(db, table);
      if (table === "notifications") {
        const update = query.update;
        query.update = (payload) => {
          if (payload.status === "FAILED") return { eq: () => Promise.resolve({ data: null, error: { message: "write failed" } }) } as unknown as ReturnType<typeof update>;
          return update(payload);
        };
      }
      return query;
    });
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ deliveryIncomplete: true, emailFailedCount: 1, emailSentCount: 0 });
    // Claimed before the provider call: never resent blindly.
    expect(db.notifications[0]).toMatchObject({ status: "PENDING", failure_reason: "EMAIL_SEND_IN_PROGRESS" });
    expect(auditMocks.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ deliveryIncomplete: true }) }));
  });

  it("does not turn a committed publication into a 500 when the audit trail fails", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db);
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));
    auditMocks.recordAuditEvent.mockRejectedValueOnce(new Error("Impossible d'enregistrer l'audit."));

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({ publishedCount: 1, emailSentCount: 1, deliveryIncomplete: false });
    expect(sentryMocks.captureException).toHaveBeenCalledWith(expect.any(Error), expect.objectContaining({ tags: expect.objectContaining({ stage: "audit" }) }));
  });

  it("claims each notification before the provider call", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db);
    notificationMocks.sendPayslipPublishedEmail.mockImplementationOnce(async () => {
      expect(db.notifications[0]).toMatchObject({ status: "PENDING", failure_reason: "EMAIL_SEND_IN_PROGRESS" });
      return { data: { id: "email-message-id" }, error: null };
    });
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    expect(db.notifications[0]).toMatchObject({ status: "SENT", failure_reason: null });
  });

  it("does not invite, email or count as failure a departed employee without an account", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db, { profile_id: null, employee_employment_lifecycle: { state: "DEPARTED" } });
    const adminClient = createAdminPublishClient(db);
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    expect((await response.json()).data).toMatchObject({
      publishedCount: 1, notificationCount: 1, emailSentCount: 0, emailFailedCount: 0,
      departedWithoutAccountCount: 1, deliveryIncomplete: false,
    });
    expect(notificationMocks.sendPayslipPublishedEmail).not.toHaveBeenCalled();
    expect(db.employee_invitations).toHaveLength(0);
    expect(db.notifications[0]).toMatchObject({ status: "FAILED", failure_reason: "Salarié parti sans compte activé : non notifié." });
    expect(adminClient.rpc).not.toHaveBeenCalledWith("payroll_email_delivery_allowed", expect.anything());
    expect(auditMocks.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ metadata: expect.objectContaining({ departedWithoutAccountCount: 1, emailFailedCount: 0 }) }));
  });

  it("counts a departed employee whose account is not activated as departed, not as a failure", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db, { employee_employment_lifecycle: [{ state: "DEPARTED" }] });
    const adminClient = createAdminPublishClient(db);
    denyDelivery(adminClient);
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect((await response.json()).data).toMatchObject({ departedWithoutAccountCount: 1, emailFailedCount: 0, emailSentCount: 0 });
    expect(notificationMocks.sendPayslipPublishedEmail).not.toHaveBeenCalled();
  });

  it("still notifies a departed employee with an activated account", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db, { employee_employment_lifecycle: { state: "DEPARTED" } });
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect((await response.json()).data).toMatchObject({ departedWithoutAccountCount: 0, emailSentCount: 1 });
    expect(notificationMocks.sendPayslipPublishedEmail).toHaveBeenCalledOnce();
  });

  it.each([
    ["pending email change", true, "Changement d’email en attente de vérification."],
    ["unconfirmed address", false, "Adresse email non confirmée pour cet envoi."],
  ])("stores a specific French reason for a refused delivery (%s)", async (_label, pendingChange, reason) => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db);
    if (pendingChange) db.agency_employee_change_requests.push({ employee_id: EMPLOYEE_UUID, kind: "EMAIL", status: "APPROVED_PENDING_VERIFICATION" });
    const adminClient = createAdminPublishClient(db);
    denyDelivery(adminClient);
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect((await response.json()).data).toMatchObject({ emailFailedCount: 1, departedWithoutAccountCount: 0 });
    expect(db.notifications[0]).toMatchObject({ status: "FAILED", failure_reason: reason });
  });

  it("stores the deactivation reason when access preparation is refused", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db, { is_active: false, profile_id: null });
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(db.notifications[0]).toMatchObject({ status: "FAILED", failure_reason: "Salarié désactivé : réactivation RH nécessaire." });
  });

  it.each([true, false])("passes the period and earlier payslips (%s) to the invitation email", async (hasEarlier) => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db, { profile_id: null });
    if (hasEarlier) db.payslips.push({ id: "earlier", agency_id: AGENCY_ID, employee_id: EMPLOYEE_UUID, period_start: "2026-05-01" });
    db.payslips.push({ id: "current", agency_id: AGENCY_ID, employee_id: EMPLOYEE_UUID, period_start: "2026-06-01" });
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(notificationMocks.sendPayslipPublishedEmail).toHaveBeenCalledWith(expect.objectContaining({
      invitationToken: expect.any(String), periodStart: "2026-06-01", hasEarlierPayslips: hasEarlier,
    }));
  });

  it.each([
    ["smilebox", "smilebox"],
    ["madajob", "madajob"],
    ["unknown", undefined],
  ] as const)("brands every notification with the entity of its own agency, read once: %s", async (stored, expected) => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db);
    // Another agency run by another entity must never leak into this publication.
    db.agencies.push({ id: OTHER_AGENCY_ID, managing_entity: stored === "smilebox" ? "madajob" : "smilebox" }, { id: AGENCY_ID, managing_entity: stored });
    const adminClient = createAdminPublishClient(db);
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    const message = notificationMocks.sendPayslipPublishedEmail.mock.calls[0][0];
    expect(message.entity).toBe(expected);
    // The provider key identifies the notification only, never its rendering.
    expect(message.idempotencyKey).toBe(`payslip-notification/${db.notifications[0].id}`);
    expect(adminClient.from.mock.calls.filter(([table]) => (table as string) === "agencies")).toHaveLength(1);
  });

  it("publishes and notifies under the group brand when the entity cannot be read", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db);
    const adminClient = createAdminPublishClient(db);
    const from = adminClient.from.getMockImplementation()!;
    adminClient.from.mockImplementation((table) => {
      if ((table as string) === "agencies") throw new Error("column agencies.managing_entity does not exist");
      return from(table);
    });
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ data: { emailSentCount: 1, deliveryIncomplete: false } });
    expect(notificationMocks.sendPayslipPublishedEmail.mock.calls[0][0]).not.toHaveProperty("entity");
    expect(db.notifications[0]).toMatchObject({ status: "SENT" });
  });

  it("restores the previous invitation token when the provider definitely rejects the new one", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db, { profile_id: null });
    const previousInvitation = {
      id: "old-invitation", agency_id: AGENCY_ID, email: "employee@example.com", employee_id: "EMP-001",
      full_name: "Employee One", invited_by: ACTOR_PROFILE_ID, token_hash: "old-hash",
      expires_at: "2026-07-10T00:00:00.000Z", updated_at: "2026-06-26T00:00:00.000Z", status: "PENDING",
    };
    db.employee_invitations.push({ ...previousInvitation });
    notificationMocks.sendPayslipPublishedEmail.mockResolvedValueOnce({ data: null, error: { message: "rejected" } });
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(db.employee_invitations[0]).toMatchObject({ token_hash: "old-hash", expires_at: previousInvitation.expires_at, status: "PENDING" });
  });

  it("keeps the rotated invitation when delivery is unconfirmed", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    seedLinkedEmployee(db, { profile_id: null });
    db.employee_invitations.push({
      id: "old-invitation", agency_id: AGENCY_ID, email: "employee@example.com", employee_id: "EMP-001",
      full_name: "Employee One", invited_by: ACTOR_PROFILE_ID, token_hash: "old-hash",
      expires_at: "2026-07-10T00:00:00.000Z", updated_at: "2026-06-26T00:00:00.000Z", status: "PENDING",
    });
    notificationMocks.sendPayslipPublishedEmail.mockResolvedValueOnce({ data: null, error: { message: "timeout", code: "EMAIL_DELIVERY_UNCONFIRMED" } });
    adminMocks.createAdminClient.mockReturnValue(createAdminPublishClient(db));

    await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(db.employee_invitations[0].token_hash).not.toBe("old-hash");
    expect(db.notifications[0]).toMatchObject({ status: "FAILED", failure_reason: "EMAIL_DELIVERY_UNCONFIRMED" });
  });

  it("answers in French for unknown pre-commit failures", async () => {
    const { db } = createAuthorizedPublishClient();
    seedPublishImport(db);
    const adminClient = createAdminPublishClient(db);
    adminClient.rpc.mockResolvedValueOnce({ data: null, error: { message: "transaction failed" } });
    adminMocks.createAdminClient.mockReturnValue(adminClient);

    const response = await POST(createPublishRequest(), createPublishContext(IMPORT_ID));

    expect(response.status).toBe(500);
    expect((await response.json()).error.message).toMatch(/^Impossible de publier l’import de paie/);
  });
});
