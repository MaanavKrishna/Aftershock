import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { renderDrill } from "@/lib/drill/render";
import { RepoReader } from "@/lib/drill/repo";
import { CONFIG_PATH, parseRepoConfig } from "@/lib/config/repoConfig";
import { drill } from "@/lib/drill/run";
import { exec } from "@/lib/runner/exec";
import { frameworkDef } from "@/lib/runner/frameworks";
import { detectRecipe } from "@/lib/runner/recipe";
import type { Args } from "./args";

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
  out(`${path.basename(dir)} at ${head.slice(0, 7)} · ${recipe.framework}${recipe.runtime ? ` ${recipe.runtime}` : ""} · ${recipe.install}`);
  const report = await drill({ dir, name: path.basename(dir), repo, head, recipe, workdir: a.dir, limit: a.limit, commits: a.commits, trace: a.trace, parallel: a.parallel ?? Math.max(1, Math.min(4, Math.floor(os.cpus().length / 2))), say: out });
  if (a.json) fs.writeFileSync(path.resolve(a.json), `${JSON.stringify(report, null, 2)}\n`);
  out(renderDrill(report));
  return report.invalid ? 2 : 0;
}
