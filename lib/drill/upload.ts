import { z } from "zod";
import type { DrillReport, DrillResult } from "./types";

/**
 * What `--upload` sends to Aftershock, and all the server takes: commit ids, titles, dates, pull request numbers, file
 * paths, outcomes, test names and counts. Never code, and never anything a test, a type checker or a model printed,
 * except the one-line reason a model gives for skipping a fix.
 */
const text = (max: number) => z.string().max(max).regex(/^[^\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]*$/, "Must be one line of plain text");
const sha = z.string().regex(/^[0-9a-f]{40}$/, "Must be a full commit id");
const count = z.number().int().min(0).max(10_000_000);
const once = (l: { sha: string }[]) => new Set(l.map((r) => r.sha)).size === l.length;
const TWICE = "Each fix can be listed once";
const DAY = 86_400_000;

const fix = z.object({
  sha,
  title: text(300),
  date: z.iso.date(),
  pr: z.number().int().positive().max(2_147_483_647).optional(),
  files: z.array(text(300)).max(8),
  outcome: z.enum(["tests", "types", "own-test", "through", "lead", "unclear"]),
  proven: z.boolean(),
  /** The first tests that noticed, or where the type checker did. `noticed` says how many there were. */
  by: z.array(text(300)).max(5),
  noticed: count,
  /** Why a result is unclear, in the drill's own words. */
  reason: text(200).optional(),
});

const drill = z.object({
  kind: z.literal("drill"),
  repository: text(200).min(3),
  head: sha,
  /** The folder of a monorepo that was drilled. */
  dir: text(300).optional(),
  framework: text(40),
  startedAt: z.iso.datetime().refine((d) => Date.parse(d) < Date.now() + DAY, "The drill's start is in the future"),
  minutes: z.number().min(0).max(100_000),
  searched: z.object({ commits: count, fixes: count, movedOn: count, shallow: z.boolean() }),
  suite: z.object({ tests: count, steady: count, types: text(60).nullable(), built: z.boolean().optional() }),
  /** Set when time ran out: how many fixes were picked. */
  planned: count.optional(),
  results: z.array(fix).max(200).refine(once, TWICE),
});

const close = z.object({
  kind: z.literal("close"),
  repository: text(200).min(3),
  results: z.array(z.object({ sha, status: z.enum(["closed", "caught", "skipped", "open"]), test: text(300).optional(), reason: text(600).optional() })).min(1).max(200).refine(once, TWICE),
});

export const uploadSchema = z.discriminatedUnion("kind", [drill, close]);
export type DrillUpload = z.infer<typeof drill>;
export type CloseUpload = z.infer<typeof close>;

/** One line, cut to size, with nothing in it that could change how the rest of a page or terminal reads. */
const line = (s: string, max: number) => s.replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g, " ").trim().slice(0, max).toWellFormed(); // a cut can split an emoji in two

/** Reasons the drill words itself. Any other may quote what the project printed. */
const OUR_WORDS = /^(Its own test |The tests that failed then |Undoing the fix also |The tests took longer than \d+ minutes$|The tests ran out of memory \(\d+ GB\)$)/;
const reasonFor = (r: DrillResult) => (OUR_WORDS.test(r.reason) ? line(r.reason, 200) : r.reason.startsWith("The tests did not run") ? "The tests did not run" : "The run failed");

/** A type error is the checker's output and may quote code, so only its file and its code are kept. */
function typeError(e: string): string {
  const file = e.split(": ")[0];
  const code = e.match(/: (TS\d+): /)?.[1] ?? e.match(/\[([a-z][a-z-]*)\]$/)?.[1];
  return code ? `${file}: ${code}` : file;
}

export function drillUpload(r: DrillReport, repository: string): DrillUpload {
  return {
    kind: "drill", repository, head: r.head, ...(r.dir ? { dir: r.dir } : {}), framework: r.framework, startedAt: r.startedAt, minutes: r.minutes,
    searched: { commits: r.searched.commits, fixes: r.searched.fixes, movedOn: r.searched.movedOn, shallow: r.searched.shallow },
    suite: { tests: r.suite.tests, steady: r.suite.steady, types: r.suite.types, ...(r.suite.built ? { built: true } : {}) },
    ...(r.stoppedEarly ? { planned: r.stoppedEarly.planned } : {}),
    results: r.results.map((x) => ({
      sha: x.fix.sha, title: line(x.fix.title, 300), date: x.fix.date, ...(x.fix.pr ? { pr: x.fix.pr } : {}), files: x.fix.sources.slice(0, 8).map((f) => line(f, 300)),
      outcome: x.outcome, proven: x.proven, by: x.by.slice(0, 5).map((b) => line(x.outcome === "types" ? typeError(b) : b, 300)), noticed: x.by.length,
      ...(x.outcome === "unclear" ? { reason: reasonFor(x) } : {}),
    })),
  };
}

export type ClosedGap = CloseUpload["results"][number];
export const closeUpload = (repository: string, gaps: ClosedGap[]): CloseUpload => ({
  kind: "close", repository,
  results: gaps.map((g) => ({ sha: g.sha, status: g.status, ...(g.status === "closed" && g.test ? { test: line(g.test, 300) } : {}), ...(g.status === "skipped" && g.reason ? { reason: line(g.reason, 600) } : {}) })),
});
