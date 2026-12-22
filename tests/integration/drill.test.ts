import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { RepoReader } from "@/lib/drill/repo";
import { headline, renderDrill } from "@/lib/drill/render";
import { linesBeforeFix } from "@/lib/drill/introduced";
import { proveToday } from "@/lib/drill/prove";
import { undoFix } from "@/lib/drill/undo";
import { drill, type OpenWorkspace } from "@/lib/drill/run";
import { DockerWorkspace, type Change, type Workspace } from "@/lib/runner/batch";
import type { TestCase } from "@/lib/runner/junit";
import { dockerAvailable } from "../support/fixtureRepo";

type Files = Record<string, string | null>;
function history(...commits: [string, Files][]) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-drill-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.email=f@example.invalid", "-c", "user.name=F", ...a], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  for (const [message, files] of commits) {
    for (const [f, c] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      if (c === null) fs.rmSync(path.join(dir, f));
      else fs.writeFileSync(path.join(dir, f), c);
    }
    git("add", "-A");
    git("commit", "-qm", message);
  }
  return { dir, git, head: git("rev-parse", "HEAD") };
}

const CART = (clamp: boolean, tax = false) => `def total(subtotal, coupon):\n    t = subtotal - coupon\n${clamp ? "    if t < 0:\n        return 0\n" : ""}    return t\n\n\ndef items(n):\n    return [1] * n\n\n\ndef tax(x):\n    return x * ${tax ? "0.2" : "2"}\n`;
const T_CLAMP = "from shop.cart import total\n\n\ndef test_never_negative():\n    assert total(1, 5) == 0\n";
const T_ITEMS = "from shop.cart import items\n\n\ndef test_items():\n    assert len(items(2)) == 2\n";
const T_FLOW = "from shop.cart import total\n\n\ndef test_checkout_flow():\n    assert total(3, 9) >= 0\n";

/** A stand-in for Docker: "runs" the fixture's tests by reading the code. */
function fakeOpen(dir: string, o: { flaky?: string; isolated?: boolean } = {}): OpenWorkspace {
  let n = 0;
  return async (sha) => {
    const show = (at: string, f: string) => { try { return execFileSync("git", ["-C", dir, "show", `${at}:${f}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }); } catch { return null; } };
    const ws: Workspace = {
      async suite({ changes = [], files = [], tree = sha } = {}) {
        n++;
        const at = (f: string) => changes.find((x) => x.path === f)?.content ?? show(tree, f);
        const names = [...new Set([...execFileSync("git", ["-C", dir, "ls-tree", "-r", "--name-only", tree], { encoding: "utf8" }).split("\n"), ...changes.map((x) => x.path)])].filter((f) => /test_\w+\.py$/.test(f));
        const read = (f: string) => { const c = (o.isolated ? [] : changes).find((x: Change) => x.path === f); return c ? c.content : show(tree, f); };
        const cart = read("shop/cart.py");
        const cases = names.filter((f) => !files.length || files.includes(f)).flatMap((f): TestCase[] => [...at(f)!.matchAll(/def (test_\w+)\(\):\n\s+assert (.*)/g)].map(([, name, expr]) => {
          const broken = !cart || cart.includes("aftershock control");
          const ok = /total\(/.test(expr) ? cart?.includes("return 0") : /tax\(/.test(expr) ? cart?.includes("0.2") : true;
          const noise = name === o.flaky && n === 4;
          return { file: f, name: `tests > ${name}`, outcome: broken || !ok || noise ? "failed" : "passed", ...(broken || !ok ? { message: `assert ${expr}` } : {}) };
        }));
        return { ok: true, cases, ms: 1000, log: "" };
      },
      command: async () => ({ code: 0, out: "", timedOut: false, ms: 1 }),
      close: async () => undefined,
    };
    return { workspace: ws };
  };
}
const run = (h: { dir: string; head: string }, open?: OpenWorkspace) => drill({ dir: h.dir, name: "shop", repo: new RepoReader(h.dir), head: h.head, recipe: { framework: "pytest", install: "true", language: "Python" }, limit: 20, parallel: 1, say: () => undefined, open });
const base: Files = { "requirements.txt": "", "shop/__init__.py": "", "shop/cart.py": CART(false), "tests/test_items.py": T_ITEMS };

const caughtByAnother = () => history(["feat: cart", base], ["Fix negative total", { "shop/cart.py": CART(true), "tests/test_total.py": T_CLAMP }], ["test: checkout", { "tests/test_flow.py": T_FLOW }]);
const ownOnly = () => history(["feat: cart", base], ["Fix negative total", { "shop/cart.py": CART(true), "tests/test_total.py": T_CLAMP }]);
const gotThrough = () => history(["feat: cart", base], ["Fix negative total", { "shop/cart.py": CART(true), "tests/test_total.py": T_CLAMP }], ["test: drop slow tests", { "tests/test_total.py": null }]);
const lead = () => history(["feat: cart", base], ["Fix wrong tax rate", { "shop/cart.py": CART(false, true) }]);
const movedOn = () => history(["feat: cart", base], ["Fix negative total", { "shop/cart.py": CART(true) }], ["refactor", { "shop/cart.py": "def total(subtotal, coupon):\n    return max(0, subtotal - coupon)\n\n\ndef items(n):\n    return [1] * n\n" }]);

describe("drill", () => {
  test.each([
    ["another test catches it", caughtByAnother, { outcome: "tests", proven: true, provenBy: "own test", by: ["tests/test_flow.py::tests > test_checkout_flow"] }],
    ["only its own test does", ownOnly, { outcome: "own-test", proven: true }],
    ["its test is gone and nothing else notices", gotThrough, { outcome: "through", proven: true }],
    ["there was never a test", lead, { outcome: "lead", proven: false }],
  ])("%s", async (_n, make, expected) => {
    const h = make();
    const r = await run(h, fakeOpen(h.dir));
    expect(r.invalid).toBeUndefined();
    expect(r.results).toHaveLength(1);
    expect(r.results[0]).toMatchObject(expected);
  });

  test("a fix whose lines were rewritten is counted, not replayed", async () => {
    const h = movedOn();
    const r = await run(h, fakeOpen(h.dir));
    expect(r.searched).toMatchObject({ fixes: 1, movedOn: 1 });
    expect(r.invalid).toMatch(/rewritten since/);
  });

  test("a fix is undone where its file lives today, keeping later edits beside it", async () => {
    const h = history(["feat: cart", base], ["Fix negative total", { "shop/cart.py": CART(true) }], ["refactor: move", { "shop/cart.py": null, "src/shop/cart.py": CART(true).replace("return [1] * n", "return [2] * n") }]);
    const repo = new RepoReader(h.dir);
    const sha = h.git("rev-parse", "HEAD~1");
    const u = await undoFix(repo, h.head, await repo.files(h.head), { sha, parent: h.git("rev-parse", "HEAD~2"), sources: ["shop/cart.py"] });
    expect(u).toMatchObject({ ok: true, changes: [{ path: "src/shop/cart.py", content: CART(false).replace("return [1] * n", "return [2] * n") }] });
  });

  test("the lines a fix replaced, or the ones beside an addition, numbered as before it", () => {
    const diff = "diff --git a/a.py b/a.py\n--- a/a.py\n+++ b/a.py\n@@ -3,4 +3,4 @@\n x\n-old\n+new\n y\n@@ -20,2 +20,3 @@\n p\n+added\n q\ndiff --git a/new.py b/new.py\n--- /dev/null\n+++ b/new.py\n@@ -0,0 +1 @@\n+z\n";
    expect(Object.fromEntries(linesBeforeFix(diff))).toEqual({ "a.py": [4, 20, 21] });
  });

  test("a failure that doesn't repeat is not a catch", async () => {
    const h = lead();
    const r = await run(h, fakeOpen(h.dir, { flaky: "test_items" })); // the fourth run is the replay: baseline, baseline, control, replay
    expect(r.results[0].outcome).toBe("lead");
  });

  test("tests that run against another copy of the code make the drill invalid, not perfect", async () => {
    const h = caughtByAnother();
    const r = await run(h, fakeOpen(h.dir, { isolated: true }));
    expect(r.invalid).toMatch(/aren't running against this copy/);
    expect(r.results).toEqual([]);
    expect(renderDrill(r)).toMatch(/could not run/);
  });

  test("a time limit keeps what was done and says what wasn't", async () => {
    const h = caughtByAnother();
    const r = await drill({ dir: h.dir, name: "shop", repo: new RepoReader(h.dir), head: h.head, recipe: { framework: "pytest", install: "true", language: "Python" }, limit: 5, parallel: 1, minutes: 1e-9, say: () => undefined, open: fakeOpen(h.dir) });
    expect(r).toMatchObject({ results: [], stoppedEarly: { planned: 1 } });
    expect(headline(r)).toMatch(/0 of 1 .* before time ran out/);
  });

  test("half the fixes picked have no test of their own, where gaps hide", async () => {
    const steps: [string, Files][] = [["feat: cart", base]];
    for (let i = 0; i < 4; i++) steps.push([`Fix wrong value ${i}`, { [`shop/m${i}.py`]: `x = ${i}\n`, [`tests/test_m${i}.py`]: `def test_m${i}():\n    assert True\n` }]);
    steps.push(["Fix wrong tax rate", { "shop/cart.py": CART(false, true) }]);
    const h = history(...steps);
    const r = await drill({ dir: h.dir, name: "shop", repo: new RepoReader(h.dir), head: h.head, recipe: { framework: "pytest", install: "true", language: "Python" }, limit: 2, parallel: 1, say: () => undefined, open: fakeOpen(h.dir) });
    expect(r.results.map((x) => x.fix.title)).toEqual([expect.stringMatching(/^Fix wrong value/), "Fix wrong tax rate"]);
  });

  test("the report gives counts, never a promise or a score", async () => {
    const h = caughtByAnother();
    const text = headline(await run(h, fakeOpen(h.dir)));
    expect(text).toMatch(/1 bug would be caught by your other checks/);
    expect(text).not.toMatch(/safe|%/i);
    const gap = history(["feat: cart", base], ["Fix wrong tax rate", { "shop/cart.py": CART(false, true) }]);
    expect(headline(await run(gap, fakeOpen(gap.dir)))).toMatch(/leads, not proven bugs/);
  });
});

const CENTS = (rounded: boolean) => `def total(subtotal, coupon):\n    return ${rounded ? "round(subtotal - coupon, 2)" : "subtotal - coupon"}\n`;
const T_CENTS = "from shop.cart import total\n\n\ndef test_cents():\n    assert total(0.3, 0.1) == 0.2\n";
/** The bug arrives in a refactor, and is fixed later with a test. */
const regressed = () => history(["feat: cart", { ...base, "shop/cart.py": CENTS(true), "tests/test_items.py": "def test_ok():\n    from shop.cart import total\n    assert total(3, 1) == 2\n" }], ["chore: notes", { "NOTES.md": "a\n" }], ["refactor: simplify total", { "shop/cart.py": CENTS(false) }], ["chore: more notes", { "NOTES.md": "b\n" }], ["Fix cents drifting", { "shop/cart.py": CENTS(true), "tests/test_cents.py": T_CENTS }]);
const bornWithIt = () => history(["feat: start", { "requirements.txt": "", "shop/__init__.py": "", "shop/other.py": "x = 1\n", "tests/test_ok.py": "def test_ok():\n    from shop.other import x\n    assert x == 1\n" }], ["feat: cart totals", { "shop/cart.py": CENTS(false) }], ["Fix cents drifting", { "shop/cart.py": CENTS(true), "tests/test_cents.py": T_CENTS }]);

describe("proving a new test on today's code", () => {
  const prove = async (content: string) => {
    const h = lead(); // "Fix wrong tax rate", with no test
    const opened = await fakeOpen(h.dir)(h.head);
    if ("error" in opened) throw new Error(opened.error);
    return proveToday(opened.workspace, { repo: new RepoReader(h.dir), head: h.head, framework: "pytest", fix: { sha: h.head, parent: h.git("rev-parse", "HEAD~1"), sources: ["shop/cart.py"] }, test: { path: "tests/test_tax.py", content }, runs: 3 });
  };
  test("one that fails with the fix undone and passes with it is proven", async () => {
    expect(await prove("from shop.cart import tax\n\n\ndef test_tax():\n    assert tax(10) == 2\n")).toMatchObject({ status: "proven", reason: "Failed 3/3 with the fix undone and passed 3/3 on today's code.", undone: { length: 3 }, today: { length: 3 } });
  });
  test("one that doesn't notice the bug is rejected without running the rest", async () => {
    expect(await prove("def test_nothing():\n    assert True\n")).toMatchObject({ status: "rejected", today: [] });
  });
});

describe.runIf(dockerAvailable())("drill in Docker", () => {
  test.each([
    ["a later change broke it", regressed, "refactor: simplify total", false],
    ["it was there from the start", bornWithIt, "feat: cart totals", true],
  ])("finds the change that introduced a bug by running its test on older code: %s", async (_n, make, subject, arrivedWithCode) => {
    const h = make();
    const r = await drill({ dir: h.dir, name: "shop", repo: new RepoReader(h.dir), head: h.head, recipe: { framework: "pytest", install: "true", language: "Python" }, limit: 5, parallel: 1, trace: true, say: () => undefined });
    expect(r.invalid).toBeUndefined();
    expect(r.results[0]).toMatchObject({ outcome: "own-test", introduced: { subject, arrivedWithCode } });
  }, 300_000);

  test("replays real bugs with real pytest runs", async () => {
    const h = history(["feat: cart", base], ["Fix negative total", { "shop/cart.py": CART(true), "tests/test_total.py": T_CLAMP }], ["Fix wrong tax rate", { "shop/cart.py": CART(true, true) }], ["test: drop slow tests", { "tests/test_total.py": null }]);
    const r = await run(h);
    expect(r.invalid).toBeUndefined();
    expect(Object.fromEntries(r.results.map((x) => [x.fix.title, x.outcome]))).toEqual({ "Fix negative total": "through", "Fix wrong tax rate": "lead" });
  }, 300_000);

  test("a run can't reach the network, and never changes the copy the next run gets", async () => {
    const h = history(["feat: cart", base]);
    const opened = await DockerWorkspace.open({ repo: h.dir, sha: h.head, recipe: { framework: "pytest", install: "true", language: "Python" } });
    if ("error" in opened) throw new Error(`${opened.error}\n${opened.log}`);
    try {
      const w = opened.workspace;
      expect((await w.command("python -c \"import urllib.request as u; u.urlopen('https://pypi.org', timeout=5)\"")).code).not.toBe(0);
      expect((await w.command("rm -rf shop tests && ls")).out).not.toContain("shop");
      expect((await w.command("cat shop/cart.py; ls tests", [{ path: "tests/test_items.py", content: null }, { path: "shop/new.py", content: "x = 1\n" }])).out).toMatch(/def total/);
      expect((await w.command("ls shop tests; ls .git")).out).not.toMatch(/new\.py/);
    } finally {
      await opened.workspace.close();
    }
  }, 300_000);
});
