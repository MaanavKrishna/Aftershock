import { and, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { activityQueries, type ActivityRow } from "./activity";
import { checkList, checkQueries, type CheckListRow } from "./checks";
import { incidentList, incidentQueries, type IncidentListRow } from "./incidents";
import { drillQueries, type OpenGaps } from "./drills";
import { strip } from "./keyset";
import { workspaceQueries } from "./workspace";

/** Something on the Overview waiting on a person, in the order the page shows them. */
export type OverviewDecision =
  | { kind: "merge_test"; incidentNumber: number; botPr: number | null; path: string }
  /** Old bugs that nothing noticed in a repository's newest drill. */
  | ({ kind: "gaps" } & OpenGaps)
  | { kind: "unproven" | "awaiting_fix"; incident: s.IncidentRow };

/**
 * Everything the Overview page shows, from `scoped(ws).overviewSummary()`.
 * Lists are already cut to what the page shows; counts cover the whole workspace.
 */
export type OverviewSummary = {
  workspace: typeof s.workspaces.$inferSelect | null;
  counts: {
    /** Repositories the GitHub App can see (archived ones excluded). */
    repositories: number;
    incidents: number;
    awaitingFix: number;
    unproven: number;
    /** Memory tests, and how many repositories they span. */
    memory: number;
    memoryRepositories: number;
    /** Every check ever run (the "see a pull request checked" step). */
    checksEver: number;
    /** Pull requests whose latest check ran in the last 7 days. */
    pullsChecked7d: number;
    /** Pull requests that a failed check really stopped: in blocking mode, and not overridden. */
    recurrencesBlocked: number;
    /** Every drill ever uploaded, and old bugs that nothing noticed in the newest drill of each repository. */
    drills: number;
    openGaps: number;
  };
  /** The newest pull request a recurrence was blocked on, for the stat's link. */
  latestRecurrence: { prNumber: number; repoName: string } | null;
  /** Up to 6, ordered: test PRs to merge, then open gaps, then unproven, then awaiting fix (newest incident first in each). */
  decisions: OverviewDecision[];
  /** All waiting decisions, for the headline ("Three decisions are waiting on you"). */
  decisionCount: number;
  /** What the list above leaves out, by kind. */
  moreDecisions: { kind: OverviewDecision["kind"]; count: number }[];
  /** Latest check per pull request, newest first, up to 5. */
  recentChecks: CheckListRow[];
  /** The newest incident being time travelled, with its current run. */
  traveling: IncidentListRow | null;
  /** Files behind more than one incident, most incidents first, up to 5. */
  faults: { file: string; count: number }[];
  /** Newest activity, up to 5. */
  activity: ActivityRow[];
};

/** Decisions shown on the Overview: two full rows. */
const MOST = 6;

export function overviewQueries(workspaceId: string) {
  const mineInc = eq(s.incidents.workspaceId, workspaceId);
  const mineCheck = eq(s.prChecks.workspaceId, workspaceId);
  const api = { ...workspaceQueries(workspaceId), ...incidentQueries(workspaceId), ...checkQueries(workspaceId), ...activityQueries(workspaceId), ...drillQueries(workspaceId) };

  return {
    /** Inputs for lib/domain/insights.ts: incidents with when they were first proven, checks, and test health. */
    async insightsData() {
      const db = await getDb();
      const [incidents, proofs, checks, tests] = await Promise.all([
        db.select({ id: s.incidents.id, status: s.incidents.status, createdAt: s.incidents.createdAt, watchedFiles: s.incidents.watchedFiles }).from(s.incidents).where(eq(s.incidents.workspaceId, workspaceId)),
        db
          .select({ incidentId: s.timeTravelRuns.incidentId, at: sql<Date>`min(${s.timeTravelRuns.finishedAt})` })
          .from(s.timeTravelRuns)
          .innerJoin(s.incidents, eq(s.incidents.id, s.timeTravelRuns.incidentId))
          .where(and(eq(s.incidents.workspaceId, workspaceId), eq(s.timeTravelRuns.status, "proven")))
          .groupBy(s.timeTravelRuns.incidentId),
        db.select({ pr: sql<string>`${s.prChecks.repoId} || '#' || ${s.prChecks.prNumber}`, verdict: s.prChecks.verdict, blocked: s.prChecks.blocked, overridden: s.prChecks.overridden, createdAt: s.prChecks.createdAt }).from(s.prChecks).where(and(eq(s.prChecks.workspaceId, workspaceId), eq(s.prChecks.status, "done"))),
        db.select({ health: s.memoryTests.health, guardStatus: s.memoryTests.guardStatus, strength: s.memoryTests.strength }).from(s.memoryTests).where(eq(s.memoryTests.workspaceId, workspaceId)),
      ]);
      const provenAt = new Map(proofs.map((p) => [p.incidentId, p.at ? new Date(p.at) : null]));
      return {
        now: new Date(),
        incidents: incidents.map((i) => ({ ...i, provenAt: i.status === "proven" ? (provenAt.get(i.id) ?? null) : null })),
        checks,
        tests: tests.map((t) => ({ health: t.health, guardStatus: t.guardStatus, strength: t.strength?.score ?? null })),
      };
    },

    async navCounts() {
      const db = await getDb();
      const [counts, verdicts, [{ n }], gaps] = await Promise.all([
        api.statusCounts(),
        api.verdictCounts(),
        db.select({ n: count() }).from(s.memoryTests).where(eq(s.memoryTests.workspaceId, workspaceId)),
        api.openGaps(),
      ]);
      return { gaps: gaps.reduce((sum, g) => sum + g.gaps, 0), open: (counts.awaiting_fix ?? 0) + (counts.unproven ?? 0), memory: n, recur: verdicts.recur ?? 0 };
    },

    /**
     * Everything the Overview page needs (see OverviewSummary), as one parallel batch of bounded queries:
     * one row of counts, then short lists. Only the fault-line aggregate is one row per watched file
     * (sorted and cut to 5 here, to keep the page's tie order).
     */
    async overviewSummary(): Promise<OverviewSummary> {
      const db = await getDb();
      const week = new Date(Date.now() - 7 * 86_400_000);
      const n = (q: SQL) => sql<number>`(${q})::int`;
      const [workspace, [c], [recur], openTests, waiting, recentChecks, [traveling], faults, activity, gaps] = await Promise.all([
        api.workspace(),
        db
          .select({
            repositories: n(sql`select count(*) from ${s.repositories} where ${s.repositories.workspaceId} = ${workspaceId} and ${s.repositories.archivedAt} is null`),
            incidents: n(sql`select count(*) from ${s.incidents} where ${s.incidents.workspaceId} = ${workspaceId}`),
            awaitingFix: n(sql`select count(*) from ${s.incidents} where ${s.incidents.workspaceId} = ${workspaceId} and ${s.incidents.status} = 'awaiting_fix'`),
            unproven: n(sql`select count(*) from ${s.incidents} where ${s.incidents.workspaceId} = ${workspaceId} and ${s.incidents.status} = 'unproven'`),
            memory: n(sql`select count(*) from ${s.memoryTests} where ${s.memoryTests.workspaceId} = ${workspaceId}`),
            memoryRepositories: n(sql`select count(distinct ${s.memoryTests.repoId}) from ${s.memoryTests} where ${s.memoryTests.workspaceId} = ${workspaceId}`),
            openTestPrs: n(sql`select count(*) from ${s.memoryTests} where ${s.memoryTests.workspaceId} = ${workspaceId} and ${s.memoryTests.botPrState} = 'open'`),
            checksEver: n(sql`select count(*) from ${s.prChecks} where ${s.prChecks.workspaceId} = ${workspaceId}`),
            drills: n(sql`select count(*) from ${s.drills} where ${s.drills.workspaceId} = ${workspaceId}`),
            pullsChecked7d: n(sql`select count(distinct (${s.prChecks.repoId}, ${s.prChecks.prNumber})) from ${s.prChecks} where ${s.prChecks.workspaceId} = ${workspaceId} and ${s.prChecks.createdAt} > ${week}`),
          })
          .from(sql`(select 1) as one`),
        db
          .select({ prNumber: s.prChecks.prNumber, repoName: s.repositories.name, total: sql<number>`(count(*) over ())::int` })
          .from(s.prChecks)
          .innerJoin(s.repositories, eq(s.repositories.id, s.prChecks.repoId))
          .where(and(mineCheck, eq(s.prChecks.blocked, true), eq(s.prChecks.overridden, false)))
          .groupBy(s.prChecks.repoId, s.prChecks.prNumber, s.repositories.name)
          .orderBy(sql`max(${s.prChecks.createdAt}) desc`)
          .limit(1),
        db
          .select({ incidentNumber: s.incidents.number, botPr: s.memoryTests.botPr, path: s.memoryTests.path })
          .from(s.memoryTests)
          .innerJoin(s.incidents, eq(s.incidents.id, s.memoryTests.incidentId))
          .where(and(eq(s.memoryTests.workspaceId, workspaceId), eq(s.memoryTests.botPrState, "open")))
          .orderBy(desc(s.incidents.number), desc(s.memoryTests.id))
          .limit(MOST),
        // Unproven before awaiting fix, newest first within each: the page's order.
        db
          .select()
          .from(s.incidents)
          .where(and(mineInc, inArray(s.incidents.status, ["unproven", "awaiting_fix"])))
          .orderBy(sql`case when ${s.incidents.status} = 'unproven' then 0 else 1 end`, desc(s.incidents.number))
          .limit(MOST),
        checkList(workspaceId, {}, { after: null, limit: 5 }),
        incidentList(workspaceId, and(mineInc, eq(s.incidents.status, "traveling"))!, 1),
        db
          .select({ file: sql<string>`f.file`, count: sql<number>`(count(distinct ${s.incidents.id}))::int` })
          .from(s.incidents)
          .innerJoin(sql`jsonb_array_elements_text(${s.incidents.watchedFiles}) as f(file)`, sql`true`)
          .where(mineInc)
          .groupBy(sql`f.file`)
          .having(sql`count(distinct ${s.incidents.id}) > 1`),
        api.activity(5),
        api.openGaps(),
      ]);
      const { openTestPrs, ...counts } = c;
      const decisions: OverviewDecision[] = [
        ...openTests.map((t) => ({ kind: "merge_test" as const, ...t })),
        ...gaps.map((g) => ({ kind: "gaps" as const, ...g })),
        ...waiting.map((i) => ({ kind: i.status as "unproven" | "awaiting_fix", incident: i })),
      ];
      const shown = decisions.slice(0, MOST);
      const all = { merge_test: openTestPrs, gaps: gaps.length, unproven: counts.unproven, awaiting_fix: counts.awaitingFix };
      const more = (Object.entries(all) as [OverviewDecision["kind"], number][]).map(([kind, total]) => ({ kind, count: total - shown.filter((d) => d.kind === kind).length }));
      return {
        workspace,
        counts: { ...counts, openGaps: gaps.reduce((sum, g) => sum + g.gaps, 0), recurrencesBlocked: recur?.total ?? 0 },
        latestRecurrence: recur ? { prNumber: recur.prNumber, repoName: recur.repoName } : null,
        decisions: shown,
        decisionCount: Object.values(all).reduce((a, b) => a + b, 0),
        moreDecisions: more.filter((m) => m.count > 0),
        recentChecks: strip(recentChecks),
        traveling: traveling ? strip([traveling])[0] : null,
        faults: faults.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)).slice(0, 5),
        activity,
      };
    },
  };
}
