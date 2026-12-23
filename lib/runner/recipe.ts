import { FRAMEWORK_IDS, type Framework } from "./frameworks";

/**
 * How to install and test a repository, worked out from its own files: test framework, package
 * manager, runtime version and test-only dependencies. Reads files only; runs nothing.
 */
export type Recipe = {
  framework: Framework;
  /** Install command, run with the network on. */
  install: string;
  /** The same install without the packages' and project's own setup scripts, tried when the first one fails. */
  installPlain?: string;
  language: string;
  testDir?: string;
  /** Major (Node) or major.minor (Python) version the repository asks for, when the default would not do. */
  runtime?: string;
  /** Extra arguments its own test script passes, such as a config file. */
  testArgs?: string;
  /** Its test script runs Jest with Node's support for ES modules, without which such tests don't load. */
  esm?: true;
  /** Set when the repository uses a test runner Aftershock can't read yet. */
  unsupported?: string;
  /** The install command was given by the user, so it isn't worked out again for older commits. */
  custom?: true;
};
type Read = (path: string) => Promise<string | null>;

const inside = (read: Read, within: string): Read => (within ? (f) => read(`${within}/${f}`) : read);
const has = async (read: Read, f: string) => (await read(f)) !== null;
async function firstOf(read: Read, files: string[]): Promise<string | null> {
  for (const f of files) if (await has(read, f)) return f;
  return null;
}

// ---- Node ----

type NodeTool = { name: string; version?: string };
type PackageJson = { packageManager?: string; engines?: { node?: string; pnpm?: string; yarn?: string }; devEngines?: { runtime?: NodeTool | NodeTool[] }; scripts?: Record<string, string>; dependencies?: object; devDependencies?: object };

/** Corepack supplies pnpm and yarn at the version the repository pins, without needing root. Node 25 and later come without it. */
const corepack = (cmd: string) => `export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PATH="$HOME/.aftershock-bin:$HOME/.aftershock-npm/bin:$PATH" && mkdir -p "$HOME/.aftershock-bin" && (command -v corepack >/dev/null || (cd "$HOME" && npm install -g --prefix "$HOME/.aftershock-npm" corepack)) && corepack enable --install-directory "$HOME/.aftershock-bin" && ${cmd}`;

/** Without `packageManager`, corepack takes the newest version, which a project that names one in `engines` refuses. */
const wanted = (pkg: PackageJson, pm: "pnpm" | "yarn") => {
  const range = pkg.packageManager ? undefined : pkg.engines?.[pm]?.trim();
  return range && /^[~^]?\d+(\.(\d+|x|\*)){0,2}$/.test(range) ? `corepack prepare '${pm}@${range}' --activate && ` : "";
};

export async function nodeInstall(read: Read, pkg: PackageJson): Promise<string> {
  // A manager we don't know (or none) is settled by the lockfile.
  const named = pkg.packageManager?.split("@")[0] ?? "";
  const pm = ["pnpm", "yarn", "bun", "npm"].includes(named) ? named : undefined;
  // Corepack and pnpm both refuse a project that names a manager they don't know.
  const allow = named && !pm ? "export COREPACK_ENABLE_PROJECT_SPEC=0 pnpm_config_pm_on_fail=ignore && " : "";
  if (pm === "pnpm" || (!pm && (await has(read, "pnpm-lock.yaml")))) return allow + corepack(`${wanted(pkg, "pnpm")}pnpm install --frozen-lockfile`);
  if (pm === "yarn" || (!pm && (await has(read, "yarn.lock")))) {
    const berry = /^yarn@[2-9]/.test(pkg.packageManager ?? "") || (await has(read, ".yarnrc.yml"));
    return allow + corepack(`${wanted(pkg, "yarn")}yarn install ${berry ? "--immutable" : "--frozen-lockfile"}`);
  }
  if (pm === "bun" || (await firstOf(read, ["bun.lock", "bun.lockb"]))) return "npx --yes bun install --frozen-lockfile";
  return (await firstOf(read, ["package-lock.json", "npm-shrinkwrap.json"])) ? "npm ci" : "npm install";
}

/** Setup scripts can need git, a browser download or a terminal, which tests often don't. */
export function withoutScripts(install: string): string | undefined {
  const flag = install.endsWith("yarn install --immutable") ? "--mode=skip-build" : /(npm ci|npm install|--frozen-lockfile)$/.test(install) ? "--ignore-scripts" : undefined;
  return flag && `${install} ${flag}`;
}

const NODE_DEFAULT = 22;
export async function nodeRuntime(read: Read, pkg: PackageJson): Promise<string | undefined> {
  const pinned = ((await read(".nvmrc")) ?? (await read(".node-version")) ?? "").trim().match(/^v?(\d+)/)?.[1];
  if (pinned) return Number(pinned) >= 18 && Number(pinned) !== NODE_DEFAULT ? pinned : undefined;
  // What contributors are told to use comes before what users may use.
  const dev = [pkg.devEngines?.runtime ?? []].flat().find((r) => r.name === "node")?.version;
  const range = dev ?? pkg.engines?.node;
  if (!range) return undefined;
  // Any alternative that allows the default is enough; otherwise take the newest lower bound it names.
  const majors = range.split("||").map((alt) => {
    const low = Number(alt.match(/(?:>=|\^|~)?\s*v?(\d+)/)?.[1] ?? 0);
    const open = />=/.test(alt) && !/</.test(alt);
    return { low, fits: open ? low <= NODE_DEFAULT : low === NODE_DEFAULT || (/</.test(alt) && low <= NODE_DEFAULT && Number(alt.match(/<\s*v?(\d+)/)?.[1] ?? 0) > NODE_DEFAULT) };
  });
  if (majors.some((m) => m.fits || m.low === 0)) return undefined;
  return String(Math.max(...majors.map((m) => m.low)));
}

/** Least to most telling; any other test script comes before these. */
const MAIN_SCRIPTS = ["unit", "test:src", "test:unit", "test"];
const OTHER_RUNNERS: [string, string][] = [["mocha", "Mocha"], ["ava", "AVA"], ["tap", "tap"], ["jasmine", "Jasmine"], ["uvu", "uvu"]];

const LOCKFILES = ["pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package-lock.json", "npm-shrinkwrap.json"];
function parsePackage(raw: string | null): PackageJson {
  try {
    return JSON.parse(raw ?? "{}") as PackageJson;
  } catch {
    return {}; // unreadable package.json: the defaults apply
  }
}

/** A package in a monorepo is installed from the folder above it that holds the lockfile. */
async function workspaceRoot(root: Read, within: string): Promise<{ read: Read; pkg: PackageJson; up: string } | null> {
  const parts = within.split("/").filter((p) => p && p !== ".");
  if (await firstOf(inside(root, within), LOCKFILES)) return null;
  for (let up = 1; up <= parts.length; up++) {
    const read = inside(root, parts.slice(0, -up).join("/"));
    if (await firstOf(read, LOCKFILES)) return { read, pkg: parsePackage(await read("package.json")), up: Array(up).fill("..").join("/") };
  }
  return null;
}

async function nodeRecipe(root: Read, within: string, raw: string): Promise<Recipe> {
  const read = inside(root, within);
  const pkg = parsePackage(raw);
  const above = pkg.packageManager ? null : await workspaceRoot(root, within);
  const deps: Record<string, unknown> = { ...pkg.dependencies, ...pkg.devDependencies };
  const scripts = Object.entries(pkg.scripts ?? {}).filter(([k]) => /^(test|unit)/.test(k)).sort(([a], [b]) => MAIN_SCRIPTS.indexOf(b) - MAIN_SCRIPTS.indexOf(a)).map(([, v]) => v);
  const runs = (tool: string) => scripts.some((s) => new RegExp(`\\b${tool}\\b`).test(s));
  const install = await nodeInstall(above?.read ?? read, above?.pkg ?? pkg);
  const from = (cmd: string | undefined) => (above && cmd ? `(cd ${above.up} && ${cmd})` : cmd);
  const base = { install: from(install)!, installPlain: from(withoutScripts(install)), language: "TypeScript", runtime: (above && (await nodeRuntime(above.read, above.pkg))) || (await nodeRuntime(read, pkg)) };
  if (deps["@playwright/test"] && !deps.vitest && !deps.jest) {
    // Playwright only finds tests inside its configured testDir, so drafts go there.
    const cfg = (await read("playwright.config.ts")) ?? (await read("playwright.config.js")) ?? "";
    const dir = cfg.match(/testDir\s*:\s*["'`]\.?\/?([^"'`]*?)\/?["'`]/)?.[1];
    return { framework: "playwright", ...base, testDir: dir ? `${dir}/aftershock` : "e2e/aftershock" };
  }
  const framework: Framework = deps.vitest && !(runs("jest") && !runs("vitest")) ? "vitest" : "jest";
  // The main test script decides; others (test:perf, test:build) often test something else. In `a && b`, the part that runs the framework counts.
  const main = scripts.find((s) => s.includes(framework)) ?? "";
  const part = main.split(/&&|;/).find((s) => s.includes(framework));
  const esm = framework === "jest" && main.includes("--experimental-vm-modules");
  const config = part?.match(/(?:--config|-c)[= ]([\w./-]+)/)?.[1];
  const other = !deps.vitest && !deps.jest && !runs("jest") ? (OTHER_RUNNERS.find(([d]) => deps[d])?.[1] ?? "a tool Aftershock doesn't recognise") : undefined;
  return { framework, ...base, ...(config ? { testArgs: `--config ${config}` } : {}), ...(esm ? { esm: true as const } : {}), ...(other ? { unsupported: other } : {}) };
}

// ---- Python ----

const TEST_GROUP = /^(tests?|testing|dev|develop|development|unittest|pytest)$/i;
const TEST_REQUIREMENTS = [
  "requirements-dev.txt", "requirements-test.txt", "requirements-tests.txt", "requirements_dev.txt", "requirements_test.txt",
  "dev-requirements.txt", "test-requirements.txt", "requirements/dev.txt", "requirements/test.txt", "requirements/tests.txt", "requirements/testing.txt",
];

/** Keys directly under a TOML table. Enough for dependency groups; values are never interpreted. */
export function tomlKeys(toml: string, table: string): string[] {
  const lines = toml.split("\n");
  const start = lines.findIndex((l) => l.trim() === `[${table}]`);
  if (start < 0) return [];
  const keys: string[] = [];
  let depth = 0;
  for (const line of lines.slice(start + 1)) {
    if (depth === 0 && /^\s*\[/.test(line)) break;
    const key = depth === 0 ? line.match(/^\s*["']?([\w.-]+)["']?\s*=/)?.[1] : undefined;
    if (key) keys.push(key);
    const code = line.replace(/"[^"]*"|'[^']*'/g, "").replace(/#.*$/, "");
    depth += (code.match(/\[/g)?.length ?? 0) - (code.match(/\]/g)?.length ?? 0);
  }
  return keys;
}

/** Names of the extras in setup.cfg's `[options.extras_require]` or a literal `extras_require={…}` in setup.py. */
export function setupExtras(cfg: string, py: string): string[] {
  const section = cfg.match(/^\[options\.extras_require\]\s*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1] ?? "";
  const fromCfg = [...section.matchAll(/^([\w.-]+)\s*=/gm)].map((m) => m[1]);
  const at = py.search(/extras_require\s*=\s*\{/);
  if (at < 0) return fromCfg;
  const keys: string[] = [];
  let depth = 0;
  // Keys are the strings followed by a colon directly inside the outer braces.
  for (const m of py.slice(py.indexOf("{", at)).matchAll(/#.*|(["'])((?:(?!\1).)*)\1(\s*:)?|[[\]{}()]/g)) {
    if (/^[[{(]$/.test(m[0])) depth++;
    else if (/^[\]})]$/.test(m[0])) {
      if (--depth === 0) break;
    } else if (m[3] && depth === 1) keys.push(m[2]);
  }
  return [...fromCfg, ...keys];
}

const PYTHON_DEFAULT = 12;
/** When each Python 3 minor version came out. */
const PYTHON_RELEASED: [number, string][] = [[12, "2023-10-02"], [11, "2022-10-24"], [10, "2021-10-04"], [9, "2020-10-05"], [8, "2019-10-14"], [7, "2018-06-27"]];
/** The Python a project most likely used on a date: the newest that had been out for half a year. */
export function pythonThen(date: Date): number {
  return PYTHON_RELEASED.find(([, out]) => date.getTime() - Date.parse(out) > 182 * 86_400_000)?.[0] ?? 6;
}

export function pythonRuntime(constraint: string | undefined, pin: string | null, asOf?: Date): string | undefined {
  const pinned = pin?.trim().match(/^3\.(\d+)/)?.[1];
  const DEFAULT = asOf ? pythonThen(asOf) : PYTHON_DEFAULT;
  let minor = pinned ? Number(pinned) : DEFAULT;
  if (!pinned && constraint) {
    const low = Number(constraint.match(/>=?\s*3\.(\d+)/)?.[1] ?? 0);
    const high = constraint.match(/<(=?)\s*3\.(\d+)/);
    const top = high ? Number(high[2]) - (high[1] ? 0 : 1) : Infinity;
    minor = Math.max(Math.min(DEFAULT, top), low);
  }
  return minor === PYTHON_DEFAULT || minor < (asOf ? 6 : 8) ? undefined : `3.${minor}`;
}

/** Version tools read the version from git, which a run never has. Only this project's own version is supplied. */
const pretendVersion = (name: string) => `export SETUPTOOLS_SCM_PRETEND_VERSION_FOR_${name.replace(/[-_.]+/g, "_").toUpperCase()}=99.0.0 PDM_BUILD_SCM_VERSION=99.0.0`;

/** Today's pip can only install a project in place with a setuptools from after this date. */
const EDITABLE_SINCE = Date.parse("2022-10-01");

async function pythonRecipe(read: Read, asOf?: Date): Promise<Recipe | null> {
  const toml = await read("pyproject.toml");
  const base = { framework: "pytest" as const, language: "Python" };
  const constraint = toml?.match(/^\s*requires-python\s*=\s*["']([^"']+)["']/m)?.[1] ?? toml?.match(/^\s*python\s*=\s*["']([^"']+)["']/m)?.[1]?.replace(/^\^/, ">=");
  const runtime = pythonRuntime(constraint, await read(".python-version"), asOf);
  const packaged = Boolean(toml && /^\s*\[(project|build-system|tool\.poetry)\]/m.test(toml)) || (await firstOf(read, ["setup.py", "setup.cfg"])) !== null;
  if (!packaged && !(await firstOf(read, ["requirements.txt", ...TEST_REQUIREMENTS]))) return null;

  const steps: string[] = [];
  const scm = /setuptools[-_]scm|hatch-vcs|versioningit|pdm.*scm|vcs-versioning/.test(`${toml ?? ""}${(await read("setup.py")) ?? ""}${(await read("setup.cfg")) ?? ""}`);
  const name = toml?.match(/^\s*name\s*=\s*["']([^"']+)["']/m)?.[1];
  if (scm && name) steps.push(pretendVersion(name));

  if (toml && (await has(read, "uv.lock"))) {
    // --inexact keeps pip, which the test setup may still need.
    steps.push("pip install -q uv", "uv sync --quiet --inexact --all-extras --all-groups --frozen || uv sync --quiet --inexact --all-groups --frozen || uv sync --quiet --inexact --frozen");
    return { ...base, runtime, install: `${steps.slice(0, -1).join(" && ")} && (${steps.at(-1)})` };
  }
  if (toml && (await has(read, "poetry.lock"))) {
    // Poetry lives in its own environment so its dependencies never mix with the project's.
    steps.push("python -m venv .aftershock-tools && .aftershock-tools/bin/pip install -q poetry", "(.aftershock-tools/bin/poetry install -q --no-interaction --all-extras --all-groups || .aftershock-tools/bin/poetry install -q --no-interaction)");
    return { ...base, runtime, install: steps.join(" && ") };
  }
  // Without a lockfile, today's newest packages may no longer suit old code. pip can leave out what was published later.
  if (asOf) steps.push(`pip install -q -U pip && export PIP_UPLOADED_PRIOR_TO=${new Date(Math.max(asOf.getTime() + 86_400_000, EDITABLE_SINCE)).toISOString().slice(0, 10)}`);
  const declared = [...(toml ? tomlKeys(toml, "project.optional-dependencies") : []), ...setupExtras((await read("setup.cfg")) ?? "", (await read("setup.py")) ?? "")];
  const extras = [...new Set(declared)].filter((k) => TEST_GROUP.test(k));
  const groups = toml ? tomlKeys(toml, "dependency-groups").filter((k) => TEST_GROUP.test(k)) : [];
  if (await has(read, "requirements.txt")) steps.push("pip install -r requirements.txt");
  if (packaged) steps.push(`pip install -e ${extras.length ? `'.[${extras.join(",")}]'` : "."}`);
  if (groups.length) steps.push(`pip install -q -U pip && pip install ${groups.map((g) => `--group ${g}`).join(" ")}`);
  else {
    const file = await firstOf(read, TEST_REQUIREMENTS);
    if (file) steps.push(`pip install -r ${file}`);
  }
  return { ...base, runtime, install: steps.join(" && ") };
}

// ---- Everything else ----

/** Picks the framework and install command from the repository's manifests, or those of the folder `within` it. `asOf` sets up an old commit the way it was set up then. */
export async function detectRecipe(root: Read, { within = "", asOf }: { within?: string; asOf?: Date } = {}): Promise<Recipe> {
  const read = inside(root, within);
  const pkg = await read("package.json");
  const python = async () => pythonRecipe(read, asOf);
  if (pkg) {
    const node = await nodeRecipe(root, within, pkg);
    // Python projects often carry a package.json for docs or assets: follow the one with a real test setup.
    if (!/\b(vitest|jest|@playwright\/test)\b/.test(pkg) && (await has(read, "pyproject.toml"))) return (await python()) ?? node;
    return node;
  }
  if (await firstOf(read, ["pom.xml", "build.gradle", "build.gradle.kts"])) return { framework: "junit", install: "true", language: "Java" };
  if (await has(read, "Gemfile")) return { framework: "rspec", install: "bundle install", language: "Ruby" };
  if (await has(read, "go.mod")) return { framework: "go", install: "go mod download", language: "Go" };
  return (await python()) ?? { framework: "pytest", install: "true", language: "Python" };
}

/** Docker image for a recipe: the framework's default, at the version the repository asks for. */
export function imageForRecipe(r: Pick<Recipe, "framework" | "runtime">, fallback: string): string {
  if (!r.runtime || !(FRAMEWORK_IDS as readonly string[]).includes(r.framework)) return fallback;
  return fallback.replace(/^(python|node):[\d.]+/, `$1:${r.runtime}`);
}
