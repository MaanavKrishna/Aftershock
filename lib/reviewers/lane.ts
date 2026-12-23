import { MIN_FOR_RATE, wilson, type Rate } from "@/lib/domain/catch";
import type { Introduced } from "@/lib/drill/introduced";
import type { RepoReader } from "@/lib/drill/repo";
import type { Candidate } from "@/lib/history/find";
import type { Framework } from "@/lib/runner/frameworks";
import { pastPr, type PastPr } from "./folder";
import { goodPrs, type Pr } from "./goodPrs";
import { findMatch, type Ask, type Finding, type Reviewer } from "./reviewers";

export type Reviewed = Pr & { fix?: { sha: string; title: string } } & (
  | { outcome: "caught"; finding: Finding; why: string }
  | { outcome: "missed"; others: number }
  | { outcome: "false-alarm"; finding: Finding }
  | { outcome: "quiet" }
  | { outcome: "failed"; reason: string }
);
export type ReviewerReport = { reviewer: string; bugs: Reviewed[]; good: Reviewed[]; caught: Rate; alarms: Rate; /** Why bugs could not be used, with counts. */ skipped: Record<string, number> };

export type BugPr = Pr & { fix: Candidate };
export type Lane = { bugs: BugPr[]; good: Pr[]; skipped: Record<string, number> };

/**
 * Finds past changes that provably introduced a bug, and as many with no known bug. The original change is
 * replayed, not an undone fix: that would be too easy to spot.
 */
export async function pickPrs(o: { repo: RepoReader; head: string; framework: Framework; fixes: Candidate[]; count: number; introduced: (c: Candidate) => Promise<Introduced | null>; /** Whether a fix changed behaviour at all. */ matters: (c: Candidate) => Promise<boolean> }): Promise<Lane> {
  const bugs: BugPr[] = [];
  const skipped: Record<string, number> = {};
  const skip = (why: string) => void (skipped[why] = (skipped[why] ?? 0) + 1);
  let tried = 0;
  for (const fix of o.fixes) {
    if (bugs.length >= o.count || tried >= o.count * 4) break;
    if (!(await o.matters(fix))) continue;
    tried++;
    const i = await o.introduced(fix);
    if (!i) skip("its test doesn't prove it");
    else if ("unavailable" in i) skip("the change that introduced it can't be proven");
    else if (bugs.some((b) => b.sha === i.sha)) skip("another bug already covers that change");
    else {
      const lines = (await o.repo.stats(i.parent, i.sha)).reduce((n, f) => n + f.changed, 0);
      if (lines > 2_000) skip("it arrived in a change too large to review fairly");
      else bugs.push({ sha: i.sha, parent: i.parent, title: i.subject, fix });
    }
  }
  const good = bugs.length ? await goodPrs(o.repo, o.head, o.framework, o.fixes, { count: bugs.length, avoid: new Set(bugs.map((b) => b.sha)) }) : [];
  return { bugs, good, skipped };
}

const rate = (hits: number, total: number): Rate => ({ caught: hits, total, ...(total >= MIN_FOR_RATE ? { range: wilson(hits, total) } : {}) });

/** Shows every picked pull request to the reviewer, mixed, without saying which is which. */
export async function runReviewer(o: { dir: string; repo: RepoReader; lane: Lane; reviewer: Reviewer; ask: Ask; parallel: number; say: (l: string) => void }): Promise<ReviewerReport> {
  const all: (Pr & { fix?: Candidate })[] = [];
  for (let i = 0; i < Math.max(o.lane.bugs.length, o.lane.good.length); i++) all.push(...[o.lane.good[i], o.lane.bugs[i]].filter(Boolean));
  const one = async (pr: Pr & { fix?: Candidate }): Promise<Reviewed> => {
    const base = { sha: pr.sha, parent: pr.parent, title: pr.title, ...(pr.fix ? { fix: { sha: pr.fix.sha, title: pr.fix.title } } : {}) };
    let past: PastPr | null = null;
    try {
      past = await pastPr(o.dir, pr.parent, pr.sha, pr.title);
      const findings = await o.reviewer.review(past);
      const serious = findings.filter((f) => f.serious);
      if (!pr.fix) return serious.length ? { ...base, outcome: "false-alarm", finding: serious[0] } : { ...base, outcome: "quiet" };
      // The reviewer saw the files under the names they had then.
      const renamed = await o.repo.renames(pr.sha, pr.fix.parent);
      const files = [...new Set(pr.fix.sources.flatMap((f) => [f, renamed.get(f) ?? f]))];
      const match = await findMatch({ title: pr.fix.title, fixDiff: await o.repo.diff(pr.fix.parent, pr.fix.sha), files }, findings, o.ask);
      return match ? { ...base, outcome: "caught", ...match } : { ...base, outcome: "missed", others: serious.length };
    } catch (err) {
      return { ...base, outcome: "failed", reason: err instanceof Error ? err.message : String(err) };
    } finally {
      past?.close();
    }
  };
  const out: Reviewed[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(o.parallel, all.length) }, async () => {
    while (next < all.length) {
      const pr = all[next++];
      const r = await one(pr);
      out.push(r);
      o.say(`  ${r.outcome.padEnd(11)} ${pr.sha.slice(0, 7)} ${pr.title.slice(0, 80)}`);
    }
  }));
  const bugs = out.filter((r) => r.fix);
  const good = out.filter((r) => !r.fix);
  const ran = (l: Reviewed[]) => l.filter((r) => r.outcome !== "failed");
  return {
    reviewer: o.reviewer.label, bugs, good, skipped: o.lane.skipped,
    caught: rate(bugs.filter((r) => r.outcome === "caught").length, ran(bugs).length),
    alarms: rate(good.filter((r) => r.outcome === "false-alarm").length, ran(good).length),
  };
}

/** Rough price of reading the picked pull requests with the built-in reviewer, in tokens. */
export async function estimateTokens(dir: string, lane: Lane, reviewer: Reviewer): Promise<number | null> {
  let sum = 0;
  for (const pr of [...lane.bugs, ...lane.good]) {
    const past = await pastPr(dir, pr.parent, pr.sha, pr.title);
    try {
      const n = reviewer.estimate(past);
      if (n === null) return null;
      sum += n;
    } finally {
      past.close();
    }
  }
  return sum;
}
