import { describe, expect, test } from "vitest";
import { brokenTests, judge, repeated, steadyTests, testRate, wilson, type Evidence, type Judged } from "@/lib/domain/catch";
import type { TestCase } from "@/lib/runner/junit";

const t = (name: string, outcome: TestCase["outcome"] = "passed", file = "tests/test_a.py", message?: string): TestCase => ({ file, name, outcome, ...(message ? { message } : {}) });
const evidence = (o: Partial<Evidence> = {}): Evidence => ({ broken: [], isOwn: (x) => x.name === "own", onlyMissingCode: (x) => x.message === "gone", typeErrors: [], provenInHistory: false, ownPassing: [], ...o });

describe("steady tests", () => {
  test("only tests that pass every time can catch anything", () => {
    expect([...steadyTests([[t("a"), t("b"), t("c", "skipped"), t("d")], [t("a"), t("b", "failed"), t("c", "skipped"), t("d")]])]).toEqual(["tests/test_a.py::a", "tests/test_a.py::d"]);
  });
  test("a parameter that fails under the same name makes the name unsteady", () => {
    expect(steadyTests([[t("a"), t("a", "failed")]]).size).toBe(0);
  });
  test("tests that vanish because their file no longer loads are broken, with the reason", () => {
    const steady = steadyTests([[t("a"), t("b"), t("z", "passed", "tests/test_z.py")]]);
    const run = [t("tests.test_a", "error", "", "collection failure: ImportError: x"), t("z", "passed", "tests/test_z.py")];
    expect(brokenTests(steady, run)).toEqual([expect.objectContaining({ name: "a", loadError: true, message: expect.stringContaining("ImportError") }), expect.objectContaining({ name: "b", loadError: true })]);
  });
  test("one missing test in a file that ran is not a failure", () => {
    expect(brokenTests(steadyTests([[t("a"), t("b")]]), [t("a")])).toEqual([]);
  });
});

describe("what caught it", () => {
  test.each<[string, Partial<Evidence>, Partial<Judged>]>([
    ["another test", { broken: [t("own", "failed"), t("other", "failed")] }, { outcome: "tests", proven: true, provenBy: "own test", by: ["tests/test_a.py::other"] }],
    ["only another test: known because it was caught", { broken: [t("other", "failed")] }, { outcome: "tests", provenBy: "other tests" }],
    ["only its own test", { broken: [t("own", "failed")] }, { outcome: "own-test", proven: true }],
    ["types before its own test", { broken: [t("own", "failed")], typeErrors: ["a.ts: TS1"] }, { outcome: "types", proven: true }],
    ["types alone prove nothing", { typeErrors: ["a.ts: TS1"] }, { outcome: "types", proven: false }],
    ["nothing, but history proves it", { provenInHistory: true }, { outcome: "through", proven: true }],
    ["nothing at all", {}, { outcome: "lead", proven: false }],
    ["only code that newer code needs is gone", { broken: [t("other", "failed", undefined, "gone")] }, { outcome: "unclear", proven: false }],
    ["the run can't be trusted", { unclear: "timed out", broken: [t("other", "failed")] }, { outcome: "unclear", proven: false }],
  ])("%s", (_n, e, expected) => {
    expect(judge(evidence(e))).toMatchObject(expected);
  });
});

describe("the rate", () => {
  const r = (outcome: Judged["outcome"], provenBy?: Judged["provenBy"]): Judged => ({ outcome, proven: Boolean(provenBy), ...(provenBy ? { provenBy } : {}), by: [], reason: "" });
  test("never scores a bug that is only known because another test caught it, nor leads", () => {
    expect(testRate([r("tests", "own test"), r("own-test", "own test"), r("tests", "other tests"), r("lead"), r("unclear", "own test")])).toEqual({ caught: 1, total: 2 });
  });
  test("has a range only from ten bugs up", () => {
    const ten = Array.from({ length: 10 }, (_, i) => r(i < 9 ? "tests" : "through", "own test"));
    expect(testRate(ten.slice(1)).range).toBeUndefined();
    expect(testRate(ten)).toMatchObject({ caught: 9, total: 10 });
    expect(testRate(ten).range![0]).toBeCloseTo(0.596, 2);
  });
  test("a perfect score still leaves room for misses", () => {
    expect(wilson(20, 20)[0]).toBeCloseTo(0.839, 2);
  });
});

describe("absent is not failing", () => {
  test("a whole file missing without an error of its own proves nothing: the run may have stopped early", () => {
    const steady = steadyTests([[t("a"), t("z", "passed", "tests/test_z.py")]]);
    expect(brokenTests(steady, [t("tests.test_new", "error", "", "collection failure: ImportError: x")])).toEqual([]);
  });
  test("a failure is cleared only when every case of that name passes the second time", () => {
    expect(repeated([t("a", "failed"), t("b", "failed")], [t("a"), t("a", "failed"), t("b")])).toEqual([t("a", "failed")]);
  });
  test("when its own test still passes, the bug did not come back", () => {
    expect(judge(evidence({ provenInHistory: true, ownPassing: ["own"] }))).toMatchObject({ outcome: "unclear", proven: false });
    expect(judge(evidence({ provenInHistory: true }))).toMatchObject({ outcome: "through", proven: true });
  });
});

describe("files that no longer load, in each framework's own words", () => {
  const steady = steadyTests([[t("adds", "passed", "a.test.ts"), t("b", "passed", "b.test.ts")]]);
  test.each([
    ["Vitest", t("a.test.ts", "failed", "a.test.ts", "boom")],
    ["Jest", t("", "error", "a.test.ts", "boom")],
  ])("%s", (_n, entry) => {
    const expected = [expect.objectContaining({ name: "adds", loadError: true, message: "boom" })];
    expect(brokenTests(steady, [entry, t("b", "passed", "b.test.ts")])).toEqual(expected);
    // Only a.test.ts was selected here; b.test.ts was never asked to run.
    expect(brokenTests(steady, [entry])).toEqual(expected);
  });
});
