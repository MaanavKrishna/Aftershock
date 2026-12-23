import { describe, expect, test } from "vitest";
import { otherFiles, scoreCommit, titleOf } from "@/lib/history/find";
import { isOwn, movedTests, ownTests, testBlocks } from "@/lib/history/ownTests";

const files = (...paths: string[]) => paths.map((path) => ({ path, changed: 5 }));
const score = (title: string, paths: string[], extra: { body?: string; branch?: string } = {}) => scoreCommit({ title, body: "", ...extra }, files(...paths), "pytest");

test("files a fix may need besides source and tests", () => {
  expect(otherFiles("vitest", ["src/a.ts", "src/rates.json", "db/migrations/2.sql", "scripts/run.js", "package.json", "README.md", "docs/a.json", ".github/x.yml", "vitest.config.ts", "test/data.json", "CHANGES.txt"])).toEqual(["src/rates.json", "db/migrations/2.sql", "scripts/run.js"]);
});

describe("which commits look like bug fixes", () => {
  test("a fix with its test ranks above one without", () => {
    const [a, b] = [score("Fix crash on empty cart", ["shop/cart.py", "tests/test_cart.py"])!, score("Fix crash on empty cart", ["shop/cart.py"])!];
    expect(a.score).toBeGreaterThan(b.score);
    expect(a).toMatchObject({ sources: ["shop/cart.py"], tests: ["tests/test_cart.py"] });
  });
  test.each([
    ["Fix typo in docs", ["shop/cart.py"]], ["Fix mypy errors", ["shop/cart.py"]], ["Add refunds", ["shop/cart.py"]], ["Fix crash", ["docs/conf.py", "README.md"]],
    ["Fix crash", ["tests/test_cart.py"]], ["Revert \"Fix crash\"", ["shop/cart.py"]], ["Fix everything", Array.from({ length: 9 }, (_, i) => `shop/m${i}.py`)],
  ])("%s is not a candidate", (title, paths) => expect(score(title, paths)).toBeNull());
  test("an issue it closes, or the branch it came from, is enough", () => {
    expect(score("Handle empty cart", ["shop/cart.py"], { body: "Fixes #12" })).not.toBeNull();
    expect(score("Handle empty cart", ["shop/cart.py"], { branch: "ann/fix-empty" })).not.toBeNull();
  });
  test("titles come from the pull request, not the merge", () => {
    expect(titleOf("Merge pull request #12 from a/b", "\nFix empty cart\n")).toEqual({ title: "Fix empty cart", pr: 12 });
    expect(titleOf("Fix empty cart (#13)", "")).toEqual({ title: "Fix empty cart", pr: 13 });
  });
});

describe("the tests that came with a fix", () => {
  const before = "import cart\n\n@param(1)\ndef test_a(x):\n    assert x\n\n\nclass TestB:\n    def test_b(self):\n        assert 1\n";
  test("only added or changed tests belong to it", () => {
    const own = ownTests([{ path: "tests/test_c.py", parent: before, fix: `${before.replace("assert 1", "assert 2")}\ndef test_new():\n    pass\n` }], "pytest");
    expect(own).toEqual([{ file: "tests/test_c.py", tests: [{ group: ["TestB"], name: "test_b" }, { group: [], name: "test_new" }], wholeFile: false }]);
    expect(isOwn(own, { file: "tests/test_c.py", name: "tests.test_c.TestB > test_b" })).toBe(true);
    expect(isOwn(own, { file: "tests/test_c.py", name: "tests.test_c > test_new[1-2]" })).toBe(true);
    expect(isOwn(own, { file: "tests/test_c.py", name: "tests.test_c > test_a[1]" })).toBe(false);
    expect(isOwn(own, { file: "tests/test_d.py", name: "test_new" })).toBe(false);
  });
  test("a changed parameter list changes the test under it", () => {
    expect(ownTests([{ path: "t.py", parent: before, fix: before.replace("@param(1)", "@param(2)") }], "pytest")[0].tests.map((x) => x.name)).toEqual(["test_a"]);
  });
  test("a new file, or a change outside any test, counts whole", () => {
    expect(ownTests([{ path: "t.py", parent: null, fix: before }], "pytest")[0].wholeFile).toBe(true);
    expect(ownTests([{ path: "t.py", parent: before, fix: before.replace("import cart", "import cart2") }], "pytest")[0].wholeFile).toBe(true);
  });
  test("JavaScript tests, with templates and groups", () => {
    const js = "describe('Cart', () => {\n  it('adds', () => { x(1) })\n  test.each([1])(`total is ${n} now`, () => {})\n})";
    expect(testBlocks(js, "vitest").map((b) => b.name)).toEqual(["adds", "total is ${n} now"]);
    const own = ownTests([{ path: "a.test.ts", parent: "x", fix: js }], "vitest");
    expect(isOwn(own, { file: "a.test.ts", name: "Cart > adds" })).toBe(true);
    expect(isOwn(own, { file: "a.test.ts", name: "Cart > total is 4 now" })).toBe(true);
    expect(isOwn(own, { file: "a.test.ts", name: "Cart > removes" })).toBe(false);
    expect(isOwn(own, { file: "a.test.ts", name: "Cart > adds (node)" })).toBe(true); // a helper that runs it on several platforms
    expect(isOwn(own, { file: "a.test.ts", name: "Cart > adds twice" })).toBe(false);
  });
  test("a test ends where its brackets do, whatever its strings hold", () => {
    const js = (extra: string) => `describe('Cart', () => {\n  it('a', () => { x(')', "}", \`(\`, /[)/]/) })\n${extra}})\n`;
    expect(ownTests([{ path: "a.test.js", parent: js(""), fix: js("  it('b', () => {})\n") }], "vitest")[0]).toMatchObject({ tests: [{ group: ["Cart"], name: "b" }], wholeFile: false });
  });
  test("the same name in another class is another test", () => {
    const own = ownTests([{ path: "t.py", parent: "class TestA:\n    def test_x(self):\n        a()\n", fix: "class TestA:\n    def test_x(self):\n        a()\n\n\nclass TestB:\n    def test_x(self):\n        b()\n" }], "pytest");
    expect(own[0].tests).toEqual([{ group: ["TestB"], name: "test_x" }]);
    expect(isOwn(own, { file: "t.py", name: "t.TestA > test_x" })).toBe(false);
    expect(isOwn(own, { file: "t.py", name: "t.TestB > test_x" })).toBe(true);
  });
});

describe("tests that arrived with a fix, in shapes real projects use", () => {
  const own = (path: string, parent: string, fix: string) => ownTests([{ path, parent, fix }], path.endsWith(".py") ? "pytest" : "vitest");
  test("a commented-out block isn't read as one that never closes", () => {
    const old = '// describe("old - 1", () => {\n//   test("x", () => {})\n// })\n';
    const o = own("a.test.js", old, `${old}test("handles null", () => {})\n`);
    expect(o[0].tests).toEqual([{ group: [], name: "handles null" }]);
    expect(isOwn(o, { file: "a.test.js", name: "handles null" })).toBe(true);
  });
  test("titles and groups that begin with a placeholder", () => {
    const o = own("a.test.js", "", 'describe(`base - ${name}`, () => {\n  describe(`${kind}`, () => {\n    test(`${title}: keeps the base`, () => {})\n  })\n})\n');
    o[0].wholeFile = false;
    expect(isOwn(o, { file: "a.test.js", name: "base - frozen=true > maps > push, sort: keeps the base" })).toBe(true);
    expect(isOwn(o, { file: "a.test.js", name: "base - frozen=true > maps > push, sort: drops the base" })).toBe(false);
    expect(isOwn(o, { file: "a.test.js", name: "other - frozen=true > maps > push: keeps the base" })).toBe(false);
  });
  test("a row added to a parametrised Python test", () => {
    const code = (row: string) => `X = 1\n\n\n@pytest.mark.parametrize(\n    "v",\n    (\n        1,\n${row}        True,\n        # last\n        b"x",\n    ),\n)\ndef test_default(v):\n    assert v\n\n\ndef test_other():\n    pass\n`;
    expect(own("tests/test_a.py", code(""), code('        "O\'Brien",\n'))[0]).toMatchObject({ tests: [{ name: "test_default" }], wholeFile: false });
  });
});

describe("a fix's tests that later moved", () => {
  const block = (name: string, body: string) => `it("${name}", () => {\n  const month = parse("10");\n  ${body}\n});\n`;
  const fix = [{ path: "zh/cn.test.ts", parent: "it('old', () => {})\n", fix: `it('old', () => {})\n${block("parses October", "expect(month).toBe(9);")}` }];
  const moved = (now: string, then: string | null = null) => movedTests(ownTests(fix, "vitest"), fix, [{ path: "zh/hk.test.ts", now, then }], "vitest");

  test("are still its own", () => {
    const own = moved(`describe("zh-HK", () => {\n${block("parses October", "expect(month).toEqual(9);")}});\n`);
    expect(isOwn(own, { file: "zh/hk.test.ts", name: "zh-HK > parses October" })).toBe(true);
  });

  test("but not one that only shares the name, or was already there", () => {
    expect(moved('it("parses October", () => {\n  expect(names[9]).toBe("October");\n});\n')).toEqual([]);
    const same = block("parses October", "expect(month).toBe(9);");
    expect(moved(same, same)).toEqual([]);
  });
});
