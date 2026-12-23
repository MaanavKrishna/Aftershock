import type { RunResult } from "./verdict";
import { absentCode, addedByFix, changedArguments, missingName, testUses, type TestContext } from "./missing";

export type AdmissionDecision = {
  status: "proven" | "rejected" | "unproven";
  reason: string;
  feedback?: string;
};

const count = (runs: RunResult[], outcome: RunResult["outcome"]) => runs.filter((r) => r.outcome === outcome).length;

/** What the fix changed and what the incident says, so a failure can be told apart from code that wasn't written yet. */
export type ProofContext = TestContext & { diff: string; changedFiles: string[]; incident?: string };

/**
 * A test that fails before the fix only because it uses something the fix added proves nothing about the
 * bug: any test of new code would do the same. Returns that name, or null when the failure is real.
 * An incident that itself reports the missing name is a real failure.
 */
export function failsOnNewCode(before: RunResult[], ctx: ProofContext): string | null {
  for (const r of before) {
    if (r.outcome === "passed") continue;
    const call = changedArguments(r.message, ctx.testCode, ctx.diff, ctx.changedFiles);
    if (call) return call;
    const name = missingName(ctx.framework, r.message);
    if (!name || !testUses(ctx.testCode, name)) continue;
    if (missingName(ctx.framework, ctx.incident) === name) continue;
    if (addedByFix(name, ctx.diff, ctx.changedFiles)) return name;
  }
  return null;
}

/**
 * The admission rule: the draft must fail on every run before the fix and pass on every run on the fix.
 * Environment errors never count as a reproduction, and neither does code the fix had not added yet.
 */
export function decideAdmission(before: RunResult[], fix: RunResult[], runsRequired = 3, ctx?: ProofContext): AdmissionDecision {
  if (before.length < runsRequired || fix.length < runsRequired) {
    return { status: "unproven", reason: `Needed ${runsRequired} runs on each commit; got ${before.length} before and ${fix.length} on the fix.` };
  }
  const added = ctx ? failsOnNewCode(before, ctx) : null;
  if (added) {
    return {
      status: "rejected",
      reason: `The draft failed before the fix only because it uses “${added}”, which the fix added. That shows the code is new, not that the incident happened.`,
      feedback: `The previous draft used “${added}”, which does not exist before the fix, so it failed for the wrong reason. Reproduce the incident through code that already existed on the commit before the fix.`,
    };
  }
  if (ctx && before.some((r) => r.outcome === "error" && absentCode(r, ctx)) && !count(before, "passed")) {
    return {
      status: "unproven",
      reason: `The draft could not load before the fix: ${before.find((r) => r.outcome === "error")!.message}`,
      feedback: "The previous draft could not even load on the commit before the fix. Import only modules and names that already existed there.",
    };
  }
  if (count(before, "error") || count(fix, "error")) {
    const failing = before.concat(fix).find((r) => r.outcome === "error");
    return {
      status: "unproven",
      reason: `The environment failed, so nothing was proven${failing?.message ? `: ${failing.message}` : "."}`,
    };
  }
  if (count(before, "passed") === before.length) {
    return {
      status: "rejected",
      reason: "The draft passed before the fix, so it does not reproduce the incident.",
      feedback: "The previous draft passed before the fix. It must exercise the exact failure described in the incident so it fails on the parent commit.",
    };
  }
  if (count(before, "failed") !== before.length) {
    return {
      status: "unproven",
      reason: `Flaky before the fix: failed ${count(before, "failed")} of ${before.length} runs.`,
      feedback: "The previous draft failed only some of the time before the fix. Remove timing or ordering dependence.",
    };
  }
  if (count(fix, "passed") !== fix.length) {
    return {
      status: "unproven",
      reason: `Did not pass on the fix: passed ${count(fix, "passed")} of ${fix.length} runs.`,
      feedback: "The previous draft also failed on the fix commit. It must pass once the fix is applied; assert only the behaviour the fix guarantees.",
    };
  }
  return { status: "proven", reason: `Failed ${before.length}/${before.length} before the fix and passed ${fix.length}/${fix.length} on it.` };
}
