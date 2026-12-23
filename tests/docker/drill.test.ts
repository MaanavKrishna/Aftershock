import { describe, expect, test } from "vitest";
import { RepoReader } from "@/lib/drill/repo";
import { drill } from "@/lib/drill/run";
import { DockerWorkspace } from "@/lib/runner/batch";
import { base, CART, history, run, T_CLAMP } from "../support/drillRepo";
import { dockerAvailable } from "../support/fixtureRepo";

const CENTS = (rounded: boolean) => `def total(subtotal, coupon):\n    return ${rounded ? "round(subtotal - coupon, 2)" : "subtotal - coupon"}\n`;
const T_CENTS = "from shop.cart import total\n\n\ndef test_cents():\n    assert total(0.3, 0.1) == 0.2\n";
/** The bug arrives in a refactor, and is fixed later with a test. */
const regressed = () => history(["feat: cart", { ...base, "shop/cart.py": CENTS(true), "tests/test_items.py": "def test_ok():\n    from shop.cart import total\n    assert total(3, 1) == 2\n" }], ["chore: notes", { "NOTES.md": "a\n" }], ["refactor: simplify total", { "shop/cart.py": CENTS(false) }], ["chore: more notes", { "NOTES.md": "b\n" }], ["Fix cents drifting", { "shop/cart.py": CENTS(true), "tests/test_cents.py": T_CENTS }]);
const bornWithIt = () => history(["feat: start", { "requirements.txt": "", "shop/__init__.py": "", "shop/other.py": "x = 1\n", "tests/test_ok.py": "def test_ok():\n    from shop.other import x\n    assert x == 1\n" }], ["feat: cart totals", { "shop/cart.py": CENTS(false) }], ["Fix cents drifting", { "shop/cart.py": CENTS(true), "tests/test_cents.py": T_CENTS }]);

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

  test("a run killed for its memory is repeated with more, and one that still doesn't fit says so", async () => {
    const h = history(["feat: cart", { ...base, "tests/test_big.py": "def test_big():\n    assert len(bytearray(b'x' * 300_000_000)) > 1\n" }]);
    const opened = await DockerWorkspace.open({ repo: h.dir, sha: h.head, recipe: { framework: "pytest", install: "true", language: "Python" }, memory: [0.2, 1] });
    if ("error" in opened) throw new Error(`${opened.error}\n${opened.log}`);
    try {
      expect(opened.workspace.heavy).toBe(false);
      expect(await opened.workspace.suite()).toMatchObject({ ok: true });
      expect(opened.workspace.heavy).toBe(true);
      const run = await opened.workspace.suite({ changes: [{ path: "tests/test_big.py", content: "def test_big():\n    held = [bytearray(b'x' * 2**28) for _ in range(8)]\n" }] });
      expect(run).toMatchObject({ ok: false, reason: "The tests ran out of memory (1 GB)" });
    } finally {
      await opened.workspace.close();
    }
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
