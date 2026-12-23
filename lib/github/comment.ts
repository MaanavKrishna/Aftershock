import type { CheckVerdict } from "@/lib/db/schema";
import type { PastFix } from "@/lib/history/touched";

export const COMMENT_MARKER = "<!-- aftershock:check -->";

export type CommentResult = { key: string; title: string; testPath: string; verdict: CheckVerdict; passed: number; runs: number; failure?: string };

/**
 * Someone else's words as a code span. GitHub shows those as they are: no formatting, links, mentions, references or HTML.
 * Only a backtick or a line break could end one early, so neither gets in.
 */
const asCode = (s: string, max: number) => `\`${s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").replaceAll("`", "'").trim().slice(0, max) || "(no title)"}\``;

/** What a test printed, as a block that nothing in it can close early. */
function asBlock(s: string, max: number): string[] {
  const text = s.replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, "").slice(0, max);
  const fence = "`".repeat(Math.max(3, ...[...text.matchAll(/`+/g)].map((m) => m[0].length + 1)));
  return [fence, text, fence];
}

/** Which past bug fixes wrote the lines this change removes or edits. Folded away, because it is only for information. */
function whyHere(repository: string, fixes: PastFix[]): string[] {
  const files = (l: string[]) => `${l.slice(0, 3).map((f) => asCode(f, 200)).join(", ")}${l.length > 3 ? ` and ${l.length - 3} more` : ""}`;
  return [
    `<details><summary>Why these lines are here: ${fixes.length} past bug ${fixes.length === 1 ? "fix" : "fixes"}</summary>`, "",
    `This change removes or edits lines that ${fixes.length === 1 ? "this fix" : "these fixes"} put there. That may be fine, and it doesn't change the result above.`, "",
    ...fixes.map((f) => `- ${asCode(f.title, 120)} · [${f.sha.slice(0, 7)}](https://github.com/${repository}/commit/${f.sha}) · ${f.date} · ${files(f.files)}`), "",
    "</details>",
  ];
}

const CUT_OFF = "Aftershock could not see every file this change touches (GitHub limits very large ones), so a relevant test may not have run.";

/** One comment per pull request, rewritten in place on every push. */
export function renderComment(c: { verdict: CheckVerdict; results: CommentResult[]; skipped: number; url: string; runner?: string; risk?: import("@/lib/domain/risk").Risk | null; truncated?: boolean; repository?: string; pastFixes?: PastFix[] }): string {
  const recur = c.results.filter((r) => r.verdict === "recur");
  const lines = [COMMENT_MARKER];
  if (c.verdict === "recur") {
    lines.push(`### Aftershock · ${recur.length} incident${recur.length === 1 ? "" : "s"} would recur`, "", `This change reopens **${recur[0].key}**: ${asCode(recur[0].title, 200)}`);
  } else if (c.verdict === "safe") {
    lines.push("### Aftershock · Safe", "", "Every relevant incident stayed fixed on this change.");
  } else if (c.verdict === "inconclusive") {
    lines.push("### Aftershock · Inconclusive", "", "Some results were mixed or the environment failed, so this check is not green. Re-run it, or mark the test flaky.");
  } else {
    lines.push("### Aftershock · Skipped", "", "No remembered incident is relevant to the files this change touches.");
  }
  if (c.risk && c.risk.level !== "low") {
    lines.push("", `**Risk: ${c.risk.level}**: ${c.risk.reasons.join("; ")}.`);
  }
  if (c.results.length) {
    lines.push("", "| Incident | Proven test | Result |", "| --- | --- | --- |");
    for (const r of c.results) lines.push(`| ${r.key} | ${asCode(r.testPath, 300).replaceAll("|", "/")} | ${r.passed}/${r.runs} pass |`);
  }
  for (const r of recur) if (r.failure) lines.push("", ...asBlock(r.failure, 1500));
  if (c.verdict === "inconclusive") {
    const reasons = [...new Set(c.results.filter((r) => r.verdict === "inconclusive" && r.failure).map((r) => r.failure!.slice(0, 300)))];
    if (c.truncated) reasons.unshift(CUT_OFF);
    for (const why of reasons.slice(0, 3)) lines.push("", `Why: ${why === CUT_OFF ? why : asCode(why, 300)}`);
  }
  if (c.repository && c.pastFixes?.length) lines.push("", ...whyHere(c.repository, c.pastFixes));
  lines.push("", `${c.results.length} relevant · ${c.skipped} skipped${c.runner ? ` · ran in ${c.runner}` : ""} · [Open the trace](${c.url})`);
  return lines.join("\n");
}
