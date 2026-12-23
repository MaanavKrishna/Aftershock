import { and, count, desc, eq, inArray, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { before, strip } from "./keyset";
import { clampLimit, decodeCursor, encodeCursor, toPage, type Page } from "./paging";

/** One memory test with its incident, repository, and how often it ran in (guarded) and blocked a pull request. */
export type MemoryListRow = { test: s.MemoryTestRow; incident: s.IncidentRow; repo: s.RepositoryRow; guarded: number; blocked: number };

export function memoryQueries(workspaceId: string) {
  const mineCheck = eq(s.prChecks.workspaceId, workspaceId);

  /** Memory tests by incident number (newest first) with how often each guarded and blocked a pull request. */
  async function memoryList(filter: { health?: s.MemoryTestRow["health"] }, page?: { after: { key: number; id: string } | null; limit: number }): Promise<(MemoryListRow & { key: number })[]> {
    const db = await getDb();
    const where: SQL[] = [eq(s.memoryTests.workspaceId, workspaceId)];
    if (filter.health) where.push(eq(s.memoryTests.health, filter.health));
    if (page?.after) where.push(before(s.incidents.number, s.memoryTests.id, page.after.key, page.after.id));
    const q = db
      .select({ test: s.memoryTests, incident: s.incidents, repo: s.repositories })
      .from(s.memoryTests)
      .innerJoin(s.incidents, eq(s.incidents.id, s.memoryTests.incidentId))
      .innerJoin(s.repositories, eq(s.repositories.id, s.memoryTests.repoId))
      .where(and(...where))
      .orderBy(desc(s.incidents.number), desc(s.memoryTests.id))
      .$dynamic();
    const rows = await (page ? q.limit(page.limit) : q);
    if (!rows.length) return [];
    const statWhere: SQL[] = [mineCheck];
    if (page) statWhere.push(inArray(s.prCheckResults.memoryTestId, rows.map((r) => r.test.id)));
    const stats = await db
      .select({ id: s.prCheckResults.memoryTestId, guarded: count(), blocked: sql<number>`count(*) filter (where ${s.prCheckResults.verdict} = 'recur')` })
      .from(s.prCheckResults)
      .innerJoin(s.prChecks, eq(s.prChecks.id, s.prCheckResults.checkId))
      .where(and(...statWhere))
      .groupBy(s.prCheckResults.memoryTestId);
    const by = new Map(stats.map((x) => [x.id, x]));
    return rows.map((r) => ({ ...r, guarded: Number(by.get(r.test.id)?.guarded ?? 0), blocked: Number(by.get(r.test.id)?.blocked ?? 0), key: r.incident.number }));
  }

  return {
    async memoryTestsForIncident(incidentId: string) {
      const db = await getDb();
      return db.select().from(s.memoryTests).where(and(eq(s.memoryTests.workspaceId, workspaceId), eq(s.memoryTests.incidentId, incidentId)));
    },

    async memoryForIncident(incidentId: string) {
      const db = await getDb();
      const [m] = await db.select().from(s.memoryTests).where(and(eq(s.memoryTests.workspaceId, workspaceId), eq(s.memoryTests.incidentId, incidentId)));
      return m ?? null;
    },

    /** Every memory test. Prefer `memoryPage`. */
    async memory(): Promise<MemoryListRow[]> {
      return strip(await memoryList({}));
    },

    /** One page of memory tests, newest incident first. `limit` is 1–200 (default 50). */
    async memoryPage(opts: { cursor?: string | null; limit?: number; health?: s.MemoryTestRow["health"] } = {}): Promise<Page<MemoryListRow>> {
      const limit = clampLimit(opts.limit, 50);
      const rows = await memoryList({ health: opts.health }, { after: decodeCursor<number>("memory", opts.cursor, "number"), limit: limit + 1 });
      const page = toPage(rows, limit, (r) => encodeCursor("memory", r.key, r.test.id));
      return { rows: strip(page.rows), nextCursor: page.nextCursor };
    },

    async memoryCountByRepo() {
      const db = await getDb();
      const rows = await db.select({ repoId: s.memoryTests.repoId, n: count() }).from(s.memoryTests).where(eq(s.memoryTests.workspaceId, workspaceId)).groupBy(s.memoryTests.repoId);
      return Object.fromEntries(rows.map((r) => [r.repoId, r.n]));
    },

    async memoryTest(id: string): Promise<s.MemoryTestRow | null> {
      const db = await getDb();
      const [t] = await db.select().from(s.memoryTests).where(and(eq(s.memoryTests.workspaceId, workspaceId), eq(s.memoryTests.id, id)));
      return t ?? null;
    },

    async releaseQuarantine(id: string): Promise<s.MemoryTestRow | null> {
      const db = await getDb();
      const [t] = await db
        .update(s.memoryTests)
        .set({ quarantined: false, quarantineReason: null, quarantinedAt: null })
        .where(and(eq(s.memoryTests.workspaceId, workspaceId), eq(s.memoryTests.id, id)))
        .returning();
      return t ?? null;
    },
  };
}
