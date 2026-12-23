import { describe, test, expect } from "vitest";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { hashToken, newToken } from "@/lib/crypto";
import { setStartOverride } from "@/lib/workflows/start";
import { ledgerWorld } from "../support/world";
import { LEDGER_TEST } from "../support/fixtureRepo";

async function mcpWorld(scope: "read" | "write" = "read") {
  const w = await ledgerWorld();
  const db = await getDb();
  await db.update(s.incidents).set({ status: "proven", watchedFiles: ["ledger.py"], expected: "a retried payment is rejected with 400" }).where(eq(s.incidents.id, w.incident.id));
  await db.insert(s.memoryTests).values({ workspaceId: w.ws.id, incidentId: w.incident.id, repoId: w.repo.id, path: "tests/aftershock/test_inc_1.py", fn: "test_retry_is_rejected", code: LEDGER_TEST });
  const token = newToken();
  await db.insert(s.apiTokens).values({ workspaceId: w.ws.id, name: "agent", prefix: "x", hash: hashToken(token), scope });
  return { ...w, db, token };
}

let id = 0;
async function rpc(token: string | null, method: string, params?: unknown, raw?: string) {
  const { POST } = await import("@/app/api/mcp/route");
  const res = await POST(new NextRequest("http://x/api/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: raw ?? JSON.stringify({ jsonrpc: "2.0", id: ++id, method, ...(params ? { params } : {}) }) }));
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null };
}
const call = async (token: string, name: string, args: unknown) => (await rpc(token, "tools/call", { name, arguments: args })).body.result;

describe("MCP server", () => {
  test("initialize negotiates the protocol and advertises tools", async () => {
    const w = await mcpWorld();
    const r = await rpc(w.token, "initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "test", version: "1" } });
    expect(r.status).toBe(200);
    expect(r.body.result).toMatchObject({ protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "aftershock" } });
    expect((await rpc(w.token, "initialize", { protocolVersion: "1999-01-01" })).body.result.protocolVersion).toBe("2025-06-18");
    const n = await rpc(w.token, "notifications/initialized", undefined, JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }));
    expect(n.status).toBe(202);
    const tools = (await rpc(w.token, "tools/list")).body.result.tools.map((t: { name: string }) => t.name);
    expect(tools).toEqual(["check_change", "search_incidents", "get_incident", "get_run"]);
  });
  test("check_change tells an agent which incidents a change touches, before it commits", async () => {
    const w = await mcpWorld();
    const r = await call(w.token, "check_change", { files: ["ledger.py", "README.md"] });
    expect(r.isError).toBeFalsy();
    expect(r.structuredContent.atRisk).toEqual([expect.objectContaining({ incident: "INC-1", test: "tests/aftershock/test_inc_1.py", expected: "a retried payment is rejected with 400", because: "touches ledger.py" })]);
    expect(r.content[0].text).toContain("INC-1");
    expect((await call(w.token, "check_change", { files: ["docs/x.md"] })).structuredContent.atRisk).toEqual([]);
  });
  test("the newest protocol needs no handshake", async () => {
    const w = await mcpWorld();
    const _meta = { "io.modelcontextprotocol/protocolVersion": "2026-07-28" };
    const found = (await rpc(w.token, "server/discover", { _meta })).body.result;
    expect(found).toMatchObject({ resultType: "complete", supportedVersions: expect.arrayContaining(["2026-07-28", "2025-06-18"]), capabilities: { tools: {} }, cacheScope: "private", _meta: { "io.modelcontextprotocol/serverInfo": { name: "aftershock" } } });
    expect((await rpc(w.token, "tools/call", { _meta, name: "check_change", arguments: { files: ["ledger.py"] } })).body.result).toMatchObject({ resultType: "complete", structuredContent: { atRisk: [{ incident: "INC-1" }] } });
    expect((await rpc(w.token, "tools/list", { _meta: { "io.modelcontextprotocol/protocolVersion": "2031-01-01" } })).body.error).toMatchObject({ code: -32022, data: { requested: "2031-01-01" } });
  });
  test("incidents are searched by words and by path, a page at a time", async () => {
    const w = await mcpWorld();
    const all = (await call(w.token, "search_incidents", {})).structuredContent;
    expect(all.incidents[0]).toMatchObject({ key: "INC-1", status: "proven", files: ["ledger.py"] });
    const find = async (a: unknown) => (await call(w.token, "search_incidents", a)).structuredContent.total;
    expect(await find({ query: "RETRIED rejected" })).toBe(1);
    expect(await find({ query: "retried unicorn" })).toBe(0);
    expect(await find({ path: "ledger.py", status: "proven" })).toBe(1);
    expect(await find({ path: "ledger" })).toBe(0); // a folder, not the start of a name
    await w.db.insert(s.incidents).values(Array.from({ length: 230 }, (_, i) => ({ workspaceId: w.ws.id, number: 1000 + i, title: `Outage ${i}`, source: "form" as const, status: "awaiting_fix" as const })));
    const page = (await call(w.token, "search_incidents", { query: "outage", limit: 50, offset: 200 })).structuredContent;
    expect(page).toMatchObject({ total: 230, next_step: expect.not.stringContaining("There are more") });
    expect(page.incidents).toHaveLength(30);
  });
  test("every tool says the same in text and in data, in the shape it promises", async () => {
    const w = await mcpWorld("write");
    const tools = (await rpc(w.token, "tools/list")).body.result.tools as { name: string; outputSchema: { required: string[] } }[];
    const [check] = await w.db.insert(s.prChecks).values({ workspaceId: w.ws.id, repoId: w.repo.id, prNumber: 7, title: "t", headSha: "a".repeat(40), baseSha: "b".repeat(40), status: "done", verdict: "safe" }).returning();
    setStartOverride(() => undefined);
    const args: Record<string, unknown> = { check_change: { files: ["ledger.py"] }, search_incidents: {}, get_incident: { key: "INC-1" }, start_run: { repository: "ledger", pr: 7 }, get_run: { run: check.id } };
    for (const t of tools) {
      const r = await call(w.token, t.name, args[t.name]);
      expect(r.isError, t.name).toBeFalsy();
      for (const k of t.outputSchema.required) expect(r.structuredContent, `${t.name}.${k}`).toHaveProperty(k);
      expect(r.content[0].text, t.name).toContain(r.structuredContent.next_step);
    }
    setStartOverride(null);
  });
  test("tools from before v0.3 still answer", async () => {
    const w = await mcpWorld();
    expect((await call(w.token, "list_lessons", { path: "ledger" })).content[0].text).toContain("INC-1");
    // Clients that read only structuredContent (Claude Code does) must get the lessons too.
    expect((await call(w.token, "list_lessons", { path: "ledger" })).structuredContent).toMatchObject({ count: 1, markdown: expect.stringContaining("INC-1") });
    expect((await call(w.token, "list_lessons", { path: "billing/" })).content[0].text).not.toContain("INC-1");
    expect((await call(w.token, "list_incidents", {})).structuredContent.incidents[0]).toMatchObject({ key: "INC-1", status: "proven" });
    expect((await call(w.token, "get_incident", { key: "INC-1" })).structuredContent).toMatchObject({ key: "INC-1", memoryTest: { path: "tests/aftershock/test_inc_1.py" } });
    expect((await call(w.token, "get_incident", { key: "INC-404" })).isError).toBe(true);
  });
  test("write tokens also get start_run, which re-runs a pull request's check", async () => {
    const w = await mcpWorld("write");
    expect((await rpc(w.token, "tools/list")).body.result.tools.map((t: { name: string }) => t.name)).toContain("start_run");
    const [check] = await w.db.insert(s.prChecks).values({ workspaceId: w.ws.id, repoId: w.repo.id, prNumber: 41, title: "t", headSha: "a".repeat(40), baseSha: "b".repeat(40), status: "done", verdict: "safe" }).returning();
    const started: string[] = [];
    setStartOverride((k, x) => started.push(`${k}:${x}`));
    const r = await call(w.token, "start_run", { repository: "ledger", pr: 41 });
    expect(r.structuredContent).toMatchObject({ run: check.id });
    expect((await call(w.token, "get_run", { repository: "ledger", pr: 41 })).structuredContent).toMatchObject({ run: check.id, status: "queued", verdict: null });
    expect((await call(w.token, "run_check", { repository: "ledger", pr: 41 })).isError).toBeFalsy(); // its old name
    setStartOverride(null);
    expect(started).toEqual([`prCheck:${check.id}`, `prCheck:${check.id}`]);
    const ro = await mcpWorld("read");
    expect((await call(ro.token, "start_run", { repository: "ledger", pr: 41 })).content[0].text).toContain("read-only");
    expect((await call(ro.token, "get_run", { run: check.id })).isError).toBe(true); // another workspace's
  });
  test("refuses without a token, and explains malformed requests", async () => {
    const w = await mcpWorld();
    expect((await rpc(null, "tools/list")).status).toBe(401);
    expect((await rpc(w.token, "x", undefined, "{not json")).body.error.code).toBe(-32700);
    expect((await rpc(w.token, "x", undefined, "[]")).body.error.code).toBe(-32600);
    expect((await rpc(w.token, "nope")).body.error.code).toBe(-32601);
    expect((await rpc(w.token, "tools/call", { name: "check_change", arguments: { files: "ledger.py" } })).body.result).toMatchObject({ isError: true, content: [{ text: expect.stringContaining("files:") }] }); // so the model can put it right
    expect((await rpc(w.token, "tools/call", { name: "drop_tables", arguments: {} })).body.error.code).toBe(-32602);
  });
  test("a browser session or another website can't use the endpoint", async () => {
    const w = await mcpWorld("write");
    const { POST } = await import("@/app/api/mcp/route");
    const { signSession, SESSION_COOKIE } = await import("@/lib/auth/token");
    const { startSession } = await import("@/lib/auth/sessions");
    const { apiAuth } = await import("@/lib/auth/api");
    const [u] = await w.db.insert(s.users).values({ githubId: String(Math.floor(Math.random() * 1e9)), login: `m-${crypto.randomUUID().slice(0, 6)}` }).returning();
    await w.db.insert(s.memberships).values({ userId: u.id, workspaceId: w.ws.id, role: "owner" });
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
    const cookie = `${SESSION_COOKIE}=${await signSession(await startSession(u.id, w.ws.id, "test"))}`;
    expect((await apiAuth(new NextRequest("http://x/api/v1/incidents", { headers: { cookie } })))?.scope).toBe("write"); // a real, working session
    expect((await POST(new NextRequest("http://x/api/mcp", { method: "POST", headers: { cookie }, body }))).status).toBe(401);
    const from = (origin: string) => POST(new NextRequest("http://x/api/mcp", { method: "POST", headers: { origin, authorization: `Bearer ${w.token}` }, body }));
    expect((await from("https://evil.example")).status).toBe(403);
    expect((await from("http://x")).status).toBe(200);
  });
});
