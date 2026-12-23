import { createHash } from "node:crypto";
import { harmlessEdit } from "@/lib/drill/controls";
import { describe, expect, test } from "vitest";
import { RepoReader } from "@/lib/drill/repo";
import { undoFix } from "@/lib/drill/undo";
import { history, type Files } from "../support/drillRepo";
import { only, pytestAvailable, runLocally as run } from "../support/localWorkspace";

/** Repositories built to fool the Drill, run with real pytest. Each one once gave a wrong result. */
const start: Files = { "requirements.txt": "", "conftest.py": "", "shop/__init__.py": "" };
const cart = (clamp: boolean, name = "t") => `def total(a, b):\n    ${name} = a - b\n${clamp ? `    if ${name} < 0:\n        return 0\n` : ""}    return ${name}\n\n\ndef items(n):\n    return [1] * n\n`;
const signed = (right: boolean) => `def total(a, b):\n    return ${right ? "a - b" : "b - a"}\n\n\ndef items(n):\n    return [1] * n\n`;
const T_ITEMS = "from shop.cart import items\n\n\ndef test_items():\n    assert len(items(2)) == 2\n";
const T_CLAMP = "from shop.cart import total\n\n\ndef test_never_negative():\n    assert total(1, 5) == 0\n";
const plainSource = { ...start, "shop/cart.py": cart(false), "tests/test_items.py": T_ITEMS };

describe.runIf(pytestAvailable())("a failure that isn't the bug (pytest)", () => {
  test("one file that no longer loads doesn't make the others fail", async () => {
    const base = "def items(n):\n    return [1] * n\n";
    const h = history(["feat", { ...start, "shop/cart.py": base, "tests/test_items.py": T_ITEMS }], ["Fix unclear errors with a clamp helper", { "shop/cart.py": `${base}\n\ndef clamp(x):\n    return max(0, x)\n`, "tests/test_clamp.py": "from shop.cart import clamp\n\n\ndef test_clamp():\n    assert clamp(-1) == 0\n" }]);
    expect(await only(h)).toMatchObject({ outcome: "unclear", proven: false });
  });

  test("a suite that stops at the first failure still runs whole", async () => {
    const h = history(["feat", { ...plainSource, "pytest.ini": "[pytest]\naddopts = -x\n" }], ["Fix negative total", { "shop/cart.py": cart(true), "tests/test_aclamp.py": T_CLAMP }]);
    expect(await only(h)).toMatchObject({ outcome: "own-test", by: [expect.stringContaining("test_never_negative")] });
  });

  test.each<[string, Files]>([
    ["fixture", { "tests/conftest.py": "import pytest\n\n\n@pytest.fixture\ndef order():\n    return (5, 1)\n", "tests/test_total.py": "from shop.cart import total\n\n\ndef test_total(order):\n    assert total(*order) == 4\n" }],
    ["data file", { "tests/data/order.txt": "5 1", "tests/test_total.py": "from pathlib import Path\nfrom shop.cart import total\n\n\ndef test_total():\n    a, b = map(int, (Path(__file__).parent / 'data/order.txt').read_text().split())\n    assert total(a, b) == 4\n" }],
  ])("a test that needed a new %s proves nothing", async (_n, tests) => {
    const h = history(["feat", plainSource], ["Fix wrong variable name in total", { "shop/cart.py": cart(false, "res"), ...tests }]);
    expect(await only(h, { trace: true })).toMatchObject({ outcome: "unclear", proven: false, reason: expect.stringContaining("still passes") });
  });

  test("nor does one that uses an argument the fix added", async () => {
    const f = (more: boolean) => `def total(a, b${more ? ", currency='EUR'" : ""}):\n    return a - b\n\n\ndef items(n):\n    return [1] * n\n`;
    const h = history(["feat", { ...plainSource, "shop/cart.py": f(false) }], ["Fix total: allow a currency (closes #3)", { "shop/cart.py": f(true), "tests/test_cur.py": "from shop.cart import total\n\n\ndef test_cur():\n    assert total(3, 1, currency='USD') == 2\n" }], ["feat: use it", { "tests/test_use.py": "from shop.cart import total\n\n\ndef test_use():\n    assert total(3, 1, 'USD') == 2\n" }]);
    expect(await only(h)).toMatchObject({ outcome: "unclear", proven: false });
  });

  test("nor one that replaces a name the fix added", async () => {
    const h = history(["feat", { ...plainSource, "shop/cart.py": "def items(n):\n    return [1] * n\n" }], ["Fix logging crash", { "shop/cart.py": "import logging\n\nlog = logging.getLogger()\n\n\ndef items(n):\n    log.info('x')\n    return [1] * n\n", "tests/test_log.py": "from unittest import mock\nfrom shop.cart import items\n\n\ndef test_log():\n    with mock.patch('shop.cart.log'):\n        assert items(1) == [1]\n" }]);
    expect(await only(h)).toMatchObject({ outcome: "unclear", proven: false });
  });
});

describe.runIf(pytestAvailable())("bringing the whole bug back (pytest)", () => {
  test("data the fix also changed is undone with it", async () => {
    const src = (n: string) => `import json, pathlib\n\nRATES = json.loads((pathlib.Path(__file__).parent / "rates.json").read_text())\n\n\ndef rate(c):\n    ${n} = c.upper()\n    return RATES[${n}]\n`;
    const h = history(["feat", { ...start, "shop/tax.py": src("x"), "shop/rates.json": '{"DE": 2}', "tests/test_ok.py": "def test_ok():\n    from shop.tax import RATES\n    assert RATES\n" }], ["Fix wrong German rate", { "shop/tax.py": src("country"), "shop/rates.json": '{"DE": 19}', "tests/test_tax.py": "from shop.tax import rate\n\n\ndef test_de():\n    assert rate('de') == 19\n" }]);
    expect(await only(h)).toMatchObject({ outcome: "own-test", proven: true });
  });

  test("a change inside a string split over lines is a change", async () => {
    const q = (s: string) => `Q = (\n    "SELECT name FROM t "\n    "${s}"\n)\n\n\ndef run(c):\n    return c.execute(Q).fetchall()\n`;
    const h = history(["feat", { ...start, "shop/db.py": q("WHERE 1 = 1"), "tests/test_ok.py": "def test_ok():\n    import shop.db\n" }], ["Fix deleted rows leaking", { "shop/db.py": q("WHERE deleted = 0"), "tests/test_db.py": "import sqlite3\nfrom shop.db import run\n\n\ndef test_deleted():\n    c = sqlite3.connect(':memory:')\n    c.execute('create table t(name, deleted)')\n    c.execute(\"insert into t values ('a', 1)\")\n    assert run(c) == []\n" }]);
    expect(await only(h)).toMatchObject({ outcome: "own-test", proven: true });
  });

  test("data that can't hold a comment, and a file with a byte order mark, are left able to load", async () => {
    const h = history(["feat", { "prices.csv": "a,1\n", "bom.py": "\ufeffX = 1\n", "ok.py": "Y = 1\n" }]);
    const by = Object.fromEntries((await harmlessEdit(new RepoReader(h.dir), h.head, ["prices.csv", "bom.py", "ok.py"])).map((c) => [c.path, c.content]));
    expect(by["prices.csv"] ?? "a,1\n").toBe("a,1\n");
    expect(by["bom.py"]).toMatch(/^\ufeff#/);
    expect(by["ok.py"]).toMatch(/^#/);
  });

  test("a test that fails on any edit to the file isn't a catch", async () => {
    // Like a snapshot of a built package, or a style check.
    const pinned = `import hashlib, pathlib\n\n\ndef test_unchanged():\n    code = (pathlib.Path(__file__).parent.parent / "shop/cart.py").read_bytes()\n    assert hashlib.sha256(code).hexdigest() == "${createHash("sha256").update(cart(true)).digest("hex")}"\n`;
    const h = history(["feat", plainSource], ["Fix negative total", { "shop/cart.py": cart(true) }], ["test: pin", { "tests/test_pin.py": pinned }]);
    expect(await only(h)).toMatchObject({ outcome: "unclear", proven: false, reason: expect.stringContaining("without the bug too") });
  });

  test("its own test isn't somebody else's after it moves to another file", async () => {
    const h = history(["feat", plainSource], ["Fix negative total", { "shop/cart.py": cart(true), "tests/test_aclamp.py": T_CLAMP }], ["test: split", { "tests/test_aclamp.py": null, "tests/test_totals.py": T_CLAMP }]);
    expect(await only(h)).toMatchObject({ outcome: "own-test", by: [expect.stringContaining("test_totals")] });
  });

  test("a bug whose own test can't run here isn't called a gap", async () => {
    // Like a test that needs git in a container without it: it fails with and without the bug.
    const broken = T_CLAMP.replace("    assert", "    open('/nowhere/tool')\n    assert");
    const h = history(["feat", { ...plainSource, "tests/test_ok.py": "def test_ok():\n    import shop.cart\n" }], ["Fix negative total", { "shop/cart.py": cart(true), "tests/test_aclamp.py": broken }]);
    expect(await only(h)).toMatchObject({ outcome: "unclear", proven: false, reason: expect.stringContaining("couldn't notice") });
  });

  test("files keep their mode, and ones that aren't UTF-8 are left alone", async () => {
    const tool = (quiet: boolean) => `#!/usr/bin/env python3\nQUIET = ${quiet ? "True" : "False"}\nprint("hello")\n`;
    const latin = (clamp: boolean) => Buffer.from(`# -*- coding: latin-1 -*-\nNAME = "Caf\xe9"\n${cart(clamp)}`, "latin1");
    const h = history(["feat", { "bin/tool.py": { run: tool(true) }, "shop/n.py": latin(false) }], ["Fix wrong default", { "bin/tool.py": { run: tool(false) } }], ["Fix negative total", { "shop/n.py": latin(true) }]);
    const repo = new RepoReader(h.dir);
    const undo = async (sha: string, source: string) => undoFix(repo, h.head, await repo.files(h.head), { sha: h.git("rev-parse", sha), parent: h.git("rev-parse", `${sha}~1`), sources: [source] });
    expect(await undo("HEAD~1", "bin/tool.py")).toEqual({ ok: true, changes: [{ path: "bin/tool.py", content: tool(true), executable: true }] });
    expect(await undo("HEAD", "shop/n.py")).toMatchObject({ ok: false, reason: expect.stringContaining("UTF-8") });
  });
});

describe.runIf(pytestAvailable())("catches that must not be lost (pytest)", () => {
  test("a test that records properties still counts when it fails", async () => {
    const h = history(["feat", plainSource], ["Fix negative total", { "shop/cart.py": cart(true) }], ["test: flow", { "tests/test_flow.py": "from shop.cart import total\n\n\ndef test_flow(record_property):\n    record_property('req', 'R-1')\n    assert total(3, 9) >= 0\n" }]);
    expect(await only(h)).toMatchObject({ outcome: "tests", by: [expect.stringContaining("test_flow")] });
  });

  test("a test that only passes as part of the whole suite still counts", async () => {
    const h = history(
      ["feat", { ...plainSource, "shop/state.py": "ready = False\n", "tests/test_a_setup.py": "import shop.state\n\n\ndef test_setup():\n    shop.state.ready = True\n" }],
      ["Fix negative total", { "shop/cart.py": cart(true), "tests/test_own.py": T_CLAMP }],
      ["test: flow", { "tests/test_flow.py": "import shop.state\nfrom shop.cart import total\n\n\ndef test_flow():\n    assert shop.state.ready\n    assert total(3, 9) >= 0\n" }],
    );
    expect(await only(h)).toMatchObject({ outcome: "tests", proven: true, by: [expect.stringContaining("test_flow")] });
  });

  test("tests left out of release archives are still run", async () => {
    const h = history(["feat", { ...plainSource, ".gitattributes": "tests/regression export-ignore\n", "shop/cart.py": signed(false) }], ["Fix wrong sign", { "shop/cart.py": signed(true) }], ["test: flows", { "tests/regression/test_flow.py": "from shop.cart import total\n\n\ndef test_flow():\n    assert total(3, 1) == 2\n" }]);
    expect(await only(h)).toMatchObject({ outcome: "tests" });
  });

  test("a test of the same name in another class isn't the fix's own", async () => {
    const T = "from shop.cart import items, total\n\n\nclass TestTotal:\n    def test_valid(self):\n        assert total(3, 1) == 2\n\n\nclass TestItems:\n    def test_valid(self):\n        assert items(1) == [1]\n";
    const h = history(["feat", { ...start, "shop/cart.py": signed(true), "tests/test_cart.py": T }], ["refactor", { "shop/cart.py": signed(false) }], ["Fix wrong sign", { "shop/cart.py": signed(true), "tests/test_cart.py": `${T}\n    def test_sign(self):\n        assert total(9, 1) == 8\n` }]);
    expect(await only(h)).toMatchObject({ outcome: "tests", by: [expect.stringContaining("TestTotal")] });
  });

  test("a package with the same name as its folder", async () => {
    const h = history(["feat", { "backend/conftest.py": "", "backend/backend/__init__.py": "", "backend/backend/cart.py": signed(false), "backend/backend/tests/__init__.py": "", "backend/backend/tests/test_i.py": "from backend.cart import items\n\n\ndef test_i():\n    assert items(1)\n" }], ["Fix wrong sign", { "backend/backend/cart.py": signed(true), "backend/backend/tests/test_t.py": "from backend.cart import total\n\n\ndef test_t():\n    assert total(3, 1) == 2\n" }]);
    expect(await only(h, { workdir: "backend" })).toMatchObject({ outcome: "own-test", proven: true });
  });
});

describe.runIf(pytestAvailable())("which change introduced it (pytest)", () => {
  test("a failure for another reason on older code is not the bug", async () => {
    const v = (args: string, body: string, end = "s") => `def total(${args}):\n    s = 0\n    for i in items:\n        s = s + ${body}\n    return ${end}\n`;
    const h = history(["feat: start", { ...start, "shop/o.py": "x = 1\n", "tests/test_o.py": "def test_o():\n    from shop.o import x\n    assert x\n" }], ["feat: cart totals", { "shop/cart.py": v("items", "i") }], ["chore: a", { N: "1" }], ["feat: tax on totals", { "shop/cart.py": v("items, tax=0", "i", "s + tax") }], ["chore: b", { N: "2" }], ["Fix wrong tax", { "shop/cart.py": v("items, tax=0", "i * (1 + tax)"), "tests/test_tax.py": "from shop.cart import total\n\n\ndef test_tax():\n    assert total([10], tax=0.5) == 15\n" }]);
    expect((await only(h, { trace: true })).introduced).toMatchObject({ subject: "feat: tax on totals" });
  });
});

test.runIf(pytestAvailable())("a reviewer that can't be tested doesn't cost the drill's results", async () => {
  const h = history(["feat", { ...plainSource, "shop/cart.py": signed(true) }], ["refactor", { "shop/cart.py": signed(false) }], ["Fix wrong sign", { "shop/cart.py": signed(true), "tests/test_t.py": "from shop.cart import total\n\n\ndef test_t():\n    assert total(3, 1) == 2\n" }]);
  const said: string[] = [];
  const r = await run(h, { say: (l) => said.push(l), review: { reviewer: { label: "r", estimate: () => null, review: async () => [] }, ask: async () => "", count: 1, confirm: async () => { throw new Error("no terminal"); } } });
  expect(r.results).toHaveLength(1);
  expect(r.reviewer).toBeUndefined();
  expect(said.join("\n")).toMatch(/could not be tested: no terminal/);
});
