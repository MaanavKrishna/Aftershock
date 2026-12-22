import { and, desc, eq, type SQL } from "drizzle-orm";
import { toCsv } from "@/lib/data/csv";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { before, strip, tsKey } from "./keyset";
import { clampLimit, decodeCursor, encodeCursor, toPage, type Page } from "./paging";

export type AuditListRow = { id: string; action: string; target: string; detail: string; createdAt: Date; actor: string | null };

export function auditQueries(workspaceId: string) {
  async function auditList(filter: { action?: string }, page?: { after: { key: string; id: string } | null; limit: number }): Promise<(AuditListRow & { key: string })[]> {
    const db = await getDb();
    const where: SQL[] = [eq(s.auditLog.workspaceId, workspaceId)];
    if (filter.action) where.push(eq(s.auditLog.action, filter.action));
    if (page?.after) where.push(before(s.auditLog.createdAt, s.auditLog.id, page.after.key, page.after.id, true));
    const q = db
      .select({ id: s.auditLog.id, action: s.auditLog.action, target: s.auditLog.target, detail: s.auditLog.detail, createdAt: s.auditLog.createdAt, actor: s.users.login, key: tsKey(s.auditLog.createdAt) })
      .from(s.auditLog)
      .leftJoin(s.users, eq(s.users.id, s.auditLog.actorUserId))
      .where(and(...where))
      .orderBy(desc(s.auditLog.createdAt), desc(s.auditLog.id))
      .$dynamic();
    return page ? q.limit(page.limit) : q;
  }

  return {
    async auditLog(limit: number): Promise<AuditListRow[]> {
      return strip(await auditList({}, { after: null, limit }));
    },

    /** The audit log, newest first, `limit` (1–200, default 100) entries at a time. `action` matches exactly, e.g. "token.created". */
    async auditPage(opts: { cursor?: string | null; limit?: number; action?: string } = {}): Promise<Page<AuditListRow>> {
      const limit = clampLimit(opts.limit, 100);
      const rows = await auditList({ action: opts.action }, { after: decodeCursor<string>("audit", opts.cursor, "string"), limit: limit + 1 });
      const page = toPage(rows, limit, (r) => encodeCursor("audit", r.key, r.id));
      return { rows: strip(page.rows), nextCursor: page.nextCursor };
    },

    /** The whole audit log as a file body, newest first: CSV (safe to open in a spreadsheet) or JSON. */
    async auditExport(format: "csv" | "json"): Promise<string> {
      const rows = strip(await auditList({}));
      if (format === "json") return JSON.stringify(rows.map((r) => ({ ...r, createdAt: r.createdAt.toISOString() })), null, 2);
      return toCsv(["time", "actor", "action", "target", "detail", "id"], rows.map((r) => [r.createdAt.toISOString(), r.actor ?? "", r.action, r.target, r.detail, r.id]));
    },
  };
}
