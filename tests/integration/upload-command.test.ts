import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from "vitest";
import { setModelClient } from "@/lib/model/provider";
import { uploadSchema, type CloseUpload, type DrillUpload } from "@/lib/drill/upload";
import { history, type Files } from "../support/drillRepo";
import { localOpen, pytestAvailable } from "../support/localWorkspace";

/** The whole commands with real git and pytest, against a small server. Only Docker and the model are stand-ins. */
vi.mock("@/lib/runner/batch", async (original) => {
  const real = await original<typeof import("@/lib/runner/batch")>();
  return { ...real, DockerWorkspace: { open: (o: { repo: string; sha: string; workdir?: string }) => localOpen(o.repo, "pytest", o.workdir)(o.sha) } };
});
const { runClose } = await import("@/cli/close");
const { runDrill } = await import("@/cli/drill");

const bin = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-bin-"));
const env = { ...process.env };
let got: { auth?: string; body: unknown }[] = [];
let answer: [number, unknown] = [201, { id: "d1", duplicate: false, url: "http://app/drills/d1" }];
const app = http.createServer((req, res) => {
  let raw = "";
  req.on("data", (c) => (raw += c)).on("end", () => {
    got.push({ auth: req.headers.authorization, body: JSON.parse(raw) });
    res.writeHead(answer[0], { "content-type": "application/json" }).end(JSON.stringify(answer[1]));
  });
});
beforeAll(async () => {
  fs.writeFileSync(path.join(bin, "docker"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  await new Promise<void>((r) => app.listen(0, "127.0.0.1", r));
});
beforeEach(() => {
  got = [];
  answer = [201, { id: "d1", duplicate: false, url: "http://app/drills/d1" }];
  Object.assign(process.env, { PATH: `${bin}:${env.PATH}`, ANTHROPIC_API_KEY: "test", AFTERSHOCK_URL: `http://127.0.0.1:${(app.address() as { port: number }).port}/`, AFTERSHOCK_TOKEN: "as_live_test" });
});
afterEach(() => setModelClient(null));
afterAll(() => {
  app.close();
  process.env = env;
  fs.rmSync(bin, { recursive: true, force: true });
});

const clamp = (right: boolean) => `def total(x):\n    return ${right ? "max(0, x)" : "x"}\n`;
const start: Files = { "requirements.txt": "", "conftest.py": "", "shop/__init__.py": "", "shop/a.py": clamp(false), "tests/test_ok.py": "def test_ok():\n    import shop.a\n" };
function shop(remote: string | null = "git@github.com:acme/shop.git") {
  const h = history(["feat", start], ["Fix negative total (#7)", { "shop/a.py": clamp(true) }]);
  if (remote) h.git("remote", "add", "origin", remote);
  return h;
}
const said = () => {
  const lines: string[] = [];
  return { out: (s: string) => void lines.push(s), text: () => lines.join("\n") };
};
const drillArgs = (repo: string, more: object = {}) => ({ command: "drill" as const, repo, head: "HEAD", limit: 5, parallel: 1, trace: false, reviews: 1, yes: true, upload: true, ...more });
const closeArgs = (repo: string, fix: string) => ({ command: "close" as const, repo, fix, limit: 10, runs: 1, yes: true, upload: true });

describe.runIf(pytestAvailable())("--upload", () => {
  test("drill sends its result, without code, and says what it sends and where to see it", async () => {
    const h = shop();
    const s = said();
    expect(await runDrill(drillArgs(h.dir), s.out)).toBe(0);
    expect(got).toHaveLength(1);
    expect(got[0].auth).toBe("Bearer as_live_test");
    const body = uploadSchema.parse(got[0].body) as DrillUpload;
    expect(body).toMatchObject({ kind: "drill", repository: "acme/shop", head: h.head, results: [{ sha: h.head, title: "Fix negative total", pr: 7, outcome: "lead", files: ["shop/a.py"] }] });
    expect(JSON.stringify(got[0].body)).not.toContain("max(0");
    expect(s.text()).toMatch(/will be sent to http:\/\/127\.0\.0\.1:\d+: commit ids, titles, .*No code and no test output/);
    expect(s.text()).toContain("http://app/drills/d1");
  });

  test("a failed upload keeps the drill, and it can be sent again without running", async () => {
    const h = shop();
    answer = [404, { error: "acme/shop isn't in this workspace." }];
    const s = said();
    const failed = await runDrill(drillArgs(h.dir), s.out).then(() => "", (e: Error) => e.message);
    expect(failed).toContain("acme/shop isn't in this workspace.");
    const saved = failed.match(/--from (\S+)/)![1];
    expect(h.git("status", "--porcelain")).toBe("");
    answer = [200, { id: "d1", duplicate: true, url: "http://app/drills/d1" }];
    const again = said();
    expect(await runDrill(drillArgs(h.dir, { from: saved }), again.out)).toBe(0);
    expect(got[1].body).toEqual(got[0].body);
    expect(again.text()).toContain("already there");
  });

  test("problems with the settings show before anything runs", async () => {
    const h = shop(null);
    await expect(runDrill(drillArgs(h.dir), said().out)).rejects.toThrow(/GitHub remote/);
    delete process.env.AFTERSHOCK_TOKEN;
    await expect(runDrill(drillArgs(shop().dir), said().out)).rejects.toThrow(/--upload needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN/);
    await expect(runClose(closeArgs(h.dir, "HEAD"), said().out)).rejects.toThrow(/--upload needs/);
    expect(got).toEqual([]);
  });

  test("a drill that couldn't run uploads nothing", async () => {
    const h = history(["feat", start]);
    h.git("remote", "add", "origin", "https://github.com/acme/shop");
    const s = said();
    expect(await runDrill(drillArgs(h.dir), s.out)).toBe(2);
    expect(got).toEqual([]);
    expect(s.text()).toContain("Nothing was uploaded");
  });

  test("close sends the proven test's path, never its code", async () => {
    const h = shop();
    answer = [200, { recorded: 0, unknown: 1 }];
    setModelClient(async (_c, m) => ({ model: "test", text: JSON.stringify(/You decide/.test(m[0].content) ? { worth: true, reason: "r", symptom: "s", how: "h" } : { code: "from shop.a import total\n\n\ndef test_total():\n    assert total(-1) == 0\n" }) }));
    const s = said();
    expect(await runClose(closeArgs(h.dir, h.head), s.out)).toBe(0);
    const body = uploadSchema.parse(got[0].body) as CloseUpload;
    expect(body).toEqual({ kind: "close", repository: "acme/shop", results: [{ sha: h.head, status: "closed", test: "tests/test_fix_negative_total.py" }] });
    expect(s.text()).toContain("1 of them isn't in any drill you uploaded");
  });

  test("close sends the reason a fix was skipped", async () => {
    const h = shop();
    answer = [200, { recorded: 1, unknown: 0 }];
    setModelClient(async () => ({ model: "test", text: JSON.stringify({ worth: false, reason: "Only wording", symptom: "", how: "" }) }));
    await runClose(closeArgs(h.dir, h.head), said().out);
    expect(got[0].body).toMatchObject({ results: [{ status: "skipped", reason: "Only wording" }] });
  });
});
