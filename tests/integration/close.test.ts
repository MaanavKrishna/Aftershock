import { describe, expect, test } from "vitest";
import { newTestPath, readBrief } from "@/lib/close/brief";
import { closeGap, planTest, readsSource, type Closed } from "@/lib/close/close";
import { RepoReader } from "@/lib/drill/repo";
import { undoFix } from "@/lib/drill/undo";
import type { Ask } from "@/lib/reviewers/reviewers";
import type { Workspace } from "@/lib/runner/batch";
import type { TestCase } from "@/lib/runner/junit";
import { history } from "../support/drillRepo";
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

async function close(...answers: unknown[]) {
  return closeWith((ws) => ws, ...answers);
}

async function closeWith(change: (ws: Workspace) => Workspace, ...answers: unknown[]): Promise<{ r: Closed; asked: { role: string; prompt: string }[] }> {
  const h = history(["feat", { "requirements.txt": "", "conftest.py": "", "shop/__init__.py": "", "shop/cart.py": cart(false), "tests/test_items.py": T_ITEMS }], ["Fix negative total", { "shop/cart.py": cart(true) }]);
  const repo = new RepoReader(h.dir);
  const fix = { sha: h.head, title: "Fix negative total", parent: h.git("rev-parse", "HEAD~1"), sources: ["shop/cart.py"], others: [] };
  const undone = await undoFix(repo, h.head, await repo.files(h.head), fix);
  if (!undone.ok) throw new Error(undone.reason);
  const opened = await localOpen(h.dir, "pytest")(h.head);
  if ("error" in opened) throw new Error(opened.error);
  const brief = await readBrief(repo, h.head, "pytest", fix, undone.changes);
  const s = scripted(...answers);
  const r = await closeGap(brief, await planTest(brief, s.ask), { ws: change(opened.workspace), repo, head: h.head, fix, undone: undone.changes, runs: 3, ask: s.ask });
  return { r, asked: s.asked };
}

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
    expect((await closeWith(noisy(() => true), WORTH, { code: GOOD })).r.status).toBe("closed");
    expect((await closeWith(noisy((f) => f[0] !== "tests/test_items.py"), WORTH, ...Array(5).fill({ code: GOOD }))).r.status).toBe("open");
  });

  test("nothing is drafted for a change nobody would notice", async () => {
    const { r, asked } = await close({ worth: false, reason: "Only wording changed.", symptom: "", how: "" });
    expect(r).toEqual({ status: "skipped", reason: "Only wording changed." });
    expect(asked).toHaveLength(1);
  });
});

test("tests that only read the source are recognised", () => {
  expect(readsSource("inspect.getsource(total)", [])).toBe(true);
  expect(readsSource('fs.readFileSync("src/cart.ts", "utf8")', ["src/cart.ts"])).toBe(true);
  expect(readsSource('fs.readFileSync("out/report.json")', ["src/cart.ts"])).toBe(false);
});

test("a new test goes beside the nearest one and is named like it", () => {
  const fix = { sha: "abcdef1234", title: "fix(cart): never show a negative total (#12)" };
  expect(newTestPath("pytest", fix, "tests/unit/test_cart.py", new Set())).toBe("tests/unit/test_never_show_a_negative_total_12.py");
  expect(newTestPath("pytest", fix, "mkdocs/tests/cli_tests.py", new Set())).toBe("mkdocs/tests/never_show_a_negative_total_12_tests.py");
  expect(newTestPath("vitest", fix, "src/cart.spec.tsx", new Set())).toBe("src/never-show-a-negative-total-12.spec.tsx");
  expect(newTestPath("jest", fix, "__tests__/cart.js", new Set(["__tests__/never-show-a-negative-total-12.js"]))).toBe("__tests__/never-show-a-negative-total-12-abcdef1.js");
  expect(newTestPath("vitest", fix, "src/locale/pt/test.ts", new Set())).toBe("src/locale/pt/never-show-a-negative-total-12/test.ts");
  expect(newTestPath("vitest", fix, null, new Set(), "packages/a")).toBe("packages/a/tests/never-show-a-negative-total-12.test.ts");
});
