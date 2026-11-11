import type { ErrorEvent } from "@sentry/nextjs";

const DEFAULT_TRACES_SAMPLE_RATE = 0.1;
const SENSITIVE_HEADERS = new Set([
  "authorization",
  "cookie",
  "set-cookie",
  "x-csrf-token",
  "x-supabase-auth",
  "apikey",
]);
const SENSITIVE_AUTH_FIELD = /^(?:token|token_hash|access_token|refresh_token|code|ticket|ticket_hash|password|new_?password|confirm_?password|confirmation|password_?confirmation|passphrase|phone|phone_?number|(?:login_?)?identifier|authorization|cookie|set-cookie|form_?data|request_?body|http\.request\.body(?:\..*)?)$/i;
const AUTH_QUERY_SECRET = /(^|[?#&])(token|token_hash|access_token|refresh_token|code|ticket|password|new_password|phone|(?:login_?)?identifier)=[^&#\s]*/gi;

export function isSentryEnabled() {
  return hasValue(process.env.NEXT_PUBLIC_SENTRY_DSN);
}

export function getSentryEnvironment() {
  return process.env.NEXT_PUBLIC_SENTRY_ENVIRONMENT ?? process.env.NODE_ENV;
}

export function getSentryTracesSampleRate() {
  const rawSampleRate = process.env.NEXT_PUBLIC_SENTRY_TRACES_SAMPLE_RATE;
  if (!hasValue(rawSampleRate)) return DEFAULT_TRACES_SAMPLE_RATE;

  const sampleRate = Number(rawSampleRate);
  if (!Number.isFinite(sampleRate) || sampleRate < 0 || sampleRate > 1) {
    return DEFAULT_TRACES_SAMPLE_RATE;
  }

  return sampleRate;
}

export function sanitizeSentryErrorEvent(event: ErrorEvent) {
  if (event.request) {
    delete event.request.cookies;
    delete event.request.data;
    delete event.request.env;
    delete event.request.query_string;

    if (event.request.url) {
      event.request.url = stripUrlSecrets(event.request.url);
    }

    if (event.request.headers) {
      for (const headerName of Object.keys(event.request.headers)) {
        if (SENSITIVE_HEADERS.has(headerName.toLowerCase())) {
          delete event.request.headers[headerName];
        }
      }
    }
  }

  if (event.user) {
    delete event.user.email;
    delete event.user.ip_address;
    delete event.user.username;
  }

  return sanitizeSentryAuthLinks(event);
}

// Auth URLs also appear in navigation breadcrumbs, span descriptions and
// http.query/url.full attributes, including fragments captured before React
// clears an assisted-access link. Scrub these before any telemetry is sent.
export function sanitizeSentryAuthLinks<T extends object>(event: T): T {
  const visited = new WeakSet<object>();
  function scrub(value: object) {
    if (visited.has(value)) return;
    visited.add(value);
    for (const [key, child] of Object.entries(value)) {
      const record = value as Record<string, unknown>;
      if (SENSITIVE_AUTH_FIELD.test(key)) {
        record[key] = "[Filtered]";
      } else if (typeof child === "string") {
        record[key] = child.replace(AUTH_QUERY_SECRET, "$1$2=[Filtered]");
      } else if (child && typeof child === "object") {
        scrub(child);
      }
    }
  }
  scrub(event);
  return event;
}

function hasValue(value: string | undefined) {
  return typeof value === "string" && value.trim().length > 0;
}

function stripUrlSecrets(value: string) {
  try {
    const url = new URL(value, "https://app.local");
    url.search = "";
    url.hash = "";

    if (value.startsWith("http://") || value.startsWith("https://")) {
      return url.toString();
    }

    return url.pathname;
  } catch {
    return value.split("?")[0].split("#")[0];
  }
}
