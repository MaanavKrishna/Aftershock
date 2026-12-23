import path from "node:path";
import { errorKey, proveToday, withoutNoise } from "@/lib/drill/prove";
import type { RepoReader } from "@/lib/drill/repo";
import { fence } from "@/lib/model/fence";
import { CLOSE_DRAFT_SYSTEM, CLOSE_PLAN_SYSTEM } from "@/lib/model/prompts";
import { CLOSE_DRAFT_SCHEMA, CLOSE_PLAN_SCHEMA } from "@/lib/model/schemas";
import { checkTestCode, InvalidModelOutput, parseModelJson } from "@/lib/model/validate";
import type { Ask } from "@/lib/reviewers/reviewers";
import type { Change, SuiteRun, Workspace } from "@/lib/runner/batch";
import type { Brief } from "./brief";

export type Plan = { worth: boolean; reason: string; symptom: string; how: string };
export type Try = { role: "routine" | "hard"; code: string; result: string };
export type Closed =
  | { status: "skipped"; reason: string }
  | { status: "closed"; path: string; code: string; symptom: string; reason: string; tries: Try[] }
  | { status: "open"; symptom: string; reason: string; tries: Try[] };

/** The routine model drafts and repairs from the real output; the harder one takes over when that doesn't work. */
const ROLES = ["routine", "routine", "routine", "hard", "hard"] as const;

const theFix = (b: Brief) => [
  fence("the fix", `${b.fix.title}\n\n${b.fix.message}`.slice(0, 6_000)),
  fence("diff from the code without the fix to today's code", b.diff),
];

/** Decides whether undoing this fix is a bug someone would notice and want a test for. Reads only; runs nothing. */
export async function planTest(b: Brief, ask: Ask): Promise<Plan> {
  const prompt = [...theFix(b), ...b.sources.map((s) => fence(`file ${s.path} today`, s.content))].join("\n\n");
  const p = parseModelJson(await ask([{ role: "system", content: CLOSE_PLAN_SYSTEM }, { role: "user", content: prompt }], { role: "hard", schema: CLOSE_PLAN_SCHEMA })) as Partial<Plan>;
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

/** Tests must run the code. One that reads the source text would fail on any rewrite and prove nothing about behaviour. */
export function readsSource(code: string, sources: string[]): boolean {
  if (/\bgetsource(lines)?\s*\(/.test(code)) return true;
  return /\b(read_text|read_bytes|readFile(Sync)?|open)\s*\(|\?raw\b/.test(code) && sources.some((s) => code.includes(path.posix.basename(s)));
}

export type CloseOptions = { ws: Workspace; repo: RepoReader; head: string; fix: { sha: string; parent: string; sources: string[]; others: string[] }; undone: Change[]; runs: number; ask: Ask };

/** Writes a test for one gap. Only running it decides: it must fail with the fix undone and pass today, `runs` times each. */
export async function closeGap(b: Brief, plan: Plan, o: CloseOptions): Promise<Closed> {
  if (!plan.worth) return { status: "skipped", reason: plan.reason };
  const tries: Try[] = [];
  const example = b.examples[0] && (await o.ws.suite({ files: [b.examples[0].path] }));
  const ignore = new Set(example?.ok && example.cases.some((c) => c.outcome === "passed") ? example.cases.filter((c) => c.outcome === "error").map(errorKey) : []);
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
    if (readsSource(code, b.sources.map((s) => s.path))) {
      tries.push({ role, code, result: "Not run: the test reads the source file's text. Call the code and check what it does instead." });
      continue;
    }
    const test: Change = { path: b.path, content: code };
    const [bug, today] = (await Promise.all([o.ws.suite({ changes: [...o.undone, test], files: [b.path] }), o.ws.suite({ changes: [test], files: [b.path] })])).map((r) => withoutNoise(r, ignore));
    const result = `Without the fix (must FAIL):\n${told(bug)}\n\nOn today's code (must PASS):\n${told(today)}`;
    if (!failed(bug) || !passed(today)) {
      tries.push({ role, code, result });
      continue;
    }
    const proof = await proveToday(o.ws, { repo: o.repo, head: o.head, framework: b.framework, fix: o.fix, test: { path: b.path, content: code }, runs: o.runs, ignore });
    tries.push({ role, code, result: proof.status === "proven" ? proof.reason : `${proof.reason}\n${proof.feedback ?? ""}\n\n${result}` });
    if (proof.status === "proven") return { status: "closed", path: b.path, code, symptom: plan.symptom, reason: proof.reason, tries };
  }
  return { status: "open", symptom: plan.symptom, reason: tries.at(-1)!.result.slice(0, 600), tries };
}

const failed = (r: SuiteRun) => r.ok && r.cases.some((c) => c.outcome === "failed");
const passed = (r: SuiteRun) => r.ok && r.cases.some((c) => c.outcome === "passed") && r.cases.every((c) => c.outcome === "passed" || c.outcome === "skipped");

/** The test's own output, for the next try. */
function told(r: SuiteRun): string {
  const cases = r.ok ? r.cases.map((c) => `${c.outcome}: ${c.name}${c.message ? `\n${c.message.slice(0, 1_200)}` : ""}`).join("\n").slice(0, 4_000) : `did not run: ${r.reason}`;
  return failed(r) || !passed(r) ? `${cases}\n--- end of the log ---\n${r.log.trim().slice(-2_500)}` : cases;
}
