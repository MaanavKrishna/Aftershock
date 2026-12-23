/**
 * Runs Close on every gap of the pilot that hadn't been tried. Each question to a model is written to a file and its
 * answer read from another, so the engine and prompts are the real ones whichever way the models are reached.
 *
 *   node closeBench.mjs <pilot folder> <drill results folders, newest first, comma separated> <work folder> [repo...]
 */
import fs from "node:fs";
import path from "node:path";
import { readBrief } from "@/lib/close/brief";
import { closeGap, planTest, readBaseline, type Closed, type Plan } from "@/lib/close/close";
import { RepoReader } from "@/lib/drill/repo";
import { buildsFirst, installer } from "@/lib/drill/run";
import { undoFix } from "@/lib/drill/undo";
import { findFixes } from "@/lib/history/find";
import { detectRecipe } from "@/lib/runner/recipe";
import type { Ask } from "@/lib/reviewers/reviewers";

const [clones, results, work, ...only] = process.argv.slice(2);
const TRIED = new Set(["6434fd8", "e751eb2", "015cac3", "f6d7311", "5e9a021", "89599a9", "88a81c5", "7ac5913", "71a0f7e", "d4ac8b5", "887640a"]);
const SETTING: Record<string, { dir?: string; install?: string }> = { "date-fns": { dir: "pkgs/core" }, actual: { dir: "packages/loot-core" }, slidev: { install: "corepack enable && pnpm install --frozen-lockfile --ignore-scripts && pnpm build" } };
for (const d of ["ask", "out"]) fs.mkdirSync(path.join(work, d), { recursive: true });

const asking = (id: string): Ask => {
  let n = 0;
  return async (messages, { role }) => {
    const file = path.join(work, "ask", `${id}-${++n}-${role}`);
    const answer = `${file}.answer.json`;
    if (!fs.existsSync(answer)) {
      fs.writeFileSync(`${file}.tmp`, messages.map((m) => (m.role === "system" ? `# Instructions\n\n${m.content}` : `# Input\n\n${m.content}`)).join("\n\n"));
      fs.renameSync(`${file}.tmp`, `${file}.md`);
      while (!fs.existsSync(answer)) await new Promise((r) => setTimeout(r, 1_000));
      await new Promise((r) => setTimeout(r, 300));
    }
    return fs.readFileSync(answer, "utf8");
  };
};

let running = 0;
const turn = async <T>(use: () => Promise<T>): Promise<T> => {
  while (running >= 2) await new Promise((r) => setTimeout(r, 500));
  running++;
  try { return await use(); } finally { running--; }
};

await Promise.all((JSON.parse(fs.readFileSync("/home/user/Aftershock/bench/repos.json", "utf8")) as { name: string; commit: string }[]).filter((r) => !only.length || only.includes(r.name)).map(async ({ name, commit }) => {
  const report = results.split(",").map((d) => path.join(d, `${name}.json`)).find((f) => fs.existsSync(f));
  const leads = ((report && JSON.parse(fs.readFileSync(report, "utf8")).results) ?? []).filter((r: { outcome: string; fix: { sha: string } }) => r.outcome === "lead" && !TRIED.has(r.fix.sha.slice(0, 7))) as { fix: { sha: string; title: string } }[];
  if (!leads.length) return;
  const dir = path.join(clones, name);
  const within = SETTING[name]?.dir;
  const repo = new RepoReader(dir);
  const recipe = await detectRecipe(repo.reader(commit), { within });
  if (SETTING[name]?.install) Object.assign(recipe, { install: SETTING[name].install, custom: true });
  const { found } = await findFixes(dir, commit, recipe.framework, { within });
  const files = await repo.files(commit);
  const save = (sha: string, title: string, plan: Plan | null, r: Closed | { status: "error"; reason: string }) => {
    fs.writeFileSync(path.join(work, "out", `${name}-${sha.slice(0, 8)}.json`), `${JSON.stringify({ repo: name, fix: sha.slice(0, 8), title, plan, ...r }, null, 1)}\n`);
    console.log(`${new Date().toISOString().slice(11, 19)} ${name} ${sha.slice(0, 8)} ${r.status}${"tries" in r ? ` after ${r.tries.length} (${r.tries.at(-1)?.role})` : ""}: ${r.reason.split("\n")[0].slice(0, 140)}`);
  };
  const plans = await Promise.all(leads.map(async ({ fix }) => {
    const c = found.find((x) => x.sha === fix.sha)!;
    const undone = await undoFix(repo, commit, files, c);
    if (!undone.ok) return save(fix.sha, fix.title, null, { status: "error", reason: undone.reason });
    const brief = { ...(await readBrief(repo, commit, recipe.framework, fix, undone.changes, { within })), built: buildsFirst(recipe) };
    const ask = asking(`${name}-${fix.sha.slice(0, 8)}`);
    const plan = await planTest(brief, ask);
    if (!plan.worth) return save(fix.sha, fix.title, plan, { status: "skipped", reason: plan.reason });
    return { c, brief, undone: undone.changes, ask, plan };
  }));
  const worth = plans.filter((p) => p !== undefined);
  if (!worth.length) return;
  const opened = await turn(() => installer({ dir, repo, head: commit, recipe, workdir: within })(commit));
  if ("error" in opened) return worth.forEach((w) => save(w.c.sha, w.c.title, w.plan, { status: "error", reason: opened.error }));
  try {
    const baseline = await readBaseline(opened.workspace, within, files);
    if ("error" in baseline) return worth.forEach((w) => save(w.c.sha, w.c.title, w.plan, { status: "error", reason: baseline.error }));
    await Promise.all(worth.map(async (w) => save(w.c.sha, w.c.title, w.plan, await closeGap(w.brief, w.plan, { baseline, knownGap: true, ws: opened.workspace, repo, head: commit, fix: w.c, undone: w.undone, runs: 3, ask: w.ask }).catch((err) => ({ status: "error" as const, reason: String(err) })))));
  } finally {
    await opened.workspace.close();
  }
}));
