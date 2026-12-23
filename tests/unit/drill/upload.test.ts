import { describe, expect, test } from "vitest";
import type { DrillReport, DrillResult } from "@/lib/drill/types";
import { closeUpload, drillUpload, uploadSchema } from "@/lib/drill/upload";

const sha = (n: number) => n.toString(16).padStart(40, "0");
const result = (n: number, r: Partial<DrillResult>): DrillResult => ({ outcome: "lead", proven: false, by: [], reason: "", fix: { sha: sha(n), date: "2026-05-01", title: `Fix ${n}`, sources: ["shop/cart.py"] }, ...r });
const report = (results: DrillResult[], more: Partial<DrillReport> = {}): DrillReport => ({
  schema: 1, repository: "shop", head: sha(99), framework: "pytest", startedAt: "2026-12-20T10:00:00.000Z", minutes: 3.4,
  searched: { commits: 200, fixes: 30, movedOn: 4, shallow: false }, suite: { tests: 50, steady: 48, seconds: 9, types: "mypy" }, results, rate: { caught: 0, total: 0 }, ...more,
});
const send = (results: DrillResult[], more: Partial<DrillReport> = {}) => drillUpload(report(results, more), "acme/shop");

describe("what a drill uploads", () => {
  test("is accepted by the server's own check", () => {
    const u = send([result(1, { outcome: "own-test", proven: true, by: ["tests/test_cart.py::test_total"] }), result(2, { fix: { ...result(2, {}).fix, pr: 7 } })]);
    expect(uploadSchema.parse(u)).toEqual(u);
    expect(u).toMatchObject({ kind: "drill", repository: "acme/shop", head: sha(99), suite: { tests: 50, steady: 48, types: "mypy" } });
    expect(u.results.map((r) => [r.sha, r.outcome, r.by, r.pr])).toEqual([[sha(1), "own-test", ["tests/test_cart.py::test_total"], undefined], [sha(2), "lead", [], 7]]);
  });

  test("never holds what a type checker, a test run or a reviewer printed", () => {
    const u = send(
      [
        result(1, { outcome: "types", by: ["src/a.ts: TS2345: Argument of type '\"sk_live_1\"' is not assignable", "app/b.py: Name \"secret\" is not defined  [name-defined]", "app/c.py: SECRET without a code"] }),
        result(2, { outcome: "unclear", reason: "The tests did not run: KeyError: 'sk_live_2'" }),
        result(3, { outcome: "unclear", reason: "spawn /home/me/secret ENOENT" }),
      ],
      { reviewer: { reviewer: "claude", bugs: [{ finding: { text: "sk_live_3" } }] } as unknown as DrillReport["reviewer"] },
    );
    expect(u.results.map((r) => r.by)).toEqual([["src/a.ts: TS2345", "app/b.py: name-defined", "app/c.py"], [], []]);
    expect(u.results.slice(1).map((r) => r.reason)).toEqual(["The tests did not run", "The run failed"]);
    expect(JSON.stringify(u)).not.toMatch(/sk_live|secret/i);
  });

  test("keeps the drill's own words for why a result is unclear, and only for those", () => {
    const why = "The tests that failed then failed without the bug too";
    const u = send([result(1, { outcome: "unclear", reason: why }), result(2, { reason: "Nothing failed when the fix was undone, but no test proves it was a bug yet" }), result(3, { outcome: "unclear", reason: "The tests took longer than 10 minutes" })]);
    expect(u.results.map((r) => r.reason)).toEqual([why, undefined, "The tests took longer than 10 minutes"]);
  });

  test("is cut to size, with the number of tests kept", () => {
    const u = send([result(1, { outcome: "tests", by: Array.from({ length: 40 }, (_, i) => `tests/t.py::test_${i}${"x".repeat(900)}`), fix: { sha: sha(1), date: "2026-05-01", title: "T".repeat(900), sources: Array.from({ length: 40 }, (_, i) => `${i}.py`) } })]);
    expect(uploadSchema.parse(u)).toEqual(u);
    expect(u.results[0]).toMatchObject({ noticed: 40 });
    expect(u.results[0].by).toHaveLength(5);
  });
});

test("a cut never leaves half an emoji, which the database refuses", () => {
  const u = send([result(1, { outcome: "tests", by: [`${"x".repeat(299)}🎉`], fix: { sha: sha(1), date: "2026-05-01", title: `${"x".repeat(299)}🎉`, sources: ["a.py"] } })]);
  expect(JSON.stringify(u)).not.toMatch(/\\ud[89ab]/i);
});

test("close uploads what became of each gap, without the reason a test failed", () => {
  const u = closeUpload("acme/shop", [
    { sha: sha(1), status: "closed", test: "tests/test_fix.py" },
    { sha: sha(2), status: "skipped", reason: "Only new wording" },
    { sha: sha(3), status: "open", reason: "assert 'sk_live' == 1" },
    { sha: sha(4), status: "caught", reason: "Already caught by test_x" },
  ]);
  expect(uploadSchema.parse(u)).toEqual(u);
  expect(u.results).toEqual([{ sha: sha(1), status: "closed", test: "tests/test_fix.py" }, { sha: sha(2), status: "skipped", reason: "Only new wording" }, { sha: sha(3), status: "open" }, { sha: sha(4), status: "caught" }]);
});

describe("the server refuses", () => {
  const good = send([result(1, {})]);
  test.each([
    ["an unknown kind", { ...good, kind: "other" }],
    ["a short commit id", { ...good, head: "abc1234" }],
    ["more results than a drill can have", { ...good, results: Array.from({ length: 201 }, () => good.results[0]) }],
    ["the same fix twice", { ...good, results: [good.results[0], good.results[0]] }],
    ["a drill from the future", { ...good, startedAt: "2999-01-01T00:00:00.000Z" }],
    ["a date that isn't one", { ...good, results: [{ ...good.results[0], date: "yesterday" }] }],
    ["control characters in a title", { ...good, results: [{ ...good.results[0], title: "a\u0000b" }] }],
    ["text that reads backwards", { ...good, results: [{ ...good.results[0], title: "a\u202eb" }] }],
  ])("%s", (_, body) => expect(uploadSchema.safeParse(body).success).toBe(false));
});
