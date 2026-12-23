import { and, eq, gte, isNotNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";

const month = () => new Date().toISOString().slice(0, 7);

export function usageQueries(workspaceId: string) {
  const mineInc = eq(s.incidents.workspaceId, workspaceId);

  const api = {
    /** Distinct human pull request authors in the last 30 days (bots never count). */
    async activeCommitters() {
      const db = await getDb();
      const [row] = await db
        .select({ n: sql<number>`count(distinct ${s.prChecks.author})` })
        .from(s.prChecks)
        .where(and(eq(s.prChecks.workspaceId, workspaceId), eq(s.prChecks.authorIsBot, false), isNotNull(s.prChecks.author), gte(s.prChecks.createdAt, new Date(Date.now() - 30 * 86_400_000))));
      return Number(row?.n ?? 0);
    },

    async usage() {
      const db = await getDb();
      const [u] = await db.select().from(s.usage).where(and(eq(s.usage.workspaceId, workspaceId), eq(s.usage.month, month())));
      const [ws] = await db.select({ plan: s.workspaces.plan }).from(s.workspaces).where(eq(s.workspaces.id, workspaceId));
      const committers = await api.activeCommitters();
      const { allowanceMs } = await import("@/lib/billing/plans");
      return { sandboxCpuMs: u?.sandboxCpuMs ?? 0, drafts: u?.drafts ?? 0, allowanceMs: allowanceMs(ws?.plan ?? "free", committers), committers, plan: ws?.plan ?? "free" };
    },

    /** Sandbox time split by repository (pull request checks) plus time travel, for the usage bar. */
    async usageByRepo() {
      const db = await getDb();
      const since = new Date(month() + "-01T00:00:00Z");
      const checks = await db
        .select({ repo: s.repositories.name, ms: sql<number>`coalesce(sum(${s.prChecks.durationMs}), 0)` })
        .from(s.prChecks)
        .innerJoin(s.repositories, eq(s.repositories.id, s.prChecks.repoId))
        .where(and(eq(s.prChecks.workspaceId, workspaceId), eq(s.prChecks.runner, "sandbox"), gte(s.prChecks.createdAt, since)))
        .groupBy(s.repositories.name);
      const [travel] = await db
        .select({ ms: sql<number>`coalesce(sum(${s.timeTravelRuns.cpuMs}), 0)` })
        .from(s.timeTravelRuns)
        .innerJoin(s.incidents, eq(s.incidents.id, s.timeTravelRuns.incidentId))
        .where(and(mineInc, gte(s.timeTravelRuns.createdAt, since)));
      return { checks: checks.map((c) => ({ repo: c.repo, ms: Number(c.ms) })), travelMs: Number(travel?.ms ?? 0) };
    },
  };
  return api;
}
