import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { github } from "./api";

/**
 * Keeps each connected repository's visibility and default branch in step with GitHub. Webhooks update
 * both as they change; this daily pass covers missed deliveries and rows created before they were recorded.
 */
export async function refreshRepositories(limit = 1000): Promise<number> {
  const db = await getDb();
  const rows = await db
    .select({ r: s.repositories })
    .from(s.repositories)
    .innerJoin(s.workspaces, eq(s.workspaces.id, s.repositories.workspaceId))
    .where(and(isNull(s.repositories.archivedAt), isNotNull(s.workspaces.installationId)))
    .limit(limit);
  let updated = 0;
  for (const { r } of rows) {
    const d = await github.repoDetails(r.workspaceId, r.fullName).catch(() => null);
    if (!d || (d.isPrivate === r.isPrivate && d.defaultBranch === r.defaultBranch)) continue;
    await db.update(s.repositories).set(d).where(eq(s.repositories.id, r.id));
    updated++;
  }
  return updated;
}
