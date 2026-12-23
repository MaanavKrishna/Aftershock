import type { TestCase } from "@/lib/runner/junit";

/**
 * What stopped a past bug when it was brought back.
 * - tests: a test that did not come with the fix failed
 * - types: the type checker reported a new error
 * - own-test: only the tests written for this very bug failed
 * - through: nothing failed, although the bug is proven
 * - lead: nothing failed and nothing proves it was a bug yet
 * - unclear: the run doesn't say, with the reason
 */
export type Outcome = "tests" | "types" | "own-test" | "through" | "lead" | "unclear";

export const caseKey = (t: { file: string; name: string }) => `${t.file}::${t.name}`;

/** Tests that passed in every baseline run. Only these can catch anything. */
export function steadyTests(runs: TestCase[][]): Set<string> {
  const passed = runs.map((r) => {
    const bad = new Set(r.filter((t) => t.outcome !== "passed").map(caseKey));
    return new Set(r.map(caseKey).filter((k) => !bad.has(k)));
  });
  return new Set([...(passed[0] ?? [])].filter((k) => passed.every((p) => p.has(k))));
}

/** Of these failures, the ones a second run doesn't clear: a test that now passes in every case was only noise. */
export function repeated(broken: Broken[], again: TestCase[]): Broken[] {
  const cleared = steadyTests([again]);
  return broken.filter((t) => !cleared.has(caseKey(t)));
}

/** A result for a whole file. Vitest names it from its own project's folder, which may be below ours. */
export const namesItsFile = (t: { file: string; name: string }) => t.file === t.name || t.file.endsWith(`/${t.name}`);

export type Broken = TestCase & { loadError?: boolean };

/**
 * Steady tests that fail in a run, including those whose file the report says no longer loads.
 * A test that is simply absent proves nothing: it may not have been selected, or the run may have stopped early.
 */
export function brokenTests(steady: Set<string>, run: TestCase[]): Broken[] {
  const seen = new Set(run.map(caseKey));
  const failed: Broken[] = run.filter((t) => (t.outcome === "failed" || t.outcome === "error") && steady.has(caseKey(t)));
  // pytest and Jest report a file that doesn't load as an error; Vitest as a failed test named after the file.
  const loadFailure = (t: TestCase) => t.outcome === "error" || (t.outcome === "failed" && namesItsFile(t));
  const filesSeen = new Set(run.filter((t) => !loadFailure(t)).map((t) => t.file));
  const missing = [...steady].filter((k) => !seen.has(k)).map((k) => ({ file: k.split("::")[0], name: k.slice(k.indexOf("::") + 2) }));
  const why = (file: string) => {
    const stem = file.replace(/\.\w+$/, "").replaceAll("/", ".");
    return run.find((t) => loadFailure(t) && !steady.has(caseKey(t)) && (t.file === file || t.name === stem || t.name.endsWith(stem)));
  };
  return [
    ...failed,
    ...missing.flatMap((m) => {
      const load = why(m.file);
      return filesSeen.has(m.file) || !load ? [] : [{ ...m, outcome: "error" as const, loadError: true, message: load.message }];
    }),
  ];
}

export type Evidence = {
  /** Steady tests that failed with the fix undone, in every run of it. */
  broken: Broken[];
  isOwn(t: { file: string; name: string }): boolean;
  /** True when a failure only says that code the fix added is gone, which a returning bug would not do. */
  onlyMissingCode(t: Broken): boolean;
  typeErrors: string[];
  /** The fix's own test failed before the fix and passed on it, at that point in history. */
  provenInHistory: boolean;
  /** Tests that came with the fix, are steady today, and still passed with the fix undone. */
  ownPassing: string[];
  /** Set when the run can't be trusted. */
  unclear?: string;
};
export type Judged = { outcome: Outcome; proven: boolean; provenBy?: "own test" | "other tests"; by: string[]; reason: string };

export function judge(e: Evidence): Judged {
  const none = (outcome: Outcome, reason: string): Judged => ({ outcome, proven: e.provenInHistory, ...(e.provenInHistory ? { provenBy: "own test" as const } : {}), by: [], reason });
  if (e.unclear) return none("unclear", e.unclear);
  const real = e.broken.filter((t) => !e.onlyMissingCode(t));
  const others = real.filter((t) => !e.isOwn(t));
  const own = real.filter((t) => e.isOwn(t));
  const provenBy = own.length || e.provenInHistory ? ("own test" as const) : others.length ? ("other tests" as const) : undefined;
  const base = { proven: Boolean(provenBy), ...(provenBy ? { provenBy } : {}) };
  if (others.length) return { ...base, outcome: "tests", by: others.map(caseKey), reason: `${others.length} test${others.length === 1 ? "" : "s"} written for something else failed` };
  // The bug's own test is still there and still passes, so whatever was undone is not what it tests.
  if (!own.length && e.ownPassing.length) return { ...none("unclear", "Its own test still passes with the fix undone, so undoing it didn't bring the bug back"), proven: false, provenBy: undefined };
  if (e.typeErrors.length) return { ...base, outcome: "types", by: e.typeErrors, reason: "The type checker reported it" };
  if (own.length) return { ...base, outcome: "own-test", by: own.map(caseKey), reason: "Only the test written for this bug failed" };
  if (e.broken.length) return { ...base, outcome: "unclear", by: [], reason: "Undoing the fix also removes code that newer code uses, so this isn't how the bug would come back" };
  if (e.provenInHistory) return { ...base, outcome: "through", by: [], reason: "The bug is proven, and nothing failed when it came back" };
  return { ...base, outcome: "lead", by: [], reason: "Nothing failed when the fix was undone, but no test proves it was a bug yet" };
}

/** Wilson 95% interval, as fractions. */
export function wilson(hits: number, total: number): [number, number] {
  if (!total) return [0, 1];
  const z = 1.96;
  const p = hits / total;
  const d = 1 + (z * z) / total;
  const mid = (p + (z * z) / (2 * total)) / d;
  const half = (z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total))) / d;
  return [Math.max(0, mid - half), Math.min(1, mid + half)];
}

export const MIN_FOR_RATE = 10;
export type Rate = { caught: number; total: number; range?: [number, number] };

/**
 * How many proven bugs today's checks catch without the test written for them.
 * Only bugs proven by their own test count: one that is known *because* another test caught it would
 * always score as caught. Those, leads and unclear results are listed but never scored.
 */
export function testRate(results: Judged[]): Rate {
  const scored = results.filter((r) => r.proven && r.provenBy === "own test" && ["tests", "types", "own-test", "through"].includes(r.outcome));
  const caught = scored.filter((r) => r.outcome === "tests" || r.outcome === "types").length;
  return { caught, total: scored.length, ...(scored.length >= MIN_FOR_RATE ? { range: wilson(caught, scored.length) } : {}) };
}
