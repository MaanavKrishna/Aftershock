import { describe, expect, test } from "vitest";
import { detectRecipe, imageForRecipe, withoutScripts, nodeRuntime, pythonRuntime, tomlKeys, setupExtras } from "@/lib/runner/recipe";

const reader = (files: Record<string, string>) => async (f: string) => files[f] ?? null;
const pkg = (o: object) => JSON.stringify({ devDependencies: { vitest: "3" }, ...o });

describe("Node", () => {
  test.each([
    ["npm ci", "npm ci --ignore-scripts"], ["x && pnpm install --frozen-lockfile", "x && pnpm install --frozen-lockfile --ignore-scripts"],
    ["yarn install --immutable", "yarn install --immutable --mode=skip-build"], ["make deps", undefined],
  ])("%s without setup scripts", (install, plain) => expect(withoutScripts(install)).toBe(plain));
  test.each([
    ["pnpm lock", { "package.json": pkg({}), "pnpm-lock.yaml": "" }, /pnpm install --frozen-lockfile$/],
    ["the pnpm version the project insists on", { "package.json": pkg({ engines: { pnpm: "12.3.4" } }), "pnpm-lock.yaml": "" }, /corepack prepare 'pnpm@12\.3\.4' --activate && pnpm install --frozen-lockfile$/],
    ["a range any new version fits", { "package.json": pkg({ engines: { pnpm: ">=9" } }), "pnpm-lock.yaml": "" }, /--install-directory "[^"]+" && pnpm install/],
    ["yarn classic", { "package.json": pkg({}), "yarn.lock": "" }, /yarn install --frozen-lockfile$/],
    ["yarn berry", { "package.json": pkg({}), "yarn.lock": "", ".yarnrc.yml": "" }, /yarn install --immutable$/],
    ["bun", { "package.json": pkg({}), "bun.lock": "" }, /^npx --yes bun install/],
    ["npm", { "package.json": pkg({}), "package-lock.json": "" }, /^npm ci$/],
    ["packageManager beats a stray lockfile", { "package.json": pkg({ packageManager: "pnpm@9.1.0" }), "package-lock.json": "" }, /pnpm install/],
  ])("%s", async (_n, files, expected) => {
    expect((await detectRecipe(reader(files as Record<string, string>))).install).toMatch(expected);
  });
  test("follows the runner and config the test script uses", async () => {
    expect(await detectRecipe(reader({ "package.json": pkg({ scripts: { test: "vitest run --config vitest.unit.ts" } }) }))).toMatchObject({ framework: "vitest", testArgs: "--config vitest.unit.ts" });
    expect((await detectRecipe(reader({ "package.json": JSON.stringify({ devDependencies: { mocha: "10" } }) }))).unsupported).toBe("Mocha");
  });
  test("Jest with ES modules keeps the option its tests need to load", async () => {
    expect(await detectRecipe(reader({ "package.json": JSON.stringify({ scripts: { test: "NODE_OPTIONS=--experimental-vm-modules jest" }, devDependencies: { jest: "30" } }) }))).toMatchObject({ framework: "jest", esm: true });
  });
  test.each([
    [{}, ">=18", undefined], [{}, "^18 || ^20 || >=22", undefined], [{}, ">=24", "24"], [{}, "^20.0.0", "20"], [{ ".nvmrc": "v20.11.0\n" }, undefined, "20"], [{ ".nvmrc": "lts/*" }, undefined, undefined], [{}, ">=20 <23", undefined],
  ])("version: %j with engines %s → %s", async (files, node, expected) => {
    expect(await nodeRuntime(reader(files as Record<string, string>), { engines: { node } })).toBe(expected);
  });
  test("the version contributors are told to use comes before the range users may use", async () => {
    expect(await nodeRuntime(reader({}), { engines: { node: ">=20" }, devEngines: { runtime: { name: "node", version: "^24" } } })).toBe("24");
    expect(await nodeRuntime(reader({}), { engines: { node: ">=20" }, devEngines: { runtime: [{ name: "bun", version: "1" }] } })).toBeUndefined();
  });
});

describe("Python", () => {
  const toml = (s: string) => ({ "pyproject.toml": s });
  test("installs test extras, dependency groups and requirement files, and nothing else", async () => {
    const extras = await detectRecipe(reader(toml('[project]\nname = "shop"\n[project.optional-dependencies]\ndocs = ["sphinx"]\ntest = [\n  "pytest>=8",\n  "x[y]",\n]\nredis = ["redis"]\n[tool.x]\ndev = 1\n')));
    expect(extras.install).toBe("pip install -e '.[test]'");
    expect((await detectRecipe(reader(toml('[project]\nname = "shop"\n[dependency-groups]\ntests = ["pytest"]\n')))).install).toMatch(/pip install -e \. && .*--group tests$/);
    expect((await detectRecipe(reader({ "requirements.txt": "", "requirements/test.txt": "" }))).install).toBe("pip install -r requirements.txt && pip install -r requirements/test.txt");
  });
  test("uses uv and Poetry lockfiles", async () => {
    expect((await detectRecipe(reader({ ...toml("[project]"), "uv.lock": "" }))).install).toMatch(/^pip install -q uv && \(uv sync .*--frozen\)$/);
    expect((await detectRecipe(reader({ ...toml("[tool.poetry]"), "poetry.lock": "" }))).install).toContain("poetry install");
  });
  test("projects versioned from git get a stand-in version for themselves only", async () => {
    const r = await detectRecipe(reader(toml('[build-system]\nrequires = ["setuptools_scm"]\n[project]\nname = "my-shop.core"\n')));
    expect(r.install).toMatch(/^export SETUPTOOLS_SCM_PRETEND_VERSION_FOR_MY_SHOP_CORE=99\.0\.0 /);
  });
  test("a package.json for assets doesn't hide a Python project", async () => {
    expect((await detectRecipe(reader({ ...toml("[project]"), "package.json": '{"devDependencies":{"prettier":"3"}}' }))).framework).toBe("pytest");
  });
  test.each([[">=3.8", null, undefined], [">=3.13", null, "3.13"], [">=3.9,<3.12", null, "3.11"], [undefined, "3.10.4", "3.10"], [">=2.7", null, undefined]])("version for %s / %s → %s", (c, pin, expected) => {
    expect(pythonRuntime(c, pin)).toBe(expected);
  });
  test("an old commit gets the Python and packages of its time", async () => {
    const at = (d: string) => new Date(`${d}T00:00:00Z`);
    expect([pythonRuntime(undefined, null, at("2017-05-01")), pythonRuntime(undefined, null, at("2021-01-01")), pythonRuntime(undefined, null, at("2021-06-01")), pythonRuntime(">=3.10", null, at("2021-06-01")), pythonRuntime(undefined, null, at("2026-01-01"))]).toEqual(["3.6", "3.8", "3.9", "3.10", undefined]);
    expect((await detectRecipe(reader({ "setup.py": "" }), { asOf: at("2023-06-01") })).install).toBe("pip install -q -U pip && export PIP_UPLOADED_PRIOR_TO=2023-06-02 && pip install -e .");
    expect((await detectRecipe(reader({ "setup.py": "" }), { asOf: at("2019-06-01") })).install).toContain("PRIOR_TO=2022-10-01");
    expect((await detectRecipe(reader({ "pyproject.toml": "[project]", "uv.lock": "" }), { asOf: at("2025-01-01") })).install).not.toContain("PRIOR_TO");
  });
  test("reads table keys past nested lists and strings with brackets", () => {
    expect(tomlKeys('[a]\nx = ["p[q]", # [note\n "r"]\n"y-z" = 1\n[b]\nw = 1', "a")).toEqual(["x", "y-z"]);
  });
});

test("the image follows the version the repository asks for", () => {
  expect(imageForRecipe({ framework: "pytest", runtime: "3.10" }, "python:3.12-slim")).toBe("python:3.10-slim");
  expect(imageForRecipe({ framework: "vitest" }, "node:22-slim")).toBe("node:22-slim");
});

describe("extras declared in setup.cfg or setup.py", () => {
  test("setup.cfg", () => {
    expect(setupExtras("[options]\nzip_safe = no\n\n[options.extras_require]\ntest =\n    pytest\n    responses>=1\ndev =\n    flake8\n\n[tool:pytest]\naddopts = -q\n", "")).toEqual(["test", "dev"]);
    expect(setupExtras("[options.extras_require]\ntests = pytest\n", "")).toEqual(["tests"]);
  });
  test("setup.py, reading only the outer keys", () => {
    expect(setupExtras("", "setup(\n  extras_require={\n    'test': ['pytest', 'x; python_version<\"3\"'],  # 'no': 1\n    \"docs\": [\"sphinx\"],\n  },\n  entry_points={'a': 1},\n)")).toEqual(["test", "docs"]);
    expect(setupExtras("", "setup(extras_require=EXTRAS)")).toEqual([]);
  });
});

describe("which test script counts", () => {
  const recipe = (scripts: Record<string, string>, extra = {}, files: Record<string, string> = {}) => detectRecipe(async (f) => (f === "package.json" ? JSON.stringify({ scripts, devDependencies: { vitest: "3" }, ...extra }) : (files[f] ?? null)));
  test("the main one, not a build or performance variant", async () => {
    expect((await recipe({ "test:build": "vitest run --config vitest.build.ts", test: "vitest run && yarn test:build" })).testArgs).toBeUndefined();
    expect((await recipe({ "test:watch": "vitest", "test:compile": "vitest --config c.ts", "test:unit": "vitest --config unit.ts", test: "npm run test:unit" })).testArgs).toBe("--config unit.ts");
  });
  test("an unknown package manager is settled by the lockfile", async () => {
    expect((await recipe({}, { packageManager: "nub@0.8.3" }, { "pnpm-lock.yaml": "" })).install).toMatch(/COREPACK_ENABLE_PROJECT_SPEC=0 pnpm_config_pm_on_fail=ignore .*pnpm install --frozen-lockfile$/);
  });
});

describe("a package inside a monorepo", () => {
  const files = { "package.json": JSON.stringify({ packageManager: "pnpm@11.2.0", engines: { node: ">=24" } }), "pnpm-lock.yaml": "", "pkgs/core/package.json": pkg({}) };
  test("is installed from the folder that holds the lockfile, on its Node version", async () => {
    const r = await detectRecipe(reader(files), { within: "pkgs/core" });
    expect(r).toMatchObject({ framework: "vitest", runtime: "24", install: expect.stringMatching(/^\(cd \.\.\/\.\. && .*pnpm install --frozen-lockfile\)$/), installPlain: expect.stringMatching(/--ignore-scripts\)$/) });
  });
  test("unless it has a lockfile of its own, or none does", async () => {
    expect((await detectRecipe(reader({ ...files, "pkgs/core/package-lock.json": "" }), { within: "pkgs/core" })).install).toBe("npm ci");
    expect((await detectRecipe(reader({ "pkgs/core/package.json": pkg({}) }), { within: "pkgs/core" })).install).toBe("npm install");
  });
});
