import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { VERSION } from "@/lib/version";
import { parseArgs, exitCodeForCheck, exitCodeForProve, type Framework } from "./args";
import { helpFor } from "./help";
import { PLAIN_DIFF } from "@/lib/drill/repo";
import { cleanEnv } from "@/lib/runner/exec";
import { DockerRunner } from "@/lib/runner/docker";
import { frameworkDef } from "@/lib/runner/frameworks";
import { detectRecipe } from "@/lib/runner/recipe";
import { parseJUnit } from "@/lib/runner/junit";
import { testHash } from "@/lib/domain/testHash";
import { decideAdmission } from "@/lib/domain/admission";
import { prVerdict, type RunResult } from "@/lib/domain/verdict";
import { pastFixesUnder, type PastFix } from "@/lib/history/touched";

/** Commit titles, test names and model replies are printed as they come, so nothing in them may control the terminal. */
const plain = (s: string) => s.replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g, "");
const out = (s: string) => process.stdout.write(plain(s) + "\n");
const git = (repo: string, ...a: string[]) => execFileSync("git", ["-C", repo, ...a], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, env: cleanEnv() }).trim();

async function detect(repo: string, framework?: Framework, install?: string): Promise<{ framework: Framework; install: string }> {
  const read = async (f: string) => (fs.existsSync(path.join(repo, f)) ? fs.readFileSync(path.join(repo, f), "utf8") : null);
  const found = await detectRecipe(read);
  if (framework) return { framework, install: install ?? (framework === found.framework ? found.install : framework === "pytest" ? "pip install -r requirements.txt" : "npm ci") };
  return { framework: found.framework, install: install ?? found.install };
}

const fmt = (rs: RunResult[]) => rs.map((r) => (r.outcome === "passed" ? "pass" : r.outcome === "failed" ? "FAIL" : "error")).join(" ");

async function prove(a: Extract<ReturnType<typeof parseArgs>, { command: "prove" }>) {
  const repo = path.resolve(a.repo);
  const fix = git(repo, "rev-parse", `${a.fix}^{commit}`);
  let parent: string;
  try {
    parent = git(repo, "rev-parse", `${fix}^1`);
  } catch {
    out("The fix is the first commit; there is no “before the fix”.");
    return 2;
  }
  const code = fs.readFileSync(path.resolve(a.test), "utf8");
  const testPath = path.relative(repo, path.resolve(a.test)).startsWith("..") ? `tests/aftershock/${path.basename(a.test)}` : path.relative(repo, path.resolve(a.test));
  const { framework, install } = await detect(repo, a.framework, a.install);
  const runner = new DockerRunner();
  out(`Time travelling ${testPath} · ${framework} · ${a.runs} runs per commit`);
  const spec = { repoUrl: repo, framework, install, testPath, testCode: code, runs: a.runs, timeoutMs: 120_000 };
  const before = await runner.run({ ...spec, sha: parent });
  out(`  before the fix ${parent.slice(0, 7)}: ${fmt(before.results)}`);
  const fixRun = before.results.every((r) => r.outcome === "failed") ? await runner.run({ ...spec, sha: fix }) : null;
  if (fixRun) out(`  on the fix     ${fix.slice(0, 7)}: ${fmt(fixRun.results)}`);
  const changedFiles = git(repo, "diff", "--no-ext-diff", "--name-only", parent, fix).split("\n").filter(Boolean);
  const proof = { framework, testCode: code, diff: git(repo, "diff", ...PLAIN_DIFF, "--unified=3", parent, fix), changedFiles };
  // Without a run on the fix, judge the failure before it: the reason matters more than the missing runs.
  const assumed = before.results.map(() => ({ outcome: "passed" as const, durationMs: 0 }));
  const d = decideAdmission(before.results, fixRun?.results ?? assumed, a.runs, proof);
  out(`\n${d.status.toUpperCase()}: ${d.reason}`);
  return exitCodeForProve(d.status);
}

/** Tests get no access to our token. A test, or something it installs, could otherwise report results of its own. */
const withoutOurs = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("AFTERSHOCK_"))) as NodeJS.ProcessEnv;

function runInPlace(repo: string, framework: Framework, testPath: string, runs: number): RunResult[] {
  const results: RunResult[] = [];
  for (let i = 0; i < runs; i++) {
    const junit = path.join(repo, ".aftershock-out", `junit-${i}.xml`);
    fs.mkdirSync(path.dirname(junit), { recursive: true });
    fs.rmSync(junit, { force: true });
    const t0 = Date.now();
    const cmd = frameworkDef(framework).inPlaceCommand(testPath, junit);
    const r = spawnSync("sh", ["-c", cmd], { cwd: repo, timeout: 120_000, stdio: "ignore", env: withoutOurs() });
    results.push(r.error ? { outcome: "error", durationMs: Date.now() - t0, message: "Test exceeded the time limit" } : parseJUnit(fs.existsSync(junit) ? fs.readFileSync(junit, "utf8") : "", Date.now() - t0, framework));
  }
  return results;
}

/** Says which past bug fixes wrote the lines this change edits. Never stops or changes a check: any trouble means saying nothing. */
async function whyHere(repo: string, head: string, framework: Framework): Promise<PastFix[]> {
  const tooLong = new Promise<never>((_, no) => setTimeout(no, 90_000).unref());
  const { AFTERSHOCK_PR_HEAD: prHead, GITHUB_BASE_REF: baseRef } = process.env;
  const { fixes, hint } = await Promise.race([pastFixesUnder(repo, { framework, head, prHead, baseRef }), tooLong]).catch(() => ({ fixes: [], hint: undefined }));
  if (hint) out(`\n${hint}`);
  if (fixes.length) out(`\nThis change edits lines that ${fixes.length === 1 ? "a past bug fix" : `${fixes.length} past bug fixes`} put there. For information only:`);
  for (const f of fixes) out(`  ${f.sha.slice(0, 7)}  ${f.date}  ${f.title.slice(0, 90)}\n           ${f.files.slice(0, 3).join(", ")}${f.files.length > 3 ? ` and ${f.files.length - 3} more` : ""}`);
  return fixes.map((f) => ({ ...f, title: f.title.slice(0, 300), files: f.files.slice(0, 20) }));
}

async function check(a: Extract<ReturnType<typeof parseArgs>, { command: "check" }>) {
  const repo = path.resolve(a.repo);
  const head = git(repo, "rev-parse", `${a.head}^{commit}`);
  const { framework, install } = await detect(repo, a.framework, a.install);
  const files = git(repo, "ls-tree", "-r", "--name-only", head, "--", a.tests).split("\n").filter((f) => f && frameworkDef(framework).isTestFile(f));
  out(`Checking ${files.length} memory test${files.length === 1 ? "" : "s"} at ${head.slice(0, 7)}${a.inPlace ? " in place" : " in Docker"}`);
  // Aftershock knows tests by their path from the repository root, which may be above this package.
  const prefix = git(repo, "rev-parse", "--show-prefix");
  const results: { path: string; hash: string; runs: RunResult[]; verdict: ReturnType<typeof prVerdict> }[] = [];
  for (const f of files) {
    const runs = a.inPlace ? runInPlace(repo, framework, f, a.runs) : (await new DockerRunner().run({ repoUrl: repo, sha: head, framework, install, testPath: f, testCode: git(repo, "show", `${head}:./${f}`), runs: a.runs, timeoutMs: 120_000 })).results;
    const verdict = prVerdict(runs);
    results.push({ path: `${prefix}${f}`, hash: testHash(git(repo, "show", `${head}:./${f}`)), runs, verdict });
    out(`  ${verdict.toUpperCase().padEnd(12)} ${f}  (${fmt(runs)})`);
  }
  const pastFixes = await whyHere(repo, head, framework);
  if (a.report) {
    const url = process.env.AFTERSHOCK_URL;
    const token = process.env.AFTERSHOCK_TOKEN;
    if (!url || !token) throw new Error("--report needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN");
    // Actions checks out a merge commit; the pull request is known by its own head.
    const prHead = process.env.AFTERSHOCK_PR_HEAD || undefined;
    const remote = git(repo, "config", "--get", "remote.origin.url");
    const res = await fetch(`${url.replace(/\/$/, "")}/api/v1/checks/report`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ repository: remote.replace(/^.*github\.com[:/]/, "").replace(/\.git$/, ""), pr: a.pr, head: prHead ?? head, prHead: Boolean(prHead), results: results.map(({ path: p, runs, hash }) => ({ path: p, runs, hash })), pastFixes }),
    });
    if (!res.ok) throw new Error(`Reporting failed (${res.status}): ${await res.text()}`);
    out("Reported to Aftershock.");
  }
  return exitCodeForCheck(results.map((r) => r.verdict));
}

async function verify(a: Extract<ReturnType<typeof parseArgs>, { command: "verify" }>) {
  const url = process.env.AFTERSHOCK_URL;
  const token = process.env.AFTERSHOCK_TOKEN;
  if (!url || !token) throw new Error("verify needs AFTERSHOCK_URL and AFTERSHOCK_TOKEN. For a local run use: aftershock prove --fix <sha> --test <file>");
  const res = await fetch(`${url.replace(/\/$/, "")}/api/v1/incidents/${a.incident}/verify`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
  const body = (await res.json()) as { status?: string; url?: string; error?: string };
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
    // Loaded only when needed. The GitHub Action never runs these, so its bundle leaves them out (see build:action).
    const drill = () => import("./drill");
    const code = a.command === "drill" ? await (await drill()).runDrill(a, out) : a.command === "close" ? await (await import("./close")).runClose(a, out) : a.command === "mcp" ? await (await import("./mcp")).runMcp(a) : a.command === "check" ? await check(a) : a.command === "verify" ? await verify(a) : a.today ? await (await drill()).runProveToday(a, out) : await prove(a);
    process.exit(code);
  } catch (err) {
    process.stderr.write(`aftershock: ${plain(err instanceof Error ? err.message : String(err))}\n`);
    process.exit(2);
  }
}

void main();
