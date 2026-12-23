import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { LEDGER_TEST } from "./fixtureRepo";
import { ledgerWorld } from "./world";

/** The ledger world with a proven memory test and the test-strength flag set. */
export async function provenWorld(code = LEDGER_TEST, flag = true) {
  const w = await ledgerWorld();
  const db = await getDb();
  await db.update(s.workspaces).set({ settings: { flags: { testStrength: flag } } }).where(eq(s.workspaces.id, w.ws.id));
  await db.update(s.incidents).set({ status: "proven", parentSha: w.git.parent }).where(eq(s.incidents.id, w.incident.id));
  const [mem] = await db.insert(s.memoryTests).values({ workspaceId: w.ws.id, incidentId: w.incident.id, repoId: w.repo.id, path: "tests/aftershock/test_inc_1.py", fn: "test_retry_is_rejected", code }).returning();
  const reload = async () => (await db.select().from(s.memoryTests).where(eq(s.memoryTests.id, mem.id)))[0];
  return { ...w, db, mem, reload };
}
