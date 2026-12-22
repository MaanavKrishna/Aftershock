import { and, asc, count, desc, eq, inArray, isNull, sql, type SQL } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { faultLines } from "@/lib/domain/faultlines";
import { before, strip } from "./keyset";
import { clampLimit, decodeCursor, encodeCursor, toPage, type Page } from "./paging";

export type IncidentFilter = { status?: s.IncidentStatus; source?: s.IncidentSource };

/** One incident on a list: its repository (unless archived) and its latest time travel attempt. */
export type IncidentListRow = { incident: s.IncidentRow; repo: s.RepositoryRow | undefined; run: s.TimeTravelRunRow | undefined };

/** Incidents (newest number first) with their repository and latest attempt: two queries, whatever the count. `where` must hold the workspace condition. */
export async function incidentList(workspaceId: string, where: SQL, limit?: number): Promise<(IncidentListRow & { key: number })[]> {
  const db = await getDb();
  const q = db
    .select({ incident: s.incidents, repo: s.repositories })
    .from(s.incidents)
    .leftJoin(s.repositories, and(eq(s.repositories.id, s.incidents.repoId), eq(s.repositories.workspaceId, workspaceId), isNull(s.repositories.archivedAt)))
    .where(where)
    .orderBy(desc(s.incidents.number), desc(s.incidents.id))
    .$dynamic();
  const rows = await (limit === undefined ? q : q.limit(limit));
  if (!rows.length) return [];
  // Latest attempt per incident, in SQL. A page asks by id; a full list by the same filter (no huge IN list).
  const which =
    limit === undefined
      ? inArray(s.timeTravelRuns.incidentId, db.select({ id: s.incidents.id }).from(s.incidents).where(where))
      : inArray(s.timeTravelRuns.incidentId, rows.map((r) => r.incident.id));
  const runs = await db.selectDistinctOn([s.timeTravelRuns.incidentId]).from(s.timeTravelRuns).where(which).orderBy(s.timeTravelRuns.incidentId, desc(s.timeTravelRuns.attempt), desc(s.timeTravelRuns.createdAt));
  const latest = new Map(runs.map((r) => [r.incidentId, r]));
  return rows.map((r) => ({ incident: r.incident, repo: r.repo ?? undefined, run: latest.get(r.incident.id), key: r.incident.number }));
}

export function incidentQueries(workspaceId: string) {
  const mineInc = eq(s.incidents.workspaceId, workspaceId);

  const incidentWhere = (filter: IncidentFilter & { repo?: string }): SQL => {
    const where: SQL[] = [mineInc];
    if (filter.status) where.push(eq(s.incidents.status, filter.status));
    if (filter.source) where.push(eq(s.incidents.source, filter.source));
    if (filter.repo) where.push(eq(s.incidents.repoId, filter.repo));
    return and(...where)!;
  };

  const api = {
    async getIncident(number: number) {
      const db = await getDb();
      const [row] = await db.select().from(s.incidents).where(and(mineInc, eq(s.incidents.number, number)));
      return row ?? null;
    },

    async getIncidentById(id: string) {
      const db = await getDb();
      const [row] = await db.select().from(s.incidents).where(and(mineInc, eq(s.incidents.id, id)));
      return row ?? null;
    },

    async listIncidents(filter: IncidentFilter) {
      const db = await getDb();
      return db.select().from(s.incidents).where(incidentWhere(filter)).orderBy(desc(s.incidents.number));
    },

    /** Incidents with their repo name and the latest attempt's results. Every row: prefer `incidentPage`. */
    async incidentRows(filter: IncidentFilter): Promise<IncidentListRow[]> {
      return strip(await incidentList(workspaceId, incidentWhere(filter)));
    },

    /**
     * One page of incidents, newest number first, each with its repository and latest attempt.
     * `repo` is a repository id. `limit` is 1–200 (default 50). Pass `nextCursor` back as `cursor` for the next page.
     */
    async incidentPage(opts: IncidentFilter & { repo?: string; cursor?: string | null; limit?: number } = {}): Promise<Page<IncidentListRow>> {
      const limit = clampLimit(opts.limit, 50);
      const after = decodeCursor<number>("incident", opts.cursor, "number");
      const where = incidentWhere(opts);
      const rows = await incidentList(workspaceId, after ? and(where, before(s.incidents.number, s.incidents.id, after.key, after.id))! : where, limit + 1);
      const page = toPage(rows, limit, (r) => encodeCursor("incident", r.key, r.incident.id));
      return { rows: strip(page.rows), nextCursor: page.nextCursor };
    },

    async statusCounts() {
      const db = await getDb();
      const rows = await db.select({ status: s.incidents.status, n: count() }).from(s.incidents).where(mineInc).groupBy(s.incidents.status);
      const out: Record<string, number> = { all: 0 };
      for (const r of rows) {
        out[r.status] = r.n;
        out.all += r.n;
      }
      return out;
    },

    async nextIncidentNumber() {
      const db = await getDb();
      const [{ max }] = await db.select({ max: sql<number | null>`max(${s.incidents.number})` }).from(s.incidents).where(mineInc);
      return (max ?? 0) + 1;
    },

    async runs(incidentId: string) {
      const db = await getDb();
      const inc = await api.getIncidentById(incidentId);
      if (!inc) return [];
      return db.select().from(s.timeTravelRuns).where(eq(s.timeTravelRuns.incidentId, inc.id)).orderBy(asc(s.timeTravelRuns.attempt));
    },

    async notes(incidentId: string) {
      const db = await getDb();
      if (!(await api.getIncidentById(incidentId))) return [];
      return db
        .select({ note: s.notes, user: s.users })
        .from(s.notes)
        .leftJoin(s.users, eq(s.users.id, s.notes.userId))
        .where(eq(s.notes.incidentId, incidentId))
        .orderBy(asc(s.notes.createdAt));
    },

    async faultLines() {
      const incidents = await api.listIncidents({});
      return faultLines(incidents);
    },

    async updateIncident(id: string, patch: Partial<Omit<typeof s.incidents.$inferInsert, "id" | "workspaceId" | "number">>): Promise<s.IncidentRow | null> {
      const db = await getDb();
      const [row] = await db.update(s.incidents).set(patch).where(and(mineInc, eq(s.incidents.id, id))).returning();
      return row ?? null;
    },

    /** Adds a note to one of this workspace's incidents. False when the incident is not here. */
    async addNote(incidentId: string, userId: string, text: string): Promise<boolean> {
      if (!(await api.getIncidentById(incidentId))) return false;
      const db = await getDb();
      await db.insert(s.notes).values({ incidentId, userId, text: text.slice(0, 4000) });
      return true;
    },
  };
  return api;
}
