import { describe, test, expect, beforeEach } from "vitest";
import { and, eq } from "drizzle-orm";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { handleGithubEvent } from "@/lib/github/webhook";
import { setGithubApi } from "@/lib/github/api";
import { setStartOverride } from "@/lib/workflows/start";

let started: { kind: string; id: string }[] = [];
const login = () => `org-${crypto.randomUUID().slice(0, 8)}`;

beforeEach(() => {
  started = [];
  setStartOverride((kind, id) => void started.push({ kind, id }));
  setGithubApi({
    detectFramework: async () => ({ framework: "pytest", install: "pip install -r requirements.txt", language: "Python" }),
    closingCommit: async () => ({ sha: "aa86f56aa86f56aa86f56aa86f56aa86f56aa86f" }),
    prFiles: async () => ({ files: ["app/services/payment_service.py"], diff: "-guard" }),
    repoDetails: async () => ({ isPrivate: false, defaultBranch: "master" }),
    createCheckRun: async () => 555,
    compareFiles: async () => ({ files: ["app/services/payment_service.py"], diff: "-guard" }),
  });
});

let inst = 1000;
async function installed(org: string) {
  inst = Math.floor(Math.random() * 1e9);
  await handleGithubEvent("installation", { action: "created", installation: { id: inst, account: { login: org, id: 7, type: "Organization" } }, repositories: [{ id: 1, name: "ecommerce-api", full_name: `${org}/ecommerce-api`, private: false }], sender: { id: 99, login: "dev" } });
  const db = await getDb();
  const [ws] = await db.select().from(s.workspaces).where(eq(s.workspaces.login, org));
  const [repo] = await db.select().from(s.repositories).where(eq(s.repositories.workspaceId, ws.id));
  return { db, ws, repo };
}

describe("GitHub webhooks", () => {
  test("installing the app creates the workspace and its repositories", async () => {
    const org = login();
    const { ws, repo } = await installed(org);
    expect(ws.installationId).toBe(inst);
    expect(repo).toMatchObject({ fullName: `${org}/ecommerce-api`, framework: "pytest", cloneUrl: `https://github.com/${org}/ecommerce-api.git`, isPrivate: false, defaultBranch: "master" });
  });

  test("a renamed default branch is followed from the next delivery", async () => {
    const org = login();
    const { db, repo } = await installed(org);
    await handleGithubEvent("push", { installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api`, default_branch: "trunk" } });
    expect((await db.select().from(s.repositories).where(eq(s.repositories.id, repo.id)))[0].defaultBranch).toBe("trunk");
  });

  test("a closed issue labelled incident is imported with its fix and starts time travel", async () => {
    const org = login();
    const { db, ws } = await installed(org);
    await handleGithubEvent("issues", { action: "closed", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api` }, issue: { number: 41, title: "Payment retry charged twice", body: "Customer charged twice after retry", labels: [{ name: "incident" }] } });
    const [inc] = await db.select().from(s.incidents).where(eq(s.incidents.workspaceId, ws.id));
    expect(inc).toMatchObject({ title: "Payment retry charged twice", source: "issue", sourceRef: "ecommerce-api#41", fixSha: "aa86f56aa86f56aa86f56aa86f56aa86f56aa86f" });
    expect(started).toEqual([{ kind: "timeTravel", id: inc.id }]);
  });

  test("a closed issue without the label is ignored", async () => {
    const org = login();
    const { db, ws } = await installed(org);
    await handleGithubEvent("issues", { action: "closed", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api` }, issue: { number: 3, title: "Typo", body: "", labels: [{ name: "docs" }] } });
    expect(await db.select().from(s.incidents).where(eq(s.incidents.workspaceId, ws.id))).toEqual([]);
  });

  test("a merged PR that says “Fixes INC-n” links the fix and starts time travel", async () => {
    const org = login();
    const { db, ws, repo } = await installed(org);
    const [inc] = await db.insert(s.incidents).values({ workspaceId: ws.id, repoId: repo.id, number: 16, title: "IntegrityError", source: "sentry", status: "awaiting_fix" }).returning();
    await handleGithubEvent("pull_request", { action: "closed", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api` }, pull_request: { number: 60, merged: true, merge_commit_sha: "beefbeefbeefbeefbeefbeefbeefbeefbeefbeef", title: "fix: dedupe orders", body: "Fixes INC-16", head: { ref: "fix/orders", sha: "x" }, base: { sha: "y" } } });
    const [after] = await db.select().from(s.incidents).where(eq(s.incidents.id, inc.id));
    expect(after).toMatchObject({ fixSha: "beefbeefbeefbeefbeefbeefbeefbeefbeefbeef", fixPr: 60 });
    expect(started).toEqual([{ kind: "timeTravel", id: inc.id }]);
  });

  test("an opened PR creates a check and starts it", async () => {
    const org = login();
    const { db, ws } = await installed(org);
    await handleGithubEvent("pull_request", { action: "opened", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api` }, pull_request: { number: 214, title: "refactor: simplify payment service", body: "", head: { ref: "refactor", sha: "7c41e0b7c41e0b7c41e0b7c41e0b7c41e0b7c41e" }, base: { sha: "aa86f56aa86f56aa86f56aa86f56aa86f56aa86f" } } });
    const [check] = await db.select().from(s.prChecks).where(and(eq(s.prChecks.workspaceId, ws.id), eq(s.prChecks.prNumber, 214)));
    expect(check).toMatchObject({ status: "queued", changedFiles: ["app/services/payment_service.py"], checkRunId: 555 });
    expect(started).toEqual([{ kind: "prCheck", id: check.id }]);
  });

  test("Aftershock's own bot branches are not checked", async () => {
    const org = login();
    const { db, ws } = await installed(org);
    await handleGithubEvent("pull_request", { action: "opened", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api` }, pull_request: { number: 219, title: "Add INC-12 test", body: "", head: { ref: "aftershock/inc-12", sha: "a" }, base: { sha: "b" } } });
    expect(await db.select().from(s.prChecks).where(eq(s.prChecks.workspaceId, ws.id))).toEqual([]);
  });

  test("removing a repository from the app archives it and stops checks; adding it back restores it", async () => {
    const org = login();
    const { db, ws, repo } = await installed(org);
    await handleGithubEvent("installation_repositories", { action: "removed", installation: { id: inst }, repositories_removed: [{ id: 1, name: "ecommerce-api", full_name: `${org}/ecommerce-api` }], repositories_added: [] });
    expect((await db.select().from(s.repositories).where(eq(s.repositories.id, repo.id)))[0].archivedAt).not.toBeNull();
    const { scoped } = await import("@/lib/db/queries/scope");
    expect(await scoped(ws.id).repos()).toEqual([]);
    const note = await handleGithubEvent("pull_request", { action: "opened", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api` }, pull_request: { number: 7, title: "x", head: { sha: "h", ref: "b" }, base: { sha: "b" } } });
    expect(note.note).toMatch(/not tracked/);
    await handleGithubEvent("installation_repositories", { action: "added", installation: { id: inst }, repositories_added: [{ id: 1, name: "ecommerce-api", full_name: `${org}/ecommerce-api` }], repositories_removed: [] });
    expect((await db.select().from(s.repositories).where(eq(s.repositories.id, repo.id)))[0].archivedAt).toBeNull();
  });

  test("uninstalling marks the workspace for purge; reinstalling cancels it", async () => {
    const org = login();
    const { db, ws } = await installed(org);
    await handleGithubEvent("installation", { action: "deleted", installation: { id: inst, account: { login: org } } });
    expect((await db.select().from(s.workspaces).where(eq(s.workspaces.id, ws.id)))[0].uninstalledAt).not.toBeNull();
    await handleGithubEvent("installation", { action: "created", installation: { id: inst + 1, account: { login: org, id: 7, type: "Organization" } }, repositories: [], sender: { id: 99 } });
    expect((await db.select().from(s.workspaces).where(eq(s.workspaces.id, ws.id)))[0].uninstalledAt).toBeNull();
  });

  const mergeGroup = (org: string) => ({ action: "checks_requested", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api` }, merge_group: { head_sha: "c0ffee".padEnd(40, "0"), head_ref: "refs/heads/gh-readonly-queue/main/pr-42-1234567890abcdef", base_sha: "ba5e".padEnd(40, "0"), base_ref: "refs/heads/main", head_commit: { message: "Refactor payments (#42)" } } });

  test("a merge queue entry is checked on the queue's commit once the flag is on", async () => {
    const org = login();
    const { db, ws } = await installed(org);
    expect((await handleGithubEvent("merge_group", mergeGroup(org))).note).toBe("merge queue off");
    expect(started).toEqual([]);
    await db.update(s.workspaces).set({ settings: { flags: { mergeQueue: true } } }).where(eq(s.workspaces.id, ws.id));
    expect((await handleGithubEvent("merge_group", mergeGroup(org))).note).toBe("check started");
    const [check] = await db.select().from(s.prChecks).where(eq(s.prChecks.workspaceId, ws.id));
    expect(check).toMatchObject({ prNumber: 42, headSha: "c0ffee".padEnd(40, "0"), baseSha: "ba5e".padEnd(40, "0"), testedSha: "c0ffee".padEnd(40, "0"), mergeGroupRef: "refs/heads/gh-readonly-queue/main/pr-42-1234567890abcdef", changedFiles: ["app/services/payment_service.py"], title: "Refactor payments (#42)", checkRunId: 555 });
    expect(started).toEqual([{ kind: "prCheck", id: check.id }]);
  });

  test("other merge_group actions are ignored", async () => {
    const org = login();
    const { db, ws } = await installed(org);
    await db.update(s.workspaces).set({ settings: { flags: { mergeQueue: true } } }).where(eq(s.workspaces.id, ws.id));
    expect((await handleGithubEvent("merge_group", { ...mergeGroup(org), action: "destroyed" })).note).toBe("ignored");
  });

  test("a repository made private or public updates its visibility", async () => {
    const org = login();
    const { db, repo } = await installed(org);
    await handleGithubEvent("repository", { action: "privatized", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api`, private: true } });
    expect((await db.select().from(s.repositories).where(eq(s.repositories.id, repo.id)))[0].isPrivate).toBe(true);
    await handleGithubEvent("repository", { action: "publicized", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api`, private: false } });
    expect((await db.select().from(s.repositories).where(eq(s.repositories.id, repo.id)))[0].isPrivate).toBe(false);
  });

  test("a merged PR that doesn't mention an incident but changes its files is suggested as the fix", async () => {
    const org = login();
    const { db, ws, repo } = await installed(org);
    const [inc] = await db.insert(s.incidents).values({ workspaceId: ws.id, repoId: repo.id, number: 21, title: "IntegrityError", observed: "IntegrityError — app/services/payment_service.py in charge", source: "sentry", status: "awaiting_fix" }).returning();
    const [other] = await db.insert(s.incidents).values({ workspaceId: ws.id, repoId: repo.id, number: 22, title: "Slow search", observed: "app/search.py timeout", source: "sentry", status: "awaiting_fix" }).returning();
    await handleGithubEvent("pull_request", { action: "closed", installation: { id: inst }, repository: { full_name: `${org}/ecommerce-api` }, pull_request: { number: 88, title: "Guard duplicate charge", body: "", merged: true, merge_commit_sha: "f".repeat(40), head: { ref: "fix/charge", sha: "e".repeat(40) }, base: { sha: "d".repeat(40) } } });
    const [after] = await db.select().from(s.incidents).where(eq(s.incidents.id, inc.id));
    expect(after.suggestedFix).toMatchObject({ pr: 88, sha: "f".repeat(40), title: "Guard duplicate charge", why: "changes app/services/payment_service.py" });
    expect(after.status).toBe("awaiting_fix");
    expect((await db.select().from(s.incidents).where(eq(s.incidents.id, other.id)))[0].suggestedFix).toBeNull();
    expect(started).toEqual([]);
  });
});


test("oversized GitHub deliveries are refused before the signature is checked", async () => {
  const { POST } = await import("@/app/api/webhooks/github/route");
  const { NextRequest } = await import("next/server");
  const res = await POST(new NextRequest("http://x/api/webhooks/github", { method: "POST", body: "x".repeat(26 * 1024 * 1024) }));
  expect(res.status).toBe(413);
});

test("valid GitHub deliveries are never rate limited by sender address; repeated bad signatures are", async () => {
  const { POST } = await import("@/app/api/webhooks/github/route");
  const { NextRequest } = await import("next/server");
  const { createHmac } = await import("node:crypto");
  process.env.GITHUB_WEBHOOK_SECRET = "gh-secret-for-tests";
  const body = JSON.stringify({ zen: "ping" });
  const sig = `sha256=${createHmac("sha256", "gh-secret-for-tests").update(body).digest("hex")}`;
  const req = (s: string) => new NextRequest("http://x/api/webhooks/github", { method: "POST", body, headers: { "x-hub-signature-256": s, "x-github-event": "ping", "x-forwarded-for": "140.82.115.9" } });
  for (let i = 0; i < 350; i++) expect((await POST(req(sig))).status).not.toBe(429);
  const statuses: number[] = [];
  for (let i = 0; i < 40; i++) statuses.push((await POST(new NextRequest("http://x/api/webhooks/github", { method: "POST", body, headers: { "x-hub-signature-256": "sha256=00", "x-forwarded-for": "203.0.113.50" } }))).status);
  expect(statuses).toContain(429);
  expect((await POST(req(sig))).status).not.toBe(429);
});

test("a GitHub delivery that arrives twice (same delivery id) is handled once", async () => {
  const { POST } = await import("@/app/api/webhooks/github/route");
  const { NextRequest } = await import("next/server");
  const { createHmac } = await import("node:crypto");
  process.env.GITHUB_WEBHOOK_SECRET = "gh-secret-for-tests";
  const body = JSON.stringify({ zen: "ping" });
  const sig = `sha256=${createHmac("sha256", "gh-secret-for-tests").update(body).digest("hex")}`;
  const id = crypto.randomUUID();
  const req = () => new NextRequest("http://x/api/webhooks/github", { method: "POST", body, headers: { "x-hub-signature-256": sig, "x-github-event": "ping", "x-github-delivery": id } });
  const first = await (await POST(req())).json();
  const again = await (await POST(req())).json();
  expect(first.note).not.toBe("duplicate delivery");
  expect(again).toMatchObject({ ok: true, note: "duplicate delivery" });
});
