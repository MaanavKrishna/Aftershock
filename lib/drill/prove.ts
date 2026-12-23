import { decideAdmission, type AdmissionDecision } from "@/lib/domain/admission";
import type { RunResult } from "@/lib/domain/verdict";
import type { Change, SuiteRun, Workspace } from "@/lib/runner/batch";
import type { Framework } from "@/lib/runner/frameworks";
import type { TestCase } from "@/lib/runner/junit";
import type { RepoReader } from "./repo";
import { undoFix } from "./undo";

export type TodayProof = AdmissionDecision & { undone: RunResult[]; today: RunResult[] };

/**
 * Proves a test on today's code: it must fail every time with one past fix undone, for the right reason,
 * and pass every time with the fix in place. Same rules as proving in history (lib/domain/admission.ts).
 */
export async function proveToday(ws: Workspace, o: { repo: RepoReader; head: string; framework: Framework; fix: { sha: string; parent: string; sources: string[]; others: string[] }; test: { path: string; content: string }; runs: number; ignore?: Set<string> }): Promise<TodayProof> {
  const undo = await undoFix(o.repo, o.head, await o.repo.files(o.head), o.fix);
  if (!undo.ok) return { status: "unproven", reason: `This fix can't be undone in today's code: ${undo.reason}.`, undone: [], today: [] };
  const times = async (changes: Change[]) => {
    const out: RunResult[] = [];
    for (let i = 0; i < o.runs; i++) out.push(await once(ws, [...changes, o.test], o.test.path, o.ignore));
    return out;
  };
  const undone = await times(undo.changes);
  const today = undone.every((r) => r.outcome === "failed") ? await times([]) : [];
  const assumed = today.length ? today : undone.map((): RunResult => ({ outcome: "passed", durationMs: 0 }));
  const d = decideAdmission(undone, assumed, o.runs, { framework: o.framework, testCode: o.test.content, diff: await o.repo.diff(o.fix.parent, o.fix.sha), changedFiles: o.fix.sources });
  return { ...d, reason: d.reason.replace("before the fix", "with the fix undone").replace("on it.", "on today's code."), undone, today };
}

/** An error a healthy test of the project gets here too, such as a browser that isn't installed. It says nothing about a new test. */
export const errorKey = (c: TestCase) => `${c.name}\n${(c.message ?? "").split("\n")[0]}`;
export function withoutNoise(r: SuiteRun, ignore?: Set<string>): SuiteRun {
  return r.ok && ignore?.size ? { ...r, cases: r.cases.filter((c) => c.outcome !== "error" || !ignore.has(errorKey(c))) } : r;
}

async function once(ws: Workspace, changes: Change[], path: string, ignore?: Set<string>): Promise<RunResult> {
  const r = withoutNoise(await ws.suite({ changes, files: [path] }), ignore);
  if (!r.ok) return { outcome: "error", durationMs: r.ms, message: r.reason };
  const bad = r.cases.find((c) => c.outcome === "error" || (c.outcome === "failed" && c.name === c.file)) ?? r.cases.find((c) => c.outcome === "failed");
  if (bad) return { outcome: bad.name === bad.file ? "error" : bad.outcome === "error" ? "error" : "failed", durationMs: r.ms, message: bad.message };
  return r.cases.some((c) => c.outcome === "passed") ? { outcome: "passed", durationMs: r.ms } : { outcome: "error", durationMs: r.ms, message: "Every test was skipped" };
}
