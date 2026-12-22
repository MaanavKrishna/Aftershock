import { sql, type SQLWrapper } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";

/** A timestamp as UTC text with microseconds, so a cursor round-trips exactly. */
export const tsKey = (col: AnyPgColumn) => sql<string>`to_char(${col} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
/** Rows strictly after the cursor in a (sort column desc, id desc) order. */
export const before = (col: SQLWrapper, idCol: SQLWrapper, key: string | number, id: string, ts = false) =>
  ts ? sql`(${col}, ${idCol}) < (${key}::timestamptz, ${id})` : sql`(${col}, ${idCol}) < (${key}, ${id})`;

/** Drops the internal sort key the cursor is built from. */
export const strip = <T extends { key: unknown }>(rows: T[]): Omit<T, "key">[] => rows.map(({ key: _k, ...rest }) => rest);
