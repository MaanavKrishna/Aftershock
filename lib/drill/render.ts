import { MIN_FOR_RATE, type Outcome } from "@/lib/domain/catch";
import type { DrillReport, DrillResult } from "./types";

const GROUPS: [Outcome, string, string][] = [
  ["through", "Got through", "Proven bugs that nothing noticed when they came back"],
  ["own-test", "Protected only by its own test", "Caught, but only by the test written for that bug"],
  ["tests", "Caught by your other tests", ""],
  ["types", "Caught by your type checker", ""],
  ["lead", "Unproven leads", "Nothing failed when these fixes were undone. They may be gaps, or may not have been bugs"],
  ["unclear", "Can't tell", ""],
  ["moved-on", "Code has moved on", "The fixed lines have been rewritten since, so these can't be replayed"],
];

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;

/** The one-paragraph answer. States counts, never a promise that anything is safe. */
export function headline(r: DrillReport): string {
  if (r.invalid) return `The drill could not run: ${r.invalid}`;
  const n = (o: Outcome) => r.results.filter((x) => x.outcome === o).length;
  const proven = r.results.filter((x) => x.proven).length;
  const lines = [`${plural(proven, "past bug")} proven by running them, from ${plural(r.results.length, "likely fix", "likely fixes")}.`];
  if (r.rate.total) {
    const range = r.rate.range ? ` (95% range ${pct(r.rate.range[0])} to ${pct(r.rate.range[1])})` : "";
    lines.push(`Without the test written for it, your checks would catch ${r.rate.caught} of ${r.rate.total}${range}.`);
    if (!r.rate.range) lines.push(`Under ${MIN_FOR_RATE} proven bugs is not enough evidence for a rate, so read the list instead.`);
  }
  if (n("through")) lines.push(`${plural(n("through"), "proven bug")} got past everything we ran.`);
  if (n("lead")) lines.push(`${plural(n("lead"), "more fix", "more fixes")} could be undone without anything failing. Those are leads, not proven gaps.`);
  return lines.join("\n");
}

const line = (x: DrillResult) => `  ${x.fix.sha.slice(0, 7)}  ${x.fix.date}  ${x.fix.title.slice(0, 90)}${x.fix.pr ? ` (#${x.fix.pr})` : ""}`;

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
      if (outcome === "unclear" || outcome === "moved-on") out.push(`             ${x.reason}`);
    }
  }
  out.push("", `${plural(r.suite.steady, "steady test")} of ${r.suite.tests}${r.suite.types ? `, plus ${r.suite.types}` : ""} · ${r.searched.commits} commits searched · ${r.minutes} minutes`);
  if (r.searched.shallow) out.push("This is a shallow clone, so older fixes were not searched.");
  return out.join("\n");
}
