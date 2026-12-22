import { pause } from "./pause";

/** Time travels running at once for one workspace during a backfill, so imports don't flood the runners. */
export const BACKFILL_CONCURRENCY = 3;
export const BACKFILL_MAX = 25;

type Issue = import("@/lib/github/issues").ImportableIssue;

async function listIssues(workspaceId: string, limit: number): Promise<{ prefix: string; issues: Issue[] }> {
  "use step";
  const { scoped } = await import("@/lib/db/queries/scope");
  const { listImportableIssues } = await import("@/lib/github/issues");
  const sc = scoped(workspaceId);
  const ws = await sc.workspace();
  if (!ws) return { prefix: "", issues: [] };
  return { prefix: ws.incidentPrefix, issues: (await listImportableIssues(sc)).slice(0, Math.min(limit, BACKFILL_MAX)) };
}

/** One issue per step: a step that is retried after a crash finds the incident it already created instead of losing it. */
async function importOne(workspaceId: string, prefix: string, issue: Issue): Promise<{ id: string; hasFix: boolean }> {
  "use step";
  const { and, eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { importIssueAsIncident } = await import("@/lib/incidents/create");
  const [known] = await (await getDb()).select().from(s.incidents).where(and(eq(s.incidents.workspaceId, workspaceId), eq(s.incidents.sourceRef, `${issue.repo}#${issue.number}`)));
  if (known) return { id: known.id, hasFix: Boolean(known.fixSha || known.fixPr) && known.status === "awaiting_fix" };
  const { row, hasFix } = await importIssueAsIncident(workspaceId, prefix, issue);
  return { id: row.id, hasFix };
}

async function travelling(workspaceId: string): Promise<number> {
  "use step";
  const { and, eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  return (await (await getDb()).select({ id: s.incidents.id }).from(s.incidents).where(and(eq(s.incidents.workspaceId, workspaceId), eq(s.incidents.status, "traveling")))).length;
}

async function startTravel(incidentId: string): Promise<void> {
  "use step";
  const { startTimeTravel } = await import("./start");
  await startTimeTravel(incidentId);
}

/** Imports the workspace's closed incident issues and proves the ones that have a fix, a few at a time. */
export async function backfill(workspaceId: string, limit: number): Promise<{ imported: number; travelling: number }> {
  "use workflow";
  const { prefix, issues } = await listIssues(workspaceId, limit);
  const imported: { id: string; hasFix: boolean }[] = [];
  for (const issue of issues) {
    // One issue that can't be imported must not strand the others.
    const one = await importOne(workspaceId, prefix, issue).catch(() => null);
    if (one) imported.push(one);
  }
  const queue = imported.filter((x) => x.hasFix);
  for (const x of queue) {
    for (let i = 0; i < 90 && (await travelling(workspaceId)) >= BACKFILL_CONCURRENCY; i++) await pause(60_000);
    await startTravel(x.id);
  }
  return { imported: imported.length, travelling: queue.length };
}
