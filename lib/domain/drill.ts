import type { Outcome } from "./catch";

/** The parts of a stored drill result that decide where it belongs. */
export type DrillItem = { outcome: Outcome; state: "open" | "closed" | "dismissed"; stateAt: Date | null; /** YYYY-MM-DD */ fixedOn: string };
/** gap: nothing notices, and nobody has dealt with it. closed: a test was proven for it after this drill. */
export type DrillGroup = "gap" | "closed" | "own-test" | "types" | "tests" | "dismissed" | "unclear";

const ORDER: DrillGroup[] = ["gap", "closed", "own-test", "types", "tests", "dismissed", "unclear"];

export function groupOf(x: Pick<DrillItem, "outcome" | "state" | "stateAt">, startedAt: Date): DrillGroup {
  if (x.outcome !== "through" && x.outcome !== "lead") return x.outcome;
  if (x.state === "dismissed") return "dismissed";
  // A test that existed before this drill and still let the bug through isn't holding it back.
  return x.state === "closed" && x.stateAt && x.stateAt > startedAt ? "closed" : "gap";
}

export type Arranged<T> = T & { group: DrillGroup; /** Gaps are numbered, so the picture and the list can be read together. */ number: number | null };

/** Gaps first and proven ones before leads, then what noticed the rest. Newest fixes first in each group. */
export function arrange<T extends DrillItem>(items: T[], startedAt: Date): Arranged<T>[] {
  let n = 0;
  return items
    .map((x) => ({ ...x, group: groupOf(x, startedAt) }))
    .sort((a, b) => ORDER.indexOf(a.group) - ORDER.indexOf(b.group) || Number(b.outcome === "through") - Number(a.outcome === "through") || b.fixedOn.localeCompare(a.fixedOn))
    .map((x) => ({ ...x, number: x.group === "gap" ? ++n : null }));
}

type Sorted = Arranged<Pick<DrillItem, "outcome">>;
const count = (l: Sorted[], ...g: DrillGroup[]) => l.filter((x) => g.includes(x.group)).length;

export function headlineOf(l: Sorted[]): string {
  const gaps = count(l, "gap");
  if (gaps) return `${gaps} past ${gaps === 1 ? "fix was" : "fixes were"} undone and nothing noticed.`;
  if (!l.length) return "This drill had no results.";
  if (count(l, "unclear") === l.length) return "This drill couldn’t judge any of the old bugs it tried.";
  return count(l, "closed", "dismissed") ? "No open gaps in this drill." : "Something noticed every old bug this drill could judge.";
}

const joined = (l: string[]) => (l.length < 2 ? l.join("") : `${l.slice(0, -1).join(", ")} and ${l.at(-1)}`);

/** What the headline leaves out. Counts only: most bugs here once slipped past every test, so a share would read as a grade. */
export function summaryOf(l: Sorted[]): string {
  const through = l.filter((x) => x.group === "gap" && x.outcome === "through").length;
  const leads = count(l, "gap") - through;
  const [own, tests, types, unclear] = (["own-test", "tests", "types", "unclear"] as const).map((g) => count(l, g));
  const gaps = joined([through ? `${through} ${through === 1 ? "is a proven bug" : "are proven bugs"}` : "", leads ? (leads === 1 ? "1 is a lead that may never have been a bug" : `${leads} are leads that may never have been bugs`) : ""].filter(Boolean));
  const by = [own ? `only by the test written for ${own === 1 ? "it" : "them"}` : "", tests ? "by other tests" : "", types ? "by the type checker" : ""];
  const noticed = joined([own, tests, types].flatMap((n, i) => (n ? [`${n} ${by[i]}`] : []))).replace(/^(\d+) /, (_, n: string) => `${n} ${n === "1" ? "was" : "were"} noticed `);
  const [closed, dismissed] = [count(l, "closed"), count(l, "dismissed")];
  const settled = joined([closed ? `${closed} ${closed === 1 ? "has" : "have"} been closed since` : "", dismissed ? `${dismissed} ${dismissed === 1 ? "was" : "were"} dismissed` : ""].filter(Boolean));
  return [gaps, noticed, settled, unclear ? `${unclear} couldn’t be judged` : ""].filter(Boolean).map((s) => `${s}.`).join(" ");
}

/** Safe to paste into a shell: the folder's name came from someone's machine. */
export const quoted = (s: string) => (/^[\w@+./][\w@+./-]*$/.test(s) ? s : `'${s.replaceAll("'", "'\\''")}'`);
export const closeCommand = (sha: string, dir: string) => `aftershock close --fix ${sha.slice(0, 10)}${dir ? ` --dir ${quoted(dir)}` : ""}`;

export const DISMISS_REASONS = ["It was never a bug", "Only wording, types or tidying", "It can't happen any more", "A real bug, but not worth a test"] as const;
