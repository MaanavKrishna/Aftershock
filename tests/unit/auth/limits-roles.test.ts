import { test, expect } from "vitest";
import { createLimiter } from "@/lib/http/rateLimit";
import { can } from "@/lib/auth/roles";

test("a limiter allows up to the limit per window, per key", () => {
  let now = 0;
  const limit = createLimiter({ limit: 3, windowMs: 1000, now: () => now });
  expect([1, 2, 3, 4].map(() => limit("a").ok)).toEqual([true, true, true, false]);
  expect(limit("b").ok).toBe(true);
  now = 1001;
  expect(limit("a").ok).toBe(true);
});

test("a refused request says when to retry", () => {
  const limit = createLimiter({ limit: 1, windowMs: 60_000, now: () => 0 });
  limit("a");
  expect(limit("a")).toEqual({ ok: false, retryAfterSeconds: 60 });
});

test("only owners and admins can override checks or manage secrets and tokens", () => {
  for (const action of ["override", "manageIntegrations", "manageTokens", "manageWorkspace"] as const) {
    expect(can("owner", action)).toBe(true);
    expect(can("admin", action)).toBe(true);
    expect(can("member", action)).toBe(false);
  }
  expect(can("member", "recordIncident")).toBe(true);
});

test("webhook limits follow the sender's address, so changing the Authorization header does not reset them", async () => {
  const { limited } = await import("@/lib/http/rateLimit");
  const { NextRequest } = await import("next/server");
  const req = (i: number) => new NextRequest("http://x/api/webhooks/datadog?workspace=w", { method: "POST", headers: { authorization: `Bearer guess-${i}`, "x-forwarded-for": "203.0.113.77" } });
  let blocked = 0;
  for (let i = 0; i < 320; i++) if (limited(req(i), "webhook")) blocked++;
  expect(blocked).toBeGreaterThan(0);
});

test("made-up API tokens are blocked per address, but never lock out a token that works", async () => {
  const { limited, recordBadToken, recordGoodToken } = await import("@/lib/http/rateLimit");
  const { NextRequest } = await import("next/server");
  const req = (token: string, ip = "203.0.113.78") => new NextRequest("http://x/api/v1/incidents", { headers: { authorization: `Bearer ${token}`, "x-forwarded-for": ip } });
  recordGoodToken(req("as_live_works"));
  let refused = 0;
  for (let i = 0; i < 320; i++) limited(req(`as_live_guess-number-${i}`), "api") ? refused++ : recordBadToken(req(`as_live_guess-number-${i}`));
  expect(refused).toBe(20);
  expect(limited(req("as_live_works"), "api")).toBeNull();
  expect(limited(req("as_live_other", "203.0.113.79"), "api")).toBeNull();
});
