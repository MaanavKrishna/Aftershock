import { and, eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { describe, expect, test } from "vitest";
import { POST } from "@/app/api/v1/drills/route";
import { GET as exportAll } from "@/app/api/v1/export/route";
import { hashToken, newToken } from "@/lib/crypto";
import { deleteRepository, deleteWorkspace } from "@/lib/data/lifecycle";
import { getDb } from "@/lib/db/client";
import { scoped } from "@/lib/db/queries/scope";
import * as s from "@/lib/db/schema";
import type { DrillUpload } from "@/lib/drill/upload";

const sha = (n: number) => n.toString(16).padStart(40, "0");
type Fix = DrillUpload["results"][number];
const fix = (n: number, more: Partial<Fix> = {}): Fix => ({ sha: sha(n), title: `Fix ${n}`, date: "2026-05-01", files: ["shop/cart.py"], outcome: "lead", proven: false, by: [], noticed: 0, ...more });

async function world(scope: "read" | "write" = "write") {
  const db = await getDb();
  const login = `drill-${crypto.randomUUID().slice(0, 8)}`;
  const [ws] = await db.insert(s.workspaces).values({ login, name: login }).returning();
  const [repo] = await db.insert(s.repositories).values({ workspaceId: ws.id, fullName: `${login}/Shop`, name: "Shop", cloneUrl: "https://github.com/x/shop.git", framework: "pytest", installCmd: "true" }).returning();
  const [user] = await db.insert(s.users).values({ githubId: crypto.randomUUID(), login: "someone" }).returning();
  const token = newToken();
  await db.insert(s.apiTokens).values({ workspaceId: ws.id, name: "ci", prefix: "x", hash: hashToken(token), scope });
  const post = async (body: unknown, headers: Record<string, string> = { authorization: `Bearer ${token}` }) => {
    const res = await POST(new NextRequest("http://x/api/v1/drills", { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) }));
    return { status: res.status, ...(await res.json()) };
  };
  const drill = (startedAt: string, results: Fix[], more: Partial<DrillUpload> = {}): DrillUpload => ({
    kind: "drill", repository: repo.fullName, head: sha(99), framework: "pytest", startedAt, minutes: 2.5,
    searched: { commits: 10, fixes: 5, movedOn: 1, shallow: false }, suite: { tests: 9, steady: 8, types: null }, results, ...more,
  });
  const close = (results: unknown[]) => ({ kind: "close", repository: repo.fullName, results });
  const rows = () => db.select().from(s.drillResults).where(eq(s.drillResults.workspaceId, ws.id));
  return { db, ws, repo, user, token, post, drill, close, rows, scope: scoped(ws.id) };
}
const DAY1 = "2026-12-01T10:00:00.000Z";
const DAY2 = "2026-12-02T10:00:00.000Z";

describe("POST /api/v1/drills", () => {
  test("stores a drill with what noticed each bug, and says where to see it", async () => {
    const w = await world();
    const r = await w.post(w.drill(DAY1, [fix(1), fix(2, { outcome: "own-test", proven: true, by: ["tests/t.py::test_a"], noticed: 1, pr: 12 })], { planned: 5, dir: "packages/api" }));
    expect(r).toMatchObject({ status: 201, duplicate: false, url: expect.stringMatching(/\/drills\/[\w-]+$/) });
    const got = await w.scope.drill(r.id);
    expect(got).toMatchObject({ repo: { id: w.repo.id }, drill: { headSha: sha(99), dir: "packages/api", durationMs: 150_000, facts: { commits: 10, steady: 8, planned: 5 } } });
    expect(got!.results.map((x) => [x.fixSha, x.outcome, x.by, x.pr, x.state]).sort()).toEqual([[sha(1), "lead", [], null, "open"], [sha(2), "own-test", ["tests/t.py::test_a"], 12, "open"]]);
  });

  test("the same drill sent twice is stored once", async () => {
    const w = await world();
    const first = await w.post(w.drill(DAY1, [fix(1)]));
    const again = await w.post(w.drill(DAY1, [fix(1)]));
    expect(again).toMatchObject({ status: 200, duplicate: true, id: first.id });
    expect(await w.rows()).toHaveLength(1);
  });

  test("two copies arriving together are stored once", async () => {
    const w = await world();
    const both = await Promise.all([w.post(w.drill(DAY1, [fix(1)])), w.post(w.drill(DAY1, [fix(1)]))]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(await w.rows()).toHaveLength(1);
  });

  test("an unknown repository is explained, whoever else has it", async () => {
    const [w, other] = [await world(), await world()];
    const r = await w.post({ ...w.drill(DAY1, [fix(1)]), repository: other.repo.fullName });
    expect(r).toMatchObject({ status: 404, error: expect.stringContaining(`${other.repo.fullName} isn't in this workspace`) });
    await w.db.update(s.repositories).set({ archivedAt: new Date() }).where(eq(s.repositories.id, w.repo.id));
    expect((await w.post(w.drill(DAY1, [fix(1)]))).status).toBe(404);
    expect(await other.rows()).toEqual([]);
  });

  test("GitHub names match whatever their case", async () => {
    const w = await world();
    expect((await w.post({ ...w.drill(DAY1, [fix(1)]), repository: w.repo.fullName.toLowerCase() })).status).toBe(201);
  });

  test("needs a token that can write, a valid body and a sensible size", async () => {
    const [w, reader] = [await world(), await world("read")];
    expect((await w.post(w.drill(DAY1, []), {})).status).toBe(401);
    expect((await reader.post(reader.drill(DAY1, []))).status).toBe(403);
    expect((await w.post("{")).status).toBe(400);
    expect(await w.post({ kind: "drill" })).toMatchObject({ status: 422, error: expect.stringContaining("repository") });
    expect((await w.post(JSON.stringify({ x: "y".repeat(1_100_000) }))).status).toBe(413);
  });
});

describe("what became of a gap", () => {
  test("a dismissed gap stays dismissed in later drills, and can be opened again", async () => {
    const w = await world();
    const first = await w.post(w.drill(DAY1, [fix(1), fix(2)]));
    const gap = (await w.scope.drill(first.id))!.results.find((r) => r.fixSha === sha(1))!;
    expect(await w.scope.setGap(gap.id, { state: "dismissed", reason: "Only wording" }, w.user.id)).toBe(true);
    const second = await w.post(w.drill(DAY2, [fix(1), fix(2), fix(3)]));
    const state = async (id: string) => Object.fromEntries((await w.scope.drill(id))!.results.map((r) => [Number(`0x${r.fixSha}`), r.state]));
    expect(await state(second.id)).toEqual({ 1: "dismissed", 2: "open", 3: "open" });
    expect((await w.scope.drill(second.id))!.results.find((r) => r.fixSha === sha(1))).toMatchObject({ stateReason: "Only wording", stateFrom: "person", stateBy: w.user.id });
    // Opening it in one drill opens it in all of them.
    expect(await w.scope.setGap(gap.id, { state: "open" }, w.user.id)).toBe(true);
    expect([(await state(first.id))[1], (await state(second.id))[1]]).toEqual(["open", "open"]);
  });

  test("nobody can change another workspace's gap", async () => {
    const [w, other] = [await world(), await world()];
    const d = await other.post(other.drill(DAY1, [fix(1)]));
    const [gap] = (await other.scope.drill(d.id))!.results;
    expect(await w.scope.setGap(gap.id, { state: "dismissed", reason: "x" }, w.user.id)).toBe(false);
    expect(await w.scope.drill(d.id)).toBeNull();
    expect((await other.rows())[0].state).toBe("open");
  });

  test("close records a proven test, a skipped fix and one it couldn't close", async () => {
    const w = await world();
    await w.post(w.drill(DAY1, [1, 2, 3, 4].map((n) => fix(n))));
    const r = await w.post(w.close([{ sha: sha(1), status: "closed", test: "tests/test_one.py" }, { sha: sha(2), status: "skipped", reason: "Only types" }, { sha: sha(3), status: "open" }, { sha: sha(4), status: "caught" }, { sha: sha(5), status: "open" }]));
    expect(r).toEqual({ status: 200, recorded: 4, unknown: 1 });
    const by = Object.fromEntries((await w.rows()).map((x) => [Number(`0x${x.fixSha}`), x]));
    expect(by[1]).toMatchObject({ state: "closed", testPath: "tests/test_one.py", stateFrom: "close", stateBy: null });
    expect(by[2]).toMatchObject({ state: "dismissed", stateReason: "Only types", stateFrom: "close" });
    expect(by[3]).toMatchObject({ state: "open", stateReason: expect.stringContaining("no test") });
    expect(by[4]).toMatchObject({ state: "closed", testPath: null });
  });

  test("close never overrules a person, except with a proven test", async () => {
    const w = await world();
    const d = await w.post(w.drill(DAY1, [fix(1), fix(2)]));
    for (const r of (await w.scope.drill(d.id))!.results) await w.scope.setGap(r.id, { state: "dismissed", reason: "Mine" }, w.user.id);
    await w.post(w.close([{ sha: sha(1), status: "skipped", reason: "Its own" }, { sha: sha(2), status: "closed", test: "t.py" }]));
    const by = Object.fromEntries((await w.rows()).map((x) => [Number(`0x${x.fixSha}`), x]));
    expect(by[1]).toMatchObject({ state: "dismissed", stateReason: "Mine", stateFrom: "person" });
    expect(by[2]).toMatchObject({ state: "closed", testPath: "t.py", stateFrom: "close" });
  });

  test.each([["caught", { state: "closed" }], ["skipped", { state: "dismissed" }], ["open", { state: "open", stateReason: expect.stringContaining("no test") }]])("a gap closed once and found again can be settled as %s", async (status, want) => {
    const w = await world();
    await w.post(w.drill(DAY1, [fix(1)]));
    await w.post(w.close([{ sha: sha(1), status: "closed", test: "t.py" }]));
    const later = new Date(Date.now() + 60_000).toISOString();
    await w.post(w.drill(later, [fix(1)]));
    await w.post(w.close([{ sha: sha(1), status, reason: "r" }]));
    for (const r of await w.rows()) expect(r).toMatchObject(want);
  });

  test("a skipped fix that a person opened again stays open when close skips it once more", async () => {
    const w = await world();
    const d = await w.post(w.drill(DAY1, [fix(1)]));
    const skip = w.close([{ sha: sha(1), status: "skipped", reason: "Only types" }]);
    await w.post(skip);
    await w.scope.setGap((await w.scope.drill(d.id))!.results[0].id, { state: "open" }, w.user.id);
    await w.post(skip);
    expect((await w.rows())[0]).toMatchObject({ state: "open", stateFrom: "person" });
  });
});

describe("lists and lifetime", () => {
  test("drills are listed newest first, a page at a time, with their gaps counted", async () => {
    const w = await world();
    await w.post(w.drill(DAY1, [fix(1), fix(2, { outcome: "tests", noticed: 1 })]));
    const later = await w.post(w.drill(DAY2, [fix(1), fix(3, { outcome: "through", proven: true })]));
    const page = await w.scope.drillPage({ limit: 1 });
    expect(page.rows.map((r) => [r.drill.id, r.total, r.gaps])).toEqual([[later.id, 2, 2]]);
    const next = await w.scope.drillPage({ limit: 1, cursor: page.nextCursor });
    expect(next.rows.map((r) => [r.total, r.gaps])).toEqual([[2, 1]]);
    expect(next.nextCursor).toBeNull();
    expect((await w.scope.drillPage({ repoId: "none" })).rows).toEqual([]);
  });

  test("they are part of the export, and go with their repository or workspace", async () => {
    const [w, gone] = [await world(), await world()];
    for (const x of [w, gone]) await x.post(x.drill(DAY1, [fix(1)]));
    const data = await (await exportAll(new NextRequest("http://x/api/v1/export", { headers: { authorization: `Bearer ${w.token}` } }))).json();
    expect(data.drills).toMatchObject([{ headSha: sha(99), results: [{ fixSha: sha(1) }] }]);
    await deleteRepository(w.ws.id, w.repo.id, null, "test", async () => undefined);
    await deleteWorkspace(gone.ws.id, null, async () => undefined);
    for (const x of [w, gone]) {
      expect(await x.rows()).toEqual([]);
      expect(await x.db.select().from(s.drills).where(and(eq(s.drills.workspaceId, x.ws.id)))).toEqual([]);
    }
  });
});
