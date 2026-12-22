import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { renderDrill } from "@/lib/drill/render";
import { RepoReader } from "@/lib/drill/repo";
import { CONFIG_PATH, parseRepoConfig } from "@/lib/config/repoConfig";
import { drill, type DrillOptions } from "@/lib/drill/run";
import { resolveModelConfig } from "@/lib/model/provider";
import { askModel, commandReviewer, modelReviewer } from "@/lib/reviewers/reviewers";
import { exec } from "@/lib/runner/exec";
import { frameworkDef } from "@/lib/runner/frameworks";
import { detectRecipe } from "@/lib/runner/recipe";
import type { Args } from "./args";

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
      out(tokens === null ? `Ready to run your reviewer ${bugs + good} times, on ${what}. Its answers are checked by ${cfg.hardModel ?? cfg.model}.` : `Ready to send about ${Math.ceil(tokens / 1000)}k tokens of your code to ${cfg.hardModel ?? cfg.model}: ${what}. Replies and checks add to that.`);
      if (a.yes) return true;
      if (!process.stdin.isTTY) {
        out("Add --yes to go ahead. Nothing was sent.");
        return false;
      }
      const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
      const answer = await rl.question("Go ahead? [y/N] ");
      rl.close();
      return /^y(es)?$/i.test(answer.trim());
    },
  };
}

/** `aftershock drill`: brings back the repository's own past bugs, locally, and shows what catches them. */
export async function runDrill(a: Extract<Args, { command: "drill" }>, out: (s: string) => void): Promise<number> {
  const dir = path.resolve(a.repo);
  const repo = new RepoReader(dir);
  const head = await repo.resolve(a.head);
  if (!head) throw new Error(`${a.head} is not a commit in ${dir}`);
  if ((await exec("docker", ["info"], { timeoutMs: 20_000 })).code !== 0) throw new Error("The drill runs old code in Docker, with no network, so it can't touch your machine. Start Docker and try again.");
  const found = await detectRecipe(repo.reader(head, a.dir));
  // The same settings file the app reads, from the working copy so a change can be tried before it is committed.
  const file = path.join(dir, CONFIG_PATH);
  const config = fs.existsSync(file) ? parseRepoConfig(fs.readFileSync(file, "utf8")) : {};
  const mine = (a.dir && config.packages?.find((p) => p.path === a.dir)) || config;
  const framework = a.framework ?? mine.framework;
  const install = a.install ?? mine.installCmd;
  const recipe = { ...found, ...(framework ? { framework, unsupported: undefined } : {}), ...(install ? { install } : {}) };
  if (recipe.unsupported) throw new Error(`This repository tests with ${recipe.unsupported}. The drill reads pytest, Vitest and Jest so far.`);
  if (!frameworkDef(recipe.framework).suite) throw new Error(`The drill reads pytest, Vitest and Jest so far, not ${frameworkDef(recipe.framework).label}.`);
  const review = a.reviewer ? reviewerFor(a.reviewer, a, out) : undefined;
  out(`${path.basename(dir)} at ${head.slice(0, 7)} · ${recipe.framework}${recipe.runtime ? ` ${recipe.runtime}` : ""} · ${recipe.install}`);
  const report = await drill({ dir, name: path.basename(dir), repo, head, recipe, workdir: a.dir, limit: a.limit, commits: a.commits, trace: a.trace, minutes: a.minutes, review, parallel: a.parallel ?? Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))), say: out });
  if (a.json) fs.writeFileSync(path.resolve(a.json), `${JSON.stringify(report, null, 2)}\n`);
  out(renderDrill(report));
  return report.invalid ? 2 : 0;
}
