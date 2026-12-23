import { decideAdmission, type AdmissionDecision } from "@/lib/domain/admission";
import { caseKey, namesItsFile } from "@/lib/domain/catch";
import { addedByFix, missingName } from "@/lib/domain/missing";
import type { RunResult } from "@/lib/domain/verdict";
import type { Change, SuiteRun, Workspace } from "@/lib/runner/batch";
import type { Framework } from "@/lib/runner/frameworks";
import type { TestCase } from "@/lib/runner/junit";
import { decoy, harmlessEdit } from "./controls";
import type { RepoReader } from "./repo";
import { undoFix } from "./undo";

export type TodayProof = AdmissionDecision & { undone: RunResult[]; today: RunResult[]; /** The tests in the file that catch the bug. */ catches: string[] };
type Run = RunResult & { cases: TestCase[] };

/**
 * Proves a test on today's code: it must fail every time with one past fix undone, for the right reason,
 * and pass every time with the fix in place. Same rules as proving in history (lib/domain/admission.ts), and three
 * more: the tests that fail are the ones that pass today, an edit that changes no behaviour changes no result,
 * and the failure isn't newer code missing something the fix added.
 */
export async function proveToday(ws: Workspace, o: { repo: RepoReader; head: string; framework: Framework; fix: { sha: string; parent: string; sources: string[]; others: string[] }; test: { path: string; content: string }; runs: number; ignore?: Set<string> }): Promise<TodayProof> {
  const undo = await undoFix(o.repo, o.head, await o.repo.files(o.head), o.fix);
  if (!undo.ok) return { status: "unproven", reason: `This fix can't be undone in today's code: ${undo.reason}.`, undone: [], today: [], catches: [] };
  const run = async (changes: Change[]) => once(ws, [...changes, o.test], o.test.path, o.ignore);
  const times = async (changes: Change[]) => {
    const out: Run[] = [];
    for (let i = 0; i < o.runs; i++) out.push(await run(changes));
    return out;
  };
  const undone = await times(undo.changes);
  const today = undone.every((r) => r.outcome === "failed") ? await times([]) : [];
  const assumed = today.length ? today : undone.map((): RunResult => ({ outcome: "passed", durationMs: 0 }));
  const diff = await o.repo.diff(o.fix.parent, o.fix.sha);
  const d = decideAdmission(undone, assumed, o.runs, { framework: o.framework, testCode: o.test.content, diff, changedFiles: o.fix.sources });
  const catches = [...failing(undone[0].cases)].filter((k) => undone.every((r) => failing(r.cases).has(k)));
  const result = { ...d, reason: d.reason.replace("before the fix", "with the fix undone").replace("on it.", "on today's code."), undone, today, catches };
  if (d.status !== "proven") return result;
  const refuse = (reason: string, feedback: string): TodayProof => ({ ...result, status: "rejected", reason, feedback });

  const gone = undone[0].cases.map((c) => (c.outcome === "failed" ? missingName(o.framework, c.message) : null)).find((n) => n && addedByFix(n, diff, [...o.fix.sources, ...o.fix.others]));
  if (gone) return refuse(`It failed only because newer code uses “${gone}”, which the fix added. That isn't how the bug would come back.`, "Show the bug itself, through code that doesn't need anything the fix added.");
  if (!catches.length || !today.every((r) => catches.every((k) => passing(r.cases).has(k)))) return refuse("The tests that fail with the fix undone aren't the ones that pass today.", "The same test must fail with the fix undone and pass on today's code. Don't skip tests.");
  const [edited, fooled] = await Promise.all([run(await harmlessEdit(o.repo, o.head, undo.changes.map((c) => c.path))), run(await decoy(o.repo, o.head, undo.changes))]);
  if (!catches.every((k) => passing(edited.cases).has(k))) return refuse("It also fails when only a comment is added to the code, so it notices edits, not the bug.", "Don't depend on line numbers or on the text of the code.");
  if (!catches.every((k) => failing(fooled.cases).has(k))) return refuse("It passes when the fixed lines are only there as comments, so it reads the code's text instead of running it.", "Call the code and check what it does.");
  return result;
}

const failing = (cases: TestCase[]) => new Set(cases.filter((c) => c.outcome === "failed").map(caseKey));
export const passing = (cases: TestCase[]) => new Set(cases.filter((c) => c.outcome === "passed").map(caseKey));

/** An error a healthy test of the project gets here too, such as a browser that isn't installed. It says nothing about a new test. */
export const errorKey = (c: TestCase) => `${c.name}\n${(c.message ?? "").split("\n")[0]}`;
export function withoutNoise(r: SuiteRun, ignore?: Set<string>): SuiteRun {
  return r.ok && ignore?.size ? { ...r, cases: r.cases.filter((c) => c.outcome !== "error" || !ignore.has(errorKey(c))) } : r;
}

async function once(ws: Workspace, changes: Change[], path: string, ignore?: Set<string>): Promise<Run> {
  const r = withoutNoise(await ws.suite({ changes, files: [path] }), ignore);
  if (!r.ok) return { outcome: "error", durationMs: r.ms, message: r.reason, cases: [] };
  const { cases } = r;
  const bad = cases.find((c) => c.outcome === "error" || (c.outcome === "failed" && namesItsFile(c))) ?? cases.find((c) => c.outcome === "failed");
  if (bad) return { outcome: namesItsFile(bad) ? "error" : bad.outcome === "error" ? "error" : "failed", durationMs: r.ms, message: bad.message, cases };
  return cases.some((c) => c.outcome === "passed") ? { outcome: "passed", durationMs: r.ms, cases } : { outcome: "error", durationMs: r.ms, message: "Every test was skipped", cases };
}
