import { describe, expect, test } from "vitest";
import { readBaseline } from "@/lib/close/close";
import { history, type Files } from "../support/drillRepo";
import { localOpen, only } from "../support/localWorkspace";

/** Repositories built to fool the Drill, run with real Vitest and TypeScript. Each one once gave a wrong result. */
describe("Vitest and TypeScript", () => {
  const pkg: Files = { "package.json": '{"type":"module","devDependencies":{"vitest":"*","typescript":"*"}}' };
  const js = (right: boolean) => `export function total(a, b) {\n  return ${right ? "a - b" : "b - a"};\n}\n\nexport const items = (n) => Array(n).fill(1);\n`;
  const t = (name: string, body: string) => `import { describe, expect, test } from "vitest";\nimport { items, total } from "../src/cart.js";\n\n${body}\n`.replace("NAME", name);
  const T_JS = t("items", 'test("NAME", () => {\n  expect(items(2)).toHaveLength(2);\n});');
  const o = { framework: "vitest" as const };

  test("cases sharing one title: a passing twin doesn't hide the failing one", async () => {
    const h = history(["feat", { ...pkg, "src/cart.js": js(false), "tests/items.test.js": T_JS }], ["Fix wrong sign", { "src/cart.js": js(true) }], ["test: totals", { "tests/total.test.js": t("totals", 'test.each([[1, 1, 0], [5, 1, 4]])("NAME", (a, b, want) => {\n  expect(total(a, b)).toBe(want);\n});') }]);
    expect(await only(h, o)).toMatchObject({ outcome: "tests" });
  });

  test("a test added at the end of a group doesn't make its neighbour the fix's own", async () => {
    const T = (extra: string) => t("cart", `describe("NAME", () => {\n  test("old flow", () => {\n    expect(total(3, 1)).toBe(2);\n  });\n${extra}});`);
    const h = history(["feat", { ...pkg, "src/cart.js": js(true), "tests/total.test.js": T("") }], ["refactor", { "src/cart.js": js(false) }], ["Fix wrong sign", { "src/cart.js": js(true), "tests/total.test.js": T('\n  test("sign", () => {\n    expect(total(9, 1)).toBe(8);\n  });\n') }]);
    expect(await only(h, o)).toMatchObject({ outcome: "tests", by: [expect.stringContaining("old flow")] });
  });

  test("a package found through `projects` can be drilled", async () => {
    const h = history(["feat", { ...pkg, "vitest.config.js": "export default { test: { projects: ['packages/*'] } };\n", "packages/a/package.json": '{"name":"a","type":"module"}', "packages/a/vitest.config.js": "export default {};\n", "packages/a/src/cart.js": js(false), "packages/a/tests/items.test.js": T_JS }], ["Fix wrong sign", { "packages/a/src/cart.js": js(true) }]);
    expect(await only(h, o)).toMatchObject({ outcome: "lead" });
  });

  test("tests named from a root of the project's own are known by their place in the repository", async () => {
    const h = history(["feat", { ...pkg, "vitest.config.js": "export default { root: 'src' };\n", "src/cart.js": js(true), "src/cart.test.js": T_JS.replace("../src/", "./") }]);
    const opened = await localOpen(h.dir, "vitest")(h.head);
    if (!("workspace" in opened)) throw new Error("not opened");
    const b = await readBaseline(opened.workspace, "", new Set(["package.json", "vitest.config.js", "src/cart.js", "src/cart.test.js"]));
    expect("files" in b && [...b.files]).toEqual(["src/cart.test.js"]);
  });

  test("a suite set to stop early still runs whole", async () => {
    const h = history(["feat", { ...pkg, "vitest.config.js": "export default { test: { bail: 1, fileParallelism: false } };\n", "src/cart.js": js(false), "tests/y.test.js": T_JS, "tests/z.test.js": T_JS }], ["Fix wrong sign", { "src/cart.js": js(true), "tests/a.test.js": t("sign", 'test("NAME", () => {\n  expect(total(3, 1)).toBe(2);\n});') }]);
    expect(await only(h, o)).toMatchObject({ outcome: "own-test", by: [expect.stringContaining("a.test.js")] });
  });

  const options = '{"composite":true,"strict":true,"skipLibCheck":true,"types":[],"module":"esnext","moduleResolution":"bundler","outDir":"dist"}';
  const typed = (config: Files): Files => ({ ...pkg, ...config, "src/price.ts": price("n: number", "n * 2"), "tests/i.test.js": 'import { expect, test } from "vitest";\nimport { items } from "../src/price";\n\ntest("i", () => {\n  expect(items(1)).toEqual([1]);\n});\n' });
  const price = (args: string, value: string, type = "number") => `export function price(${args}): ${type} {\n  return ${value};\n}\nexport const items = (n: number) => Array(n).fill(1);\n`;
  const useIt = (call: string): [string, Files] => ["feat: use it", { "src/use.ts": `import { price } from "./price";\nexport const x: number = ${call};\n` }];

  test.each<[string, Files]>([
    ["one config", { "tsconfig.json": `{"compilerOptions":${options},"include":["src"]}` }],
    ["a config that only points at others", { "tsconfig.json": '{"files":[],"references":[{"path":"./tsconfig.app.json"}]}', "tsconfig.app.json": `{"compilerOptions":${options},"include":["src"]}` }],
  ])("the type checker catches a returning wrong type: %s", async (_n, config) => {
    const h = history(["feat", { ...typed(config), "src/price.ts": price("n: number", "String(n * 2)", "string") }], ["Fix wrong price type returned", { "src/price.ts": price("n: number", "n * 2") }], useIt("price(2) - 1"));
    expect(await only(h, o)).toMatchObject({ outcome: "types" });
  });

  test("a type error only because newer code passes the fix's new argument is no catch", async () => {
    const h = history(["feat", typed({ "tsconfig.json": `{"compilerOptions":${options},"include":["src"]}` })], ["Fix wrong price", { "src/price.ts": price("n: number, tax = 0", "n * (1 + tax)") }], useIt("price(2, 0.2)"));
    expect(await only(h, o)).toMatchObject({ outcome: "lead", proven: false });
  });
});
