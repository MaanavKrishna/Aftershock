import { describe, test, expect } from "vitest";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { hashToken, newToken } from "@/lib/crypto";
import { GET as listIncidents, POST as createIncident } from "@/app/api/v1/incidents/route";
import { POST as report } from "@/app/api/v1/checks/report/route";
import { GET as lessons } from "@/app/api/v1/lessons/route";
import { LEDGER_TEST } from "../support/fixtureRepo";

async function tokenWorld(scope: "read" | "write" = "write") {
  const db = await getDb();
  const login = `api-${crypto.randomUUID().slice(0, 8)}`;
  const [ws] = await db.insert(s.workspaces).values({ login, name: login }).returning();
  const [repo] = await db.insert(s.repositories).values({ workspaceId: ws.id, fullName: `${login}/ledger`, name: "ledger", cloneUrl: "https://github.com/x/ledger.git", framework: "pytest", installCmd: "pip install -r requirements.txt", runner: "actions" }).returning();
  const token = newToken();
  await db.insert(s.apiTokens).values({ workspaceId: ws.id, name: "ci", prefix: "x", hash: hashToken(token), scope });
  const auth = { authorization: `Bearer ${token}` };
  return { db, ws, repo, auth };
}

describe("HTTP API", () => {
  test("requests without a valid token are refused", async () => {
    expect((await listIncidents(new NextRequest("http://x/api/v1/incidents"))).status).toBe(401);
    expect((await listIncidents(new NextRequest("http://x/api/v1/incidents", { headers: { authorization: "Bearer as_live_nope" } }))).status).toBe(401);
  });

  test("a token lists only its workspace's incidents and can create one", async () => {
    const w = await tokenWorld();
    const created = await createIncident(new NextRequest("http://x/api/v1/incidents", { method: "POST", headers: { ...w.auth, "content-type": "application/json" }, body: JSON.stringify({ title: "Retry charged twice", repository: "ledger", observed: "two payments", expected: "one payment" }) }));
    expect(created.status).toBe(201);
    const list = await (await listIncidents(new NextRequest("http://x/api/v1/incidents", { headers: w.auth }))).json();
    expect(list.incidents.map((i: { title: string }) => i.title)).toEqual(["Retry charged twice"]);
    const [tok] = await w.db.select().from(s.apiTokens).where(eq(s.apiTokens.workspaceId, w.ws.id));
    expect(tok.lastUsedAt).not.toBeNull();
  });

  test("an Actions runner report completes the waiting check with real verdicts", async () => {
    const w = await tokenWorld();
    const [inc] = await w.db.insert(s.incidents).values({ workspaceId: w.ws.id, repoId: w.repo.id, number: 1, title: "Retry charged twice", source: "form", status: "proven", watchedFiles: ["ledger.py"] }).returning();
    await w.db.insert(s.memoryTests).values({ workspaceId: w.ws.id, incidentId: inc.id, repoId: w.repo.id, path: "tests/aftershock/test_inc_1.py", fn: "test_retry", code: LEDGER_TEST });
    const [check] = await w.db.insert(s.prChecks).values({ workspaceId: w.ws.id, repoId: w.repo.id, prNumber: 5, title: "refactor", headSha: "abc1234", baseSha: "def5678", changedFiles: ["ledger.py"], status: "running", runner: "actions" }).returning();
    const body = { repository: w.repo.fullName, pr: 5, head: "abc1234", results: [{ path: "tests/aftershock/test_inc_1.py", runs: [{ outcome: "failed", durationMs: 4, message: `assert 201 == 400 ${"x".repeat(5_000)}` }, { outcome: "failed", durationMs: 4 }, { outcome: "failed", durationMs: 4 }] }] };
    const res = await report(new NextRequest("http://x/api/v1/checks/report", { method: "POST", headers: { ...w.auth, "content-type": "application/json" }, body: JSON.stringify(body) }));
    expect(res.status).toBe(200);
    const [after] = await w.db.select().from(s.prChecks).where(eq(s.prChecks.id, check.id));
    expect(after).toMatchObject({ status: "done", verdict: "recur", runner: "actions" });
  });

  test("a pull request that deletes a memory test can't turn the check green", async () => {
    const w = await tokenWorld();
    const [inc] = await w.db.insert(s.incidents).values({ workspaceId: w.ws.id, repoId: w.repo.id, number: 1, title: "Retry charged twice", source: "form", status: "proven", watchedFiles: ["ledger.py"] }).returning();
    await w.db.insert(s.memoryTests).values({ workspaceId: w.ws.id, incidentId: inc.id, repoId: w.repo.id, path: "tests/aftershock/test_inc_1.py", fn: "test_retry", code: LEDGER_TEST, botPrState: "merged" });
    const send = async (pr: number, changedFiles: string[]) => {
      await w.db.insert(s.prChecks).values({ workspaceId: w.ws.id, repoId: w.repo.id, prNumber: pr, title: "refactor", headSha: "abc1234", baseSha: "def5678", changedFiles, status: "running", runner: "actions" });
      return (await report(new NextRequest("http://x/api/v1/checks/report", { method: "POST", headers: { ...w.auth, "content-type": "application/json" }, body: JSON.stringify({ repository: w.repo.fullName, pr, head: "abc1234", results: [] }) }))).json();
    };
    expect((await send(5, ["ledger.py", "tests/aftershock/test_inc_1.py"])).verdict).toBe("inconclusive");
    expect((await send(6, ["ledger.py"])).verdict).toBe("inconclusive");
    expect((await send(7, ["README.md"])).verdict).toBe("skipped");
  });

  test("results only count for the test that was proven, on the commit that ran it", async () => {
    const w = await tokenWorld();
    const { setGithubApi } = await import("@/lib/github/api");
    const { testHash } = await import("@/lib/domain/testHash");
    const [inc] = await w.db.insert(s.incidents).values({ workspaceId: w.ws.id, repoId: w.repo.id, number: 1, title: "Retry charged twice", source: "form", status: "proven", watchedFiles: ["ledger.py"] }).returning();
    const path = "tests/aftershock/test_inc_1.py";
    await w.db.insert(s.memoryTests).values({ workspaceId: w.ws.id, incidentId: inc.id, repoId: w.repo.id, path, fn: "test_retry", code: LEDGER_TEST, botPrState: "merged" });
    const push = async (pr: number, headSha: string, changedFiles: string[]) => (await w.db.insert(s.prChecks).values({ workspaceId: w.ws.id, repoId: w.repo.id, prNumber: pr, title: "t", headSha, baseSha: "def5678", changedFiles, status: "running", runner: "actions" }).returning())[0];
    const send = async (pr: number, head: string, results: unknown[], extra = {}) => (await report(new NextRequest("http://x/api/v1/checks/report", { method: "POST", headers: { ...w.auth, "content-type": "application/json" }, body: JSON.stringify({ repository: w.repo.fullName, pr, head, results, ...extra }) }))).json();
    const passed = [{ outcome: "passed", durationMs: 1 }];
    await push(5, "aaa1111", ["ledger.py", path]);
    expect((await send(5, "aaa1111", [{ path, runs: passed, hash: testHash("assert True") }])).verdict).toBe("inconclusive");
    await push(6, "aaa2222", [path]); // Aftershock's own pull request, adding the proven test as it is
    expect((await send(6, "aaa2222", [{ path, runs: passed, hash: testHash(`${LEDGER_TEST}\n`) }])).verdict).toBe("safe");
    expect((await send(6, "aaa2222", [{ path, runs: [] }])).error).toBeTruthy();
    // An earlier push's late report leaves the newer push's check alone.
    const newer = await push(8, "bbb2222", ["ledger.py"]);
    setGithubApi({ prFiles: async () => ({ files: ["README.md"], diff: "", count: 1, truncated: false }) });
    await send(8, "bbb1111", [{ path, runs: passed }], { prHead: true });
    expect((await w.db.select().from(s.prChecks).where(eq(s.prChecks.id, newer.id)))[0].status).toBe("running");
    // With no idea what changed, nothing is green.
    setGithubApi({ prFiles: async () => { throw new Error("403"); } });
    expect((await send(9, "ccc1111", [{ path, runs: passed }], { prHead: true })).verdict).toBe("inconclusive");
    setGithubApi(null);
  });

  test("past fixes behind the changed lines reach the comment, and never the verdict", async () => {
    const w = await tokenWorld();
    const { setGithubApi } = await import("@/lib/github/api");
    const [inc] = await w.db.insert(s.incidents).values({ workspaceId: w.ws.id, repoId: w.repo.id, number: 1, title: "Retry charged twice", source: "form", status: "proven", watchedFiles: ["ledger.py"] }).returning();
    const path = "tests/aftershock/test_inc_1.py";
    await w.db.insert(s.memoryTests).values({ workspaceId: w.ws.id, incidentId: inc.id, repoId: w.repo.id, path, fn: "test_retry", code: LEDGER_TEST, botPrState: "merged" });
    const comments: string[] = [];
    setGithubApi({ prFiles: async () => ({ files: ["ledger.py"], diff: "", count: 1, truncated: false }), completeCheckRun: async () => undefined, upsertComment: async (_w: string, _r: string, _p: number, body: string) => (comments.push(body), 1) });
    const send = async (pr: number, pastFixes: unknown) => (await report(new NextRequest("http://x/api/v1/checks/report", { method: "POST", headers: { ...w.auth, "content-type": "application/json" }, body: JSON.stringify({ repository: w.repo.fullName, pr, head: "abc1234", results: [{ path, runs: [{ outcome: "passed", durationMs: 1 }] }], pastFixes }) }))).json();
    const fix = { sha: "a".repeat(40), date: "2026-05-01", title: "Fix @team `x`", files: ["ledger.py"] };
    expect((await send(1, [fix])).verdict).toBe("safe");
    expect(comments[0]).toContain("- `Fix @team 'x'` · [aaaaaaa](");
    // A list the server can't read, or none at all, costs nothing but the section.
    expect((await send(2, [{ ...fix, sha: "nope" }])).verdict).toBe("safe");
    expect((await send(3, undefined)).verdict).toBe("safe");
    expect(comments).toHaveLength(3);
    expect(comments.slice(1).join()).not.toContain("<details>");
    setGithubApi(null);
  });

  test("a report about another workspace's repository is refused", async () => {
    const w = await tokenWorld();
    const res = await report(new NextRequest("http://x/api/v1/checks/report", { method: "POST", headers: { ...w.auth, "content-type": "application/json" }, body: JSON.stringify({ repository: "someone/else", pr: 1, head: "abc1234", results: [] }) }));
    expect(res.status).toBe(404);
  });

  test("LESSONS.md is markdown", async () => {
    const w = await tokenWorld();
    const res = await lessons(new NextRequest("http://x/api/v1/lessons", { headers: w.auth }));
    expect(res.headers.get("content-type")).toMatch(/text\/markdown/);
    expect(await res.text()).toMatch(/^# Lessons from production/);
  });

  test("read-only tokens can read but not write", async () => {
    const w = await tokenWorld("read");
    expect((await listIncidents(new NextRequest("http://x/api/v1/incidents", { headers: w.auth }))).status).toBe(200);
    const created = await createIncident(new NextRequest("http://x/api/v1/incidents", { method: "POST", headers: { ...w.auth, "content-type": "application/json" }, body: JSON.stringify({ title: "Retry charged twice", repository: "ledger" }) }));
    expect(created.status).toBe(403);
    expect((await report(new NextRequest("http://x/api/v1/checks/report", { method: "POST", headers: { ...w.auth, "content-type": "application/json" }, body: "{}" }))).status).toBe(403);
  });
});


describe("sessions after access is removed", () => {
  test("a browser session stops working as soon as the member is removed", async () => {
    const { signSession } = await import("@/lib/auth/token");
    const { isMember } = await import("@/lib/auth/membership");
    const db = await getDb();
    const w = await tokenWorld();
    const [u] = await db.insert(s.users).values({ githubId: String(Math.floor(Math.random() * 1e9)), login: `m-${crypto.randomUUID().slice(0, 6)}` }).returning();
    await db.insert(s.memberships).values({ userId: u.id, workspaceId: w.ws.id, role: "member" });
    const { startSession } = await import("@/lib/auth/sessions");
    const cookie = `as_session=${await signSession(await startSession(u.id, w.ws.id, "test"))}`;
    expect(await isMember({ userId: u.id, workspaceId: w.ws.id })).toBe(true);
    expect((await listIncidents(new NextRequest("http://x/api/v1/incidents", { headers: { cookie } }))).status).toBe(200);
    await db.delete(s.memberships).where(eq(s.memberships.userId, u.id));
    expect(await isMember({ userId: u.id, workspaceId: w.ws.id })).toBe(false);
    expect((await listIncidents(new NextRequest("http://x/api/v1/incidents", { headers: { cookie } }))).status).toBe(401);
  });
});
