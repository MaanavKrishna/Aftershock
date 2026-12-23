import { fence } from "@/lib/model/fence";
import { MATCH_SYSTEM, READ_REVIEW_SYSTEM, REVIEW_SYSTEM } from "@/lib/model/prompts";
import { completeWith, type Message, type ModelConfig } from "@/lib/model/provider";
import { withModelRetry } from "@/lib/model/retry";
import { FINDINGS_SCHEMA, MATCH_SCHEMA } from "@/lib/model/schemas";
import { InvalidModelOutput, parseModelJson } from "@/lib/model/validate";
import { readPlaced } from "@/lib/runner/checkout";
import { exec } from "@/lib/runner/exec";
import type { PastPr } from "./folder";

export type Finding = { file: string; line: number; serious: boolean; text: string };
/** Something that reviews a pull request. Which model or tool does it makes no difference to the Drill. */
export interface Reviewer {
  label: string;
  /** Rough input size in tokens, when it can be known before running. */
  estimate(pr: PastPr): number | null;
  review(pr: PastPr): Promise<Finding[]>;
}
export type Ask = (messages: Message[], o: { role: "routine" | "hard"; schema: Record<string, unknown> }) => Promise<string>;

export const askModel = (cfg: ModelConfig): Ask => async (messages, o) => (await withModelRetry(() => completeWith(cfg, messages, { ...o, effort: "medium" }))).text;

export function readFindings(value: unknown): Finding[] {
  const list = Array.isArray(value) ? value : (value as { findings?: unknown } | null)?.findings;
  if (!Array.isArray(list)) throw new InvalidModelOutput("The reviewer returned no list of findings");
  return list.flatMap((f: Partial<Finding> | null) => (f && typeof f.text === "string" && f.text.trim() ? [{ file: String(f.file ?? ""), line: Number.isInteger(f.line) ? f.line! : 0, serious: f.serious === true, text: f.text.trim().slice(0, 1_500) }] : [])).slice(0, 50);
}

function asFindings(text: string): Finding[] | null {
  try {
    return readFindings(JSON.parse(text));
  } catch {
    return null;
  }
}

const DIFF_LIMIT = 120_000;
const FILES_LIMIT = 200_000;
function reviewPrompt(pr: PastPr): string {
  if (pr.diff.length > DIFF_LIMIT) throw new Error("The change is too large to show whole, so the result would not be fair");
  const parts = [fence("pull request", `Title: ${pr.title}\n\n${pr.diff}`)];
  let left = FILES_LIMIT;
  for (const f of pr.files) {
    const code = readPlaced(pr.dir, f)?.toString("utf8"); // never through a link, which could lead to a private file
    if (code === undefined || code.length > left || code.includes("\0")) continue;
    left -= code.length;
    parts.push(fence(`file ${f} after the change`, code));
  }
  return parts.join("\n\n");
}

/** One careful read of the change and its files by the configured model. */
export function modelReviewer(cfg: ModelConfig, ask: Ask): Reviewer {
  return {
    label: `${cfg.hardModel ?? cfg.model}, one read of the change and its files`,
    estimate: (pr) => pr.diff.length > DIFF_LIMIT ? 0 : Math.ceil((REVIEW_SYSTEM.length + reviewPrompt(pr).length) / 3.5),
    review: async (pr) => readFindings(parseModelJson(await ask([{ role: "system", content: REVIEW_SYSTEM }, { role: "user", content: reviewPrompt(pr) }], { role: "hard", schema: FINDINGS_SCHEMA }))),
  };
}

/**
 * Any reviewer with a command line. It runs in a folder holding the pull request as a branch (`change`)
 * on top of `main`, gets the diff on standard input, and may answer in plain words or as JSON findings.
 */
export function commandReviewer(command: string, ask: Ask, timeoutMs = 15 * 60_000): Reviewer {
  return {
    label: command,
    estimate: () => null,
    review: async (pr) => {
      const r = await exec("sh", ["-c", command], { cwd: pr.dir, input: Buffer.from(pr.diff), timeoutMs, tail: 200_000, stdoutOnly: true, group: true });
      if (r.timedOut) throw new Error(`The reviewer took longer than ${Math.round(timeoutMs / 60_000)} minutes`);
      // Some reviewers exit with an error when they find something, so findings we can read count either way.
      const printed = asFindings(r.stdout ?? "");
      if (printed) return printed;
      if (r.code !== 0) throw new Error(`The reviewer failed (exit ${r.code}): ${r.out.trim().split("\n").at(-1)?.slice(0, 200)}`);
      if (!r.out.trim()) throw new Error("The reviewer printed nothing");
      return readFindings(parseModelJson(await ask([{ role: "system", content: READ_REVIEW_SYSTEM }, { role: "user", content: fence("reviewer output", r.out.slice(-60_000)) }], { role: "routine", schema: FINDINGS_SCHEMA })));
    },
  };
}

export type Bug = { title: string; fixDiff: string; files: string[] };
/** The serious finding that describes this bug, or null. Findings about other files, or no file, never count. */
export async function findMatch(bug: Bug, findings: Finding[], ask: Ask): Promise<{ finding: Finding; why: string } | null> {
  const sameFile = (f: string) => f !== "" && bug.files.some((b) => b === f || b.endsWith(`/${f}`) || f.endsWith(`/${b}`));
  const serious = findings.filter((f) => f.serious && sameFile(f.file));
  if (!serious.length) return null;
  const listed = serious.map((f, i) => `${i + 1}. ${f.file}${f.line ? `:${f.line}` : ""} ${f.text}`).join("\n\n");
  const content = [fence("bug", `The fix that removed it: ${bug.title}\n\n${bug.fixDiff.slice(0, 40_000)}`), fence("findings", listed)].join("\n\n");
  const out = parseModelJson(await ask([{ role: "system", content: MATCH_SYSTEM }, { role: "user", content }], { role: "hard", schema: MATCH_SCHEMA })) as { match?: unknown; why?: unknown };
  if (!Number.isInteger(out.match)) throw new InvalidModelOutput("The check returned no answer");
  const finding = serious[(out.match as number) - 1];
  return finding ? { finding, why: String(out.why ?? "") } : null;
}
