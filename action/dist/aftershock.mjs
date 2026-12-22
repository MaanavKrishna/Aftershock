#!/usr/bin/env node

// cli/aftershock.ts
import { execFileSync, spawnSync } from "node:child_process";
import fs4 from "node:fs";
import path5 from "node:path";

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
  sandboxImage: "vercel/sandbox/python:3.14",
  setup: (install) => `${pythonVenv} && . .venv/bin/activate && ${install} && (python -c 'import pytest' 2>/dev/null || pip install -q pytest)`,
  command: (t, j) => `. .venv/bin/activate && python -m pytest -q -p no:cacheprovider ${q(t)} --junitxml=${q(j)}`,
  inPlaceCommand: (t, j) => `python -m pytest -q -p no:cacheprovider ${q(t)} --junitxml=${q(j)}`,
  suite: (j, { files = [], args = "" }) => {
    const run = (extra) => `python -m pytest -q -p no:cacheprovider -o junit_family=xunit1 --junitxml=${q(j)} ${extra} ${args} ${files.map(q).join(" ")}`;
    return `. .venv/bin/activate && (${run("")}; s=$?; [ $s -ne 4 ] || ${run("-o addopts=")})`;
  },
  isTestFile: (p) => /(^|\/)(test_[^/]+|[^/]+_test)\.py$/.test(p),
  isSetupFile: (p) => /(^|\/)conftest\.py$/.test(p),
  definesTest: (code) => /^\s*(async\s+)?def test_\w+\s*\(/m.test(code),
  testName: (code) => code.match(/def (test_\w+)/)?.[1],
  checkDraftPath: (p, dir) => under(p, dir) ?? (/^(test_\w+|\w+_test)\.py$/.test(p.split("/").pop()) ? null : "pytest drafts must be test_*.py files"),
  draftHint: (dir) => `${dir}/test_<name>.py`,
  defaultTestDir: "tests/aftershock",
  lockfiles: ["requirements.txt", "requirements-dev.txt", "pyproject.toml", "poetry.lock", "uv.lock", "Pipfile.lock", "setup.py", "setup.cfg"]
};
var js = (id) => ({
  id,
  label: id,
  language: "TypeScript",
  dockerImage: "node:22-slim",
  sandboxImage: "vercel/sandbox/node:22",
  setup: (install) => id === "jest" ? `${install} && npm install --no-save --no-audit --no-fund jest-junit` : install,
  command: (t, j) => id === "vitest" ? `npx vitest run ${q(t)} --reporter=junit --outputFile=${q(j)}` : `JEST_JUNIT_OUTPUT_FILE=${q(j)} npx jest ${q(t)} --ci --reporters=default --reporters=jest-junit`,
  inPlaceCommand: (t, j) => id === "vitest" ? `npx vitest run ${q(t)} --reporter=junit --outputFile=${q(j)}` : `JEST_JUNIT_OUTPUT_FILE=${q(j)} npx jest ${q(t)} --ci --reporters=default --reporters=jest-junit`,
  suite: (j, { files = [], args = "" }) => id === "vitest" ? `npx vitest run --reporter=junit --outputFile=${q(j)} --coverage.enabled=false ${args} ${files.map(q).join(" ")}` : `JEST_JUNIT_OUTPUT_FILE=${q(j)} JEST_JUNIT_ADD_FILE_ATTRIBUTE=true npx jest --ci --coverage=false --reporters=default --reporters=jest-junit ${args} ${files.map(q).join(" ")}`,
  isTestFile: (p) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(p) || /(^|\/)__tests__\/.+\.[cm]?[jt]sx?$/.test(p),
  isSetupFile: (p) => /(vitest|jest)\.config\.[cm]?[jt]s$/.test(p) || /(^|\/)setup(Tests)?\.[jt]s$/.test(p),
  definesTest: (code) => /\b(test|it)(\.each\([^)]*\))?\s*\(/.test(code),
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
  prove: ["--fix", "--test", "--repo", "--framework", "--install", "--runs"],
  check: ["--head", "--repo", "--tests", "--framework", "--install", "--runs", "--in-place", "--pr", "--report"],
  verify: []
};
var BOOL = /* @__PURE__ */ new Set(["--in-place", "--report"]);
function parseArgs(argv) {
  const [command, ...rest] = argv;
  if (!command || !(command in FLAGS)) throw new Error(`Unknown command: ${command ?? "(none)"}. Use prove, check or verify.`);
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
  if (command === "verify") {
    const m = positional[0]?.match(/^[A-Za-z]+-(\d+)$|^(\d+)$/);
    if (!m) throw new Error("verify needs an incident like INC-12");
    return { command: "verify", incident: Number(m[1] ?? m[2]) };
  }
  if (command === "prove") {
    if (!str("--fix")) throw new Error("prove needs --fix <commit>");
    if (!str("--test")) throw new Error("prove needs --test <path to the test file>");
    return { command: "prove", fix: str("--fix"), test: str("--test"), repo: str("--repo") ?? ".", framework, install: str("--install"), runs };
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

// lib/runner/exec.ts
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
var TAIL = 16e3;
function exec(cmd, args, opts) {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out2 = "";
    const take = (b) => {
      out2 = (out2 + b.toString("utf8")).slice(-(opts.tail ?? TAIL));
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      opts.onTimeout?.();
      child.kill("SIGKILL");
    }, opts.timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out: out2, timedOut, ms: Date.now() - started });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, out: String(err), timedOut, ms: Date.now() - started });
    });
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
        try {
          fs.chmodSync(p, 448);
        } catch {
        }
        if (e.isDirectory() && !e.isSymbolicLink()) walk(p);
      }
    };
    fs.chmodSync(dir, 448);
    walk(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

// lib/runner/checkout.ts
var isLocal = (url) => url.startsWith("/") || url.startsWith("file://");
async function exportCommit(repoUrl, sha, token, dest) {
  if (!/^[0-9a-f]{7,40}$/i.test(sha) && !/^[A-Za-z0-9._/-]{1,100}$/.test(sha)) throw new Error("Invalid commit reference");
  let gitDir;
  if (isLocal(repoUrl)) {
    gitDir = repoUrl.replace(/^file:\/\//, "");
  } else {
    const cache = path2.join(os.homedir(), ".cache", "aftershock", "repos", createHash("sha1").update(repoUrl).digest("hex"));
    const auth = token ? ["-c", `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`] : [];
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
  const archive = path2.join(dest, "..", `${path2.basename(dest)}.tar`);
  const a = await exec("git", ["-C", gitDir, "archive", "--format=tar", "-o", archive, sha], { timeoutMs: 12e4 });
  if (a.code !== 0) throw new Error(`Commit ${sha} does not exist in the repository`);
  fs2.mkdirSync(dest, { recursive: true });
  const x = await exec("tar", ["-xf", archive, "-C", dest], { timeoutMs: 12e4 });
  fs2.rmSync(archive, { force: true });
  if (x.code !== 0) throw new Error("Could not unpack the commit");
}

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
function attr(tag, name) {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? unescape(m[1]) : void 0;
}
function reason(short, body) {
  if (short && short !== "Failed") return short;
  const lines = unescape(body ?? "").replace(/\u001b\[[\d;]*m/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^(===|---|at\s|FAIL\b|PASS\b|exit status)/.test(l));
  const first = lines.find((l) => /^panic:/.test(l)) ?? lines[0];
  if (!first) return "failed";
  const compared = lines.filter((l) => /^(Expected|Received)( \w+)*:/.test(l) && l !== first).slice(0, 2);
  return [first, ...compared].join(" \xB7 ").slice(0, 600);
}
function parseJUnit(xml, durationMs, framework) {
  const cases = xml.match(/<testcase\b[\s\S]*?(?:\/>|<\/testcase>)/g) ?? [];
  if (cases.length === 0) {
    const suiteErr = xml.match(/<testsuite\b[^>]*\serrors="([1-9]\d*)"/);
    return { outcome: "error", durationMs, message: suiteErr ? "The test file failed to load" : "No test ran" };
  }
  for (const c of cases) {
    const err = c.match(/<error\b[^>]*>/);
    if (err) {
      const message = attr(err[0], "message") ?? "Test errored before running";
      if (framework === "playwright" && !/browserType\.launch|Executable doesn't exist|webServer|ERR_CONNECTION_REFUSED|Cannot find (module|package)/.test(message)) return { outcome: "failed", durationMs, message: message.slice(0, 600) };
      const lines = message === "collection failure" ? unescape(c.match(/<error\b[^>]*>([\s\S]*?)<\/error>/)?.[1] ?? "").split("\n").map((l) => l.trim()).filter(Boolean) : [];
      const why = lines.filter((l) => /^E\s/.test(l)).at(-1)?.replace(/^E\s+/, "") ?? lines.at(-1);
      return { outcome: "error", durationMs, message: why ? `${message}: ${why.slice(0, 300)}` : message };
    }
    if (/<skipped\b/.test(c)) return { outcome: "error", durationMs, message: "The test was skipped" };
  }
  for (const c of cases) {
    const f = c.match(/<failure\b[^>]*>/);
    if (f) {
      const body = c.match(/<failure\b[^>]*>([\s\S]*?)<\/failure>/)?.[1];
      return { outcome: "failed", durationMs, message: reason(attr(f[0], "message"), body) };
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
      const target = path4.join(work, testPath);
      fs3.mkdirSync(path4.dirname(target), { recursive: true });
      fs3.writeFileSync(target, spec.testCode);
      const files = [...(spec.overlay ?? []).map((o) => ({ ...o, base: work })), ...(frameworkDef(spec.framework).supportFiles ?? []).map((o) => ({ ...o, base: pkg }))];
      for (const o of files) {
        const file = path4.join(o.base, safeTestPath(o.path));
        fs3.mkdirSync(path4.dirname(file), { recursive: true });
        fs3.writeFileSync(file, o.content);
      }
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
        const file = path4.join(pkg, junit2);
        results.push(parseJUnit(fs3.existsSync(file) ? fs3.readFileSync(file, "utf8") : "", r.ms, spec.framework));
      }
      return { installOk: true, results, log: redactToken(logs.join("\n\n"), spec.token), cpuMs: testMs, wallMs: Date.now() - started };
    } finally {
      removeTree(base);
    }
  }
};

// lib/runner/recipe.ts
var has = async (read, f) => await read(f) !== null;
async function firstOf(read, files) {
  for (const f of files) if (await has(read, f)) return f;
  return null;
}
var corepack = (cmd) => `export COREPACK_ENABLE_DOWNLOAD_PROMPT=0 PATH="$HOME/.aftershock-bin:$PATH" && mkdir -p "$HOME/.aftershock-bin" && corepack enable --install-directory "$HOME/.aftershock-bin" && ${cmd}`;
async function nodeInstall(read, pkg) {
  const pm = pkg.packageManager?.split("@")[0];
  if (pm === "pnpm" || !pm && await has(read, "pnpm-lock.yaml")) return corepack("pnpm install --frozen-lockfile");
  if (pm === "yarn" || !pm && await has(read, "yarn.lock")) {
    const berry = /^yarn@[2-9]/.test(pkg.packageManager ?? "") || await has(read, ".yarnrc.yml");
    return corepack(`yarn install ${berry ? "--immutable" : "--frozen-lockfile"}`);
  }
  if (pm === "bun" || await firstOf(read, ["bun.lock", "bun.lockb"])) return "npx --yes bun install --frozen-lockfile";
  return await firstOf(read, ["package-lock.json", "npm-shrinkwrap.json"]) ? "npm ci" : "npm install";
}
var NODE_DEFAULT = 22;
async function nodeRuntime(read, pkg) {
  const pinned = (await read(".nvmrc") ?? await read(".node-version") ?? "").trim().match(/^v?(\d+)/)?.[1];
  if (pinned) return Number(pinned) >= 18 && Number(pinned) !== NODE_DEFAULT ? pinned : void 0;
  const range = pkg.engines?.node;
  if (!range) return void 0;
  const majors = range.split("||").map((alt) => {
    const low = Number(alt.match(/(?:>=|\^|~)?\s*v?(\d+)/)?.[1] ?? 0);
    const open = />=/.test(alt) && !/</.test(alt);
    return { low, fits: open ? low <= NODE_DEFAULT : low === NODE_DEFAULT || /</.test(alt) && low <= NODE_DEFAULT && Number(alt.match(/<\s*v?(\d+)/)?.[1] ?? 0) > NODE_DEFAULT };
  });
  if (majors.some((m) => m.fits || m.low === 0)) return void 0;
  return String(Math.max(...majors.map((m) => m.low)));
}
var OTHER_RUNNERS = [["mocha", "Mocha"], ["ava", "AVA"], ["tap", "tap"], ["jasmine", "Jasmine"], ["uvu", "uvu"]];
async function nodeRecipe(read, raw) {
  let pkg = {};
  try {
    pkg = JSON.parse(raw);
  } catch {
  }
  const deps = { ...pkg.dependencies, ...pkg.devDependencies };
  const scripts = Object.entries(pkg.scripts ?? {}).filter(([k]) => /^(test|unit)/.test(k)).map(([, v]) => v);
  const runs = (tool) => scripts.some((s) => new RegExp(`\\b${tool}\\b`).test(s));
  const base = { install: await nodeInstall(read, pkg), language: "TypeScript", runtime: await nodeRuntime(read, pkg) };
  if (deps["@playwright/test"] && !deps.vitest && !deps.jest) {
    const cfg = await read("playwright.config.ts") ?? await read("playwright.config.js") ?? "";
    const dir = cfg.match(/testDir\s*:\s*["'`]\.?\/?([^"'`]*?)\/?["'`]/)?.[1];
    return { framework: "playwright", ...base, testDir: dir ? `${dir}/aftershock` : "e2e/aftershock" };
  }
  const framework = deps.vitest && !(runs("jest") && !runs("vitest")) ? "vitest" : "jest";
  const config = scripts.filter((s) => s.includes(framework)).map((s) => s.match(/(?:--config|-c)[= ]([\w./-]+)/)?.[1]).find(Boolean);
  const other = !deps.vitest && !deps.jest && !runs("jest") ? OTHER_RUNNERS.find(([d]) => deps[d])?.[1] : void 0;
  return { framework, ...base, ...config ? { testArgs: `--config ${config}` } : {}, ...other ? { unsupported: other } : {} };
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
function pythonRuntime(constraint, pin) {
  const pinned = pin?.trim().match(/^3\.(\d+)/)?.[1];
  const DEFAULT = 12;
  let minor = pinned ? Number(pinned) : DEFAULT;
  if (!pinned && constraint) {
    const low = Number(constraint.match(/>=?\s*3\.(\d+)/)?.[1] ?? 0);
    const high = constraint.match(/<(=?)\s*3\.(\d+)/);
    const top = high ? Number(high[2]) - (high[1] ? 0 : 1) : Infinity;
    minor = Math.max(Math.min(DEFAULT, top), low);
  }
  return minor === DEFAULT || minor < 8 ? void 0 : `3.${minor}`;
}
var pretendVersion = (name) => `export SETUPTOOLS_SCM_PRETEND_VERSION_FOR_${name.replace(/[-_.]+/g, "_").toUpperCase()}=99.0.0 PDM_BUILD_SCM_VERSION=99.0.0`;
async function pythonRecipe(read) {
  const toml = await read("pyproject.toml");
  const base = { framework: "pytest", language: "Python" };
  const constraint = toml?.match(/^\s*requires-python\s*=\s*["']([^"']+)["']/m)?.[1] ?? toml?.match(/^\s*python\s*=\s*["']([^"']+)["']/m)?.[1]?.replace(/^\^/, ">=");
  const runtime = pythonRuntime(constraint, await read(".python-version"));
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
  const extras = toml ? tomlKeys(toml, "project.optional-dependencies").filter((k) => TEST_GROUP.test(k)) : [];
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
async function detectRecipe(read) {
  const pkg = await read("package.json");
  const python = async () => pythonRecipe(read);
  if (pkg) {
    const node = await nodeRecipe(read, pkg);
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
    /(?:^|\s)([\w$]+) is not defined/
  ],
  load: /failed to load/i
};
var PATTERNS = {
  pytest: {
    names: [
      /No module named ['"]([\w.]+)['"]/,
      /cannot import name ['"](\w+)['"]/,
      /name ['"](\w+)['"] is not defined/,
      /^(?![\s\S]*'NoneType' object has no attribute)[\s\S]*has no attribute ['"](\w+)['"]/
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
    if (/^\s*(import|from|export)\b|\brequire(_relative)?\b|\bimport\(/.test(line)) return line;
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
  const section = sections.find((s) => s.split("\n").some((l) => l === `+++ b/${file}` || l === `+++ ${file}`)) ?? "";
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

// cli/aftershock.ts
var out = (s) => process.stdout.write(s + "\n");
var git = (repo, ...a) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }).trim();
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
  const changedFiles = git(repo, "diff", "--name-only", parent, fix).split("\n").filter(Boolean);
  const proof = { framework, testCode: code, diff: git(repo, "diff", "--unified=3", parent, fix), changedFiles };
  const assumed = before.results.map(() => ({ outcome: "passed", durationMs: 0 }));
  const d = decideAdmission(before.results, fixRun?.results ?? assumed, a.runs, proof);
  out(`
${d.status.toUpperCase()}: ${d.reason}`);
  return exitCodeForProve(d.status);
}
function runInPlace(repo, framework, testPath, runs) {
  const results = [];
  for (let i = 0; i < runs; i++) {
    const junit2 = path5.join(repo, ".aftershock-out", `junit-${i}.xml`);
    fs4.mkdirSync(path5.dirname(junit2), { recursive: true });
    fs4.rmSync(junit2, { force: true });
    const t0 = Date.now();
    const cmd = frameworkDef(framework).inPlaceCommand(testPath, junit2);
    const r = spawnSync("sh", ["-c", cmd], { cwd: repo, timeout: 12e4, stdio: "ignore" });
    results.push(r.error ? { outcome: "error", durationMs: Date.now() - t0, message: "Test exceeded the time limit" } : parseJUnit(fs4.existsSync(junit2) ? fs4.readFileSync(junit2, "utf8") : "", Date.now() - t0, framework));
  }
  return results;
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
  if (a.report) {
    const url = process.env.AFTERSHOCK_URL;
    const token = process.env.AFTERSHOCK_TOKEN;
    if (!url || !token) throw new Error("--report needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN");
    const prHead = process.env.AFTERSHOCK_PR_HEAD || void 0;
    const remote = git(repo, "config", "--get", "remote.origin.url");
    const res = await fetch(`${url.replace(/\/$/, "")}/api/v1/checks/report`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ repository: remote.replace(/^.*github\.com[:/]/, "").replace(/\.git$/, ""), pr: a.pr, head: prHead ?? head, prHead: Boolean(prHead), results: results.map(({ path: p, runs, hash }) => ({ path: p, runs, hash })) })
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
    const a = parseArgs(process.argv.slice(2));
    const code = a.command === "prove" ? await prove(a) : a.command === "check" ? await check(a) : await verify(a);
    process.exit(code);
  } catch (err) {
    process.stderr.write(`aftershock: ${err instanceof Error ? err.message : String(err)}
`);
    process.exit(2);
  }
}
void main();
