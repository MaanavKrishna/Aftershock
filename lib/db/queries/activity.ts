import { and, asc, desc, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";

export type ActivityRow = typeof s.activity.$inferSelect;

export function activityQueries(workspaceId: string) {
  return {
    async trail(incidentId: string) {
      const db = await getDb();
      return db
        .select()
        .from(s.activity)
        .where(and(eq(s.activity.workspaceId, workspaceId), eq(s.activity.incidentId, incidentId)))
        .orderBy(asc(s.activity.createdAt));
    },

    /** Recent activity with the incident number for linking (the inbox). */
    async inbox(limit = 12) {
      const db = await getDb();
      return db
        .select({ id: s.activity.id, title: s.activity.title, detail: s.activity.detail, tone: s.activity.tone, createdAt: s.activity.createdAt, number: s.incidents.number })
        .from(s.activity)
        .leftJoin(s.incidents, eq(s.incidents.id, s.activity.incidentId))
        .where(eq(s.activity.workspaceId, workspaceId))
        .orderBy(desc(s.activity.createdAt))
        .limit(limit);
    },

    async activity(limit = 6) {
      const db = await getDb();
      return db.select().from(s.activity).where(eq(s.activity.workspaceId, workspaceId)).orderBy(desc(s.activity.createdAt)).limit(limit);
    },
  };
}
