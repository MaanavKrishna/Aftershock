import { describe, test, expect } from "vitest";
import { insightsFrom } from "@/lib/domain/insights";

const NOW = new Date("2026-10-24T12:00:00Z");
const d = (daysAgo: number, h = 0) => new Date(NOW.getTime() - daysAgo * 86_400_000 + h * 3_600_000);

describe("insightsFrom", () => {
  const data = {
    now: NOW,
    incidents: [
      { status: "proven", createdAt: d(20), provenAt: d(20, 6), watchedFiles: ["app/cart.py"] },
      { status: "proven", createdAt: d(10), provenAt: d(10, 2), watchedFiles: ["app/cart.py", "app/pay.py"] },
      { status: "awaiting_fix", createdAt: d(3), provenAt: null, watchedFiles: [] },
      { status: "unproven", createdAt: d(2), provenAt: null, watchedFiles: ["app/pay.py"] },
    ],
    checks: [
      { pr: "a#1", verdict: "recur", blocked: true, overridden: false, createdAt: d(5) },
      { pr: "a#2", verdict: "recur", blocked: true, overridden: true, createdAt: d(4) },
      { pr: "a#1", verdict: "safe", blocked: false, overridden: false, createdAt: d(4) },
      { pr: "a#3", verdict: "skipped", blocked: false, overridden: false, createdAt: d(1) },
      { pr: "a#4", verdict: "inconclusive", blocked: false, overridden: false, createdAt: d(1) },
    ],
    tests: [
      { health: "healthy", guardStatus: "guarding", strength: 80 },
      { health: "flaky", guardStatus: "weak", strength: 40 },
    ],
  };
  test("headline numbers", () => {
    const i = insightsFrom(data);
    expect(i.incidents).toEqual({ total: 4, proven: 2, awaiting: 1, unproven: 1 });
    expect(i.proofRate).toBe(67);
    expect(i.medianHoursToProof).toBe(4);
    expect(i.recurrencesBlocked).toBe(1);
    expect(i.overridden).toBe(1);
    expect(i.checks).toEqual({ total: 5, recur: 2, safe: 1, inconclusive: 1, skipped: 1 });
    expect(i.tests).toEqual({ total: 2, healthy: 1, flaky: 1, failing: 0, guarding: 1, weak: 1, drifted: 0, avgStrength: 60 });
    expect(i.faultLines[0]).toEqual({ file: "app/cart.py", count: 2 });
  });
  test("only pull requests a check really stopped count as blocked, once each", () => {
    const c = (pr: string, blocked: boolean | null, overridden = false) => ({ pr, verdict: "recur", blocked, overridden, createdAt: d(1) });
    const i = insightsFrom({ ...data, checks: [c("a#1", true), c("a#1", true), c("b#1", true), c("a#2", false), c("a#3", true, true), c("a#4", null), c("a#4", null)] });
    expect(i).toMatchObject({ recurrencesBlocked: 2, overridden: 1, blockingUnknown: 1, checks: { recur: 7 } });
    expect(i.weeks.at(-1)!.blocked).toBe(2);
  });
  test("a file behind one incident is not a fault line", () => {
    const one = { status: "proven", createdAt: d(1), provenAt: null };
    expect(insightsFrom({ ...data, incidents: [{ ...one, watchedFiles: ["a.py", "b.py"] }, { ...one, watchedFiles: ["b.py"] }] }).faultLines).toEqual([{ file: "b.py", count: 2 }]);
  });
  test("eight weekly buckets, oldest first, ending this week", () => {
    const i = insightsFrom(data);
    expect(i.weeks).toHaveLength(8);
    expect(i.weeks.at(-1)).toMatchObject({ opened: 2, blocked: 1 });
    expect(i.weeks.reduce((n, w) => n + w.opened, 0)).toBe(4);
    expect(i.weeks.reduce((n, w) => n + w.blocked, 0)).toBe(1);
  });
  test("empty workspaces give zeros, not NaN", () => {
    const i = insightsFrom({ now: NOW, incidents: [], checks: [], tests: [] });
    expect(i.proofRate).toBe(0);
    expect(i.medianHoursToProof).toBeNull();
    expect(i.tests.avgStrength).toBeNull();
  });
});
