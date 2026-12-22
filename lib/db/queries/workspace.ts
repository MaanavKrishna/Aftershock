import { and, asc, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";

export type WorkspaceSettings = (typeof s.workspaces.$inferSelect)["settings"];

export function workspaceQueries(workspaceId: string) {
  return {
    async workspace() {
      const db = await getDb();
      const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, workspaceId));
      return w ?? null;
    },

    async me(userId: string) {
      const db = await getDb();
      const [row] = await db
        .select({ user: s.users, role: s.memberships.role })
        .from(s.memberships)
        .innerJoin(s.users, eq(s.users.id, s.memberships.userId))
        .where(and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, userId)));
      return row ?? null;
    },

    async workspacesFor(userId: string) {
      const db = await getDb();
      return db
        .select({ id: s.workspaces.id, name: s.workspaces.name })
        .from(s.memberships)
        .innerJoin(s.workspaces, eq(s.workspaces.id, s.memberships.workspaceId))
        .where(eq(s.memberships.userId, userId))
        .orderBy(asc(s.workspaces.name));
    },

    async members() {
      const db = await getDb();
      return db
        .select({ user: s.users, role: s.memberships.role })
        .from(s.memberships)
        .innerJoin(s.users, eq(s.users.id, s.memberships.userId))
        .where(eq(s.memberships.workspaceId, workspaceId))
        .orderBy(asc(s.users.login));
    },

    async repos() {
      const db = await getDb();
      return db.select().from(s.repositories).where(and(eq(s.repositories.workspaceId, workspaceId), isNull(s.repositories.archivedAt))).orderBy(asc(s.repositories.name));
    },

    async repo(id: string) {
      const db = await getDb();
      const [r] = await db.select().from(s.repositories).where(and(eq(s.repositories.workspaceId, workspaceId), eq(s.repositories.id, id)));
      return r ?? null;
    },

    async tokens() {
      const db = await getDb();
      return db.select().from(s.apiTokens).where(eq(s.apiTokens.workspaceId, workspaceId)).orderBy(desc(s.apiTokens.createdAt));
    },

    async updateRepo(id: string, patch: Partial<Pick<s.RepositoryRow, "runner" | "checkMode" | "installCmd">>): Promise<void> {
      const db = await getDb();
      await db.update(s.repositories).set(patch).where(and(eq(s.repositories.workspaceId, workspaceId), eq(s.repositories.id, id)));
    },

    /** Updates the workspace; `settings` gets the current settings and returns the new ones (read and write in one transaction, so concurrent saves never drop a key). */
    async updateWorkspace(patch: { name?: string; incidentPrefix?: string }, settings?: (current: WorkspaceSettings) => WorkspaceSettings): Promise<void> {
      const db = await getDb();
      await db.transaction(async (tx) => {
        let next: WorkspaceSettings | undefined;
        if (settings) {
          const [cur] = await tx.select({ settings: s.workspaces.settings }).from(s.workspaces).where(eq(s.workspaces.id, workspaceId)).for("update");
          next = settings(cur?.settings ?? {});
        }
        if (!next && !Object.keys(patch).length) return;
        await tx.update(s.workspaces).set({ ...patch, ...(next ? { settings: next } : {}) }).where(eq(s.workspaces.id, workspaceId));
      });
    },

    async createToken(t: { name: string; prefix: string; hash: string; scope: "read" | "write" }): Promise<void> {
      const db = await getDb();
      await db.insert(s.apiTokens).values({ workspaceId, ...t });
    },

    async revokeToken(id: string): Promise<void> {
      const db = await getDb();
      await db.delete(s.apiTokens).where(and(eq(s.apiTokens.workspaceId, workspaceId), eq(s.apiTokens.id, id)));
    },

    async setMemberRole(userId: string, role: "owner" | "admin" | "member" | "remove"): Promise<void> {
      const db = await getDb();
      const where = and(eq(s.memberships.workspaceId, workspaceId), eq(s.memberships.userId, userId));
      if (role === "remove") await db.delete(s.memberships).where(where);
      else await db.update(s.memberships).set({ role }).where(where);
    },
  };
}
