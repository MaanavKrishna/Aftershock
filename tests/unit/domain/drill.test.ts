import { describe, expect, test } from "vitest";
import { arrange, closeCommand, groupOf, headlineOf, summaryOf, type DrillItem } from "@/lib/domain/drill";

const started = new Date("2026-12-02T10:00:00Z");
const item = (more: Partial<DrillItem> = {}): DrillItem => ({ outcome: "lead", state: "open", stateAt: null, fixedOn: "2026-01-01", ...more });

describe("where a bug's tremor ends", () => {
  test.each([
    ["through", "gap"], ["lead", "gap"], ["own-test", "own-test"], ["types", "types"], ["tests", "tests"], ["unclear", "unclear"],
  ] as const)("%s → %s", (outcome, group) => expect(groupOf(item({ outcome }), started)).toBe(group));

  test("a dismissed gap is out of the way, and a closed one is held by its new test", () => {
    expect(groupOf(item({ state: "dismissed" }), started)).toBe("dismissed");
    expect(groupOf(item({ state: "closed", stateAt: new Date("2026-12-03T00:00:00Z") }), started)).toBe("closed");
  });

  test("a closed gap that a later drill still finds is a gap again", () => {
    expect(groupOf(item({ state: "closed", stateAt: new Date("2026-12-01T00:00:00Z") }), started)).toBe("gap");
  });

  test("its state doesn't matter once something notices", () => {
    expect(groupOf(item({ outcome: "tests", state: "dismissed" }), started)).toBe("tests");
  });
});

test("gaps come first, proven ones before leads, newest first, and what can't be judged comes last", () => {
  const list = [item({ outcome: "unclear" }), item({ outcome: "tests" }), item({ fixedOn: "2025-01-01" }), item({ fixedOn: "2026-05-05" }), item({ state: "dismissed" }), item({ outcome: "own-test" }), item({ outcome: "through", fixedOn: "2020-01-01" })];
  expect(arrange(list, started).map((x) => [x.group, x.outcome, x.fixedOn.slice(0, 4), x.number])).toEqual([
    ["gap", "through", "2020", 1], ["gap", "lead", "2026", 2], ["gap", "lead", "2025", 3], ["own-test", "own-test", "2026", null], ["tests", "tests", "2026", null], ["dismissed", "lead", "2026", null], ["unclear", "unclear", "2026", null],
  ]);
});

describe("the words", () => {
  const of = (...l: Partial<DrillItem>[]) => arrange(l.map(item), started);
  test("the headline counts gaps and never promises anything", () => {
    expect(headlineOf(of({}, { outcome: "through" }))).toBe("2 past fixes were undone and nothing noticed.");
    expect(headlineOf(of({}))).toBe("1 past fix was undone and nothing noticed.");
    expect(headlineOf(of({ outcome: "tests" }))).toBe("Something noticed every old bug this drill could judge.");
    expect(headlineOf(of({ state: "dismissed" }, { outcome: "tests" }))).toBe("No open gaps in this drill.");
    expect(headlineOf(of({ outcome: "unclear" }))).toBe("This drill couldn’t judge any of the old bugs it tried.");
    expect(headlineOf([])).toBe("This drill had no results.");
  });
  test("the summary accounts for bugs closed since and dismissed ones", () => {
    const later = new Date(started.getTime() + 1000);
    expect(summaryOf(of({ state: "closed", stateAt: later }, { state: "closed", stateAt: later }, { state: "dismissed" }))).toBe("2 have been closed since and 1 was dismissed.");
  });
  test("the summary says what noticed the rest, without a score", () => {
    const s = summaryOf(of({ outcome: "through" }, {}, { outcome: "own-test" }, { outcome: "own-test" }, { outcome: "tests" }, { outcome: "types" }, { outcome: "unclear" }));
    expect(s).toBe("1 is a proven bug and 1 is a lead that may never have been a bug. 2 were noticed only by the test written for them, 1 by other tests and 1 by the type checker. 1 couldn’t be judged.");
    expect(s).not.toMatch(/%|score|safe/i);
    expect(summaryOf(of({ outcome: "own-test" }))).toBe("1 was noticed only by the test written for it.");
  });
});

test("the command to close a gap is ready to paste, whatever the folder is called", () => {
  const fix = "abcdef0123456789abcdef0123456789abcdef01";
  expect(closeCommand(fix, "")).toBe("aftershock close --fix abcdef0123");
  expect(closeCommand(fix, "packages/api")).toBe("aftershock close --fix abcdef0123 --dir packages/api");
  expect(closeCommand(fix, "a b; rm -rf ~ '")).toBe(`aftershock close --fix abcdef0123 --dir 'a b; rm -rf ~ '\\'''`);
});
