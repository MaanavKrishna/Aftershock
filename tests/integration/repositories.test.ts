import { test, expect, afterEach } from "vitest";
import { eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { setGithubApi } from "@/lib/github/api";
import { refreshRepositories } from "@/lib/github/repositories";
import { ledgerWorld } from "../support/world";

afterEach(() => setGithubApi(null));

test("visibility and default branch follow GitHub; a repository that can't be read keeps what it had", async () => {
  const a = await ledgerWorld();
  const b = await ledgerWorld();
  const db = await getDb();
  for (const w of [a, b]) await db.update(s.workspaces).set({ installationId: Math.floor(Math.random() * 1e9) }).where(eq(s.workspaces.id, w.ws.id));
  setGithubApi({ repoDetails: async (_w, fullName) => (fullName === a.repo.fullName ? { isPrivate: false, defaultBranch: "master" } : null) });
  await refreshRepositories();
  expect((await db.select().from(s.repositories).where(eq(s.repositories.id, a.repo.id)))[0]).toMatchObject({ isPrivate: false, defaultBranch: "master" });
  expect((await db.select().from(s.repositories).where(eq(s.repositories.id, b.repo.id)))[0]).toMatchObject({ isPrivate: null, defaultBranch: "main" });
});
