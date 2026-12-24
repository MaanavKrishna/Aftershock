import { and, desc, eq, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { groupOf } from "@/lib/domain/drill";
import type { CloseUpload, DrillUpload } from "@/lib/drill/upload";
import { before, strip, tsKey } from "./keyset";
import { clampLimit, decodeCursor, encodeCursor, toPage, type Page } from "./paging";

/** One drill with how many past fixes it undid, and how many of those are gaps still open. */
export type DrillListRow = { drill: s.DrillRow; repo: s.RepositoryRow; total: number; gaps: number };
/** Old bugs nothing noticed in the newest drill of a repository, or of one folder of it. `proven`: how many are known to be real bugs. */
export type OpenGaps = { drillId: string; repoName: string; dir: string; gaps: number; proven: number };
export type DrillDetail = { drill: s.DrillRow; repo: s.RepositoryRow; results: (s.DrillResultRow & { stateByName: string | null })[] };

export function drillQueries(workspaceId: string) {
  const mine = eq(s.drills.workspaceId, workspaceId);
  const myResults = eq(s.drillResults.workspaceId, workspaceId);

  return {
    /** The repository with this GitHub name, whatever its case. Null when it isn't here or lost access. */
    async repoByFullName(fullName: string): Promise<s.RepositoryRow | null> {
      const db = await getDb();
      const [r] = await db.select().from(s.repositories).where(and(eq(s.repositories.workspaceId, workspaceId), isNull(s.repositories.archivedAt), sql`lower(${s.repositories.fullName}) = ${fullName.toLowerCase()}`));
      return r ?? null;
    },

    /** Stores a drill once. Each fix keeps the state it had in earlier drills of the repository. */
    async recordDrill(repoId: string, d: DrillUpload): Promise<{ id: string; duplicate: boolean } | null> {
      const db = await getDb();
      return db.transaction(async (tx) => {
        // One at a time for each repository, so a gap dismissed at this moment isn't opened again by accident.
        const [repo] = await tx.select({ id: s.repositories.id }).from(s.repositories).where(and(eq(s.repositories.workspaceId, workspaceId), eq(s.repositories.id, repoId))).for("update");
        if (!repo) return null;
        const startedAt = new Date(d.startedAt);
        const facts: s.DrillFacts = { ...d.searched, ...d.suite, ...(d.planned === undefined ? {} : { planned: d.planned }) };
        const [row] = await tx.insert(s.drills).values({ workspaceId, repoId, headSha: d.head, dir: d.dir ?? "", framework: d.framework, startedAt, durationMs: Math.min(2_147_483_647, Math.round(d.minutes * 60_000)), facts }).onConflictDoNothing().returning({ id: s.drills.id });
        if (!row) {
          const [was] = await tx.select({ id: s.drills.id }).from(s.drills).where(and(mine, eq(s.drills.repoId, repoId), eq(s.drills.headSha, d.head), eq(s.drills.startedAt, startedAt)));
          return { id: was.id, duplicate: true };
        }
        if (!d.results.length) return { id: row.id, duplicate: false };
        const before = await tx.selectDistinctOn([s.drillResults.fixSha]).from(s.drillResults).where(and(myResults, eq(s.drillResults.repoId, repoId), inArray(s.drillResults.fixSha, d.results.map((r) => r.sha))));
        const known = new Map(before.map((r) => [r.fixSha, { state: r.state, stateReason: r.stateReason, stateFrom: r.stateFrom, stateBy: r.stateBy, stateAt: r.stateAt, testPath: r.testPath }]));
        await tx.insert(s.drillResults).values(d.results.map((r) => ({ drillId: row.id, workspaceId, repoId, fixSha: r.sha, title: r.title, fixedOn: r.date, pr: r.pr ?? null, files: r.files, outcome: r.outcome, proven: r.proven, by: r.by, noticed: r.noticed, reason: r.reason ?? null, ...known.get(r.sha) })));
        return { id: row.id, duplicate: false };
      });
    },

    /** What `aftershock close` made of each gap. Fixes that no uploaded drill holds are counted and left out. */
    async recordClosed(repoId: string, results: CloseUpload["results"]): Promise<{ recorded: number; unknown: number }> {
      const db = await getDb();
      return db.transaction(async (tx) => {
        const here = and(myResults, eq(s.drillResults.repoId, repoId), inArray(s.drillResults.fixSha, results.map((r) => r.sha)));
        const rows = await tx.select({ sha: s.drillResults.fixSha, state: s.drillResults.state, from: s.drillResults.stateFrom, at: s.drillResults.stateAt, drilled: s.drills.startedAt }).from(s.drillResults).innerJoin(s.drills, eq(s.drills.id, s.drillResults.drillId)).where(here);
        const known = new Set(rows.map((r) => r.sha));
        // Closed once, but a later drill found the gap again: its test was never kept, so it is open for Close.
        const again = new Set(rows.filter((r) => r.state === "closed" && r.from === "close" && r.at && r.drilled > r.at).map((r) => r.sha));
        const stateAt = new Date();
        for (const r of results.filter((x) => known.has(x.sha))) {
          const fix = and(myResults, eq(s.drillResults.repoId, repoId), eq(s.drillResults.fixSha, r.sha));
          const byClose = { stateFrom: "close" as const, stateBy: null, stateAt };
          // What a person decided stands. Only a proven test changes it.
          const undecided = again.has(r.sha) ? fix : and(fix, eq(s.drillResults.state, "open"), or(isNull(s.drillResults.stateFrom), eq(s.drillResults.stateFrom, "close")));
          if (r.status === "closed") await tx.update(s.drillResults).set({ ...byClose, state: "closed", stateReason: null, testPath: r.test ?? null }).where(fix);
          else if (r.status === "caught") await tx.update(s.drillResults).set({ ...byClose, state: "closed", stateReason: "A test you have now already notices it" }).where(undecided);
          else if (r.status === "skipped") await tx.update(s.drillResults).set({ ...byClose, state: "dismissed", stateReason: r.reason || "Not worth a test" }).where(undecided);
          else await tx.update(s.drillResults).set({ ...(again.has(r.sha) ? { state: "open" as const, stateFrom: null, stateAt, testPath: null } : {}), stateReason: "aftershock close tried, and no test could be proven" }).where(again.has(r.sha) ? fix : and(fix, eq(s.drillResults.state, "open")));
        }
        return { recorded: known.size, unknown: results.length - known.size };
      });
    },

    /** Dismisses a gap or opens it again, in every drill of its repository. False when it isn't in this workspace. */
    async setGap(resultId: string, to: { state: "open" } | { state: "dismissed"; reason: string }, userId: string): Promise<boolean> {
      const db = await getDb();
      return db.transaction(async (tx) => {
        const [r] = await tx.select({ repoId: s.drillResults.repoId, fixSha: s.drillResults.fixSha }).from(s.drillResults).where(and(myResults, eq(s.drillResults.id, resultId)));
        if (!r) return false;
        await tx.select({ id: s.repositories.id }).from(s.repositories).where(eq(s.repositories.id, r.repoId)).for("update");
        await tx.update(s.drillResults).set({ state: to.state, stateReason: to.state === "dismissed" ? to.reason.slice(0, 600) : null, stateFrom: "person", stateBy: userId, stateAt: new Date() }).where(and(myResults, eq(s.drillResults.repoId, r.repoId), eq(s.drillResults.fixSha, r.fixSha)));
        return true;
      });
    },

    /** Open gaps by repository, most first. The same rule as `groupOf`, on the newest drill only: an older one may be out of date. */
    async openGaps(): Promise<OpenGaps[]> {
      const db = await getDb();
      const newest = db.selectDistinctOn([s.drills.repoId, s.drills.dir], { id: s.drills.id, repoId: s.drills.repoId, dir: s.drills.dir, startedAt: s.drills.startedAt }).from(s.drills).where(mine).orderBy(s.drills.repoId, s.drills.dir, desc(s.drills.startedAt), desc(s.drills.id)).as("newest");
      const rows = await db
        .select({ drillId: newest.id, repoName: s.repositories.name, dir: newest.dir, startedAt: newest.startedAt, outcome: s.drillResults.outcome, state: s.drillResults.state, stateAt: s.drillResults.stateAt })
        .from(newest)
        .innerJoin(s.repositories, and(eq(s.repositories.id, newest.repoId), isNull(s.repositories.archivedAt)))
        .innerJoin(s.drillResults, eq(s.drillResults.drillId, newest.id))
        .where(inArray(s.drillResults.outcome, ["through", "lead"]));
      const by = new Map<string, OpenGaps>();
      for (const r of rows.filter((x) => groupOf(x, x.startedAt) === "gap")) {
        const g = by.get(r.drillId) ?? { drillId: r.drillId, repoName: r.repoName, dir: r.dir, gaps: 0, proven: 0 };
        by.set(r.drillId, { ...g, gaps: g.gaps + 1, proven: g.proven + (r.outcome === "through" ? 1 : 0) });
      }
      return [...by.values()].sort((a, b) => b.gaps - a.gaps || a.repoName.localeCompare(b.repoName) || a.dir.localeCompare(b.dir));
    },

    /** One page of drills, newest first. `limit` is 1–200 (default 20). */
    async drillPage(opts: { cursor?: string | null; limit?: number; repoId?: string } = {}): Promise<Page<DrillListRow>> {
      const db = await getDb();
      const limit = clampLimit(opts.limit, 20);
      const after = decodeCursor<string>("drill", opts.cursor, "string");
      const where: SQL[] = [mine];
      if (opts.repoId) where.push(eq(s.drills.repoId, opts.repoId));
      if (after) where.push(before(s.drills.startedAt, s.drills.id, after.key, after.id, true));
      const rows = await db.select({ drill: s.drills, repo: s.repositories, key: tsKey(s.drills.startedAt) }).from(s.drills).innerJoin(s.repositories, eq(s.repositories.id, s.drills.repoId)).where(and(...where)).orderBy(desc(s.drills.startedAt), desc(s.drills.id)).limit(limit + 1);
      const page = toPage(rows, limit, (r) => encodeCursor("drill", r.key, r.drill.id));
      const ids = page.rows.map((r) => r.drill.id);
      const results = ids.length ? await db.select({ drillId: s.drillResults.drillId, outcome: s.drillResults.outcome, state: s.drillResults.state, stateAt: s.drillResults.stateAt }).from(s.drillResults).where(and(myResults, inArray(s.drillResults.drillId, ids))) : [];
      const listed = strip(page.rows).map((r) => {
        const own = results.filter((x) => x.drillId === r.drill.id);
        return { ...r, total: own.length, gaps: own.filter((x) => groupOf(x, r.drill.startedAt) === "gap").length };
      });
      return { rows: listed, nextCursor: page.nextCursor };
    },

    async drill(id: string): Promise<DrillDetail | null> {
      const db = await getDb();
      const [row] = await db.select({ drill: s.drills, repo: s.repositories }).from(s.drills).innerJoin(s.repositories, eq(s.repositories.id, s.drills.repoId)).where(and(mine, eq(s.drills.id, id)));
      if (!row) return null;
      const results = await db.select({ r: s.drillResults, name: s.users.name, login: s.users.login }).from(s.drillResults).leftJoin(s.users, eq(s.users.id, s.drillResults.stateBy)).where(and(myResults, eq(s.drillResults.drillId, id)));
      return { ...row, results: results.map((x) => ({ ...x.r, stateByName: x.name ?? x.login })) };
    },

    /** Repositories that have at least one drill, by name. */
    async drilledRepos(): Promise<{ id: string; name: string }[]> {
      const db = await getDb();
      return db.selectDistinct({ id: s.repositories.id, name: s.repositories.name }).from(s.drills).innerJoin(s.repositories, eq(s.repositories.id, s.drills.repoId)).where(mine).orderBy(s.repositories.name);
    },

    /** Every drill with its results, for the workspace export. */
    async allDrills(): Promise<(s.DrillRow & { results: s.DrillResultRow[] })[]> {
      const db = await getDb();
      const [drills, results] = await Promise.all([db.select().from(s.drills).where(mine).orderBy(desc(s.drills.startedAt)), db.select().from(s.drillResults).where(myResults)]);
      const by = new Map<string, s.DrillResultRow[]>();
      for (const r of results) by.set(r.drillId, [...(by.get(r.drillId) ?? []), r]);
      return drills.map((d) => ({ ...d, results: by.get(d.id) ?? [] }));
    },
  };
}
