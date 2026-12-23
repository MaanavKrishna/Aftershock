import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { renderDrill } from "@/lib/drill/render";
import { quoted } from "@/lib/domain/drill";
import { proveToday } from "@/lib/drill/prove";
import { RepoReader } from "@/lib/drill/repo";
import { CONFIG_PATH, parseRepoConfig } from "@/lib/config/repoConfig";
import { drill, type DrillOptions } from "@/lib/drill/run";
import type { DrillReport } from "@/lib/drill/types";
import { drillUpload } from "@/lib/drill/upload";
import { resolveModelConfig } from "@/lib/model/provider";
import { askModel, commandReviewer, modelReviewer } from "@/lib/reviewers/reviewers";
import type { RunResult } from "@/lib/domain/verdict";
import { isSourcePath, otherFiles } from "@/lib/history/find";
import { DockerWorkspace } from "@/lib/runner/batch";
import { exec } from "@/lib/runner/exec";
import { frameworkDef, type Framework } from "@/lib/runner/frameworks";
import { detectRecipe, type Recipe } from "@/lib/runner/recipe";
import { exitCodeForProve, type Args } from "./args";
import { destination, send, type Destination } from "./upload";

/** Asks before anything leaves the machine. */
export async function goAhead(yes: boolean, out: (s: string) => void): Promise<boolean> {
  if (yes) return true;
  if (!process.stdin.isTTY) {
    out("Add --yes to go ahead. Nothing was sent.");
    return false;
  }
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  // Ctrl+D closes the input without an answer, which is a no.
  const answer = await Promise.race([rl.question("Go ahead? [y/N] "), new Promise<string>((no) => rl.once("close", () => no("")))]);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

/** `--reviewer claude`, or any command that reviews the branch `change` against `main` in its folder. */
export function reviewerFor(name: string, a: { reviews: number; yes: boolean }, out: (s: string) => void): DrillOptions["review"] {
  const cfg = resolveModelConfig(null, process.env);
  if (!cfg) throw new Error("Testing a reviewer needs a model to check its answers. Set ANTHROPIC_API_KEY and try again.");
  const ask = askModel(cfg);
  const builtIn = name === "claude";
  return {
    ask,
    count: a.reviews,
    reviewer: builtIn ? modelReviewer(cfg, ask) : commandReviewer(name, ask),
    confirm: async ({ bugs, good, tokens }) => {
      const what = `${bugs} past changes that introduced a bug and ${good} that did not`;
      out(tokens === null ? `Ready to run your reviewer ${bugs + good} times, on ${what}. Its answers, and the fix for each bug, go to ${cfg.hardModel ?? cfg.model} to check whether it found the bug.` : `Ready to send about ${Math.ceil(tokens / 1000)}k tokens of your code to ${cfg.hardModel ?? cfg.model}: ${what}. Its replies, and the fix for each bug, are then sent to it to check whether it found the bug.`);
      return goAhead(a.yes, out);
    },
  };
}

/**
 * What to run and how, from the repository's files, its settings file and the options, in rising order of weight.
 * `committed`: take the settings from the commit. A coding agent can edit the working copy, and the install command runs with the network on.
 */
export async function recipeFor(dir: string, repo: RepoReader, head: string, a: { dir?: string; framework?: Framework; install?: string }, committed = false): Promise<Recipe> {
  const found = await detectRecipe(repo.reader(head), { within: a.dir });
  // The same settings file the app reads. A person's own run takes it from the working copy, so a change can be tried before it is committed.
  const file = path.join(dir, CONFIG_PATH);
  const settings = committed ? await repo.file(head, CONFIG_PATH) : fs.existsSync(file) ? fs.readFileSync(file, "utf8") : null;
  const config = settings === null ? {} : parseRepoConfig(settings);
  const mine = (a.dir && config.packages?.find((p) => p.path === a.dir)) || config;
  const framework = a.framework ?? mine.framework;
  const install = a.install ?? mine.installCmd;
  return { ...found, ...(framework ? { framework, unsupported: undefined } : {}), ...(install ? { install, custom: true as const } : {}) };
}

export async function prepare(a: { repo: string; head: string; dir?: string; framework?: Framework; install?: string }) {
  const dir = path.resolve(a.repo);
  const repo = new RepoReader(dir);
  const below = await repo.prefix();
  if (below) throw new Error(`This is a folder inside a repository. Run it from the top, with --dir ${below.replace(/\/$/, "")} to test only this folder`);
  const head = await repo.resolve(a.head);
  if (!head) throw new Error(`${a.head} is not a commit in ${dir}`);
  if ((await exec("docker", ["info"], { timeoutMs: 20_000 })).code !== 0) throw new Error("This runs code in Docker, with no network, so it can't touch your machine. Start Docker and try again.");
  const recipe = await recipeFor(dir, repo, head, a);
  const supported = "The drill reads pytest, Vitest and Jest so far";
  if (recipe.unsupported) throw new Error(`This repository tests with ${recipe.unsupported}. ${supported}.`);
  if (!frameworkDef(recipe.framework).suite) throw new Error(`${supported}, not ${frameworkDef(recipe.framework).label}.`);
  return { dir, repo, head, recipe };
}

/** `aftershock drill`: brings back the repository's own past bugs, locally, and shows what catches them. */
export async function runDrill(a: Extract<Args, { command: "drill" }>, out: (s: string) => void): Promise<number> {
  if (a.json) fs.accessSync(path.dirname(path.resolve(a.json)), fs.constants.W_OK); // fail now, not after the drill
  const to = a.upload ? await destination(path.resolve(a.repo)) : null;
  if (to) out(`The result will be sent to ${to.url}: commit ids, titles, dates, pull request numbers, file paths, what noticed each bug, test names and counts. No code and no test output.`);
  if (to && a.from) {
    await upload(readReport(a.from), to, out);
    return 0;
  }
  const { dir, repo, head, recipe } = await prepare(a);
  const review = a.reviewer ? reviewerFor(a.reviewer, a, out) : undefined;
  out(`${path.basename(dir)} at ${head.slice(0, 7)} · ${recipe.framework}${recipe.runtime ? ` ${recipe.runtime}` : ""} · ${recipe.install}`);
  const report = await drill({ dir, name: path.basename(dir), repo, head, recipe, workdir: a.dir, limit: a.limit, commits: a.commits, trace: a.trace, minutes: a.minutes, review, parallel: a.parallel ?? Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))), say: out });
  out(renderDrill(report));
  if (a.json) fs.writeFileSync(path.resolve(a.json), `${JSON.stringify(report, null, 2)}\n`);
  if (to && report.invalid) out("Nothing was uploaded.");
  else if (to) {
    await upload(report, to, out).catch(async (err: Error) => {
      // The drill took minutes, so it is never lost to a wrong token or a dropped connection.
      const file = path.resolve(a.json ?? path.join(dir, await repo.gitPath("aftershock"), "drill.json"));
      if (!a.json) {
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, `${JSON.stringify(report, null, 2)}\n`);
      }
      throw new Error(`The drill is done, but it wasn't uploaded: ${err.message}\nTo try again without running it: aftershock drill --upload --from ${quoted(file)}${a.repo === "." ? "" : ` --repo ${quoted(a.repo)}`}`);
    });
  }
  return report.invalid ? 2 : 0;
}

async function upload(report: DrillReport, to: Destination, out: (s: string) => void): Promise<void> {
  const r = await send<{ url: string; duplicate: boolean }>(to, drillUpload(report, to.repository));
  out(`\n${r.duplicate ? "This drill was already there" : "Uploaded"}: ${r.url}`);
}

/** A report saved by `aftershock drill --json`. */
export function readReport(file: string): DrillReport {
  const report = JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as Partial<DrillReport>;
  if (!Array.isArray(report.results)) throw new Error(`${file} is not a drill report. Make one with: aftershock drill --json report.json`);
  if (report.invalid) throw new Error(`The drill in ${file} could not run, so there is nothing in it: ${report.invalid}`);
  return report as DrillReport;
}

/** `aftershock prove --today`: proves a test on today's code, with one past fix undone and in place. */
export async function runProveToday(a: Extract<Args, { command: "prove" }>, out: (s: string) => void): Promise<number> {
  const { dir, repo, head, recipe } = await prepare({ ...a, head: "HEAD" });
  const sha = await repo.resolve(a.fix);
  const parent = sha && (await repo.parentOf(sha));
  if (!sha || !parent) throw new Error(`${a.fix} is not a commit with one before it`);
  const file = path.resolve(a.test);
  const inside = path.relative(fs.realpathSync(dir), fs.realpathSync(file));
  if (inside.startsWith("..")) throw new Error("Put the test inside the repository, where its other tests are");
  const changed = await repo.changed(parent, sha);
  const sources = changed.filter((f) => isSourcePath(recipe.framework, f));
  if (!sources.length) throw new Error(`${a.fix} changes no source files`);
  out(`Proving ${inside} on today's code · ${recipe.framework} · ${a.runs} runs with the fix undone and ${a.runs} with it`);
  const opened = await DockerWorkspace.open({ repo: dir, sha: head, recipe, workdir: a.dir });
  if ("error" in opened) throw new Error(`${opened.error}\n${opened.log.slice(-1_500)}`);
  try {
    const p = await proveToday(opened.workspace, { repo, head, framework: recipe.framework, fix: { sha, parent, sources, others: otherFiles(recipe.framework, changed) }, test: { path: inside, content: fs.readFileSync(file, "utf8") }, runs: a.runs });
    const show = (l: RunResult[]) => l.map((r) => `${r.outcome}${r.message ? ` (${r.message.slice(0, 160)})` : ""}`).join("\n    ");
    if (p.undone.length) out(`  fix undone:\n    ${show(p.undone)}`);
    if (p.today.length) out(`  today:\n    ${show(p.today)}`);
    out(`\n${p.status.toUpperCase()}: ${p.reason}`);
    return exitCodeForProve(p.status);
  } finally {
    await opened.workspace.close();
  }
}
