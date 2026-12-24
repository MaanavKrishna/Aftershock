#!/usr/bin/env node

// cli/aftershock.ts
import { execFileSync, spawnSync } from "node:child_process";
import fs4 from "node:fs";
import path5 from "node:path";

// package.json
var package_default = {
  name: "aftershock",
  version: "0.3.0",
  description: "Every incident becomes a regression test that git history proves, then guards every pull request.",
  license: "Apache-2.0",
  homepage: "https://aftershock-mk.vercel.app",
  repository: {
    type: "git",
    url: "https://github.com/MaanavKrishna/Aftershock.git"
  },
  bugs: {
    url: "https://github.com/MaanavKrishna/Aftershock/issues"
  },
  private: true,
  engines: {
    node: "22.x"
  },
  scripts: {
    dev: "next dev --hostname 127.0.0.1",
    prebuild: "npm run build:cli && node scripts/download.mjs",
    build: "next build",
    start: "next start --hostname 127.0.0.1",
    typecheck: "tsc --noEmit",
    test: "vitest run",
    "test:fast": 'vitest run --exclude "tests/docker/**"',
    "test:docker": "vitest run tests/docker",
    "test:e2e": "playwright test",
    "db:generate": "drizzle-kit generate",
    "db:migrate": "node --experimental-strip-types scripts/migrate.mts",
    "build:cli": "esbuild cli/aftershock.ts --bundle --platform=node --format=esm --target=node20 --outfile=dist/aftershock.mjs --alias:@=. --banner:js='#!/usr/bin/env node'",
    "vercel-build": "node scripts/vercel-build.mjs",
    verify: "npm run typecheck && npm test && npm run build && npm run build:cli && npm audit --omit=dev --audit-level=high",
    "build:plugin": "esbuild cli/mcpServer.ts --bundle --platform=node --format=esm --target=node20 --outfile=plugins/aftershock/server/aftershock-mcp.mjs --alias:@=. --log-level=warning",
    "build:action": "esbuild cli/aftershock.ts --bundle --platform=node --format=esm --target=node20 --outfile=action/dist/aftershock.mjs --external:./drill --external:./close --external:./mcp --alias:@=. --banner:js='#!/usr/bin/env node' --log-level=warning"
  },
  dependencies: {
    "@anthropic-ai/sdk": "^1.24.0",
    "@electric-sql/pglite": "^0.6.3",
    "@neondatabase/serverless": "^1.2.2",
    "@octokit/app": "^16.1.5",
    "@octokit/rest": "^22.0.1",
    "@octokit/webhooks-methods": "^6.0.0",
    "@vercel/blob": "^2.9.0",
    "@vercel/sandbox": "^4.0.0",
    diff: "^9.0.0",
    "drizzle-orm": "^0.45.4",
    geist: "^1.10.0",
    jose: "^6.3.1",
    marked: "18.4.2",
    motion: "14.14.0",
    next: "^16.5.3",
    openai: "^7.80.0",
    react: "^19.3.1",
    "react-dom": "^19.3.1",
    "server-only": "^0.0.1",
    workflow: "^5.13.1",
    zod: "^4.6.7"
  },
  devDependencies: {
    "@axe-core/playwright": "4.14.1",
    "@playwright/test": "^1.65.1",
    "@tailwindcss/postcss": "^4.3.5",
    "@types/node": "^22.20.7",
    "@types/react": "^19.3.3",
    "@types/react-dom": "^19.0.0",
    "drizzle-kit": "^0.31.11",
    tailwindcss: "^4.0.0",
    typescript: "^6.0.3",
    vitest: "^5.1.2"
  },
  bin: {
    aftershock: "./dist/aftershock.mjs"
  },
  overrides: {
    devalue: "^5.9.4",
    "source-map-js": "^1.2.2",
    "@workflow/core": {
      nanoid: "^5.1.16"
    },
    "@esbuild-kit/core-utils": {
      esbuild: "^0.25.12"
    },
    zod: "$zod",
    "minimatch@^10": "^11.0.22",
    "undici@^6": "^6.29.1",
    "undici@^7": "^7.30.1"
  },
  type: "module"
};

// lib/version.ts
var VERSION = package_default.version;

// lib/domain/verdict.ts
function prVerdict(runs) {
  if (runs.length === 0) return "skipped";
  if (runs.some((r) => r.outcome === "error")) return "inconclusive";
  if (runs.every((r) => r.outcome === "failed")) return "recur";
  if (runs.every((r) => r.outcome === "passed")) return "safe";
  return "inconclusive";
}
function aggregatePr(verdicts) {
  if (verdicts.includes("recur")) return "recur";
  if (verdicts.includes("inconclusive")) return "inconclusive";
  if (verdicts.includes("safe")) return "safe";
  return "skipped";
}

// lib/runner/frameworks.ts
var q = (s) => `'${s.replace(/'/g, `'\\''`)}'`;
var FRAMEWORK_IDS = ["pytest", "vitest", "jest", "go", "junit", "rspec", "playwright"];
var under = (path6, testDir) => {
  const dir = testDir.replace(/\/$/, "");
  return path6.startsWith(dir + "/") ? null : `The draft must live under ${dir}/`;
};
var pythonVenv = "(command -v uv >/dev/null 2>&1 && uv venv --seed -q .venv || python -m venv .venv)";
var pytest = {
  id: "pytest",
  label: "pytest",
  language: "Python",
  dockerImage: "python:3.12-slim",
  fullImage: "python:3.12",
  sandboxImage: "vercel/sandbox/python:3.14",
  setup: (install) => `${pythonVenv} && . .venv/bin/activate && ${install} && (python -c 'import pytest' 2>/dev/null || pip install -q pytest)`,
  command: (t, j) => `. .venv/bin/activate && python -m pytest -q -p no:cacheprovider ${q(t)} --junitxml=${q(j)}`,
  inPlaceCommand: (t, j) => `python -m pytest -q -p no:cacheprovider ${q(t)} --junitxml=${q(j)}`,
  suite: (j, { files = [], args = "" }) => {
    const run = (extra) => `python -m pytest -q --rootdir=. -p no:cacheprovider -o junit_family=xunit1 --junitxml=${q(j)} --continue-on-collection-errors ${extra} ${args} --maxfail=0 ${files.map(q).join(" ")}`;
    return `. .venv/bin/activate && (${run("")}; s=$?; case $s in 4) ${run("-o addopts=")};; 5) ${run("-o 'python_files=test_*.py *_test.py *_tests.py'")};; *) exit $s;; esac)`;
  },
  isTestFile: (p) => /(^|\/)(test_[^/]+|[^/]+_tests?)\.py$/.test(p),
  isSetupFile: (p) => /(^|\/)conftest\.py$/.test(p),
  definesTest: (code) => /^\s*(async\s+)?def test_\w+\s*\(/m.test(code),
  testName: (code) => code.match(/def (test_\w+)/)?.[1],
  checkDraftPath: (p, dir) => under(p, dir) ?? (/^(test_\w+|\w+_test)\.py$/.test(p.split("/").pop()) ? null : "pytest drafts must be test_*.py files"),
  draftHint: (dir) => `${dir}/test_<name>.py`,
  defaultTestDir: "tests/aftershock",
  lockfiles: ["requirements.txt", "requirements-dev.txt", "pyproject.toml", "poetry.lock", "uv.lock", "Pipfile.lock", "setup.py", "setup.cfg"]
};
var BIN = `export PATH="${["", "/..", "/../..", "/../../.."].map((up) => `$PWD${up}/node_modules/.bin`).join(":")}:$PATH"`;
var vitest = (args, j) => {
  const [log, status] = [q(`${j}.log`), q(`${j}.status`)];
  return `${BIN} && mkdir -p "$(dirname ${q(j)})" && { { vitest ${args} --reporter=junit --outputFile=${q(j)} 2>&1; echo $? > ${status}; } | tee ${log}; [ -s ${q(j)} ] || cp "$(sed -n 's/^.*JUNIT report written to //p' ${log} | tail -n 1)" ${q(j)} 2>/dev/null; exit "$(cat ${status})"; }`;
};
var js = (id) => ({
  id,
  label: id,
  language: "TypeScript",
  dockerImage: "node:22-slim",
  fullImage: "node:22",
  sandboxImage: "vercel/sandbox/node:22",
  setup: (install) => id === "jest" ? `${install} && npm install --no-save --no-audit --no-fund jest-junit` : install,
  command: (t, j) => id === "vitest" ? vitest(`run ${q(t)}`, j) : `${BIN} && JEST_JUNIT_OUTPUT_FILE=${q(j)} jest --runTestsByPath ${q(t)} --ci --reporters=default --reporters=jest-junit`,
  inPlaceCommand: (t, j) => id === "vitest" ? vitest(`run ${q(t)}`, j) : `${BIN} && JEST_JUNIT_OUTPUT_FILE=${q(j)} jest --runTestsByPath ${q(t)} --ci --reporters=default --reporters=jest-junit`,
  findsRelated: true,
  // Jest's --reporters takes every word after it, so files come first. They are given as paths, because Jest reads a bare name as a pattern.
  suite: (j, { files = [], related = [], args = "" }) => {
    const paths = (related.length ? related : files).map(q).join(" ");
    return id === "vitest" ? vitest(`${related.length ? "related --run" : "run"} --coverage.enabled=false --bail=0 ${args} ${paths}`, j) : `${BIN} && JEST_JUNIT_OUTPUT_FILE=${q(j)} JEST_JUNIT_ADD_FILE_ATTRIBUTE=true JEST_JUNIT_REPORT_TEST_SUITE_ERRORS=true jest ${paths && (related.length ? "--findRelatedTests " : "--runTestsByPath ")}${paths} --ci --bail=0 --coverage=false ${args} --reporters=default --reporters=jest-junit`;
  },
  isTestFile: (p) => /(^|[./])(test|spec)(-d)?\.[cm]?[jt]sx?$/.test(p) || /(^|\/)__tests__\/.+\.[cm]?[jt]sx?$/.test(p),
  isSetupFile: (p) => /(vitest|jest)\.config\.[cm]?[jt]s$/.test(p) || /(^|\/)setup(Tests)?\.[jt]s$/.test(p),
  definesTest: (code) => /\b(test|it)(\.\w+(\((?:[^()]|\([^()]*\))*\)|`[^`]*`)?)*\s*\(/.test(code),
  testName: (code) => code.match(/\b(?:test|it)\(\s*["'`]([^"'`]+)/)?.[1],
  checkDraftPath: (p, dir) => under(p, dir) ?? (/\.(test|spec)\.[cm]?[jt]sx?$/.test(p) ? null : `${id} drafts must be *.test.ts or *.test.js files`),
  draftHint: (dir) => `${dir}/<name>.test.ts`,
  defaultTestDir: "tests/aftershock",
  lockfiles: ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", ".npmrc"]
});
var GO_ENV = 'export GOPATH="$PWD/.aftershock-go" GOMODCACHE="$PWD/.aftershock-go/mod" GOCACHE="$PWD/.aftershock-go/cache" GOBIN="$PWD/.aftershock-go/bin" GOTOOLCHAIN=local GOFLAGS=-modcacherw';
var goPkg = (testPath) => `./${testPath.includes("/") ? testPath.slice(0, testPath.lastIndexOf("/")) : "."}`;
var goTest = (t, j) => `mkdir -p .aftershock-out && if go test -count=1 -run '^$' ${q(goPkg(t))} > .aftershock-out/build.log 2>&1; then ${goSum(t, j)}; else printf '<testsuite errors="1"><testcase name="build"><error message="%s"/></testcase></testsuite>' "$(grep -m1 -E '^[^#].*\\.go:[0-9]+' .aftershock-out/build.log | sed 's/&/\\&amp;/g; s/</\\&lt;/g; s/"/\\&quot;/g' | cut -c1-400)" > ${q(j)}; cat .aftershock-out/build.log; exit 1; fi`;
var goSum = (t, j) => `"$GOBIN/gotestsum" --junitfile ${q(j)} --format standard-quiet -- -count=1 -run '^TestAftershock' ${q(goPkg(t))}`;
var go = {
  id: "go",
  label: "go test",
  language: "Go",
  dockerImage: "golang:1.26",
  sandboxImage: "vercel/sandbox/universal",
  flag: "langGo",
  defaultTestDir: "",
  setup: (install) => `${GO_ENV} && (command -v go >/dev/null 2>&1 || (sudo apt-get update -qq >/dev/null && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq golang-go >/dev/null)) && ${install} && go install gotest.tools/gotestsum@v1.13.0 && go test -count=1 -run '^$' ./... >/dev/null`,
  command: (t, j) => `${GO_ENV} GOFLAGS="-mod=mod -modcacherw" GOPROXY=off && ${goTest(t, j)}`,
  inPlaceCommand: (t, j) => `export GOBIN="$(go env GOPATH)/bin" && ([ -x "$GOBIN/gotestsum" ] || go install gotest.tools/gotestsum@v1.13.0) && ${goTest(t, j)}`,
  isTestFile: (p) => /_test\.go$/.test(p),
  isSetupFile: (p) => /(^|\/)go\.mod$/.test(p),
  definesTest: (code) => /func\s+TestAftershock\w*\s*\(\s*\w+\s+\*testing\.T\s*\)/.test(code),
  testName: (code) => code.match(/func\s+(TestAftershock\w*)/)?.[1],
  checkDraftPath: (p) => /(^|\/)aftershock_\w+_test\.go$/.test(p) ? null : "Go drafts must be aftershock_<name>_test.go files next to the package they test",
  draftHint: () => "<the package directory of the changed file>/aftershock_<name>_test.go, in the same package, with a test function named TestAftershock<Name>(t *testing.T)",
  lockfiles: ["go.mod", "go.sum"]
};
var JAVA_INSTALL = "command -v java >/dev/null 2>&1 || (sudo apt-get update -qq >/dev/null && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq openjdk-21-jdk-headless maven >/dev/null)";
var M2 = "-B -q -Dmaven.repo.local=.aftershock-m2";
var GRADLE = "--no-daemon -q -g .aftershock-gradle";
var MAVEN_WARMUP = [
  "mkdir -p src/test/java/aftershockwarmup",
  `printf 'package aftershockwarmup;\\nclass AftershockWarmupTest { @org.junit.jupiter.api.Test void ok() {} }\\n' > src/test/java/aftershockwarmup/AftershockWarmupTest.java`,
  `(mvn ${M2} -Dtest=AftershockWarmupTest -Dsurefire.failIfNoSpecifiedTests=false test; s=$?; rm -rf src/test/java/aftershockwarmup target/surefire-reports; exit $s)`
].join(" && ");
var javaClass = (testPath) => testPath.split("/").pop().replace(/\.(java|kt)$/, "");
var junitRun = (t, j, offline) => {
  const cls = q(javaClass(t));
  const maven = `mvn ${offline ? "-o " : ""}${M2} -Dtest=${cls} -Dsurefire.failIfNoSpecifiedTests=false test`;
  const gradle = `./gradlew ${offline ? "--offline " : ""}${GRADLE} test --tests ${q(`*.${javaClass(t)}`)}`;
  const log = ".aftershock-out/build.log";
  return [
    "rm -rf target/surefire-reports build/test-results/test",
    `(if [ -f pom.xml ]; then ${maven}; else chmod +x gradlew && ${gradle}; fi) > ${log} 2>&1`,
    `if [ -n "$(ls target/surefire-reports/TEST-*.xml build/test-results/test/TEST-*.xml 2>/dev/null)" ]; then cat target/surefire-reports/TEST-*.xml build/test-results/test/TEST-*.xml 2>/dev/null > ${q(j)}; else printf '<testsuite errors="1"><testcase name="build"><error message="%s"/></testcase></testsuite>' "$( (grep -m1 -E 'cannot find symbol|does not exist|Unresolved reference' ${log} || grep -m1 -E 'error:|ERROR' ${log}) | sed 's/[<>&"]/ /g' | cut -c1-300)" > ${q(j)}; fi`,
    `tail -n 60 ${log}`
  ].join("; ");
};
var junit = {
  id: "junit",
  label: "JUnit (Maven or Gradle)",
  language: "Java",
  dockerImage: "maven:3.9-eclipse-temurin-21",
  sandboxImage: "vercel/sandbox/universal",
  flag: "langJunit",
  defaultTestDir: "src/test/java/aftershock",
  setup: (install) => `${JAVA_INSTALL} && ${install} && mkdir -p .aftershock-out && (if [ -f pom.xml ]; then ${MAVEN_WARMUP}; else chmod +x gradlew && ./gradlew ${GRADLE} testClasses; fi)`,
  command: (t, j) => junitRun(t, j, true),
  inPlaceCommand: (t, j) => junitRun(t, j, false),
  isTestFile: (p) => /src\/test\/(java|kotlin)\/.+Test\.(java|kt)$/.test(p),
  isSetupFile: (p) => /(^|\/)(pom\.xml|build\.gradle(\.kts)?)$/.test(p),
  definesTest: (code) => /@Test\b/.test(code),
  testName: (code) => code.match(/class\s+(\w+)/)?.[1],
  checkDraftPath: (p) => /(^|\/)src\/test\/(java|kotlin)\/(.+\/)?Aftershock\w*Test\.(java|kt)$/.test(p) ? null : "Java and Kotlin drafts must be src/test/java/<package>/Aftershock<Name>Test.java (or .kt under src/test/kotlin)",
  draftHint: () => "src/test/java/<the package of the changed class, as folders>/Aftershock<Name>Test.java (Kotlin: src/test/kotlin/\u2026/Aftershock<Name>Test.kt), in the same package, using JUnit 5 @Test",
  lockfiles: ["pom.xml", "build.gradle", "build.gradle.kts", "settings.gradle", "settings.gradle.kts", "gradle/libs.versions.toml", "gradle/wrapper/gradle-wrapper.properties"]
};
var RSPEC_TO_JUNIT = `require "json"
require "cgi"
x = ->(s) { CGI.escapeHTML(s.to_s)[0, 500] }
d = (JSON.parse(File.read(ARGV[0])) rescue nil)
if d.nil? || d["examples"].to_a.empty?
  why = d ? d["messages"].to_a.join(" ") : (File.read(ARGV[1]) rescue "rspec did not run")
  # "NameError:" comes on its own line, before the line that says what is missing
  why = why[/(uninitialized constant[^\\n]*|cannot load such file[^\\n]*|undefined (local variable or )?method[^\\n]*)/] || why[/[A-Z]\\w*Error[^\\n]*/] || why
  puts %(<testsuite errors="1"><testcase name="load"><error message="#{x.(why)}"/></testcase></testsuite>)
else
  cases = d["examples"].map do |e|
    body = case e["status"]
           when "failed" then %(<failure message="#{x.(e.dig("exception", "message"))}"/>)
           when "pending" then "<skipped/>"
           else ""
           end
    %(<testcase name="#{x.(e["full_description"])}">#{body}</testcase>)
  end
  puts "<testsuite>#{cases.join}</testsuite>"
end
`;
var RUBY_INSTALL = "command -v ruby >/dev/null 2>&1 || (sudo apt-get update -qq >/dev/null && sudo DEBIAN_FRONTEND=noninteractive apt-get install -y -qq ruby-full >/dev/null)";
var BUNDLE_ENV = 'export BUNDLE_PATH="$PWD/.aftershock-bundle" BUNDLE_DISABLE_SHARED_GEMS=true';
var rspecRun = (t, j) => `${BUNDLE_ENV} && (bundle exec rspec ${q(t)} --format json --out .aftershock-out/rspec.json > .aftershock-out/rspec.log 2>&1; true) && ruby .aftershock-out/rspec_junit.rb .aftershock-out/rspec.json .aftershock-out/rspec.log > ${q(j)}; tail -n 40 .aftershock-out/rspec.log`;
var rspec = {
  id: "rspec",
  label: "RSpec",
  language: "Ruby",
  dockerImage: "ruby:3.3",
  sandboxImage: "vercel/sandbox/universal",
  flag: "langRspec",
  defaultTestDir: "spec/aftershock",
  supportFiles: [{ path: ".aftershock-out/rspec_junit.rb", content: RSPEC_TO_JUNIT }],
  setup: (install) => `${RUBY_INSTALL} && ${BUNDLE_ENV} && ${install}`,
  command: rspecRun,
  inPlaceCommand: rspecRun,
  isTestFile: (p) => /_spec\.rb$/.test(p),
  isSetupFile: (p) => /(^|\/)(spec_helper|rails_helper)\.rb$|(^|\/)\.rspec$/.test(p),
  definesTest: (code) => /\b(it|specify|example)\s*\(?\s*["']/.test(code),
  testName: (code) => code.match(/\bit\s*\(?\s*["']([^"']+)/)?.[1],
  checkDraftPath: (p, dir) => under(p, dir) ?? (/_spec\.rb$/.test(p) ? null : "RSpec drafts must be *_spec.rb files"),
  draftHint: (dir) => `${dir}/<name>_spec.rb`,
  lockfiles: ["Gemfile", "Gemfile.lock", ".ruby-version"]
};
var PW_ENV = 'export PLAYWRIGHT_BROWSERS_PATH="$PWD/.aftershock-pw"';
var playwrightRun = (t, j) => `${PW_ENV} && PLAYWRIGHT_JUNIT_OUTPUT_NAME=${q(j)} npx playwright test ${q(t)} --reporter=junit,line --workers=1`;
var playwright = {
  id: "playwright",
  label: "Playwright",
  language: "TypeScript",
  dockerImage: "mcr.microsoft.com/playwright:v1.55.0-noble",
  sandboxImage: "vercel/sandbox/universal",
  flag: "langPlaywright",
  defaultTestDir: "e2e/aftershock",
  // Browsers download during install, while the network is open; system libraries need sudo on the sandbox image.
  setup: (install) => `${install} && ${PW_ENV} && (npx playwright install --with-deps chromium >/dev/null 2>&1 || npx playwright install chromium)`,
  command: playwrightRun,
  inPlaceCommand: playwrightRun,
  isTestFile: (p) => /\.(spec|test)\.[cm]?[jt]sx?$/.test(p),
  isSetupFile: (p) => /playwright\.config\.[cm]?[jt]s$/.test(p) || /(^|\/)(global-setup|fixtures)\.[jt]s$/.test(p),
  definesTest: (code) => /\btest(\.(only|describe|step))?\s*\(/.test(code),
  testName: (code) => code.match(/\btest\(\s*["'`]([^"'`]+)/)?.[1],
  checkDraftPath: (p, dir) => under(p, dir) ?? (/\.spec\.[jt]s$/.test(p) ? null : "Playwright drafts must be *.spec.ts files"),
  draftHint: (dir) => `${dir}/<name>.spec.ts (import { test, expect } from "@playwright/test"; use page and baseURL)`,
  lockfiles: ["package.json", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", ".npmrc", "playwright.config.ts", "playwright.config.js"]
};
var DEFS = { pytest, vitest: js("vitest"), jest: js("jest"), go, junit, rspec, playwright };
function frameworkDef(id) {
  return DEFS[id];
}
function isFramework(x) {
  return typeof x === "string" && FRAMEWORK_IDS.includes(x);
}

// cli/args.ts
var FLAGS = {
  prove: ["--today", "--dir", "--fix", "--test", "--repo", "--framework", "--install", "--runs"],
  check: ["--head", "--repo", "--tests", "--framework", "--install", "--runs", "--in-place", "--pr", "--report"],
  verify: [],
  drill: ["--repo", "--head", "--dir", "--framework", "--install", "--limit", "--commits", "--parallel", "--minutes", "--trace", "--reviewer", "--reviews", "--yes", "--json", "--upload", "--from"],
  mcp: ["--repo", "--dir", "--framework", "--install"],
  close: ["--from", "--fix", "--repo", "--dir", "--framework", "--install", "--limit", "--runs", "--yes", "--upload"]
};
var BOOL = /* @__PURE__ */ new Set(["--today", "--in-place", "--report", "--trace", "--yes", "--upload"]);
function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || !(command in FLAGS)) throw new Error(`Unknown command: ${command ?? "(none)"}. Use drill, close, prove, check, verify or mcp.`);
  const flags = {};
  const positional = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (!a.startsWith("--")) {
      positional.push(a);
      continue;
    }
    if (!FLAGS[command].includes(a)) throw new Error(`Unknown option for ${command}: ${a}`);
    if (BOOL.has(a)) flags[a] = true;
    else {
      const v = rest[++i];
      if (v === void 0 || v.startsWith("--")) throw new Error(`${a} needs a value`);
      flags[a] = v;
    }
  }
  const str = (k) => typeof flags[k] === "string" ? flags[k] : void 0;
  const runs = Number(str("--runs") ?? 3);
  if (!Number.isInteger(runs) || runs < 1 || runs > 10) throw new Error("--runs must be between 1 and 10");
  const framework = str("--framework");
  if (framework && !isFramework(framework)) throw new Error(`--framework must be one of: ${FRAMEWORK_IDS.join(", ")}`);
  const dir = str("--dir")?.replace(/^(\.\/)+|\/+$/g, "").replace(/^\.$/, "") || void 0;
  const whole = (k, max) => {
    const v = str(k);
    if (v === void 0) return void 0;
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${k} must be a whole number from 1 to ${max}`);
    return n;
  };
  const upload = flags["--upload"] === true;
  if (command === "drill") {
    if (str("--from") && !upload) throw new Error("drill --from sends a saved report, so it needs --upload");
    return { command, repo: str("--repo") ?? ".", head: str("--head") ?? "HEAD", dir, framework, install: str("--install"), limit: whole("--limit", 200) ?? 30, commits: whole("--commits", 2e4), parallel: whole("--parallel", 16), minutes: whole("--minutes", 1440), trace: flags["--trace"] === true, reviewer: str("--reviewer"), reviews: whole("--reviews", 50) ?? 10, yes: flags["--yes"] === true, json: str("--json"), upload, from: str("--from") };
  }
  if (command === "close") {
    if (!str("--from") === !str("--fix")) throw new Error("close needs --from <report.json> (from aftershock drill --json) or --fix <commit>");
    return { command, repo: str("--repo") ?? ".", dir, framework, install: str("--install"), from: str("--from"), fix: str("--fix"), limit: whole("--limit", 200) ?? 10, runs, yes: flags["--yes"] === true, upload };
  }
  if (command === "mcp") return { command, repo: str("--repo") ?? ".", dir, framework, install: str("--install") };
  if (command === "verify") {
    const m = positional[0]?.match(/^[A-Za-z]+-(\d+)$|^(\d+)$/);
    if (!m) throw new Error("verify needs an incident like INC-12");
    return { command: "verify", incident: Number(m[1] ?? m[2]) };
  }
  if (command === "prove") {
    if (!str("--fix")) throw new Error("prove needs --fix <commit>");
    if (!str("--test")) throw new Error("prove needs --test <path to the test file>");
    return { command: "prove", today: flags["--today"] === true, dir, fix: str("--fix"), test: str("--test"), repo: str("--repo") ?? ".", framework, install: str("--install"), runs };
  }
  const pr = str("--pr") ? Number(str("--pr")) : void 0;
  if (pr !== void 0 && !Number.isInteger(pr)) throw new Error("--pr must be a number");
  return { command: "check", head: str("--head") ?? "HEAD", repo: str("--repo") ?? ".", tests: str("--tests") ?? "tests/aftershock", framework, install: str("--install"), runs, inPlace: flags["--in-place"] === true, pr, report: flags["--report"] === true };
}
function exitCodeForCheck(verdicts) {
  const v = aggregatePr(verdicts);
  return v === "recur" ? 1 : v === "inconclusive" ? 2 : 0;
}
function exitCodeForProve(status) {
  return status === "proven" ? 0 : 2;
}

// cli/help.ts
var DOCS = "https://aftershock-mk.vercel.app/docs";
var WHERE = `  --repo <path>        The repository. Default: this folder
  --dir <folder>       One folder of a monorepo
  --framework <name>   pytest, vitest or jest. Worked out when left out
  --install <command>  How to install the project. Worked out when left out`;
var COMMANDS = {
  drill: {
    what: "Bring your old bugs back one at a time, and see what notices",
    usage: "aftershock drill [options]",
    options: `${WHERE}
  --limit <n>          How many past fixes to undo. Default: 30
  --minutes <n>        Start no new one after this long
  --parallel <n>       How many at once
  --commits <n>        How far back to look. Default: 2000
  --head <commit>      The commit to test. Default: HEAD
  --trace              Also find the change that introduced each bug
  --reviewer <name>    Also show those changes to an AI reviewer: claude, or your own command
  --reviews <n>        How many changes to show it
  --json <file>        Save the report, for close --from
  --upload             Send the result to your Aftershock workspace, never your code
  --from <report>      With --upload: send a saved report
  --yes                Don't ask before sending anything to a model`
  },
  close: {
    what: "Write the missing test for each gap, and keep only proven ones",
    usage: "aftershock close --from report.json\n       aftershock close --fix <commit>",
    options: `${WHERE}
  --from <report>      Every gap of a saved drill
  --fix <commit>       One past fix
  --limit <n>          How many gaps to try. Default: 10
  --runs <n>           How often each test must fail and pass. Default: 3
  --upload             Record the result in your Aftershock workspace
  --yes                Don't ask before sending code to the model

Needs ANTHROPIC_API_KEY.`
  },
  prove: {
    what: "Prove a test you wrote",
    usage: "aftershock prove --today --fix <commit> --test <file>\n       aftershock prove --fix <commit> --test <file>",
    options: `${WHERE}
  --today              On today's code, with the fix undone. Without it: on the commit before the fix, and on the fix
  --fix <commit>       The fix
  --test <file>        The test
  --runs <n>           How often it must fail and pass. Default: 3`
  },
  check: {
    what: "Run your memory tests on a commit, as the GitHub Action does",
    usage: "aftershock check [options]",
    options: `${WHERE}
  --head <commit>      The commit to check. Default: HEAD
  --tests <folder>     Where the memory tests are
  --runs <n>           Default: 3
  --in-place           Run here instead of in Docker
  --pr <n>, --report   Report to Aftershock, with AFTERSHOCK_URL and AFTERSHOCK_TOKEN`
  },
  verify: { what: "Start time travel for an incident in the hosted app", usage: "aftershock verify <incident number>", options: "Needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN." },
  mcp: { what: "Start the server for coding agents", usage: "aftershock mcp [options]", options: WHERE }
};
function helpFor(command) {
  const c = command ? COMMANDS[command] : void 0;
  if (c) return `${c.what}.

Usage: ${c.usage}

${c.options}
`;
  return `Aftershock ${VERSION}: find the old bugs that could come back without anyone noticing, and get a proven test for each.

Usage: aftershock <command> [options]

${Object.entries(COMMANDS).map(([k, v]) => `  ${k.padEnd(8)} ${v.what}`).join("\n")}

Start with: aftershock drill
Options of a command: aftershock <command> --help
Docs: ${DOCS}
`;
}

// lib/drill/repo.ts
import { execFile } from "node:child_process";

// lib/runner/exec.ts
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
var TAIL = 16e3;
var GIT_POINTERS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_EXTERNAL_DIFF", "GIT_DIFF_OPTS"];
function cleanEnv(extra = {}) {
  const env = { ...process.env };
  for (const k of GIT_POINTERS) delete env[k];
  return { ...env, ...extra };
}
function exec(cmd, args, opts) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"], env: cleanEnv(opts.env), detached: opts.group });
    const kill = () => {
      try {
        if (opts.group && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
      }
    };
    if (opts.group) process.once("exit", kill);
    let out2 = "";
    let warnings = "";
    child.stdout.setEncoding("utf8").on("data", (s) => {
      out2 = (out2 + s).slice(-(opts.tail ?? TAIL));
    });
    child.stderr.setEncoding("utf8").on("data", (s) => {
      if (opts.stdoutOnly) warnings = (warnings + s).slice(-TAIL);
      else out2 = (out2 + s).slice(-(opts.tail ?? TAIL));
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      opts.onTimeout?.();
      kill();
    }, opts.timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      process.off("exit", kill);
      resolve({ code, out: code === 0 ? out2 : out2 + warnings, ...opts.stdoutOnly ? { stdout: out2 } : {}, timedOut, ms: Date.now() - started });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, out: String(err), timedOut, ms: Date.now() - started });
    });
    child.stdin.on("error", () => void 0);
    if (opts.input) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}
function removeTree(dir) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isSymbolicLink()) continue;
        try {
          fs.chmodSync(p, 448);
        } catch {
        }
        if (e.isDirectory()) walk(p);
      }
    };
    fs.chmodSync(dir, 448);
    walk(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// lib/drill/repo.ts
var PLAIN = ["core.quotePath=false", "color.ui=false", "log.showSignature=false", "diff.renames=true", "core.fsmonitor=false", "core.hooksPath=/dev/null", "blame.ignoreRevsFile="].flatMap((c) => ["-c", c]);
var PLAIN_DIFF = ["--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];
var MOST_COMMITS = 50;
var RepoReader = class {
  constructor(dir) {
    this.dir = dir;
  }
  dir;
  mains = {};
  async git(...a) {
    const r = await exec("git", ["-C", this.dir, ...PLAIN, ...a], { timeoutMs: 6e4, tail: 16e6, stdoutOnly: true });
    return r.code === 0 ? r.out : null;
  }
  file = (sha, path6) => this.git("show", `${sha}:${path6}`);
  /** The file exactly as stored. */
  bytes = (sha, path6) => new Promise((resolve) => execFile("git", ["-C", this.dir, "cat-file", "blob", `${sha}:${path6}`], { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, env: cleanEnv() }, (err, out2) => resolve(err ? null : out2)));
  kind = async (sha, path6) => {
    const mode = (await this.git("ls-tree", sha, "--", path6))?.split(" ")[0];
    return mode ? { "100644": "file", "100755": "executable", "120000": "link" }[mode] ?? "other" : null;
  };
  diff = async (from, to) => await this.git("diff", ...PLAIN_DIFF, "--unified=3", from, to) ?? "";
  files = async (sha) => new Set((await this.git("ls-tree", "-r", "--name-only", sha) ?? "").split("\n").filter(Boolean));
  /** Files that hold any of these texts, word for word. */
  holding = async (sha, texts) => texts.length ? (await this.git("grep", "-lzF", "--no-color", ...texts.flatMap((t) => ["-e", t]), sha, "--") ?? "").split("\0").filter(Boolean).map((f) => f.slice(sha.length + 1)) : [];
  resolve = async (ref) => (await this.git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`))?.trim() ?? null;
  stats = async (from, to) => (await this.git("diff", "--no-ext-diff", "--numstat", "--no-renames", from, to) ?? "").split("\n").flatMap((l) => {
    const m = l.match(/^(\d+)\t(\d+)\t(.+)$/);
    return m ? [{ path: m[3], changed: Number(m[1]) + Number(m[2]) }] : [];
  });
  /** Every path that differs, binary files included. */
  changed = async (from, to) => (await this.git("diff", "--no-ext-diff", "--name-only", "--no-renames", from, to) ?? "").split("\n").filter(Boolean);
  /** What files of `from` were called in `to`, for those renamed in between: today's name → the old one. */
  renames = async (from, to) => new Map((await this.git("diff", "--no-ext-diff", "-M", "--diff-filter=R", "--name-status", from, to) ?? "").split("\n").flatMap((l) => {
    const [kind, old, now] = l.split("	");
    return kind?.startsWith("R") && now ? [[now, old]] : [];
  }));
  /** Main-line commits from `sha` back, newest first. */
  mainline = async (sha, limit) => (await this.git("log", "--first-parent", `-n${limit}`, "--format=%H%x1f%s", sha, "--") ?? "").split("\n").filter(Boolean).map((l) => ({ sha: l.split("")[0], subject: l.split("")[1] ?? "" }));
  /** Changes that a later commit took back: full commit ids, and the titles named in "Revert" commits. */
  reverted = async (sha) => {
    const log = await this.git("log", "-i", "--grep=revert", "-n2000", "--format=%s%x1f%b%x1e", sha, "--") ?? "";
    return new Set(log.split("").flatMap((c) => [...[...c.matchAll(/reverts? (?:commit )?([0-9a-f]{40})/gi)].map((m) => m[1]), ...[...c.matchAll(/^\s*(?:revert:?\s+)"?(.+?)"?(?:\s*\(#\d+\))?\x1f/gim)].map((m) => bareTitle(m[1]))]));
  };
  /** The commits that last wrote the given lines of a file, most lines first. */
  blame = async (sha, path6, lines) => {
    if (!lines.length) return [];
    const out2 = await this.git("blame", "-w", "-M", "--porcelain", ...lines.flatMap((n) => ["-L", `${n},${n}`]), sha, "--", path6) ?? "";
    const count2 = /* @__PURE__ */ new Map();
    for (const m of out2.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) count2.set(m[1], (count2.get(m[1]) ?? 0) + 1);
    return [...count2].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  };
  /** The commit that last wrote each of the given lines. */
  blameLines = async (sha, path6, lines) => {
    if (!lines.length) return [];
    const out2 = await this.git("blame", "-w", "-M", "--porcelain", ...lines.flatMap((n) => ["-L", `${n},${n}`]), sha, "--", path6) ?? "";
    return [...out2.matchAll(/^([0-9a-f]{40}) \d+ (\d+)/gm)].map((m) => ({ sha: m[1], line: Number(m[2]) }));
  };
  /** Where the work at hand started: this branch's own commits count as part of it, unless there are more than `MOST_COMMITS`. */
  base = async (ref = "HEAD") => {
    const head = await this.resolve(ref);
    let from = null;
    for (const main2 of ["refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"]) {
      const at = from ? null : await this.resolve(main2);
      if (at && head) from = await this.mergeBase(at, head);
    }
    if (!from || from === head) return { sha: head };
    return Number(await this.git("rev-list", "--count", `${from}..${head}`)) <= MOST_COMMITS ? { sha: from } : { sha: head, tooMany: true };
  };
  /** Commits after `from`, up to `to`. Null when either isn't here. */
  ahead = async (from, to) => {
    const n = await this.git("rev-list", "--count", `${from}..${to}`);
    return n === null ? null : Number(n);
  };
  mergeBase = async (a, b) => (await this.git("merge-base", a, b) ?? "").trim() || null;
  /** Everything changed since a commit, committed or not. */
  since = async (sha) => await this.git("diff", ...PLAIN_DIFF, "--unified=3", sha, "--") ?? "";
  diffOf = async (from, to, paths) => paths.length ? await this.git("diff", ...PLAIN_DIFF, "--unified=3", from, to, "--", ...paths) ?? "" : "";
  /** Where git keeps something of ours, outside the files it tracks. */
  gitPath = async (name) => (await this.git("rev-parse", "--git-path", name) ?? `.git/${name}`).trim();
  /** The main-line commit that brought `sha` in: itself, or the merge that did. Remembered, because many lines come from one commit. */
  landed = (sha, upTo) => this.lands[`${sha} ${upTo}`] ??= this.findLanding(sha, upTo);
  lands = {};
  async findLanding(sha, upTo) {
    const main2 = await (this.mains[upTo] ??= this.mainline(upTo, 1e5).then((l) => new Set(l.map((c) => c.sha))));
    if (main2.has(sha)) return sha;
    const path6 = (await this.git("rev-list", "--ancestry-path", "--topo-order", "--reverse", `${sha}..${upTo}`) ?? "").split("\n").filter(Boolean);
    return path6.find((p) => main2.has(p)) ?? null;
  }
  date = async (sha) => new Date((await this.git("log", "-1", "--format=%cI", sha, "--") ?? "").trim());
  subject = async (sha) => (await this.git("log", "-1", "--format=%s", sha, "--") ?? "").trim();
  message = async (sha) => (await this.git("log", "-1", "--format=%b", sha, "--") ?? "").trim();
  /** Where this folder is inside its repository; empty at the top. */
  prefix = async () => (await this.git("rev-parse", "--show-prefix") ?? "").trim();
  /** The repository's own folder. */
  top = async () => (await this.git("rev-parse", "--show-toplevel") ?? "").trim() || null;
  shallow = async () => (await this.git("rev-parse", "--is-shallow-repository"))?.trim() === "true";
  parentOf = async (sha) => this.resolve(`${sha}^1`);
  reader = (sha, within = "") => (f) => this.file(sha, within ? `${within}/${f}` : f);
};
var bareTitle = (t) => t.replace(/\s*\(#\d+\)\s*$/, "").trim();

// lib/runner/docker.ts
import { randomUUID } from "node:crypto";
import fs3 from "node:fs";
import os2 from "node:os";
import path4 from "node:path";

// lib/runner/checkout.ts
import { createHash } from "node:crypto";
import fs2 from "node:fs";
import os from "node:os";
import path2 from "node:path";
var isLocal = (url) => url.startsWith("/") || url.startsWith("file://");
async function runsNothing(gitDir) {
  const listed = await exec("git", ["-C", gitDir, "config", "--null", "--name-only", "--get-regexp", "^filter\\."], { timeoutMs: 3e4, stdoutOnly: true });
  const filters = new Set((listed.code === 0 ? listed.out : "").split("\0").filter(Boolean).map((k) => k.slice(0, k.lastIndexOf("."))).concat("filter.lfs"));
  const set = [
    ["core.hooksPath", "/dev/null"],
    ["core.fsmonitor", "false"],
    ["core.sparseCheckout", "false"],
    ["core.autocrlf", "false"],
    ...[...filters].flatMap((f) => [[`${f}.smudge`, ""], [`${f}.process`, ""], [`${f}.required`, "false"]])
  ];
  return Object.fromEntries([["GIT_CONFIG_COUNT", String(set.length)], ...set.flatMap(([k, v], i) => [[`GIT_CONFIG_KEY_${i}`, k], [`GIT_CONFIG_VALUE_${i}`, v]])]);
}
async function exportCommit(repoUrl, sha, token, dest) {
  if (!/^[0-9a-f]{7,40}$/i.test(sha) && !/^[A-Za-z0-9._/-]{1,100}$/.test(sha)) throw new Error("Invalid commit reference");
  let gitDir;
  const auth = token ? ["-c", `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`] : [];
  if (isLocal(repoUrl)) {
    gitDir = repoUrl.replace(/^file:\/\//, "");
  } else {
    const cache = path2.join(os.homedir(), ".cache", "aftershock", "repos", createHash("sha1").update(repoUrl).digest("hex"));
    if (!fs2.existsSync(cache)) {
      fs2.mkdirSync(path2.dirname(cache), { recursive: true });
      const c = await exec("git", [...auth, "clone", "--quiet", "--bare", "--filter=blob:none", repoUrl, cache], { timeoutMs: 3e5 });
      if (c.code !== 0) throw new Error("Could not clone the repository");
    }
    const f = await exec("git", [...auth, "-C", cache, "fetch", "--quiet", "origin", sha], { timeoutMs: 3e5 });
    if (f.code !== 0) {
      const has2 = await exec("git", ["-C", cache, "cat-file", "-e", `${sha}^{commit}`], { timeoutMs: 3e4 });
      if (has2.code !== 0) throw new Error(`Commit ${sha} could not be fetched`);
    }
    gitDir = cache;
  }
  fs2.mkdirSync(dest, { recursive: true });
  const at = await exec("git", ["-C", gitDir, "rev-parse", "--absolute-git-dir"], { timeoutMs: 3e4, stdoutOnly: true });
  if (at.code !== 0) throw new Error(`${gitDir} is not a git repository`);
  const index = `${dest}.index`;
  const x = await exec("git", [...auth, `--git-dir=${at.out.trim()}`, `--work-tree=${dest}`, "read-tree", "--reset", "-u", `${sha}^{tree}`], { cwd: dest, timeoutMs: 3e5, env: { ...await runsNothing(at.out.trim()), GIT_INDEX_FILE: index } });
  fs2.rmSync(index, { force: true });
  if (x.code !== 0) throw new Error(`Commit ${sha} does not exist in the repository or could not be unpacked`);
}
function placeFile(root, file, content, executable = false) {
  const at = path2.join(root, file);
  const base = fs2.realpathSync(root);
  let parent = path2.dirname(at);
  while (!fs2.existsSync(parent)) parent = path2.dirname(parent);
  if (!inside(base, fs2.realpathSync(parent))) throw new Error(`${file} leads outside the repository through a link`);
  fs2.mkdirSync(path2.dirname(at), { recursive: true });
  fs2.rmSync(at, { force: true, recursive: true });
  fs2.writeFileSync(at, content, { mode: executable ? 493 : 420 });
}
function readPlaced(root, file) {
  const at = path2.join(root, file);
  if (!fs2.existsSync(at) || !fs2.lstatSync(at).isFile() || !inside(fs2.realpathSync(root), fs2.realpathSync(at))) return null;
  return fs2.readFileSync(at);
}
var inside = (base, at) => at === base || at.startsWith(base + path2.sep);

// lib/runner/adapters.ts
function imageFor(f) {
  return frameworkDef(f).dockerImage;
}
function setupFor(f, install) {
  return frameworkDef(f).setup(install);
}
function commandFor(f, testPath, junitPath) {
  return frameworkDef(f).command(testPath, junitPath);
}

// lib/runner/junit.ts
var unescape = (s) => s.replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
function find(xml, name) {
  const rest = /(?:"[^"]*"|[^">])*>/y;
  for (let at = xml.indexOf(`<${name}`), tries = 0; at >= 0 && tries < 5; at = xml.indexOf(`<${name}`, at + 1), tries++) {
    rest.lastIndex = at + name.length + 1;
    const tag = /[\w-]/.test(xml[rest.lastIndex] ?? "") ? null : rest.exec(xml);
    if (tag) return { tag: `<${name}${tag[0]}`, end: rest.lastIndex };
  }
}
var opening = (xml, name) => find(xml, name)?.tag;
function inside2(xml, name) {
  const start = find(xml, name)?.end;
  const end = start === void 0 ? -1 : xml.indexOf(`</${name}>`, start);
  return end < 0 ? void 0 : xml.slice(start, end);
}
function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? unescape(m[1]) : void 0;
}
var LONGEST = 1500;
function reason(short, body) {
  if (short && short !== "Failed") return short.length <= LONGEST ? short : `${short.slice(0, LONGEST)}\u2026`;
  const lines = unescape(body ?? "").replace(/\u001b\[[\d;]*m/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^(===|---|at\s|FAIL\b|PASS\b|exit status)/.test(l));
  const first = lines.find((l) => /^panic:/.test(l)) ?? lines[0];
  if (!first) return "failed";
  const compared = lines.filter((l) => /^(Expected|Received)( \w+)*:/.test(l) && l !== first).slice(0, 2);
  return [first, ...compared].join(" \xB7 ").slice(0, 600);
}
function testcases(xml) {
  let plain2 = xml.length > MAX_REPORT ? "" : xml;
  for (const name of ["system-out", "system-err", "properties"]) {
    let kept = "";
    let from = 0;
    for (const e of elements(plain2, name, /(?:\s[^>]{0,200}[^/>])?>/y)) {
      kept += plain2.slice(from, e.at);
      from = e.at + e.text.length;
    }
    plain2 = kept + plain2.slice(from);
  }
  return elements(plain2, "testcase", /(?:\s+[\w:.-]+="[^"]*")*\s*\/?>/y).map((e) => e.text);
}
var MAX_REPORT = 1e8;
function elements(xml, name, rest) {
  const [open, close] = [`<${name}`, `</${name}>`];
  const out2 = [];
  let end = xml.indexOf(close);
  for (let at = xml.indexOf(open); at >= 0; ) {
    rest.lastIndex = at + open.length;
    const tag = rest.exec(xml)?.[0];
    let to = at + open.length;
    if (tag?.endsWith("/>")) out2.push({ at, text: xml.slice(at, to += tag.length) });
    else if (tag) {
      while (end >= 0 && end < at) end = xml.indexOf(close, at);
      if (end >= 0) out2.push({ at, text: xml.slice(at, to = end + close.length) });
    }
    at = xml.indexOf(open, to);
  }
  return out2;
}
function parseJUnit(xml, durationMs, framework) {
  const cases = testcases(xml);
  if (cases.length === 0) {
    const suiteErr = xml.match(/<testsuite\b[^>]*\serrors="([1-9]\d*)"/);
    return { outcome: "error", durationMs, message: suiteErr ? "The test file failed to load" : "No test ran" };
  }
  for (const c of cases) {
    const err = opening(c, "error");
    if (err) {
      const message = attr(err, "message") ?? "Test errored before running";
      if (framework === "playwright" && !/browserType\.launch|Executable doesn't exist|webServer|ERR_CONNECTION_REFUSED|Cannot find (module|package)/.test(message)) return { outcome: "failed", durationMs, message: message.slice(0, 600) };
      const lines = message === "collection failure" ? unescape(inside2(c, "error") ?? "").split("\n").map((l) => l.trim()).filter(Boolean) : [];
      const why = lines.filter((l) => /^E\s/.test(l)).at(-1)?.replace(/^E\s+/, "") ?? lines.at(-1);
      return { outcome: "error", durationMs, message: why ? `${message}: ${why.slice(0, 300)}` : message };
    }
    if (/<skipped\b/.test(c)) return { outcome: "error", durationMs, message: "The test was skipped" };
  }
  for (const c of cases) {
    const f = opening(c, "failure");
    if (f) {
      return { outcome: "failed", durationMs, message: reason(attr(f, "message"), inside2(c, "failure")) };
    }
  }
  return { outcome: "passed", durationMs };
}

// lib/runner/paths.ts
import path3 from "node:path";
function safeTestPath(p) {
  const norm = path3.posix.normalize(p.replace(/\\/g, "/"));
  if (!norm || norm.startsWith("/") || norm.startsWith("..") || norm.split("/").includes("..") || norm.startsWith(".git/") || norm === ".git") {
    throw new Error(`Unsafe test path: ${p}`);
  }
  return norm;
}

// lib/runner/secrets.ts
function redactToken(text, token) {
  if (!token || token.length < 8) return text;
  return text.split(token).join("[redacted]");
}

// lib/runner/docker.ts
var DockerRunner = class {
  kind = "docker";
  async run(spec) {
    const testPath = safeTestPath(spec.testPath);
    const started = Date.now();
    const root = process.env.AFTERSHOCK_WORK_DIR ?? path4.join(os2.homedir(), ".cache", "aftershock", "runs");
    fs3.mkdirSync(root, { recursive: true });
    const base = fs3.realpathSync(fs3.mkdtempSync(path4.join(root, "run-")));
    const work = path4.join(base, "w");
    const logs = [];
    try {
      await exportCommit(spec.repoUrl, spec.sha, spec.token, work);
      fs3.mkdirSync(path4.join(work, ".aftershock-out"), { recursive: true });
      const image = imageFor(spec.framework);
      const user = process.platform === "linux" && typeof process.getuid === "function" ? ["--user", `${process.getuid()}:${process.getgid()}`] : [];
      const workdir = spec.workdir ? safeTestPath(spec.workdir) : "";
      const pkg = workdir ? path4.join(work, workdir) : work;
      const relTest = workdir ? path4.posix.relative(workdir, testPath) : testPath;
      fs3.mkdirSync(path4.join(pkg, ".aftershock-out"), { recursive: true });
      const common = ["run", "--rm", ...user, "-e", "HOME=/tmp", "-e", "CI=1", "-v", `${work}:/w`, "-w", workdir ? `/w/${workdir}` : "/w", "--memory", "2g", "--cpus", "2"];
      const install = await exec("docker", [...common, image, "sh", "-c", setupFor(spec.framework, spec.install)], { timeoutMs: 15 * 6e4 });
      logs.push(`$ ${spec.install}
${install.out.slice(-4e3)}`);
      if (install.code !== 0) {
        const message = install.timedOut ? "Dependency install timed out" : `Dependency install failed (exit ${install.code})`;
        return { installOk: false, results: Array.from({ length: spec.runs }, () => ({ outcome: "error", durationMs: 0, message })), log: redactToken(logs.join("\n\n"), spec.token), cpuMs: 0, wallMs: Date.now() - started };
      }
      placeFile(work, testPath, spec.testCode);
      const files = [...(spec.overlay ?? []).map((o) => ({ ...o, base: work })), ...(frameworkDef(spec.framework).supportFiles ?? []).map((o) => ({ ...o, base: pkg }))];
      for (const o of files) placeFile(work, path4.relative(work, path4.join(o.base, safeTestPath(o.path))), o.content);
      const results = [];
      let testMs = 0;
      for (let i = 0; i < spec.runs; i++) {
        const junit2 = `.aftershock-out/junit-${i}.xml`;
        const name = `aftershock-${randomUUID().slice(0, 12)}`;
        const r = await exec("docker", [...common, "--name", name, "--network", "none", image, "sh", "-c", commandFor(spec.framework, relTest, workdir ? `/w/${workdir}/${junit2}` : `/w/${junit2}`)], {
          timeoutMs: spec.timeoutMs,
          onTimeout: () => void exec("docker", ["rm", "-f", name], { timeoutMs: 3e4 })
        });
        testMs += r.ms;
        if (i === 0 || r.code !== 0) logs.push(`$ run ${i + 1}
${r.out.slice(-3e3)}`);
        if (r.timedOut) {
          results.push({ outcome: "error", durationMs: r.ms, message: `Test exceeded the ${Math.round(spec.timeoutMs / 1e3)}s time limit` });
          continue;
        }
        results.push(parseJUnit(readPlaced(pkg, junit2)?.toString("utf8") ?? "", r.ms, spec.framework));
      }
      return { installOk: true, results, log: redactToken(logs.join("\n\n"), spec.token), cpuMs: testMs, wallMs: Date.now() - started };
    } finally {
      removeTree(base);
    }
  }
};

// lib/runner/recipe.ts
var inside3 = (read, within) => within ? (f) => read(`${within}/${f}`) : read;
var has = async (read, f) => await read(f) !== null;
async function firstOf(read, files) {
  for (const f of files) if (await has(read, f)) return f;
  return null;
}
var corepack = (cmd) => `export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PATH="$HOME/.aftershock-bin:$HOME/.aftershock-npm/bin:$PATH" && mkdir -p "$HOME/.aftershock-bin" && (command -v corepack >/dev/null || (cd "$HOME" && npm install -g --prefix "$HOME/.aftershock-npm" corepack)) && corepack enable --install-directory "$HOME/.aftershock-bin" && ${cmd}`;
var wanted = (pkg, pm) => {
  const range = pkg.packageManager ? void 0 : pkg.engines?.[pm]?.trim();
  return range && /^[~^]?\d+(\.(\d+|x|\*)){0,2}$/.test(range) ? `corepack prepare '${pm}@${range}' --activate && ` : "";
};
async function nodeInstall(read, pkg) {
  const named = pkg.packageManager?.split("@")[0] ?? "";
  const pm = ["pnpm", "yarn", "bun", "npm"].includes(named) ? named : void 0;
  const allow = named && !pm ? "export COREPACK_ENABLE_PROJECT_SPEC=0 pnpm_config_pm_on_fail=ignore && " : "";
  if (pm === "pnpm" || !pm && await has(read, "pnpm-lock.yaml")) return allow + corepack(`${wanted(pkg, "pnpm")}pnpm install --frozen-lockfile`);
  if (pm === "yarn" || !pm && await has(read, "yarn.lock")) {
    const berry = /^yarn@[2-9]/.test(pkg.packageManager ?? "") || await has(read, ".yarnrc.yml");
    return allow + corepack(`${wanted(pkg, "yarn")}yarn install ${berry ? "--immutable" : "--frozen-lockfile"}`);
  }
  if (pm === "bun" || await firstOf(read, ["bun.lock", "bun.lockb"])) return "npx --yes bun install --frozen-lockfile";
  return await firstOf(read, ["package-lock.json", "npm-shrinkwrap.json"]) ? "npm ci" : "npm install";
}
function withoutScripts(install) {
  const flag = install.endsWith("yarn install --immutable") ? "--mode=skip-build" : /(npm ci|npm install|--frozen-lockfile)$/.test(install) ? "--ignore-scripts" : void 0;
  return flag && `${install} ${flag}`;
}
var NODE_DEFAULT = 22;
async function nodeRuntime(read, pkg) {
  const pinned = (await read(".nvmrc") ?? await read(".node-version") ?? "").trim().match(/^v?(\d+)/)?.[1];
  if (pinned) return Number(pinned) >= 18 && Number(pinned) !== NODE_DEFAULT ? pinned : void 0;
  const dev = [pkg.devEngines?.runtime ?? []].flat().find((r) => r.name === "node")?.version;
  const range = dev ?? pkg.engines?.node;
  if (!range) return void 0;
  const majors = range.split("||").map((alt) => {
    const low = Number(alt.match(/(?:>=|\^|~)?\s*v?(\d+)/)?.[1] ?? 0);
    const open = />=/.test(alt) && !/</.test(alt);
    return { low, fits: open ? low <= NODE_DEFAULT : low === NODE_DEFAULT || /</.test(alt) && low <= NODE_DEFAULT && Number(alt.match(/<\s*v?(\d+)/)?.[1] ?? 0) > NODE_DEFAULT };
  });
  if (majors.some((m) => m.fits || m.low === 0)) return void 0;
  return String(Math.max(...majors.map((m) => m.low)));
}
var MAIN_SCRIPTS = ["unit", "test:src", "test:unit", "test"];
var OTHER_RUNNERS = [["mocha", "Mocha"], ["ava", "AVA"], ["tap", "tap"], ["jasmine", "Jasmine"], ["uvu", "uvu"]];
var LOCKFILES = ["pnpm-lock.yaml", "yarn.lock", "bun.lock", "bun.lockb", "package-lock.json", "npm-shrinkwrap.json"];
function parsePackage(raw) {
  try {
    return JSON.parse(raw ?? "{}");
  } catch {
    return {};
  }
}
async function workspaceRoot(root, within) {
  const parts = within.split("/").filter((p) => p && p !== ".");
  if (await firstOf(inside3(root, within), LOCKFILES)) return null;
  for (let up = 1; up <= parts.length; up++) {
    const read = inside3(root, parts.slice(0, -up).join("/"));
    if (await firstOf(read, LOCKFILES)) return { read, pkg: parsePackage(await read("package.json")), up: Array(up).fill("..").join("/") };
  }
  return null;
}
async function nodeRecipe(root, within, raw) {
  const read = inside3(root, within);
  const pkg = parsePackage(raw);
  const above = pkg.packageManager ? null : await workspaceRoot(root, within);
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const scripts = Object.entries(pkg.scripts ?? {}).filter(([k]) => /^(test|unit)/.test(k)).sort(([a], [b]) => MAIN_SCRIPTS.indexOf(b) - MAIN_SCRIPTS.indexOf(a)).map(([, v]) => v);
  const runs = (tool) => scripts.some((s) => new RegExp(`\\b${tool}\\b`).test(s));
  const install = await nodeInstall(above?.read ?? read, above?.pkg ?? pkg);
  const from = (cmd) => above && cmd ? `(cd ${above.up} && ${cmd})` : cmd;
  const base = { install: from(install), installPlain: from(withoutScripts(install)), language: "TypeScript", runtime: above && await nodeRuntime(above.read, above.pkg) || await nodeRuntime(read, pkg) };
  if (deps["@playwright/test"] && !deps.vitest && !deps.jest) {
    const cfg = await read("playwright.config.ts") ?? await read("playwright.config.js") ?? "";
    const dir = cfg.match(/testDir\s*:\s*["'`]\.?\/?([^"'`]*?)\/?["'`]/)?.[1];
    return { framework: "playwright", ...base, testDir: dir ? `${dir}/aftershock` : "e2e/aftershock" };
  }
  const framework = deps.vitest && !(runs("jest") && !runs("vitest")) ? "vitest" : "jest";
  const main2 = scripts.find((s) => s.includes(framework)) ?? "";
  const part = main2.split(/&&|;/).find((s) => s.includes(framework));
  const esm = framework === "jest" && main2.includes("--experimental-vm-modules");
  const config = part?.match(/(?:--config|-c)[= ]([\w./-]+)/)?.[1];
  const other = !deps.vitest && !deps.jest && !runs("jest") ? OTHER_RUNNERS.find(([d]) => deps[d])?.[1] ?? "a tool Aftershock doesn't recognise" : void 0;
  return { framework, ...base, ...config ? { testArgs: `--config ${config}` } : {}, ...esm ? { esm: true } : {}, ...other ? { unsupported: other } : {} };
}
var TEST_GROUP = /^(tests?|testing|dev|develop|development|unittest|pytest)$/i;
var TEST_REQUIREMENTS = [
  "requirements-dev.txt",
  "requirements-test.txt",
  "requirements-tests.txt",
  "requirements_dev.txt",
  "requirements_test.txt",
  "dev-requirements.txt",
  "test-requirements.txt",
  "requirements/dev.txt",
  "requirements/test.txt",
  "requirements/tests.txt",
  "requirements/testing.txt"
];
function tomlKeys(toml, table) {
  const lines = toml.split("\n");
  const start = lines.findIndex((l) => l.trim() === `[${table}]`);
  if (start < 0) return [];
  const keys = [];
  let depth = 0;
  for (const line of lines.slice(start + 1)) {
    if (depth === 0 && /^\s*\[/.test(line)) break;
    const key = depth === 0 ? line.match(/^\s*["']?([\w.-]+)["']?\s*=/)?.[1] : void 0;
    if (key) keys.push(key);
    const code = line.replace(/"[^"]*"|'[^']*'/g, "").replace(/#.*$/, "");
    depth += (code.match(/\[/g)?.length ?? 0) - (code.match(/\]/g)?.length ?? 0);
  }
  return keys;
}
function setupExtras(cfg, py) {
  const section = cfg.match(/^\[options\.extras_require\]\s*\n([\s\S]*?)(?=^\[|$(?![\s\S]))/m)?.[1] ?? "";
  const fromCfg = [...section.matchAll(/^([\w.-]+)\s*=/gm)].map((m) => m[1]);
  const at = py.search(/extras_require\s*=\s*\{/);
  if (at < 0) return fromCfg;
  const keys = [];
  let depth = 0;
  for (const m of py.slice(py.indexOf("{", at)).matchAll(/#.*|(["'])((?:(?!\1).)*)\1(\s*:)?|[[\]{}()]/g)) {
    if (/^[[{(]$/.test(m[0])) depth++;
    else if (/^[\]})]$/.test(m[0])) {
      if (--depth === 0) break;
    } else if (m[3] && depth === 1) keys.push(m[2]);
  }
  return [...fromCfg, ...keys];
}
var PYTHON_DEFAULT = 12;
var PYTHON_RELEASED = [[12, "2023-10-02"], [11, "2022-10-24"], [10, "2021-10-04"], [9, "2020-10-05"], [8, "2019-10-14"], [7, "2018-06-27"]];
function pythonThen(date) {
  return PYTHON_RELEASED.find(([, out2]) => date.getTime() - Date.parse(out2) > 182 * 864e5)?.[0] ?? 6;
}
function pythonRuntime(constraint, pin, asOf) {
  const pinned = pin?.trim().match(/^3\.(\d+)/)?.[1];
  const DEFAULT = asOf ? pythonThen(asOf) : PYTHON_DEFAULT;
  let minor = pinned ? Number(pinned) : DEFAULT;
  if (!pinned && constraint) {
    const low = Number(constraint.match(/>=?\s*3\.(\d+)/)?.[1] ?? 0);
    const high = constraint.match(/<(=?)\s*3\.(\d+)/);
    const top = high ? Number(high[2]) - (high[1] ? 0 : 1) : Infinity;
    minor = Math.max(Math.min(DEFAULT, top), low);
  }
  return minor === PYTHON_DEFAULT || minor < (asOf ? 6 : 8) ? void 0 : `3.${minor}`;
}
var pretendVersion = (name) => `export SETUPTOOLS_SCM_PRETEND_VERSION_FOR_${name.replace(/[-_.]+/g, "_").toUpperCase()}=99.0.0 PDM_BUILD_SCM_VERSION=99.0.0`;
var EDITABLE_SINCE = Date.parse("2022-10-01");
async function pythonRecipe(read, asOf) {
  const toml = await read("pyproject.toml");
  const base = { framework: "pytest", language: "Python" };
  const constraint = toml?.match(/^\s*requires-python\s*=\s*["']([^"']+)["']/m)?.[1] ?? toml?.match(/^\s*python\s*=\s*["']([^"']+)["']/m)?.[1]?.replace(/^\^/, ">=");
  const runtime = pythonRuntime(constraint, await read(".python-version"), asOf);
  const packaged = Boolean(toml && /^\s*\[(project|build-system|tool\.poetry)\]/m.test(toml)) || await firstOf(read, ["setup.py", "setup.cfg"]) !== null;
  if (!packaged && !await firstOf(read, ["requirements.txt", ...TEST_REQUIREMENTS])) return null;
  const steps = [];
  const scm = /setuptools[-_]scm|hatch-vcs|versioningit|pdm.*scm|vcs-versioning/.test(`${toml ?? ""}${await read("setup.py") ?? ""}${await read("setup.cfg") ?? ""}`);
  const name = toml?.match(/^\s*name\s*=\s*["']([^"']+)["']/m)?.[1];
  if (scm && name) steps.push(pretendVersion(name));
  if (toml && await has(read, "uv.lock")) {
    steps.push("pip install -q uv", "uv sync --quiet --inexact --all-extras --all-groups --frozen || uv sync --quiet --inexact --all-groups --frozen || uv sync --quiet --inexact --frozen");
    return { ...base, runtime, install: `${steps.slice(0, -1).join(" && ")} && (${steps.at(-1)})` };
  }
  if (toml && await has(read, "poetry.lock")) {
    steps.push("python -m venv .aftershock-tools && .aftershock-tools/bin/pip install -q poetry", "(.aftershock-tools/bin/poetry install -q --no-interaction --all-extras --all-groups || .aftershock-tools/bin/poetry install -q --no-interaction)");
    return { ...base, runtime, install: steps.join(" && ") };
  }
  if (asOf) steps.push(`pip install -q -U pip && export PIP_UPLOADED_PRIOR_TO=${new Date(Math.max(asOf.getTime() + 864e5, EDITABLE_SINCE)).toISOString().slice(0, 10)}`);
  const declared = [...toml ? tomlKeys(toml, "project.optional-dependencies") : [], ...setupExtras(await read("setup.cfg") ?? "", await read("setup.py") ?? "")];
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
async function detectRecipe(root, { within = "", asOf } = {}) {
  const read = inside3(root, within);
  const pkg = await read("package.json");
  const python = async () => pythonRecipe(read, asOf);
  if (pkg) {
    const node = await nodeRecipe(root, within, pkg);
    if (!/\b(vitest|jest|@playwright\/test)\b/.test(pkg) && await has(read, "pyproject.toml")) return await python() ?? node;
    return node;
  }
  if (await firstOf(read, ["pom.xml", "build.gradle", "build.gradle.kts"])) return { framework: "junit", install: "true", language: "Java" };
  if (await has(read, "Gemfile")) return { framework: "rspec", install: "bundle install", language: "Ruby" };
  if (await has(read, "go.mod")) return { framework: "go", install: "go mod download", language: "Go" };
  return await python() ?? { framework: "pytest", install: "true", language: "Python" };
}

// lib/domain/testHash.ts
import { createHash as createHash2 } from "node:crypto";
function testHash(code) {
  return createHash2("sha256").update(code.replace(/\r\n/g, "\n").trimEnd()).digest("hex");
}

// lib/domain/missing.ts
var js2 = {
  names: [
    /does not provide an export named ['"]([\w$]+)['"]/,
    /['"]([\w$]+)['"] is not exported/,
    /Cannot find (?:module|package) ['"]([^'"]+)['"]/,
    /Failed to (?:load url|resolve import)\s+['"]?([^\s'"]+)/i,
    /(?:^|[\s(.,])([\w$]+)\)? is not a (?:function|constructor)/,
    /(?:^|\s)([\w$]+) is not defined/,
    // Replacing something on a module that doesn't have it yet (vi.spyOn, jest.spyOn).
    /(?:Cannot spy (?:on )?the|The property) ["'`]?([\w$]+)["'`]? (?:property because it is not a function; undefined|is not defined on the)/,
    /Property [`'"]?([\w$]+)[`'"]? does not exist in the provided object/
  ],
  load: /failed to load/i
};
var PATTERNS = {
  pytest: {
    names: [
      /No module named ['"]([\w.]+)['"]/,
      /cannot import name ['"](\w+)['"]/,
      /name ['"](\w+)['"] is not defined/,
      /^(?![\s\S]*'NoneType' object has no attribute)[\s\S]*has no attribute ['"](\w+)['"]/,
      /does not have the attribute ['"](\w+)['"]/
      // unittest.mock.patch
    ],
    load: /collection failure|failed to load/i
  },
  vitest: js2,
  jest: js2,
  playwright: js2,
  go: { names: [/undefined: ([\w.]+)/, /\.(\w+) undefined \(type/, /unknown field (\w+) in struct literal/, /no required module provides package (\S+?);?(?:\s|$)/, /cannot find package "([^"]+)"/], load: /build failed|setup failed|failed to load/i },
  junit: { names: [/symbol:\s+\w+\s+(\w+)/, /package (\S+) does not exist/, /Unresolved reference:?\s+'?(\w+)/, /NoClassDefFoundError:\s+(\S+)/], load: /cannot find symbol|NoSuchMethodError|failed to load/i },
  rspec: { names: [/uninitialized constant ([\w:]+)/, /cannot load such file -- (\S+)/, /undefined (?:local variable or )?method [`'](\w+[?!]?)'(?! for nil)/], load: /failed to load/i }
};
var PLAIN_PYTHON = /'(?:dict|list|tuple|set|frozenset|str|bytes|int|float|complex|bool|function|method|coroutine|generator|range|datetime\.\w+|Decimal)' object has no attribute/;
var PLAIN_RUBY = /for an instance of (?:Hash|Array|String|Symbol|Integer|Float|TrueClass|FalseClass|Proc|Range|Time|Set)\b/;
var PLAIN_JS = new Set([Array, Promise, String, Number, Map, Set, Date, RegExp, Function, Object, Uint8Array].flatMap((c) => Object.getOwnPropertyNames(c.prototype)).concat("json", "text", "ok", "blob", "arrayBuffer", "next", "return"));
function missingName(framework, message) {
  if (!message || PLAIN_PYTHON.test(message) || PLAIN_RUBY.test(message)) return null;
  if (PATTERNS[framework] === js2) {
    const method = message.match(/[.\])]([\w$]+) is not a function/)?.[1];
    if (method && PLAIN_JS.has(method)) return null;
  }
  for (const re of PATTERNS[framework].names) {
    const m = message.match(re);
    if (m) return m[1];
  }
  return null;
}
var escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
var word = (name) => new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`);
var isModule = (name) => /[./]/.test(name);
var lastPart = (name) => name.replace(/\.[cm]?[jt]sx?$/, "").split(/[./:]+/).filter(Boolean).at(-1) ?? name;
function identifiersOf(code) {
  return code.split("\n").map((line) => {
    if (/^\s*(import|from|export)\b|\brequire(_relative)?\b|\bimport\(|\b(patch|spyOn|setattr)\b/.test(line)) return line;
    return line.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""').replace(/(^|\s)(#|\/\/).*$/, "$1");
  }).join("\n");
}
function testUses(testCode, name) {
  const code = identifiersOf(testCode);
  if (name === "default") return /^\s*import\s+(?:type\s+)?[\w$]+\s*(?:,|from\b)/m.test(code);
  return word(name).test(code) || isModule(name) && word(lastPart(name)).test(code);
}
function absentCode(r, ctx) {
  if (r.outcome === "passed") return false;
  const name = missingName(ctx.framework, r.message);
  if (r.outcome === "error") return name !== null || PATTERNS[ctx.framework].load.test(r.message ?? "");
  return name !== null && testUses(ctx.testCode, name);
}
function isNewFile(file, diff) {
  const sections = diff.split(/^diff --git /m).length > 1 ? diff.split(/^(?=diff --git )/m) : diff.split(/^(?=--- )/m);
  const section = sections.find((s) => s.split("\n").some((l) => [`+++ b/${file}`, `+++ ${file}`].includes(l.trimEnd()))) ?? "";
  return /^--- \/dev\/null/m.test(section) || /^@@ -0,0 /m.test(section);
}
var DEFINES = /^[+-]\s*(?:export\s+|public\s+|private\s+|protected\s+|static\s+|async\s+)*(?:def|func|function|fun)\s+(?:\([^)]*\)\s*|self\.)?([\w?!]+)/;
function changedArguments(message, testCode, diff, changedFiles) {
  if (!message) return null;
  const keyword = message.match(/(?:([\w.]+)\(\) got an unexpected keyword argument|unknown keywords?:) ['":]?(\w+)/);
  if (keyword && addedByFix(keyword[2], diff, changedFiles)) return `${keyword[1]?.split(".").at(-1) ?? "a call"}(${keyword[2]})`;
  const named = message.match(/([\w.]+)\(\) (?:got an unexpected keyword|takes .*positional argument|missing \d+ required)/)?.[1] ?? message.match(/(?:too many|not enough) arguments in call to ([\w.]+)/)?.[1];
  if (!named && !/wrong number of arguments|unknown keyword|missing keyword/.test(message)) return null;
  const names = (sign) => new Set(diff.split("\n").filter((l) => l.startsWith(sign)).flatMap((l) => l.match(DEFINES)?.[1] ?? []));
  const before = names("-");
  const changed = [...names("+")].filter((n) => before.has(n));
  const fn = named ? changed.find((n) => n === named.split(".").at(-1)) : changed.find((n) => testUses(testCode, n) || n === "initialize");
  return fn ? `${fn}() with its new arguments` : null;
}
function addedByFix(name, diff, changedFiles) {
  if (isModule(name)) {
    const target = lastPart(name);
    const file = changedFiles.find((f) => lastPart(f.split("/").pop().replace(/\.[^.]+$/, "")) === target || f.split("/").at(-2) === target);
    if (!file) return false;
    return isNewFile(file, diff);
  }
  const asFile = changedFiles.find((f) => f.split("/").pop().replace(/\.[^.]+$/, "") === name);
  if (asFile && isNewFile(asFile, diff)) return true;
  const re = name === "default" ? /\bexport\s+default\b|\bexports\.default\b|\bas\s+default\b/ : word(name);
  let added = false;
  for (const line of diff.split("\n")) {
    if (/^(\+\+\+|---|@@|diff |index )/.test(line) || !re.test(identifiersOf(line.slice(1)))) continue;
    if (line.startsWith("+")) added = true;
    else return false;
  }
  return added;
}

// lib/domain/admission.ts
var count = (runs, outcome) => runs.filter((r) => r.outcome === outcome).length;
function failsOnNewCode(before, ctx) {
  for (const r of before) {
    if (r.outcome === "passed") continue;
    const call = changedArguments(r.message, ctx.testCode, ctx.diff, ctx.changedFiles);
    if (call) return call;
    const name = missingName(ctx.framework, r.message);
    if (!name || !testUses(ctx.testCode, name)) continue;
    if (missingName(ctx.framework, ctx.incident) === name) continue;
    if (addedByFix(name, ctx.diff, ctx.changedFiles)) return name;
  }
  return null;
}
function decideAdmission(before, fix, runsRequired = 3, ctx) {
  if (before.length < runsRequired || fix.length < runsRequired) {
    return { status: "unproven", reason: `Needed ${runsRequired} runs on each commit; got ${before.length} before and ${fix.length} on the fix.` };
  }
  const added = ctx ? failsOnNewCode(before, ctx) : null;
  if (added) {
    return {
      status: "rejected",
      reason: `The draft failed before the fix only because it uses \u201C${added}\u201D, which the fix added. That shows the code is new, not that the incident happened.`,
      feedback: `The previous draft used \u201C${added}\u201D, which does not exist before the fix, so it failed for the wrong reason. Reproduce the incident through code that already existed on the commit before the fix.`
    };
  }
  if (ctx && before.some((r) => r.outcome === "error" && absentCode(r, ctx)) && !count(before, "passed")) {
    return {
      status: "unproven",
      reason: `The draft could not load before the fix: ${before.find((r) => r.outcome === "error").message}`,
      feedback: "The previous draft could not even load on the commit before the fix. Import only modules and names that already existed there."
    };
  }
  if (count(before, "error") || count(fix, "error")) {
    const failing = before.concat(fix).find((r) => r.outcome === "error");
    return {
      status: "unproven",
      reason: `The environment failed, so nothing was proven${failing?.message ? `: ${failing.message}` : "."}`
    };
  }
  if (count(before, "passed") === before.length) {
    return {
      status: "rejected",
      reason: "The draft passed before the fix, so it does not reproduce the incident.",
      feedback: "The previous draft passed before the fix. It must exercise the exact failure described in the incident so it fails on the parent commit."
    };
  }
  if (count(before, "failed") !== before.length) {
    return {
      status: "unproven",
      reason: `Flaky before the fix: failed ${count(before, "failed")} of ${before.length} runs.`,
      feedback: "The previous draft failed only some of the time before the fix. Remove timing or ordering dependence."
    };
  }
  if (count(fix, "passed") !== fix.length) {
    return {
      status: "unproven",
      reason: `Did not pass on the fix: passed ${count(fix, "passed")} of ${fix.length} runs.`,
      feedback: "The previous draft also failed on the fix commit. It must pass once the fix is applied; assert only the behaviour the fix guarantees."
    };
  }
  return { status: "proven", reason: `Failed ${before.length}/${before.length} before the fix and passed ${fix.length}/${fix.length} on it.` };
}

// lib/drill/introduced.ts
function linesBeforeFix(diff) {
  const out2 = /* @__PURE__ */ new Map();
  let path6 = "";
  let n = 0;
  let last = 0;
  let removed = [];
  let beside = [];
  const flush = () => {
    if (path6 && (removed.length || beside.length)) out2.set(path6, [...out2.get(path6) ?? [], ...removed.length ? removed : beside]);
    removed = [];
    beside = [];
  };
  let inHunk = false;
  for (const l of diff.split("\n")) {
    if (l.startsWith("diff --git ")) {
      flush();
      path6 = "";
      inHunk = false;
    } else if (!inHunk && l.startsWith("--- ")) path6 = l.startsWith("--- a/") ? l.slice(6).trimEnd() : "";
    else if (/^@@ /.test(l)) {
      flush();
      const [, from, count2 = "1"] = l.match(/^@@ -(\d+)(?:,(\d+))?/) ?? ["", "0", "0"];
      n = Number(from);
      last = n + Number(count2) - 1;
      inHunk = true;
    } else if (inHunk && l.startsWith("-")) removed.push(n++);
    else if (inHunk && l.startsWith("+")) {
      for (const k of [n - 1, n]) if (k > 0 && k <= last && !beside.includes(k)) beside.push(k);
    } else if (inHunk && l.startsWith(" ")) n++;
  }
  flush();
  return out2;
}

// lib/history/find.ts
var FIX = /\b(fix(e[sd])?|bug|regression|hotfix|crash(es|ed)?|incorrect(ly)?|wrong(ly)?|broken|prevent|race condition|deadlock|leak(s|ed)?|off[- ]by[- ]one|infinite loop|fail(s|ed)? to|no longer)\b/i;
var NOT_A_BUG = /\b(typos?|docs?|documentation|readme|lint(ing)?|format(ting)?|prettier|eslint|ruff|black|isort|mypy|pyright|typing|type (hints?|annotations?|ignored?|checking)|changelog|ci|workflows?|pre-commit|flaky|tests? only|bump|release|version|spelling|grammar|comment)\b/i;
var SOURCE = /\.(py|[cm]?[jt]sx?|vue|svelte)$/;
var NOT_SOURCE = /(^|\/)(docs?|examples?|benchmarks?|scripts|\.github|fixtures?|__mocks__|node_modules|flow-typed|dist|build|vendor|migrations?)\/|\.d\.ts$|\.config\.[cm]?[jt]s$|(^|\/)(setup|conftest|noxfile|tasks)\.py$/;
var CARRIES_BEHAVIOUR = /\.(json|ya?ml|toml|ini|cfg|csv|tsv|txt|sql|graphql|proto|html?|j2|jinja2?|tmpl|ejs|hbs|xml|sh|py|[cm]?[jt]sx?|vue|svelte)$/;
var NEVER_MATTERS = /(^|\/)(docs?|examples?|benchmarks?|\.[^/]+|changes|changelog(\.d)?|newsfragments|news|node_modules)\/|(^|\/)\.[^/]+$|(^|\/)(package|package-lock|npm-shrinkwrap|composer|deno|jsr|renovate|tsconfig[^/]*)\.json$|(^|\/)(pyproject\.toml|setup\.(py|cfg)|tox\.ini|mypy\.ini|pytest\.ini|noxfile\.py|pnpm-(lock|workspace)\.yaml|mkdocs\.ya?ml|[^/]*requirements[^/]*\.txt|(README|CHANGES|CHANGELOG|HISTORY|AUTHORS|CONTRIBUTORS|LICENSE)[^/]*)$|\.d\.ts$|\.config\.[cm]?[jt]s$/i;
var isTestPath = (framework, file) => frameworkDef(framework).isTestFile(file) || /(^|\/)(tests?|__tests__|__snapshots__|testing|spec)\/|(^|\/)conftest\.py$/.test(file);
var isSourcePath = (framework, file) => SOURCE.test(file) && !NOT_SOURCE.test(file) && !isTestPath(framework, file);
var otherFiles = (framework, files) => files.filter((f) => CARRIES_BEHAVIOUR.test(f) && !NEVER_MATTERS.test(f) && !isSourcePath(framework, f) && !isTestPath(framework, f));
function titleOf(subject, body) {
  const merge = subject.match(/^Merge pull request #(\d+)/);
  if (merge) return { title: body.split("\n").find((l) => l.trim())?.trim() ?? subject, pr: Number(merge[1]) };
  const squash = subject.match(/^(.*?)\s*\(#(\d+)\)\s*$/);
  return squash ? { title: squash[1], pr: Number(squash[2]) } : { title: subject };
}
function scoreCommit(c, files, framework) {
  const sources = files.filter((f) => isSourcePath(framework, f.path));
  const tests = files.filter((f) => isTestPath(framework, f.path)).map((f) => f.path);
  const lines = sources.reduce((n, f) => n + f.changed, 0);
  if (!sources.length || sources.length > 8 || lines > 300 || /^revert\b/i.test(c.title)) return null;
  const said = FIX.test(c.title);
  const linked = /\b(fix(e[sd])?|close[sd]?|resolve[sd]?)\s+#\d+/i.test(`${c.title}
${c.body}`);
  if (!said && !linked && !/\bfix/i.test(c.branch ?? "")) return null;
  if (NOT_A_BUG.test(c.title) && !/\b(crash|regression|bug)\b/i.test(c.title)) return null;
  const score = (said ? 3 : 0) + (linked ? 1 : 0) + (frameworkTests(framework, tests) ? 4 : 0) + (lines <= 40 ? 2 : lines <= 120 ? 1 : 0) + (sources.length <= 2 ? 1 : 0);
  return { score, sources: sources.map((f) => f.path), tests, others: otherFiles(framework, files.map((f) => f.path)) };
}
var frameworkTests = (framework, files) => files.some((f) => frameworkDef(framework).isTestFile(f));
var RECORD = "";
var FIELD = "";
async function findFixes(repo, head, framework, o = {}) {
  const git2 = async (a, input) => {
    const r = await exec("git", ["-C", repo, "-c", "core.quotePath=false", "-c", "color.ui=false", "-c", "log.showSignature=false", ...a], { timeoutMs: 12e4, tail: 64e6, stdoutOnly: true, ...input ? { input: Buffer.from(input) } : {} });
    if (r.code !== 0) throw new Error(`git ${a[0]} failed: ${r.out.trim().split("\n").at(-1)}`);
    return r.out;
  };
  const shown = ["--first-parent", "-m", "--no-ext-diff", "--no-renames", "--numstat", `--format=${RECORD}%H${FIELD}%P${FIELD}%cs${FIELD}%s${FIELD}%b${FIELD}`];
  if (o.only && !o.only.length) return { found: [], total: 0, searched: 0, shallow: false };
  const log = o.only ? await git2(["log", "--no-walk=unsorted", ...shown, "--stdin"], `${o.only.join("\n")}
`) : await git2(["log", ...shown, `-n${o.commits ?? 2e3}`, head, "--"]);
  const commits = log.split(RECORD).slice(1);
  const found = [];
  const touched = /* @__PURE__ */ new Map();
  const parsed = commits.map((record) => {
    const [sha, parents, date, subject, body, stats = ""] = record.split(FIELD);
    const files = stats.split("\n").flatMap((l) => {
      const m = l.match(/^(\d+)\t(\d+)\t(.+)$/);
      return m ? [{ path: m[3], changed: Number(m[1]) + Number(m[2]) }] : [];
    });
    const inside4 = files.filter((f) => !o.within || f.path.startsWith(`${o.within}/`));
    for (const f of inside4) touched.set(f.path, (touched.get(f.path) ?? 0) + 1);
    const outside = files.filter((f) => !inside4.includes(f)).map((f) => f.path);
    const beyond = [...outside.filter((f) => isSourcePath(framework, f)), ...otherFiles(framework, outside)];
    return { sha, parent: parents.split(" ")[0], date, subject, body, files: inside4, beyond };
  });
  parsed.forEach((c, i) => {
    if (!c.parent) return;
    const { title, pr } = titleOf(c.subject, c.body);
    const s = scoreCommit({ title, body: c.body, branch: c.subject.match(/^Merge pull request #\d+ from (\S+)/)?.[1] }, c.files, framework);
    if (!s) return;
    const recency = 2 * (1 - i / parsed.length);
    const busy = Math.min(2, Math.log10(1 + Math.max(...s.sources.map((f) => touched.get(f) ?? 0))));
    found.push({ sha: c.sha, parent: c.parent, date: c.date, title, ...pr ? { pr } : {}, sources: s.sources, tests: s.tests, others: [...s.others, ...c.beyond], score: s.score + recency + busy });
  });
  found.sort((a, b) => b.score - a.score);
  const shallow = (await git2(["rev-parse", "--is-shallow-repository"])).trim() === "true";
  return { found: found.slice(0, o.limit ?? found.length), total: found.length, searched: parsed.length, shallow };
}

// lib/history/touched.ts
var MAX_FILES = 300;
var MAX_LINES = 2e3;
async function fixesBehind(repo, fixes, o) {
  const old = [...linesBeforeFix(o.diff)].filter(([f]) => !o.only || o.only(f));
  const at = /* @__PURE__ */ new Map();
  for (const [file, lines] of old.slice(0, MAX_FILES)) {
    for (const { sha, line } of await repo.blameLines(o.base, file, lines.slice(0, MAX_LINES))) {
      const landed = await repo.landed(sha, o.head);
      if (landed) at.set(landed, (at.get(landed) ?? /* @__PURE__ */ new Set()).add(`${file}:${line}`));
    }
  }
  const behind = (await fixes([...at.keys()])).map((fix) => ({ fix, at: at.get(fix.sha) })).sort((a, b) => b.fix.date.localeCompare(a.fix.date));
  return { behind, looked: old.length > 0, left: old.filter(([, l], i) => i >= MAX_FILES || l.length > MAX_LINES).length };
}
async function startOf(repo, head, o) {
  if (o.prHead && await repo.resolve(`${head}^2`) === o.prHead) return repo.resolve(`${head}^1`);
  return o.baseRef ? repo.mergeBase(`refs/remotes/origin/${o.baseRef}`, head) : (await repo.base(head)).sha;
}
async function pastFixesUnder(dir, o) {
  const here = new RepoReader(dir);
  const [top, below, shallow] = [await here.top(), (await here.prefix()).replace(/\/$/, ""), await here.shallow()];
  if (!top) return { fixes: [] };
  const repo = new RepoReader(top);
  const head = await repo.resolve(o.head ?? "HEAD");
  const base = head && await startOf(repo, head, o);
  const nothing = shallow ? { fixes: [], hint: "To also see which past bug fixes a pull request touches, check out the whole history (fetch-depth: 0 in actions/checkout)." } : { fixes: [] };
  if (!head || !base || base === head) return nothing;
  const matters = (f) => (!below || f.startsWith(`${below}/`)) && (isSourcePath(o.framework, f) || otherFiles(o.framework, [f]).length > 0);
  const { behind } = await fixesBehind(repo, async (only) => (await findFixes(top, base, o.framework, { within: below || void 0, only })).found, { base, head: base, diff: await repo.diff(base, head), only: matters });
  const fixes = behind.map(({ fix, at }) => ({ sha: fix.sha, date: fix.date, title: fix.title, files: [...new Set([...at].map((w) => w.replace(/:\d+$/, "")))] }));
  return fixes.length ? { fixes: fixes.slice(0, 10) } : nothing;
}

// cli/aftershock.ts
var plain = (s) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
var out = (s) => process.stdout.write(plain(s) + "\n");
var git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: cleanEnv() }).trim();
async function detect(repo, framework, install) {
  const read = async (f) => fs4.existsSync(path5.join(repo, f)) ? fs4.readFileSync(path5.join(repo, f), "utf8") : null;
  const found = await detectRecipe(read);
  if (framework) return { framework, install: install ?? (framework === found.framework ? found.install : framework === "pytest" ? "pip install -r requirements.txt" : "npm ci") };
  return { framework: found.framework, install: install ?? found.install };
}
var fmt = (rs) => rs.map((r) => r.outcome === "passed" ? "pass" : r.outcome === "failed" ? "FAIL" : "error").join(" ");
async function prove(a) {
  const repo = path5.resolve(a.repo);
  const fix = git(repo, "rev-parse", `${a.fix}^{commit}`);
  let parent;
  try {
    parent = git(repo, "rev-parse", `${fix}^1`);
  } catch {
    out("The fix is the first commit; there is no \u201Cbefore the fix\u201D.");
    return 2;
  }
  const code = fs4.readFileSync(path5.resolve(a.test), "utf8");
  const testPath = path5.relative(repo, path5.resolve(a.test)).startsWith("..") ? `tests/aftershock/${path5.basename(a.test)}` : path5.relative(repo, path5.resolve(a.test));
  const { framework, install } = await detect(repo, a.framework, a.install);
  const runner = new DockerRunner();
  out(`Time travelling ${testPath} \xB7 ${framework} \xB7 ${a.runs} runs per commit`);
  const spec = { repoUrl: repo, framework, install, testPath, testCode: code, runs: a.runs, timeoutMs: 12e4 };
  const before = await runner.run({ ...spec, sha: parent });
  out(`  before the fix ${parent.slice(0, 7)}: ${fmt(before.results)}`);
  const fixRun = before.results.every((r) => r.outcome === "failed") ? await runner.run({ ...spec, sha: fix }) : null;
  if (fixRun) out(`  on the fix     ${fix.slice(0, 7)}: ${fmt(fixRun.results)}`);
  const changedFiles = git(repo, "diff", "--no-ext-diff", "--name-only", parent, fix).split("\n").filter(Boolean);
  const proof = { framework, testCode: code, diff: git(repo, "diff", ...PLAIN_DIFF, "--unified=3", parent, fix), changedFiles };
  const assumed = before.results.map(() => ({ outcome: "passed", durationMs: 0 }));
  const d = decideAdmission(before.results, fixRun?.results ?? assumed, a.runs, proof);
  out(`
${d.status.toUpperCase()}: ${d.reason}`);
  return exitCodeForProve(d.status);
}
var withoutOurs = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("AFTERSHOCK_")));
function runInPlace(repo, framework, testPath, runs) {
  const results = [];
  for (let i = 0; i < runs; i++) {
    const junit2 = path5.join(repo, ".aftershock-out", `junit-${i}.xml`);
    fs4.mkdirSync(path5.dirname(junit2), { recursive: true });
    fs4.rmSync(junit2, { force: true });
    const t0 = Date.now();
    const cmd = frameworkDef(framework).inPlaceCommand(testPath, junit2);
    const r = spawnSync("sh", ["-c", cmd], { cwd: repo, timeout: 12e4, stdio: "ignore", env: withoutOurs() });
    results.push(r.error ? { outcome: "error", durationMs: Date.now() - t0, message: "Test exceeded the time limit" } : parseJUnit(fs4.existsSync(junit2) ? fs4.readFileSync(junit2, "utf8") : "", Date.now() - t0, framework));
  }
  return results;
}
async function whyHere(repo, head, framework) {
  const tooLong = new Promise((_, no) => setTimeout(no, 9e4).unref());
  const { AFTERSHOCK_PR_HEAD: prHead, GITHUB_BASE_REF: baseRef } = process.env;
  const { fixes, hint } = await Promise.race([pastFixesUnder(repo, { framework, head, prHead, baseRef }), tooLong]).catch(() => ({ fixes: [], hint: void 0 }));
  if (hint) out(`
${hint}`);
  if (fixes.length) out(`
This change edits lines that ${fixes.length === 1 ? "a past bug fix" : `${fixes.length} past bug fixes`} put there. For information only:`);
  for (const f of fixes) out(`  ${f.sha.slice(0, 7)}  ${f.date}  ${f.title.slice(0, 90)}
           ${f.files.slice(0, 3).join(", ")}${f.files.length > 3 ? ` and ${f.files.length - 3} more` : ""}`);
  return fixes.map((f) => ({ ...f, title: f.title.slice(0, 300), files: f.files.slice(0, 20) }));
}
async function check(a) {
  const repo = path5.resolve(a.repo);
  const head = git(repo, "rev-parse", `${a.head}^{commit}`);
  const { framework, install } = await detect(repo, a.framework, a.install);
  const files = git(repo, "ls-tree", "-r", "--name-only", head, "--", a.tests).split("\n").filter((f) => f && frameworkDef(framework).isTestFile(f));
  out(`Checking ${files.length} memory test${files.length === 1 ? "" : "s"} at ${head.slice(0, 7)}${a.inPlace ? " in place" : " in Docker"}`);
  const prefix = git(repo, "rev-parse", "--show-prefix");
  const results = [];
  for (const f of files) {
    const runs = a.inPlace ? runInPlace(repo, framework, f, a.runs) : (await new DockerRunner().run({ repoUrl: repo, sha: head, framework, install, testPath: f, testCode: git(repo, "show", `${head}:./${f}`), runs: a.runs, timeoutMs: 12e4 })).results;
    const verdict = prVerdict(runs);
    results.push({ path: `${prefix}${f}`, hash: testHash(git(repo, "show", `${head}:./${f}`)), runs, verdict });
    out(`  ${verdict.toUpperCase().padEnd(12)} ${f}  (${fmt(runs)})`);
  }
  const pastFixes = await whyHere(repo, head, framework);
  if (a.report) {
    const url = process.env.AFTERSHOCK_URL;
    const token = process.env.AFTERSHOCK_TOKEN;
    if (!url || !token) throw new Error("--report needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN");
    const prHead = process.env.AFTERSHOCK_PR_HEAD || void 0;
    const remote = git(repo, "config", "--get", "remote.origin.url");
    const res = await fetch(`${url.replace(/\/$/, "")}/api/v1/checks/report`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ repository: remote.replace(/^.*github\.com[:/]/, "").replace(/\.git$/, ""), pr: a.pr, head: prHead ?? head, prHead: Boolean(prHead), results: results.map(({ path: p, runs, hash }) => ({ path: p, runs, hash })), pastFixes })
    });
    if (!res.ok) throw new Error(`Reporting failed (${res.status}): ${await res.text()}`);
    out("Reported to Aftershock.");
  }
  return exitCodeForCheck(results.map((r) => r.verdict));
}
async function verify(a) {
  const url = process.env.AFTERSHOCK_URL;
  const token = process.env.AFTERSHOCK_TOKEN;
  if (!url || !token) throw new Error("verify needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN. For a local run use: aftershock prove --fix <sha> --test <file>");
  const res = await fetch(`${url.replace(/\/$/, "")}/api/v1/incidents/${a.incident}/verify`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? `Request failed (${res.status})`);
  out(`Time travel started for incident ${a.incident}. Follow it at ${body.url}`);
  return 0;
}
async function main() {
  try {
    const argv = process.argv.slice(2);
    if (!argv.length || argv.some((x) => x === "--help" || x === "-h") || argv[0] === "help") {
      out(helpFor(argv.find((x) => !x.startsWith("-") && x !== "help")));
      process.exit(0);
    }
    if (argv[0] === "--version" || argv[0] === "-v") {
      out(VERSION);
      process.exit(0);
    }
    const a = parseArgs(argv);
    const drill = () => import("./drill");
    const code = a.command === "drill" ? await (await drill()).runDrill(a, out) : a.command === "close" ? await (await import("./close")).runClose(a, out) : a.command === "mcp" ? await (await import("./mcp")).runMcp(a) : a.command === "check" ? await check(a) : a.command === "verify" ? await verify(a) : a.today ? await (await drill()).runProveToday(a, out) : await prove(a);
    process.exit(code);
  } catch (err) {
    process.stderr.write(`aftershock: ${plain(err instanceof Error ? err.message : String(err))}
`);
    process.exit(2);
  }
}
void main();
