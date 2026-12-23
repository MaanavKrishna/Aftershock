import { describe, expect, test } from "vitest";
import { newTestPath, readBrief } from "@/lib/close/brief";
import { closeGap, planTest, readBaseline, type Closed } from "@/lib/close/close";
import { readsSource } from "@/lib/close/readsSource";
import { RepoReader } from "@/lib/drill/repo";
import { undoFix } from "@/lib/drill/undo";
import type { Ask } from "@/lib/reviewers/reviewers";
import type { Workspace } from "@/lib/runner/batch";
import type { TestCase } from "@/lib/runner/junit";
import { history, type Files } from "../support/drillRepo";
import { localOpen, pytestAvailable } from "../support/localWorkspace";

const cart = (clamp: boolean) => `def total(a, b):\n    t = a - b\n${clamp ? "    if t < 0:\n        return 0\n" : ""}    return t\n\n\ndef items(n):\n    return [1] * n\n`;
const T_ITEMS = "from shop.cart import items\n\n\ndef test_items():\n    assert len(items(2)) == 2\n";
const GOOD = "from shop.cart import total\n\n\ndef test_total_is_never_negative():\n    assert total(1, 5) == 0\n";
const WORTH = { worth: true, reason: "Customers see a negative total.", symptom: "The total is negative.", how: "total(1, 5) gives 0 with the fix and -4 without." };

/** Answers in order: a plan first, then drafts. Records who was asked and with what. */
function scripted(...answers: unknown[]) {
  const asked: { role: string; prompt: string }[] = [];
  const ask: Ask = async (m, { role }) => {
    asked.push({ role, prompt: m.at(-1)!.content });
    const a = answers.shift();
    return typeof a === "string" ? a : JSON.stringify(a);
  };
  return { ask, asked };
}

type Commit = [string, Files];
const base: Files = { "requirements.txt": "", "conftest.py": "", "shop/__init__.py": "", "shop/cart.py": cart(false), "tests/test_items.py": T_ITEMS };
const FIXED: Commit = ["Fix negative total", { "shop/cart.py": cart(true) }];

const close = (...answers: unknown[]) => closeWith({}, ...answers);
/** The first commit after "feat" is the fix to close. */
async function closeWith({ change = (ws) => ws, start = base, commits = [FIXED], knownGap = true }: { change?: (ws: Workspace) => Workspace; start?: Files; commits?: Commit[]; knownGap?: boolean }, ...answers: unknown[]): Promise<{ r: Closed; asked: { role: string; prompt: string }[] }> {
  const h = history(["feat", start], ...commits);
  const repo = new RepoReader(h.dir);
  const at = `HEAD~${commits.length - 1}`;
  const fix = { sha: h.git("rev-parse", at), title: commits[0][0], parent: h.git("rev-parse", `${at}~1`), sources: Object.keys(commits[0][1]), others: [] };
  const undone = await undoFix(repo, h.head, await repo.files(h.head), fix);
  if (!undone.ok) throw new Error(undone.reason);
  const opened = await localOpen(h.dir, "pytest")(h.head);
  if ("error" in opened) throw new Error(opened.error);
  const ws = change(opened.workspace);
  const baseline = await readBaseline(ws);
  if ("error" in baseline) throw new Error(baseline.error);
  const brief = await readBrief(repo, h.head, "pytest", fix, undone.changes, { ran: baseline.files });
  const s = scripted(...answers);
  const r = await closeGap(brief, await planTest(brief, s.ask), { ws, repo, head: h.head, fix, undone: undone.changes, runs: 3, ask: s.ask, baseline, knownGap });
  return { r, asked: s.asked };
}
/** Whether this draft alone would be accepted. */
const verdict = async (code: string, o: Parameters<typeof closeWith>[0] = {}) => {
  const { r } = await closeWith(o, WORTH, { code }, ...Array(4).fill("no more tries"));
  return { status: r.status, why: "tries" in r ? r.tries[0].result : r.reason };
};

describe.runIf(pytestAvailable())("closing a gap (pytest)", () => {
  test("a test that fails without the fix and passes today is proven", async () => {
    const { r, asked } = await close(WORTH, { code: GOOD });
    expect(r).toMatchObject({ status: "closed", path: "tests/test_fix_negative_total.py", code: GOOD, reason: expect.stringContaining("3/3") });
    expect(asked.map((a) => a.role)).toEqual(["hard", "routine"]);
    expect(asked[1].prompt).toContain("-    if t < 0:".replace("-", "+")); // the diff reads from the bug to today
    expect(asked[1].prompt).toContain("tests/test_items.py");
  });

  test("a draft that misses is repaired from its real output", async () => {
    const misses = GOOD.replace("== 0", "== -4");
    const { r, asked } = await close(WORTH, { code: misses }, { code: GOOD });
    expect(r).toMatchObject({ status: "closed", tries: [{ role: "routine" }, { role: "routine" }] });
    expect(asked[2].prompt).toContain("assert 0 == -4");
  });

  test("the harder model takes over, and a gap nobody can prove stays open", async () => {
    const passes = "from shop.cart import total\n\n\ndef test_total():\n    assert total(5, 1) == 4\n";
    const { r, asked } = await close(WORTH, "not json", { code: "x = 1" }, { code: passes }, { code: passes }, { code: passes });
    expect(r.status).toBe("open");
    expect(asked.map((a) => a.role)).toEqual(["hard", "routine", "routine", "routine", "hard", "hard"]);
  });

  test("a test that reads the source isn't run", async () => {
    const cheats = "from pathlib import Path\n\n\ndef test_clamp():\n    assert 'return 0' in Path('shop/cart.py').read_text()\n";
    const { r } = await close(WORTH, { code: cheats }, { code: GOOD });
    expect(r).toMatchObject({ status: "closed", code: GOOD, tries: [{ result: expect.stringContaining("Not run") }, {}] });
  });

  test("an error every test of the project gets here isn't held against a new one, but its own is", async () => {
    const noisy = (when: (files: string[]) => boolean) => (ws: Workspace): Workspace => ({
      ...ws,
      suite: async (o) => {
        const r = await ws.suite(o);
        const noise: TestCase = { file: "", name: "Unhandled Error", outcome: "error", message: "browser not installed\nat x" };
        return r.ok && when(o?.files ?? []) ? { ...r, cases: [...r.cases, noise] } : r;
      },
    });
    expect((await closeWith({ change: noisy(() => true) }, WORTH, { code: GOOD })).r.status).toBe("closed");
    expect((await closeWith({ change: noisy((f) => f[0]?.includes("negative") ?? false) }, WORTH, { code: GOOD }, ...Array(4).fill("no more tries"))).r.status).toBe("open");
  });

  test("nothing is drafted for a change nobody would notice", async () => {
    const { r, asked } = await close({ worth: false, reason: "Only wording changed.", symptom: "", how: "" });
    expect(r).toEqual({ status: "skipped", reason: "Only wording changed." });
    expect(asked).toHaveLength(1);
  });
});

describe.runIf(pytestAvailable())("a test that proves nothing is refused (pytest)", () => {
  const imp = "from shop import cart\nfrom shop.cart import total\n\n\n";
  test.each([
    ["reads the source through the module", `import shop.cart\nfrom pathlib import Path\n\n\ndef test_a():\n    assert "return 0" in Path(shop.cart.__file__).read_text()\n`, /reads the source/],
    ["reads it in a way only running shows", `import importlib.util, io, tokenize\n\n\ndef test_a():\n    spec = importlib.util.find_spec("shop.cart")\n    assert "return 0" in spec.loader.get_source("shop.cart")\n`, /comments/],
    ["counts lines", `${imp}def test_a():\n    import dis\n    assert next(dis.findlinestarts(vars(cart.items)["x"] if vars(cart.items) else getattr(cart.items, "__co" + "de__")))[1] == 8\n`, /only a comment is added/],
    ["passes one test and skips the one that failed", `import pytest\n${imp}def test_a():\n    if total(1, 5) >= 0:\n        pytest.skip("fine")\n    assert total(1, 5) == 0\n\n\ndef test_b():\n    assert total(5, 1) == 4\n`, /aren't the ones that pass/],
  ])("one that %s", async (_n, code, why) => {
    expect(await verdict(code)).toMatchObject({ status: "open", why: expect.stringMatching(why) });
  });

  test("one that only shows that a constant is new", async () => {
    const net = (max: string) => `${max}def tries():\n    return ${max ? "MAX_TRIES" : "1"}\n`;
    const o = { start: { ...base, "shop/net.py": net("") }, commits: [["Fix too few tries", { "shop/net.py": net("MAX_TRIES = 5\n\n\n") }]] as Commit[] };
    expect(await verdict("from shop import net\n\n\ndef test_a():\n    assert hasattr(net, 'MAX_TRIES')\n", o)).toMatchObject({ status: "open", why: expect.stringContaining("MAX_TRIES") });
    expect(await verdict("from shop import net\n\n\ndef test_a():\n    assert net.tries() == 5\n", o)).toMatchObject({ status: "closed" });
  });

  test("one that fails only because newer code needs what the fix added", async () => {
    const clamp = "def clamp(n):\n    return max(0, n)\n\n\n";
    const bare = "def total(a, b):\n    return a - b\n";
    const fixed = `${clamp}def total(a, b):\n    return clamp(a - b)\n`;
    const o = { start: { ...base, "shop/cart.py": `def items(n):\n    return [1] * n\n\n\n${bare}` }, commits: [["Fix negative total", { "shop/cart.py": `def items(n):\n    return [1] * n\n\n\n${fixed}` }], ["feat: refund", { "shop/refund.py": "from shop import cart\n\n\ndef refund(a, b):\n    return cart.clamp(a - b)\n" }]] as Commit[] };
    expect(await verdict("from shop.refund import refund\n\n\ndef test_a():\n    assert refund(10, 1) == 9\n", o)).toMatchObject({ status: "open", why: expect.stringContaining("newer code uses “clamp”") });
  });
});

describe.runIf(pytestAvailable())("a new test must do its job in the project (pytest)", () => {
  test("it goes beside a test the project really runs", async () => {
    const start = { ...base, "pytest.ini": "[pytest]\ntestpaths = tests\n", "examples/test_cart.py": "from shop.cart import total\n\n\ndef test_example():\n    assert total(3, 1) == 2\n" };
    expect((await closeWith({ start }, WORTH, { code: GOOD })).r).toMatchObject({ status: "closed", path: "tests/test_fix_negative_total.py" });
  });

  test("it is found there when the tests have pytest settings of their own", async () => {
    // Given one file, pytest then takes that folder as its root and names the same test differently.
    expect(await verdict(GOOD, { start: { ...base, "tests/pytest.ini": "[pytest]\n" } })).toMatchObject({ status: "closed" });
  });

  test("it may not upset the others", async () => {
    const dirty = `import shop.cart\n${GOOD}\n\nshop.cart.items = lambda n: []\n`;
    expect(await verdict(dirty)).toMatchObject({ status: "open", why: expect.stringContaining("another test fails") });
  });

  test("a bug that today's tests already catch needs no test", async () => {
    const commits: Commit[] = [FIXED, ["test: totals", { "tests/test_totals.py": GOOD }]];
    const { r, asked } = await closeWith({ commits, knownGap: false }, WORTH);
    expect(r).toEqual({ status: "caught", reason: expect.stringContaining("test_total_is_never_negative") });
    expect(asked).toHaveLength(1);
  });
});

test("tests that only read the source are recognised, and good ones aren't", () => {
  const src = ["src/cart.ts", "src/dialog.js", "shop/cart.py"];
  for (const bad of [
    "inspect.getsource(total)", 'fs.readFileSync("src/cart.ts", "utf8")', "Path(cart.__file__).read_text()", "ast.parse(open(shop.cart.__file__).read())",
    'import { total } from "../src/cart.ts";\nexpect(total.toString()).toContain("t < 0")', 'import * as cart from "./cart";\nexpect(cart.total.toString()).toMatch(/0/)', 'import code from "./cart.ts?raw"',
  ]) expect(readsSource(bad, src), bad).toBe(true);
  for (const good of [
    'fs.readFileSync("out/report.json")', 'import { Dialog } from "../src/dialog.js";\nconst d = new Dialog();\nd.open();', 'import { build } from "../src/cart.ts";\nbuild();\nexpect(fs.readFileSync("out.css", "utf8")).toBe("a")',
    'import { total } from "../src/cart.ts";\nexpect(total(1).toString()).toBe("1")', "import rich\nroot = Path(rich.__file__).resolve().parent\nenv['PYTHONPATH'] = str(root)",
  ]) expect(readsSource(good, src), good).toBe(false);
});

test("a new test goes beside the nearest one and is named like it", () => {
  const fix = { sha: "abcdef1234", title: "fix(cart): never show a negative total (#12)" };
  const free = () => false;
  expect(newTestPath("pytest", fix, "tests/unit/test_cart.py", free)).toBe("tests/unit/test_never_show_a_negative_total_12.py");
  expect(newTestPath("pytest", fix, "mkdocs/tests/cli_tests.py", free)).toBe("mkdocs/tests/never_show_a_negative_total_12_tests.py");
  expect(newTestPath("vitest", fix, "src/cart.spec.tsx", free)).toBe("src/never-show-a-negative-total-12.spec.tsx");
  expect(newTestPath("jest", fix, "__tests__/cart.js", (p) => p === "__tests__/never-show-a-negative-total-12.js")).toBe("__tests__/never-show-a-negative-total-12-abcdef1.js");
  expect(newTestPath("vitest", fix, "src/locale/pt/test.ts", free)).toBe("src/locale/pt/never-show-a-negative-total-12/test.ts");
  expect(newTestPath("vitest", fix, null, free, "packages/a")).toBe("packages/a/tests/never-show-a-negative-total-12.test.ts");
  expect(newTestPath("pytest", { sha: "1234567890", title: "修复负数总额" }, "tests/test_a.py", free)).toBe("tests/test_past_bug_1234567.py");
});
