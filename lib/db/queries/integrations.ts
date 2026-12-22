import { and, desc, eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";

export function integrationQueries(workspaceId: string) {
  return {
    async integrations() {
      const db = await getDb();
      return db.select().from(s.integrations).where(eq(s.integrations.workspaceId, workspaceId));
    },

    async deliveries(kind: string, limit = 8) {
      const db = await getDb();
      return db
        .select()
        .from(s.deliveries)
        .where(and(eq(s.deliveries.workspaceId, workspaceId), eq(s.deliveries.kind, kind)))
        .orderBy(desc(s.deliveries.createdAt))
        .limit(limit);
    },

    async notificationTargets() {
      const db = await getDb();
      return db.select().from(s.notificationTargets).where(eq(s.notificationTargets.workspaceId, workspaceId)).orderBy(desc(s.notificationTargets.createdAt));
    },

    async notificationLog(limit = 20) {
      const db = await getDb();
      return db
        .select({ id: s.notifications.id, event: s.notifications.event, status: s.notifications.status, attempts: s.notifications.attempts, lastError: s.notifications.lastError, createdAt: s.notifications.createdAt, target: s.notificationTargets.name, title: sql<string>`${s.notifications.payload}->>'title'` })
        .from(s.notifications)
        .innerJoin(s.notificationTargets, eq(s.notificationTargets.id, s.notifications.targetId))
        .where(eq(s.notifications.workspaceId, workspaceId))
        .orderBy(desc(s.notifications.createdAt))
        .limit(limit);
    },

    /** Creates or replaces an integration's config; the secret is kept unless a new one is given. */
    /** Leaving the secret out keeps the stored one; null removes it. */
    async upsertIntegration(kind: s.IntakeKind | "model", config: Record<string, string>, secretCiphertext?: string | null): Promise<void> {
      const db = await getDb();
      await db
        .insert(s.integrations)
        .values({ workspaceId, kind, config, secretCiphertext: secretCiphertext ?? null })
        .onConflictDoUpdate({ target: [s.integrations.workspaceId, s.integrations.kind], set: { config, ...(secretCiphertext !== undefined ? { secretCiphertext } : {}) } });
    },
  };
}
