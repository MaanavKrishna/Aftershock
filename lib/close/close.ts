import { brokenTests, caseKey, repeated, steadyTests } from "@/lib/domain/catch";
import { mentionsNew } from "@/lib/domain/missing";
import { harmlessEdit } from "@/lib/drill/controls";
import { errorKey, passing, proveToday, withoutNoise } from "@/lib/drill/prove";
import type { RepoReader } from "@/lib/drill/repo";
import { fence } from "@/lib/model/fence";
import { CLOSE_DRAFT_SYSTEM, CLOSE_PLAN_SYSTEM } from "@/lib/model/prompts";
import { CLOSE_DRAFT_SCHEMA, CLOSE_PLAN_SCHEMA } from "@/lib/model/schemas";
import { checkTestCode, InvalidModelOutput, parseModelJson } from "@/lib/model/validate";
import type { Ask } from "@/lib/reviewers/reviewers";
import type { Change, SuiteRun, Workspace } from "@/lib/runner/batch";
import type { Framework } from "@/lib/runner/frameworks";
import type { Brief } from "./brief";
import { readsSource } from "./readsSource";

export type Plan = { worth: boolean; reason: string; symptom: string; how: string };
export type Try = { role: "routine" | "hard"; code: string; result: string };
export type Closed =
  | { status: "skipped"; reason: string }
  | { status: "caught"; reason: string }
  | { status: "closed"; path: string; code: string; symptom: string; reason: string; tries: Try[] }
  | { status: "open"; symptom: string; reason: string; tries: Try[] };

/** The project's own test run on today's code: what passes, and which files it includes. */
export type Baseline = { steady: Set<string>; files: Set<string> };

/** The routine model drafts and repairs from the real output; the harder one takes over when that doesn't work. */
const ROLES = ["routine", "routine", "routine", "hard", "hard"] as const;
const PROMPT_LIMIT = 400_000;

const theFix = (b: Brief) => [
  fence("the fix", `${b.fix.title}\n\n${b.fix.message}`.slice(0, 6_000)),
  fence("diff from the code without the fix to today's code", b.diff),
];

const planPrompt = (b: Brief) => [...theFix(b), ...b.sources.map((s) => fence(`file ${s.path} today`, s.content))].join("\n\n");

/** A skip that says nothing about the fix itself. */
export const TOO_LARGE = "The fix and its files are too large to send to a model.";

/** Decides whether undoing this fix is a bug someone would notice and want a test for. Reads only; runs nothing. */
export async function planTest(b: Brief, ask: Ask): Promise<Plan> {
  if (planPrompt(b).length > PROMPT_LIMIT) return { worth: false, reason: TOO_LARGE, symptom: "", how: "" };
  const p = parseModelJson(await ask([{ role: "system", content: CLOSE_PLAN_SYSTEM }, { role: "user", content: planPrompt(b) }], { role: "hard", schema: CLOSE_PLAN_SCHEMA })) as Partial<Plan>;
  if (typeof p?.worth !== "boolean" || typeof p.reason !== "string") throw new InvalidModelOutput("The model did not say whether a test is worth it");
  return { worth: p.worth, reason: p.reason.slice(0, 600), symptom: String(p.symptom ?? "").slice(0, 600), how: String(p.how ?? "").slice(0, 2_000) };
}

export function draftPrompt(b: Brief, plan: Plan, last?: Try): string {
  return [
    `Framework: ${b.framework}. The file will be saved as ${b.path}, so write imports relative to that place.`,
    ...(b.built ? ["The project was built once, before the fix was undone, and is not built again. Import the source files: a command in bin/ or anything in dist/ runs the old build and shows no difference."] : []),
    fence("what goes wrong without the fix, and how to show it", `${plan.symptom}\n\n${plan.how}`),
    ...theFix(b),
    ...b.sources.map((s) => fence(`file ${s.path} today`, s.content)),
    ...b.examples.map((e) => fence(`existing test ${e.path}, for style and helpers`, e.content)),
    ...(last ? [fence("your previous test", last.code), fence("what happened when it ran", last.result)] : []),
  ].join("\n\n");
}

/** Characters one gap can take: usually a plan and one draft, at most every try, each with the last test and its output. */
export function promptSize(b: Brief): { usual: number; most: number } {
  const plan = planPrompt(b).length + CLOSE_PLAN_SYSTEM.length;
  const draft = draftPrompt(b, { worth: true, reason: "", symptom: "", how: "" }).length + CLOSE_DRAFT_SYSTEM.length + 1_000;
  return { usual: plan + draft, most: plan + draft * ROLES.length + (ROLES.length - 1) * 20_000 };
}

export type CloseOptions = {
  ws: Workspace; repo: RepoReader; head: string; fix: { sha: string; parent: string; sources: string[]; others: string[] }; undone: Change[]; runs: number; ask: Ask;
  baseline: Baseline;
  /** Skip asking whether today's tests already notice, when a drill of this same commit has just said they don't. */
  knownGap?: boolean;
};

/** A reported file as the repository names it. Runners name it from the folder they start in, or from a root of their own. */
function inRepository(file: string, files: Set<string>, workdir: string): string {
  const full = workdir ? `${workdir}/${file}` : file;
  if (files.has(full) || files.has(file)) return files.has(full) ? full : file;
  const ending = [...files].filter((f) => f.endsWith(`/${file}`) && (!workdir || f.startsWith(`${workdir}/`)));
  return ending.length === 1 ? ending[0] : full;
}

/** Which of the project's own tests pass, twice. Null when the suite can't run here. */
export async function readBaseline(ws: Workspace, workdir = "", files: Set<string> = new Set()): Promise<Baseline | { error: string }> {
  const [a, b] = await Promise.all([ws.suite(), ws.suite()]);
  if (!a.ok) return { error: a.reason };
  if (!b.ok) return { error: b.reason };
  return { steady: steadyTests([a.cases, b.cases]), files: new Set([...new Set(a.cases.map((c) => c.file))].map((f) => inRepository(f, files, workdir))) };
}

/** Errors that a healthy test of the project gets here too. */
export async function readNoise(ws: Workspace, example?: string): Promise<Set<string>> {
  const r = example ? await ws.suite({ files: [example] }) : null;
  return new Set(r?.ok && r.cases.some((c) => c.outcome === "passed") ? r.cases.filter((c) => c.outcome === "error").map(errorKey) : []);
}

type Written = { framework: Framework; path: string; code: string; diff: string; sources: string[] };
type Checked = Pick<CloseOptions, "ws" | "repo" | "head" | "fix" | "undone" | "runs" | "baseline">;

/**
 * Whether a test closes a gap. Only running it decides: it must fail with the fix undone and pass today (`proveToday`),
 * and do so inside the project's own test run. Otherwise `why` says what happened, for whoever writes the next try.
 */
export async function checkTest(t: Written, o: Checked, ignore: Set<string>): Promise<{ proven: true; reason: string } | { proven: false; why: string }> {
  const added = mentionsNew(t.code, t.diff, t.sources);
  if (added) return { proven: false, why: `Not run: the test uses “${added}”, which the fix added. That only shows the code is new. Show the bug through code that existed before the fix.` };
  if (readsSource(t.code, t.sources)) return { proven: false, why: "Not run: the test reads the source file's text. Call the code and check what it does instead." };
  const test: Change = { path: t.path, content: t.code };
  const [bug, today] = (await Promise.all([o.ws.suite({ changes: [...o.undone, test], files: [t.path] }), o.ws.suite({ changes: [test], files: [t.path] })])).map((r) => withoutNoise(r, ignore));
  const result = `Without the fix (must FAIL):\n${told(bug)}\n\nOn today's code (must PASS):\n${told(today)}`;
  if (!failed(bug) || !passed(today)) return { proven: false, why: `${failed(bug) ? "It didn't pass on today's code." : "It didn't fail without the fix."}\n${result}` };
  const proof = await proveToday(o.ws, { repo: o.repo, head: o.head, framework: t.framework, fix: o.fix, test: { path: t.path, content: t.code }, runs: o.runs, ignore });
  if (proof.status !== "proven") return { proven: false, why: `${proof.reason}\n${proof.feedback ?? ""}\n\n${result}` };
  const problem = await inProjectsRun(o, test, proof.catches);
  return problem ? { proven: false, why: problem } : { proven: true, reason: proof.reason };
}

/** Has models write a test for one gap, until one is proven or the tries run out. */
export async function closeGap(b: Brief, plan: Plan, o: CloseOptions): Promise<Closed> {
  if (!plan.worth) return { status: "skipped", reason: plan.reason };
  const noticed = o.knownGap ? null : await alreadyCaught(o);
  if (noticed) return { status: "caught", reason: `Already caught by ${noticed}` };
  const tries: Try[] = [];
  const ignore = await readNoise(o.ws, b.examples[0]?.path);
  for (const role of ROLES) {
    let code = "";
    try {
      const reply = parseModelJson(await o.ask([{ role: "system", content: CLOSE_DRAFT_SYSTEM }, { role: "user", content: draftPrompt(b, plan, tries.at(-1)) }], { role, schema: CLOSE_DRAFT_SCHEMA })) as { code?: unknown };
      code = typeof reply?.code === "string" ? reply.code : "";
      checkTestCode(code, b.framework);
    } catch (err) {
      if (!(err instanceof InvalidModelOutput)) throw err;
      tries.push({ role, code, result: err.message });
      continue;
    }
    const r = await checkTest({ framework: b.framework, path: b.path, code, diff: b.diff, sources: b.sources.map((s) => s.path) }, o, ignore);
    tries.push({ role, code, result: r.proven ? r.reason : r.why });
    if (r.proven) return { status: "closed", path: b.path, code, symptom: plan.symptom, reason: r.reason, tries };
  }
  return { status: "open", symptom: plan.symptom, reason: tries.at(-1)!.result.split("\n").find((l) => l.trim())!.slice(0, 300), tries };
}

/** A test of the project that already notices the bug, if one does: it fails twice with the bug, and not after a harmless edit. */
export async function alreadyCaught(o: Checked): Promise<string | null> {
  const first = await o.ws.suite({ changes: o.undone });
  if (!first.ok) return null;
  const broken = brokenTests(o.baseline.steady, first.cases);
  if (!broken.length) return null;
  const [again, sound] = await Promise.all([o.ws.suite({ changes: o.undone }), o.ws.suite({ changes: await harmlessEdit(o.repo, o.head, o.undone.map((c) => c.path)) })]);
  if (!again.ok || !sound.ok) return null;
  const healthy = steadyTests([sound.cases]);
  const sure = repeated(broken, again.cases).filter((t) => healthy.has(caseKey(t)));
  return sure.length ? `${sure[0].name}${sure.length > 1 ? ` and ${sure.length - 1} more` : ""}` : null;
}

/** The project must pick the new test up by itself, it must notice the bug there too, and no other test may suffer. */
async function inProjectsRun(o: Checked, test: Change, catches: string[]): Promise<string | null> {
  const [bug, today] = await Promise.all([o.ws.suite({ changes: [...o.undone, test] }), o.ws.suite({ changes: [test] })]);
  if (!bug.ok || !today.ok) return `The project's whole test run stopped working with this file in it: ${[bug, today].map((r) => (r.ok ? "" : r.reason)).find(Boolean)}`;
  const seen = new Set(today.cases.map(caseKey));
  if (!catches.some((k) => seen.has(k))) return "The project's own test run doesn't pick this file up, so it would never run.";
  const failing = new Set(bug.cases.filter((c) => c.outcome === "failed").map(caseKey));
  if (!catches.some((k) => failing.has(k) && passing(today.cases).has(k))) return "It works alone, but not as part of the project's whole test run. Don't depend on what other tests leave behind.";
  const hurt = brokenTests(o.baseline.steady, today.cases);
  if (!hurt.length) return null;
  const again = await o.ws.suite({ changes: [test] });
  const still = again.ok ? repeated(hurt, again.cases) : hurt;
  return still.length ? `With this file in the project, another test fails: ${still[0].name}. Clean up everything the test changes.` : null;
}

const failed = (r: SuiteRun) => r.ok && r.cases.some((c) => c.outcome === "failed");
const passed = (r: SuiteRun) => r.ok && r.cases.some((c) => c.outcome === "passed") && r.cases.every((c) => c.outcome === "passed" || c.outcome === "skipped");

/** The test's own output, for the next try. */
function told(r: SuiteRun): string {
  const cases = r.ok ? r.cases.map((c) => `${c.outcome}: ${c.name}${c.message ? `\n${c.message.slice(0, 1_200)}` : ""}`).join("\n").slice(0, 4_000) : `did not run: ${r.reason}`;
  return failed(r) || !passed(r) ? `${cases}\n--- end of the log ---\n${r.log.trim().slice(-2_500)}` : cases;
}
