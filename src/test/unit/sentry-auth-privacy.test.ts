import { describe, expect, it } from "vitest";

import { sanitizeSentryAuthLinks, sanitizeSentryErrorEvent } from "@/lib/sentry-options";

describe("authentication telemetry privacy", () => {
  it("scrubs individual access fragments even before the page clears its URL", () => {
    const url = "https://pay.example/auth/employee/activate#identifier=MP-PRIVATE&ticket=private-ticket";
    const event = sanitizeSentryErrorEvent({
      type: undefined,
      request: { url },
      breadcrumbs: [{ category: "navigation", data: { from: url, to: url } }],
      extra: { url, identifier: "MP-PRIVATE" },
    });
    expect(event.request?.url).toBe("https://pay.example/auth/employee/activate");
    expect(JSON.stringify(event)).not.toMatch(/MP-PRIVATE|private-ticket/);
    const span = sanitizeSentryAuthLinks({
      description: "GET /auth/employee/activate#ticket=secret-first&identifier=MP-PRIVATE",
      data: { "url.full": url, "http.response.status_code": 200 },
    });
    expect(span.description).toBe("GET /auth/employee/activate#ticket=[Filtered]&identifier=[Filtered]");
    expect(JSON.stringify(span)).not.toMatch(/MP-PRIVATE|private-ticket|secret-first/);
    expect(span.data["http.response.status_code"]).toBe(200);
  });

  it("removes invitation and callback secrets from errors and navigation breadcrumbs", () => {
    const event = sanitizeSentryErrorEvent({
      type: undefined,
      request: {
        url: "https://pay.example/auth/invitation?token=invitation-secret",
        headers: { referer: "https://pay.example/auth/callback?token_hash=auth-secret" },
        data: { token: "form-secret" },
      },
      breadcrumbs: [{ category: "navigation", data: {
        from: "/auth/invitation?token=invitation-secret",
        to: "/auth/callback?token_hash=auth-secret",
      } }],
    });
    expect(JSON.stringify(event)).not.toMatch(/invitation-secret|auth-secret|form-secret/);
    expect(event.breadcrumbs?.[0].data?.to).toBe("/auth/callback?token_hash=[Filtered]");
  });

  it("scrubs transactions and standalone spans without removing operational context", () => {
    const event = sanitizeSentryAuthLinks({
      transaction: "POST /auth/invitation?token=secret-one",
      spans: [{ description: "GET /auth/callback?code=secret-two", data: {
        "http.url": "https://pay.example/auth/callback?token_hash=secret-three&next=home",
        "http.query": "token=secret-four&other=value",
        token_hash: "secret-five",
        "http.response.status_code": 200,
      } }],
    });
    expect(JSON.stringify(event)).not.toContain("secret-");
    expect(event.spans[0].data["http.response.status_code"]).toBe(200);
    expect(event.spans[0].data["http.query"]).toBe("token=[Filtered]&other=value");
  });

  it("filters assisted credentials and contacts from nested span and action data", () => {
    const event = sanitizeSentryAuthLinks({
      spans: [{ data: {
        password: "private-password",
        newPassword: "private-new-password",
        confirmation: "private-confirmation",
        ticket: ["private-ticket"],
        phone: "+261340000001",
        loginIdentifier: "MP-PRIVATE",
        "http.request.body": '{"password":"private-body"}',
        formData: { password: "private-form" },
        "http.query": "ticket=private-query&step=activate",
        "http.response.status_code": 403,
      } }],
    });
    const serialized = JSON.stringify(event);
    expect(serialized).not.toMatch(/private-|261340000001|MP-PRIVATE/);
    expect(event.spans[0].data["http.query"]).toBe("ticket=[Filtered]&step=activate");
    expect(event.spans[0].data["http.response.status_code"]).toBe(403);
  });
});
