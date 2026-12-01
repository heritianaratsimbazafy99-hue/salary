import "server-only";

import { createHash, createHmac } from "node:crypto";
import { headers } from "next/headers";
import { requireSupabaseServiceRoleKey } from "@/lib/env.server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type Admin = ReturnType<typeof createAdminClient>;
export const EMPLOYEE_ACCESS_ERROR = "Accès impossible. Vérifiez vos informations ou contactez votre agence pour une assistance.";
export const PASSWORD_MIN_LENGTH = 15;
// Supabase Auth v2.192.0 uses bcrypt and rejects >72 UTF-8 bytes. Validate
// before reserving a ticket; never truncate or substitute a custom hash.
export const PASSWORD_MAX_BYTES = 72;

export function normalizeLoginIdentifier(value: string): string { return value.trim().toUpperCase(); }
export function validEmployeePassword(value: unknown): value is string {
  return typeof value === "string" && Array.from(value).length >= PASSWORD_MIN_LENGTH && Buffer.byteLength(value, "utf8") <= PASSWORD_MAX_BYTES;
}
export function hashAccessTicket(ticket: string): string {
  return createHash("sha256").update(ticket, "utf8").digest("hex");
}

// The deployment edge overwrites this header. Do not trust caller-supplied XFF.
// Missing edge information shares a conservative bucket rather than bypassing it.
export async function employeeAccessIp(): Promise<string> {
  if (process.env.VERCEL !== "1") return "local";
  return (await headers()).get("x-vercel-forwarded-for")?.split(",")[0]?.trim() || "unknown";
}

export async function allowEmployeeAccessAttempt(identifier: string, ip: string, action: "LOGIN" | "TICKET", admin: Admin): Promise<boolean> {
  const digest = (namespace: string, value: string) => createHmac("sha256", requireSupabaseServiceRoleKey())
    .update(`${namespace}:${value}`, "utf8").digest("hex");
  const { data, error } = await admin.rpc("assisted_access_rate_limit", {
    p_identifier_hash: digest("employee-identifier", normalizeLoginIdentifier(identifier)),
    p_ip_hash: digest("employee-ip", ip), p_action: action,
  });
  return !error && data?.allowed === true;
}

export async function loginEmployeeWithPassword(input: { identifier: string; password: string; ip: string },
  admin = createAdminClient(), sessionFactory = createServerSupabaseClient): Promise<boolean> {
  let session: Awaited<ReturnType<typeof sessionFactory>> | null = null;
  try {
    const identifier = normalizeLoginIdentifier(input.identifier);
    // Malformed input can never succeed: reject it before it creates rate-limit keys.
    if (!/^MP-[0-9A-F]{16}$/.test(identifier) || !input.password || Buffer.byteLength(input.password, "utf8") > PASSWORD_MAX_BYTES) return false;
    if (!await allowEmployeeAccessAttempt(identifier, input.ip, "LOGIN", admin)) return false;
    const { data: target, error } = await admin.rpc("assisted_access_login_target", { p_login_identifier: identifier });
    if (error || typeof target?.phone !== "string" || typeof target.auth_user_id !== "string") return false;
    session = await sessionFactory();
    const signed = await session.auth.signInWithPassword({ phone: target.phone, password: input.password });
    if (signed.error || signed.data.user?.id !== target.auth_user_id || !signed.data.session) {
      if (signed.data.session) await session.auth.signOut({ scope: "local" });
      return false;
    }
    const { data: claims, error: claimsError } = await session.auth.getClaims();
    const sessionId = claims?.claims.session_id;
    const permitted = !claimsError && typeof sessionId === "string"
      ? await admin.rpc("assisted_access_session_allowed", { p_auth_user_id: target.auth_user_id, p_session_id: sessionId })
      : null;
    if (permitted?.error || permitted?.data !== true) {
      await session.auth.signOut({ scope: "local" });
      return false;
    }
    return true;
  } catch {
    if (session) { try { await session.auth.signOut({ scope: "local" }); } catch { /* The SQL session gate still refuses this session. */ } }
    return false;
  }
}

export async function setEmployeePasswordWithTicket(input: { identifier: string; ticket: string; password: string; ip: string },
  admin = createAdminClient()): Promise<"success" | "unavailable" | "indeterminate"> {
  let attemptId: string | null = null;
  let mutationStarted = false;
  try {
    const identifier = normalizeLoginIdentifier(input.identifier);
    if (!/^MP-[0-9A-F]{16}$/.test(identifier) || !/^[A-Za-z0-9_-]{32,256}$/.test(input.ticket) || !validEmployeePassword(input.password)) return "unavailable";
    if (!await allowEmployeeAccessAttempt(identifier, input.ip, "TICKET", admin)) return "unavailable";
    const { data: attempt, error } = await admin.rpc("assisted_access_reserve", {
      p_login_identifier: identifier, p_ticket_hash: hashAccessTicket(input.ticket),
    });
    if (error || typeof attempt?.attempt_id !== "string" || typeof attempt.auth_user_id !== "string" || typeof attempt.phone !== "string" || typeof attempt.is_new_user !== "boolean") return "unavailable";
    attemptId = attempt.attempt_id;
    const attributes = {
      phone: attempt.phone, phone_confirm: true, password: input.password,
      app_metadata: { assisted_access_attempt_id: attemptId },
    };
    // The reserved UUID is reused after ambiguity; a retry never invents a new account.
    // No session is issued here and neither an email nor an OTP is requested.
    mutationStarted = true;
    const result = attempt.is_new_user
      ? await admin.auth.admin.createUser({ ...attributes, id: attempt.auth_user_id })
      : await admin.auth.admin.updateUserById(attempt.auth_user_id, attributes);
    if (result.error) {
      // Network/server errors can hide a committed Auth mutation. Only explicit
      // client rejection is classified as failed; neither outcome unlocks access.
      const ambiguous = !result.error.status || result.error.status >= 500;
      await admin.rpc("assisted_access_finish", { p_attempt_id: attemptId, p_outcome: ambiguous ? "INDETERMINATE" : "FAILED" });
      return ambiguous ? "indeterminate" : "unavailable";
    }
    if (result.data.user?.id !== attempt.auth_user_id) {
      await admin.rpc("assisted_access_finish", { p_attempt_id: attemptId, p_outcome: "INDETERMINATE" });
      return "indeterminate";
    }
    const finished = await admin.rpc("assisted_access_finish", { p_attempt_id: attemptId, p_outcome: "SUCCEEDED" });
    return !finished.error && finished.data === true ? "success" : "indeterminate";
  } catch {
    if (attemptId) {
      try { await admin.rpc("assisted_access_finish", { p_attempt_id: attemptId, p_outcome: mutationStarted ? "INDETERMINATE" : "FAILED" }); } catch { /* The reservation remains blocked for RH reconciliation. */ }
    }
    return attemptId && mutationStarted ? "indeterminate" : "unavailable";
  }
}
