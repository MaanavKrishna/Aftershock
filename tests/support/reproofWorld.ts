import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { LEDGER_TEST } from "./fixtureRepo";
import { ledgerWorld } from "./world";

/** The ledger world with a proven memory test, the re-proof flag on, and a way to commit later changes. */
export async function provenWorld(code = LEDGER_TEST) {
  const w = await ledgerWorld();
  const db = await getDb();
  await db.update(s.workspaces).set({ settings: { flags: { reproof: true } } }).where(eq(s.workspaces.id, w.ws.id));
  await db.update(s.incidents).set({ status: "proven", parentSha: w.git.parent }).where(eq(s.incidents.id, w.incident.id));
  const [mem] = await db.insert(s.memoryTests).values({ workspaceId: w.ws.id, incidentId: w.incident.id, repoId: w.repo.id, path: "tests/aftershock/test_inc_1.py", fn: "test_retry_is_rejected", code }).returning();
  const reload = async () => (await db.select().from(s.memoryTests).where(eq(s.memoryTests.id, mem.id)))[0];
  const commit = (file: string, content: string) => {
    fs.writeFileSync(path.join(w.git.dir, file), content);
    execFileSync("git", ["-C", w.git.dir, "commit", "-qam", "later change"]);
  };
  return { ...w, mem, reload, commit };
}
