import { test, expect } from "vitest";
import { FRAMEWORK_IDS, frameworkDef, isFramework } from "@/lib/runner/frameworks";
import { detectRecipe } from "@/lib/runner/recipe";

const reader = (files: Record<string, string>) => async (p: string) => files[p] ?? null;

test("the registry knows every framework and rejects others", () => {
  expect(FRAMEWORK_IDS).toEqual(expect.arrayContaining(["pytest", "vitest", "jest"]));
  expect(isFramework("pytest")).toBe(true);
  expect(isFramework("cobol")).toBe(false);
});

test("detection reads the repository's manifests", async () => {
  expect(await detectRecipe(reader({ "package.json": JSON.stringify({ devDependencies: { vitest: "3" } }), "package-lock.json": "{}" }))).toEqual({ framework: "vitest", install: "npm ci", installPlain: "npm ci --ignore-scripts", language: "TypeScript" });
  expect(await detectRecipe(reader({ "package.json": JSON.stringify({ devDependencies: { jest: "29" } }) }))).toEqual({ framework: "jest", install: "npm install", installPlain: "npm install --ignore-scripts", language: "TypeScript" });
  expect(await detectRecipe(reader({ "requirements.txt": "pytest" }))).toEqual({ framework: "pytest", install: "pip install -r requirements.txt", language: "Python" });
  expect(await detectRecipe(reader({ "pyproject.toml": "[project]" }))).toEqual({ framework: "pytest", install: "pip install -e .", language: "Python" });
});

test("sandbox images use managed images, not deprecated runtimes", () => {
  expect(frameworkDef("pytest").sandboxImage).toBe("vercel/sandbox/python:3.14");
  expect(frameworkDef("vitest").sandboxImage).toBe("vercel/sandbox/node:22");
});

test("test files, setup files and test names per framework", () => {
  const py = frameworkDef("pytest");
  expect(py.isTestFile("tests/test_cart.py")).toBe(true);
  expect(py.isTestFile("shop/cart.py")).toBe(false);
  expect(py.isSetupFile("tests/conftest.py")).toBe(true);
  expect(py.testName("def test_total(cart):\n  pass")).toBe("test_total");
  const vt = frameworkDef("vitest");
  expect(vt.isTestFile("src/cart.test.ts")).toBe(true);
  expect(vt.isTestFile("src/cart.test-d.ts")).toBe(true);
  expect(vt.isSetupFile("vitest.config.ts")).toBe(true);
  expect(vt.testName(`it("keeps totals positive", () => {})`)).toBe("keeps totals positive");
});

test("draft paths follow each framework's layout", () => {
  const py = frameworkDef("pytest");
  expect(py.checkDraftPath("tests/aftershock/test_x.py", "tests/aftershock")).toBeNull();
  expect(py.checkDraftPath("tests/aftershock/x.py", "tests/aftershock")).toMatch(/test_\*\.py/);
  expect(py.checkDraftPath("src/test_x.py", "tests/aftershock")).toMatch(/under tests\/aftershock/);
  expect(frameworkDef("jest").checkDraftPath("tests/aftershock/x.test.ts", "tests/aftershock")).toBeNull();
  expect(py.definesTest("def test_a():\n  assert 1")).toBe(true);
  expect(frameworkDef("vitest").definesTest("const x = 1")).toBe(false);
});

test("Playwright: flagged, junit output, drafts are .spec.ts files", () => {
  const d = frameworkDef("playwright");
  expect(d.flag).toBe("langPlaywright");
  expect(d.command("e2e/aftershock/inc_3.spec.ts", "out.xml")).toContain("PLAYWRIGHT_JUNIT_OUTPUT_NAME='out.xml' npx playwright test 'e2e/aftershock/inc_3.spec.ts' --reporter=junit,line --workers=1");
  expect(d.setup("npm ci")).toMatch(/^npm ci && export PLAYWRIGHT_BROWSERS_PATH=.*playwright install/);
  expect(d.checkDraftPath("e2e/aftershock/inc_3.spec.ts", "e2e/aftershock")).toBeNull();
  expect(d.checkDraftPath("e2e/aftershock/inc_3.test.py", "e2e/aftershock")).toMatch(/spec\.ts/);
  expect(d.definesTest('test("cart totals", async ({ page }) => {})')).toBe(true);
});

test("Playwright is detected when it is the only JavaScript test runner, with drafts under its testDir", async () => {
  const pkg = JSON.stringify({ devDependencies: { "@playwright/test": "1.55.0" } });
  expect(await detectRecipe(reader({ "package.json": pkg, "playwright.config.ts": "export default defineConfig({ testDir: './tests/e2e', webServer: {} })" }))).toEqual({ framework: "playwright", install: "npm install", installPlain: "npm install --ignore-scripts", language: "TypeScript", testDir: "tests/e2e/aftershock" });
  expect(await detectRecipe(reader({ "package.json": pkg }))).toEqual({ framework: "playwright", install: "npm install", installPlain: "npm install --ignore-scripts", language: "TypeScript", testDir: "e2e/aftershock" });
  const both = JSON.stringify({ devDependencies: { "@playwright/test": "1", vitest: "3" } });
  expect((await detectRecipe(reader({ "package.json": both }))).framework).toBe("vitest");
});

test("a JavaScript test is recognised however it is written", () => {
  const { definesTest } = frameworkDef("vitest");
  for (const code of ["it('a', f)", "test.each([[1, f(2)]])('a', f)", "it.each`a|b`('x', f)", "it.skipIf(process.platform !== 'linux')('a', f)", "test.concurrent.only('a', f)"]) expect(definesTest(code), code).toBe(true);
  for (const code of ["submit(x)", "const x = 1", "describe('a', f)"]) expect(definesTest(code), code).toBe(false);
});
