import { and, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { activityQueries, type ActivityRow } from "./activity";
import { checkList, checkQueries, type CheckListRow } from "./checks";
import { incidentList, incidentQueries, type IncidentListRow } from "./incidents";
import { strip } from "./keyset";
import { workspaceQueries } from "./workspace";

/** Something on the Overview waiting on a person, in the order the page shows them. */
export type OverviewDecision =
  | { kind: "merge_test"; incidentNumber: number; botPr: number | null; path: string }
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
    /** Distinct pull requests a recurrence was ever blocked on. */
    recurrencesBlocked: number;
  };
  /** The newest pull request a recurrence was blocked on, for the stat's link. */
  latestRecurrence: { prNumber: number; repoName: string } | null;
  /** Up to 3, ordered: test PRs to merge, then unproven, then awaiting fix (newest incident first in each). */
  decisions: OverviewDecision[];
  /** All waiting decisions, for the headline ("Three decisions are waiting on you"). */
  decisionCount: number;
  /** Latest check per pull request, newest first, up to 5. */
  recentChecks: CheckListRow[];
  /** The newest incident being time travelled, with its current run. */
  traveling: IncidentListRow | null;
  /** Files where incidents keep starting, most incidents first, up to 5. */
  faults: { file: string; count: number }[];
  /** Newest activity, up to 5. */
  activity: ActivityRow[];
};

export function overviewQueries(workspaceId: string) {
  const mineInc = eq(s.incidents.workspaceId, workspaceId);
  const mineCheck = eq(s.prChecks.workspaceId, workspaceId);
  const api = { ...workspaceQueries(workspaceId), ...incidentQueries(workspaceId), ...checkQueries(workspaceId), ...activityQueries(workspaceId) };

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
        db.select({ verdict: s.prChecks.verdict, overridden: s.prChecks.overridden, createdAt: s.prChecks.createdAt }).from(s.prChecks).where(and(eq(s.prChecks.workspaceId, workspaceId), eq(s.prChecks.status, "done"))),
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
      const [counts, verdicts, [{ n }]] = await Promise.all([
        api.statusCounts(),
        api.verdictCounts(),
        db.select({ n: count() }).from(s.memoryTests).where(eq(s.memoryTests.workspaceId, workspaceId)),
      ]);
      return { open: (counts.awaiting_fix ?? 0) + (counts.unproven ?? 0), memory: n, recur: verdicts.recur ?? 0 };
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
      const [workspace, [c], [recur], openTests, waiting, recentChecks, [traveling], faults, activity] = await Promise.all([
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
            pullsChecked7d: n(sql`select count(distinct (${s.prChecks.repoId}, ${s.prChecks.prNumber})) from ${s.prChecks} where ${s.prChecks.workspaceId} = ${workspaceId} and ${s.prChecks.createdAt} > ${week}`),
          })
          .from(sql`(select 1) as one`),
        db
          .select({ prNumber: s.prChecks.prNumber, repoName: s.repositories.name, total: sql<number>`(count(*) over ())::int` })
          .from(s.prChecks)
          .innerJoin(s.repositories, eq(s.repositories.id, s.prChecks.repoId))
          .where(and(mineCheck, eq(s.prChecks.verdict, "recur")))
          .groupBy(s.prChecks.repoId, s.prChecks.prNumber, s.repositories.name)
          .orderBy(sql`max(${s.prChecks.createdAt}) desc`)
          .limit(1),
        db
          .select({ incidentNumber: s.incidents.number, botPr: s.memoryTests.botPr, path: s.memoryTests.path })
          .from(s.memoryTests)
          .innerJoin(s.incidents, eq(s.incidents.id, s.memoryTests.incidentId))
          .where(and(eq(s.memoryTests.workspaceId, workspaceId), eq(s.memoryTests.botPrState, "open")))
          .orderBy(desc(s.incidents.number), desc(s.memoryTests.id))
          .limit(3),
        // Unproven before awaiting fix, newest first within each: the page's order.
        db
          .select()
          .from(s.incidents)
          .where(and(mineInc, inArray(s.incidents.status, ["unproven", "awaiting_fix"])))
          .orderBy(sql`case when ${s.incidents.status} = 'unproven' then 0 else 1 end`, desc(s.incidents.number))
          .limit(3),
        checkList(workspaceId, {}, { after: null, limit: 5 }),
        incidentList(workspaceId, and(mineInc, eq(s.incidents.status, "traveling"))!, 1),
        db
          .select({ file: sql<string>`f.file`, count: sql<number>`(count(distinct ${s.incidents.id}))::int` })
          .from(s.incidents)
          .innerJoin(sql`jsonb_array_elements_text(${s.incidents.watchedFiles}) as f(file)`, sql`true`)
          .where(mineInc)
          .groupBy(sql`f.file`),
        api.activity(5),
      ]);
      const { openTestPrs, ...counts } = c;
      const decisions: OverviewDecision[] = [
        ...openTests.map((t) => ({ kind: "merge_test" as const, ...t })),
        ...waiting.map((i) => ({ kind: i.status as "unproven" | "awaiting_fix", incident: i })),
      ];
      return {
        workspace,
        counts: { ...counts, recurrencesBlocked: recur?.total ?? 0 },
        latestRecurrence: recur ? { prNumber: recur.prNumber, repoName: recur.repoName } : null,
        decisions: decisions.slice(0, 3),
        decisionCount: openTestPrs + counts.unproven + counts.awaitingFix,
        recentChecks: strip(recentChecks),
        traveling: traveling ? strip([traveling])[0] : null,
        faults: faults.sort((a, b) => b.count - a.count || a.file.localeCompare(b.file)).slice(0, 5),
        activity,
      };
    },
  };
}
