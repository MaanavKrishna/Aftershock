import fs from "node:fs";
import path from "node:path";
import { PassThrough } from "node:stream";
import { describe, expect, test } from "vitest";
import { runMcp } from "@/cli/mcp";
import { RepoReader } from "@/lib/drill/repo";
import { LOCAL_TOOLS, newState, type LocalCtx } from "@/lib/mcp/local";
import { handle } from "@/lib/mcp/protocol";
import { history, type Files } from "../support/drillRepo";
import { localOpen, pytestAvailable } from "../support/localWorkspace";

const cart = (clamp: boolean) => `def total(a, b):\n    t = a - b\n${clamp ? "    if t < 0:\n        return 0\n" : ""}    return t\n\n\ndef items(n):\n    return [1] * n\n`;
const start: Files = { "requirements.txt": "", "conftest.py": "", "shop/__init__.py": "", "shop/cart.py": cart(false), "tests/test_items.py": "from shop.cart import items\n\n\ndef test_items():\n    assert len(items(2)) == 2\n" };
const GOOD = "from shop.cart import total\n\n\ndef test_total_is_never_negative():\n    assert total(1, 5) == 0\n";

function agent() {
  const h = history(["feat", start], ["Fix negative total (#7)", { "shop/cart.py": cart(true) }], ["feat: later", { "README.md": "hi\n" }]);
  const ctx: LocalCtx = { dir: h.dir, repo: new RepoReader(h.dir), state: newState(), recipe: async () => ({ framework: "pytest", install: "true", language: "Python" }), open: () => localOpen(h.dir, "pytest") };
  const call = async (name: string, args: unknown = {}) => ((await handle({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, LOCAL_TOOLS, ctx, { version: "1", instructions: "" }, true))!.result as { content: { text: string }[]; structuredContent: Record<string, unknown>; isError: boolean });
  const finish = async (args: unknown) => {
    const { run } = (await call("start_run", args)).structuredContent as { run: string };
    for (let i = 0; i < 10; i++) {
      const r = await call("get_run", { run, wait_seconds: 20 });
      if (r.structuredContent?.status !== "running") return r;
    }
    throw new Error("It never finished");
  };
  return { ...h, call, finish, fix: h.git("rev-parse", "HEAD~1").slice(0, 10), write: (f: string, s: string) => fs.writeFileSync(path.join(h.dir, f), s) };
}

describe.runIf(pytestAvailable())("the local MCP server", () => {
  test("says when an uncommitted change touches lines of a past fix, and not otherwise", async () => {
    const a = agent();
    expect((await a.call("check_change")).structuredContent).toMatchObject({ touched: [] });
    a.write("shop/cart.py", cart(true).replace("[1] * n", "[1 for _ in range(n)]"));
    expect((await a.call("check_change")).structuredContent).toMatchObject({ touched: [], next_step: expect.stringContaining("does not mean the change is safe") });
    a.write("shop/cart.py", cart(false));
    const r = await a.call("check_change");
    expect(r.structuredContent).toMatchObject({ touched: [{ id: a.fix, title: "Fix negative total", in: ["shop/cart.py:3", "shop/cart.py:4"] }] });
    expect(r.content[0].text).toContain("Fix negative total");
  });

  test("a branch's own commits count as the change too", async () => {
    const a = agent();
    a.git("update-ref", "refs/remotes/origin/main", "HEAD");
    a.write("shop/cart.py", cart(false));
    a.git("commit", "-qam", "refactor: simplify");
    expect((await a.call("check_change")).structuredContent).toMatchObject({ touched: [{ id: a.fix }] });
  });

  test("an agent finds a gap, writes the test it is told to, and has it proven", async () => {
    const a = agent();
    expect((await a.call("search_incidents", { gaps_only: true })).isError).toBe(true);
    const drilled = await a.finish({ kind: "drill" });
    expect(drilled.structuredContent).toMatchObject({ status: "done", gaps: [{ id: a.fix }] });
    expect((await a.call("search_incidents", { gaps_only: true })).structuredContent).toMatchObject({ total: 1, fixes: [{ held_by: expect.stringContaining("no test proves") }] });
    expect(a.git("status", "--porcelain")).toBe(""); // the report is kept out of the way

    const { test: how } = (await a.call("get_incident", { id: a.fix, for_test: true })).structuredContent as { test: { save_as: string } };
    a.write(how.save_as, GOOD.replace("== 0", "== -4"));
    const wrong = await a.finish({ kind: "prove", fix: a.fix, test: how.save_as });
    expect(wrong.structuredContent).toMatchObject({ status: "done", proven: false });
    expect(wrong.content[0].text).toContain("assert 0 == -4");
    a.write(how.save_as, GOOD);
    expect((await a.finish({ kind: "prove", fix: a.fix, test: how.save_as })).structuredContent).toMatchObject({ proven: true });
  });

  test("it proves only new test files inside the repository", async () => {
    const a = agent();
    const say = async (test: string) => (await a.call("start_run", { kind: "prove", fix: a.fix, test })).content[0].text;
    expect(await say("tests/test_items.py")).toContain("already committed");
    expect(await say("tests/test_none.py")).toContain("no file");
    expect(await say("/etc/hostname")).toContain("inside this repository");
    a.write("notes.txt", "x");
    expect(await say("notes.txt")).toContain("isn't named like a test");
    expect((await a.call("start_run", { kind: "prove", fix: "--output=x", test: "notes.txt" })).isError).toBe(true);
  });
});

test("over standard input it answers every line, and stops when the input ends", async () => {
  const h = history(["feat", start]);
  const input = new PassThrough();
  const out: string[] = [];
  const done = runMcp({ command: "mcp", repo: h.dir }, input, (l) => void out.push(l));
  input.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-06-18" } })}\nnot json\n${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" })}\n`);
  input.end();
  expect(await done).toBe(0);
  const replies = out.map((l) => JSON.parse(l));
  expect(out.every((l) => l.endsWith("\n") && l.trim().split("\n").length === 1)).toBe(true);
  expect(replies.map((r) => r.id).sort()).toEqual([1, 2, null]);
  expect(replies.find((r) => r.id === 2).result.tools.map((t: { name: string }) => t.name)).toEqual(["check_change", "search_incidents", "get_incident", "start_run", "get_run"]);
});

test("a folder that isn't a repository is explained by the tool, not by a crash", async () => {
  const input = new PassThrough();
  const out: string[] = [];
  const done = runMcp({ command: "mcp", repo: "/" }, input, (l) => void out.push(l));
  input.end(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "search_incidents", arguments: {} } })}\n`);
  await done;
  expect(JSON.parse(out[0]).result).toMatchObject({ isError: true });
});
