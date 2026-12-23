import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vitest";
import { setModelClient } from "@/lib/model/provider";
import { InvalidModelOutput } from "@/lib/model/validate";
import { history, type Files } from "../support/drillRepo";
import { localOpen, pytestAvailable } from "../support/localWorkspace";

/** The whole command with real git and pytest. Only Docker and the model are stand-ins. */
vi.mock("@/lib/runner/batch", async (original) => {
  const real = await original<typeof import("@/lib/runner/batch")>();
  return { ...real, DockerWorkspace: { open: (o: { repo: string; sha: string; workdir?: string }) => localOpen(o.repo, "pytest", o.workdir)(o.sha) } };
});
const { runClose } = await import("@/cli/close");

const bin = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-bin-"));
const env = { ...process.env };
beforeAll(() => {
  fs.writeFileSync(path.join(bin, "docker"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
  process.env.PATH = `${bin}:${env.PATH}`;
  process.env.ANTHROPIC_API_KEY = "test";
});
afterAll(() => {
  process.env.PATH = env.PATH;
  if (env.ANTHROPIC_API_KEY === undefined) delete process.env.ANTHROPIC_API_KEY;
  fs.rmSync(bin, { recursive: true, force: true });
});
afterEach(() => setModelClient(null));

const f = (n: string, right: boolean) => `def ${n}(x):\n    return ${right ? "max(0, x)" : "x"}\n`;
const start: Files = { "requirements.txt": "", "conftest.py": "", "shop/__init__.py": "", "tests/test_ok.py": "def test_ok():\n    import shop\n", ...Object.fromEntries(["a", "b", "c"].map((n) => [`shop/${n}.py`, f(n, false)])) };
const T = (n: string) => `from shop.${n} import ${n}\n\n\ndef test_${n}_is_never_negative():\n    assert ${n}(-1) == 0\n`;

/** One gap per file: `a`, `b` and `c`. */
function shop(titles = ["Fix a", "Fix b", "Fix c"]) {
  const h = history(["feat", start], ...titles.map((t, i): [string, Files] => [t, { [`shop/${"abc"[i]}.py`]: f("abc"[i], true) }]));
  const report = path.join(h.dir, "..", `${path.basename(h.dir)}.json`);
  const results = titles.map((_, i) => ({ outcome: "lead", fix: { sha: h.git("rev-parse", `HEAD~${titles.length - 1 - i}`) } }));
  fs.writeFileSync(report, JSON.stringify({ head: h.git("rev-parse", "HEAD"), results }));
  return { ...h, report };
}

/** A model that answers from what it is shown. `declines`: gaps it refuses to talk about. */
function model(declines: string[] = []) {
  let calls = 0;
  setModelClient(async (_c, messages) => {
    calls++;
    const text = messages.at(-1)!.content;
    const n = text.match(/^\+\+\+ b\/shop\/(\w)\.py/m)![1];
    if (declines.includes(n)) throw new InvalidModelOutput("The model declined this request");
    return { model: "test", text: JSON.stringify(/You decide/.test(messages[0].content) ? { worth: true, reason: "r", symptom: `${n} is negative`, how: "h" } : { code: T(n) }) };
  });
  return () => calls;
}
async function run(h: { dir: string; report: string }, o: { limit?: number; repo?: string } = {}) {
  const lines: string[] = [];
  const code = await runClose({ command: "close", repo: o.repo ?? h.dir, from: h.report, limit: o.limit ?? 10, runs: 1, yes: true, upload: false }, (s) => lines.push(s));
  return { code, text: lines.join("\n") };
}
const tests = (dir: string) => fs.readdirSync(path.join(dir, "tests")).filter((x) => /^test_.*\.py$/.test(x)).sort();

describe.runIf(pytestAvailable())("aftershock close", () => {
  test("one gap the model declines doesn't lose the others", async () => {
    const h = shop();
    model(["b"]);
    const r = await run(h);
    expect(r.text).toContain("2 closed with a proven test, 0 skipped, 0 still open, 1 failed");
    expect(r.text).toContain("The model declined this request");
    expect(tests(h.dir)).toEqual(["test_fix_a.py", "test_fix_c.py", "test_ok.py"]);
    expect(r.code).toBe(0);
  });

  test("fixes whose titles give the same name each get a file", async () => {
    const h = shop(["修复负数总额", "修复退款错误", "修复"]);
    model();
    expect((await run(h)).text).toContain("3 closed");
    expect(tests(h.dir)).toHaveLength(4);
  });

  test("a file already in the working copy is left alone, before anything is sent", async () => {
    const h = shop(["Fix a"]);
    fs.writeFileSync(path.join(h.dir, "tests/test_fix_a.py"), "# mine\n");
    const calls = model();
    expect((await run(h)).text).toContain("already in your working copy");
    expect(fs.readFileSync(path.join(h.dir, "tests/test_fix_a.py"), "utf8")).toBe("# mine\n");
    expect(calls()).toBe(0);
  });

  test("after the tests are committed, an old report closes nothing twice", async () => {
    const h = shop();
    model();
    const first = await run(h, { limit: 2 });
    expect(first.text).toContain("1 more gap was not tried. Use --limit 3");
    h.git("add", "-A");
    h.git("commit", "-qm", "test: gaps");
    const again = await run(h);
    expect(again.text).toContain("from another commit");
    expect(again.text).toContain("1 closed with a proven test, 2 already caught");
    expect(tests(h.dir)).toEqual(["test_fix_a.py", "test_fix_b.py", "test_fix_c.py", "test_ok.py"]);
  });

  test("a report made in a folder is closed in that folder", async () => {
    const h = history(["feat", { "package.json": '{"devDependencies":{"mocha":"11"}}', ...Object.fromEntries(Object.entries(start).map(([k, v]) => [`api/${k}`, v])) }], ["Fix a", { "api/shop/a.py": f("a", true) }]);
    const report = path.join(h.dir, "..", `${path.basename(h.dir)}.json`);
    fs.writeFileSync(report, JSON.stringify({ head: h.head, dir: "api", results: [{ outcome: "lead", fix: { sha: h.head } }] }));
    let sent = "";
    setModelClient(async (_c, messages) => ((sent += messages.at(-1)!.content), { model: "test", text: JSON.stringify(/You decide/.test(messages[0].content) ? { worth: true, reason: "r", symptom: "a is negative", how: "h" } : { code: T("a") }) }));
    await run({ dir: h.dir, report });
    expect(sent).toContain("shop/a.py");
    expect(tests(path.join(h.dir, "api"))).toHaveLength(2);
  });

  test("a report from another repository, or a folder below the top, is explained", async () => {
    const h = shop(["Fix a"]);
    fs.writeFileSync(h.report, JSON.stringify({ head: "x", results: [{ outcome: "lead", fix: { sha: "0123456789012345678901234567890123456789" } }] }));
    const calls = model();
    expect(await run(h)).toMatchObject({ code: 2, text: expect.stringContaining("doesn't have that commit") });
    await expect(run(h, { repo: path.join(h.dir, "shop") })).rejects.toThrow(/--dir shop/);
    expect(calls()).toBe(0);
  });
});
