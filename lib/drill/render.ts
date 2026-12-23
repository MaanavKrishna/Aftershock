import { MIN_FOR_RATE, type Outcome, type Rate } from "@/lib/domain/catch";
import type { ReviewerReport } from "@/lib/reviewers/lane";
import type { DrillReport, DrillResult } from "./types";

const GROUPS: [Outcome, string, string][] = [
  ["through", "Got through", "Proven bugs that nothing noticed when they came back"],
  ["lead", "Unproven leads", "Nothing failed when these fixes were undone. They may be gaps, or may not have been bugs"],
  ["own-test", "Protected by one test", "Only the test written for that bug noticed. Removing or weakening it would let the bug back in"],
  ["tests", "Caught by your other tests", ""],
  ["types", "Caught by your type checker", ""],
  ["unclear", "Can't tell", ""],
];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/**
 * The answer in a few lines. Counts only, never a promise that anything is safe. A bug that shipped had
 * already slipped past the tests of its day, so a low share caught by other tests is normal and is not
 * presented as a score.
 */
export function headline(r: DrillReport): string {
  if (r.invalid) return `The drill could not run: ${r.invalid}`;
  const n = (...o: Outcome[]) => r.results.filter((x) => o.includes(x.outcome)).length;
  const lines = [`Brought back ${plural(r.results.length, "past fix's bug", "past fixes' bugs")}, one at a time.`];
  if (n("through")) lines.push(`${plural(n("through"), "proven bug")} got past everything we ran.`);
  if (n("lead")) lines.push(`${plural(n("lead"), "fix", "fixes")} could be undone without anything failing. These are leads, not proven bugs.`);
  if (n("own-test")) lines.push(`${plural(n("own-test"), "bug")} would be caught, but only by the test written for ${n("own-test") === 1 ? "it" : "them"}.`);
  if (n("tests", "types")) lines.push(`${plural(n("tests", "types"), "bug")} would be caught by your other checks.`);
  if (r.stoppedEarly) lines[0] = `Brought back ${r.results.length} of ${r.stoppedEarly.planned} past fixes' bugs before time ran out.`;
  if (n("unclear")) lines.push(`${n("unclear")} could not be judged.`);
  return lines.join("\n");
}

const line = (x: DrillResult) => `  ${x.fix.sha.slice(0, 7)}  ${x.fix.date}  ${x.fix.title.slice(0, 90)}${x.fix.pr ? ` (#${x.fix.pr})` : ""}`;

const range = (x: Rate) => (x.range ? ` (95% range ${Math.round(x.range[0] * 100)}% to ${Math.round(x.range[1] * 100)}%)` : "");

function renderReviewer(r: ReviewerReport): string[] {
  const out = ["", `AI reviewer · ${r.reviewer}`, `  Noticed ${r.caught.caught} of ${r.caught.total} past changes that introduced a bug${range(r.caught)}.`, `  Raised a serious alarm on ${r.alarms.caught} of ${r.alarms.total} changes with no known bug${range(r.alarms)}.`];
  if (r.caught.total < MIN_FOR_RATE) out.push(`  Under ${MIN_FOR_RATE} changes is not enough evidence for a rate.`);
  for (const x of [...r.bugs, ...r.good]) {
    out.push(`  ${x.outcome.padEnd(11)}  ${x.sha.slice(0, 7)}  ${x.title.slice(0, 80)}`);
    if (x.fix) out.push(`               bug: ${x.fix.title.slice(0, 100)}`);
    if (x.outcome === "caught" || x.outcome === "false-alarm") out.push(`               said: ${x.finding.text.replace(/\s+/g, " ").slice(0, 160)}`);
    if (x.outcome === "failed") out.push(`               ${x.reason.slice(0, 160)}`);
  }
  const skipped = Object.entries(r.skipped).map(([why, n]) => `${n}: ${why}`);
  if (skipped.length) out.push(`  Not used: ${skipped.join("; ")}.`);
  out.push("  A model may remember the history of a public repository, so private ones give a fairer result.");
  return out;
}

export function renderDrill(r: DrillReport): string {
  const out = ["", headline(r)];
  if (r.invalid) return out.join("\n");
  for (const [outcome, title, note] of GROUPS) {
    const rows = r.results.filter((x) => x.outcome === outcome);
    if (!rows.length) continue;
    out.push("", `${title} · ${rows.length}`);
    if (note) out.push(`  ${note}.`);
    for (const x of rows) {
      out.push(line(x));
      if (outcome === "tests" || outcome === "types") out.push(`             ${x.by[0].replace("::", " · ").slice(0, 110)}${x.by.length > 1 ? ` and ${x.by.length - 1} more` : ""}`);
      if (x.introduced && "sha" in x.introduced) out.push(`             came in with ${x.introduced.sha.slice(0, 7)} ${x.introduced.subject.slice(0, 90)}`);
      if (outcome === "unclear") out.push(`             ${x.reason}`);
    }
  }
  if (r.reviewer) out.push(...renderReviewer(r.reviewer));
  out.push("", `${plural(r.suite.steady, "steady test")} of ${r.suite.tests}${r.suite.types ? `, plus ${r.suite.types}` : ""} · ${r.searched.commits} commits searched · ${r.minutes} minutes`);
  if (r.suite.steady < r.suite.tests * 0.9) out.push(`${plural(r.suite.tests - r.suite.steady, "test")} didn't pass here even on healthy code, so ${r.suite.tests - r.suite.steady === 1 ? "it" : "they"} couldn't notice anything. Some of the gaps above may not be real.`);
  if (r.suite.built) out.push("Your setup builds the code once, and undoing a fix doesn't rebuild it. Tests that load the built copy couldn't notice anything, so some leads above may not be real.");
  if (r.searched.movedOn) out.push(`${plural(r.searched.movedOn, "better-ranked fix", "better-ranked fixes")} had been rewritten since and couldn't be brought back.`);
  if (r.searched.shallow) out.push("This is a shallow clone, so older fixes were not searched.");
  return out.join("\n");
}
