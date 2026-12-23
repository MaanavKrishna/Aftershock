import { eq } from "drizzle-orm";
import { expect, test } from "vitest";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { DEMO_LOGIN, seedDemo } from "@/lib/db/seed";

test("two people who open an empty demo together share one workspace", async () => {
  const [a, b] = await Promise.all([seedDemo(), seedDemo()]);
  expect(a).toEqual(b);
  expect(await seedDemo()).toEqual(a);
  expect(await (await getDb()).select().from(s.workspaces).where(eq(s.workspaces.login, DEMO_LOGIN))).toHaveLength(1);
});
