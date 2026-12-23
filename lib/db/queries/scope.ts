import { activityQueries } from "./activity";
import { auditQueries } from "./audit";
import { checkQueries } from "./checks";
import { drillQueries } from "./drills";
import { incidentQueries } from "./incidents";
import { integrationQueries } from "./integrations";
import { memoryQueries } from "./memory";
import { overviewQueries } from "./overview";
import { usageQueries } from "./usage";
import { workspaceQueries } from "./workspace";

export type { Page } from "./paging";
export type { ActivityRow } from "./activity";
export type { AuditListRow } from "./audit";
export type { CheckListRow } from "./checks";
export type { DrillDetail, DrillListRow } from "./drills";
export type { IncidentFilter, IncidentListRow } from "./incidents";
export type { MemoryListRow } from "./memory";
export type { OverviewDecision, OverviewSummary } from "./overview";
export type { WorkspaceSettings } from "./workspace";

/**
 * Every read and write for a signed-in request goes through here, so no query can
 * forget the workspace filter. The queries live beside this file, one file per topic;
 * use them through `scoped`, never on their own.
 *
 * Each write is limited to this workspace's rows, so a forged id from another workspace
 * changes nothing.
 */
export function scoped(workspaceId: string) {
  return {
    workspaceId,
    ...workspaceQueries(workspaceId),
    ...auditQueries(workspaceId),
    ...incidentQueries(workspaceId),
    ...memoryQueries(workspaceId),
    ...activityQueries(workspaceId),
    ...checkQueries(workspaceId),
    ...drillQueries(workspaceId),
    ...integrationQueries(workspaceId),
    ...usageQueries(workspaceId),
    ...overviewQueries(workspaceId),
  };
}
export type Scoped = ReturnType<typeof scoped>;
