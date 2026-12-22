import { and, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { before, strip, tsKey } from "./keyset";
import { clampLimit, decodeCursor, encodeCursor, toPage, type Page } from "./paging";

/** One pull request check with its results and how many incidents it skipped. */
export type CheckListRow = { check: s.PrCheckRow; repo: s.RepositoryRow; results: (typeof s.prCheckResults.$inferSelect)[]; skipped: number };

/** Only a pull request's latest check: no later check exists for the same repository and number. */
const newer = alias(s.prChecks, "newer_check");
const latestPerPr = sql`not exists (select 1 from ${s.prChecks} as ${newer} where ${newer.workspaceId} = ${s.prChecks.workspaceId} and ${newer.repoId} = ${s.prChecks.repoId} and ${newer.prNumber} = ${s.prChecks.prNumber} and (${newer.createdAt}, ${newer.id}) > (${s.prChecks.createdAt}, ${s.prChecks.id}))`;

/** Checks newest first, latest per pull request unless `history`, with results and skip counts for just those checks. */
export async function checkList(workspaceId: string, filter: { verdict?: s.CheckVerdict; history?: boolean }, page?: { after: { key: string; id: string } | null; limit: number }): Promise<(CheckListRow & { key: string })[]> {
  const db = await getDb();
  const mineCheck = eq(s.prChecks.workspaceId, workspaceId);
  const where: SQL[] = [mineCheck];
  if (!filter.history) where.push(latestPerPr);
  if (filter.verdict) where.push(eq(s.prChecks.verdict, filter.verdict));
  if (page?.after) where.push(before(s.prChecks.createdAt, s.prChecks.id, page.after.key, page.after.id, true));
  const q = db
    .select({ check: s.prChecks, repo: s.repositories, key: tsKey(s.prChecks.createdAt) })
    .from(s.prChecks)
    .innerJoin(s.repositories, eq(s.repositories.id, s.prChecks.repoId))
    .where(and(...where))
    .orderBy(desc(s.prChecks.createdAt), desc(s.prChecks.id))
    .$dynamic();
  const rows = await (page ? q.limit(page.limit) : q);
  const ids = rows.map((r) => r.check.id);
  if (!ids.length) return [];
  const [results, skips] = await Promise.all([
    db.select().from(s.prCheckResults).where(inArray(s.prCheckResults.checkId, ids)),
    db.select({ checkId: s.prCheckSkips.checkId, n: count() }).from(s.prCheckSkips).where(inArray(s.prCheckSkips.checkId, ids)).groupBy(s.prCheckSkips.checkId),
  ]);
  const resultsBy = new Map<string, typeof results>();
  for (const r of results) resultsBy.set(r.checkId, [...(resultsBy.get(r.checkId) ?? []), r]);
  const skipBy = new Map(skips.map((x) => [x.checkId, x.n]));
  return rows.map((r) => ({ check: r.check, repo: r.repo, results: resultsBy.get(r.check.id) ?? [], skipped: skipBy.get(r.check.id) ?? 0, key: r.key }));
}

export function checkQueries(workspaceId: string) {
  const mineCheck = eq(s.prChecks.workspaceId, workspaceId);

  return {
    /** Pull request checks this incident's memory test has run in. */
    async checksForIncident(incidentId: string) {
      const db = await getDb();
      return db
        .select({ check: s.prChecks, result: s.prCheckResults })
        .from(s.prCheckResults)
        .innerJoin(s.memoryTests, eq(s.memoryTests.id, s.prCheckResults.memoryTestId))
        .innerJoin(s.prChecks, eq(s.prChecks.id, s.prCheckResults.checkId))
        .where(and(eq(s.memoryTests.incidentId, incidentId), eq(s.prChecks.workspaceId, workspaceId)))
        .orderBy(desc(s.prChecks.createdAt));
    },

    /** One row per pull request — its latest check — unless `history` asks for every check. Every row: prefer `checkPage`. */
    async checks(filter: { verdict?: s.CheckVerdict; history?: boolean } = {}): Promise<CheckListRow[]> {
      return strip(await checkList(workspaceId, filter));
    },

    /**
     * One page of checks, newest first: the latest check per pull request, or every check with `history`.
     * `limit` is 1–200 (default 50).
     */
    async checkPage(opts: { cursor?: string | null; limit?: number; history?: boolean; verdict?: s.CheckVerdict } = {}): Promise<Page<CheckListRow>> {
      const limit = clampLimit(opts.limit, 50);
      const rows = await checkList(workspaceId, { history: opts.history, verdict: opts.verdict }, { after: decodeCursor<string>("check", opts.cursor, "string"), limit: limit + 1 });
      const page = toPage(rows, limit, (r) => encodeCursor("check", r.key, r.check.id));
      return { rows: strip(page.rows), nextCursor: page.nextCursor };
    },

    async verdictCounts() {
      const db = await getDb();
      const rows = await db.select({ v: s.prChecks.verdict, n: count() }).from(s.prChecks).where(and(mineCheck, latestPerPr)).groupBy(s.prChecks.verdict);
      const out: Record<string, number> = { all: 0 };
      for (const r of rows) {
        const k = r.v ?? "running";
        out[k] = (out[k] ?? 0) + r.n;
        out.all += r.n;
      }
      return out;
    },

    async check(prNumber: number, repoName?: string) {
      const db = await getDb();
      const where: SQL[] = [eq(s.prChecks.workspaceId, workspaceId), eq(s.prChecks.prNumber, prNumber)];
      if (repoName) where.push(eq(s.repositories.name, repoName));
      const [row] = await db
        .select({ check: s.prChecks, repo: s.repositories })
        .from(s.prChecks)
        .innerJoin(s.repositories, eq(s.repositories.id, s.prChecks.repoId))
        .where(and(...where))
        .orderBy(desc(s.prChecks.createdAt))
        .limit(1);
      if (!row) return null;
      const results = await db
        .select({ result: s.prCheckResults, test: s.memoryTests, incident: s.incidents })
        .from(s.prCheckResults)
        .innerJoin(s.memoryTests, eq(s.memoryTests.id, s.prCheckResults.memoryTestId))
        .innerJoin(s.incidents, eq(s.incidents.id, s.memoryTests.incidentId))
        .where(eq(s.prCheckResults.checkId, row.check.id));
      const skips = await db
        .select({ skip: s.prCheckSkips, incident: s.incidents })
        .from(s.prCheckSkips)
        .innerJoin(s.incidents, eq(s.incidents.id, s.prCheckSkips.incidentId))
        .where(eq(s.prCheckSkips.checkId, row.check.id));
      const [fix] = await db.select().from(s.suggestedFixes).where(eq(s.suggestedFixes.checkId, row.check.id)).orderBy(desc(s.suggestedFixes.createdAt)).limit(1);
      const overrides = await db
        .select({ o: s.overrides, user: s.users })
        .from(s.overrides)
        .leftJoin(s.users, eq(s.users.id, s.overrides.userId))
        .where(eq(s.overrides.checkId, row.check.id));
      const order: Record<string, number> = { recur: 0, inconclusive: 1, safe: 2, skipped: 3 };
      results.sort((a, b) => order[a.result.verdict] - order[b.result.verdict] || b.incident.number - a.incident.number);
      return { ...row, results, skips, fix: fix ?? null, overrides };
    },

    async checkById(id: string): Promise<s.PrCheckRow | null> {
      const db = await getDb();
      const [c] = await db.select().from(s.prChecks).where(and(mineCheck, eq(s.prChecks.id, id)));
      return c ?? null;
    },

    /** Records an override and marks the check overridden, together or not at all. Null when the check is not in this workspace. */
    async overrideCheck(checkId: string, userId: string, reason: string): Promise<s.PrCheckRow | null> {
      const db = await getDb();
      return db.transaction(async (tx) => {
        const [check] = await tx.update(s.prChecks).set({ overridden: true }).where(and(mineCheck, eq(s.prChecks.id, checkId))).returning();
        if (!check) return null;
        await tx.insert(s.overrides).values({ checkId: check.id, userId, reason: reason.slice(0, 2000) });
        return check;
      });
    },
  };
}
