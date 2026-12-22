/**
 * Pilot questions 2 and 4: how many past bugs can be proven, and for how many can the change that introduced
 * them be proven too. Uses the Drill's own code. Fixes with a test of their own are tried best first, until
 * `want` are proven or the time is up.
 *
 *   node provable.mjs <repo> <commit> <want> <minutes> <out.json> [--dir folder] [--install command]
 */
import fs from "node:fs";
import { parseArgs } from "node:util";
import { introducedBy } from "@/lib/drill/introduced";
import { RepoReader } from "@/lib/drill/repo";
import { withProof, type OpenWorkspace } from "@/lib/drill/run";
import { changesBehaviour } from "@/lib/drill/undo";
import { findFixes } from "@/lib/history/find";
import { DockerWorkspace } from "@/lib/runner/batch";
import { frameworkDef } from "@/lib/runner/frameworks";
import { detectRecipe } from "@/lib/runner/recipe";

const { positionals: [dir, commit, want, minutes, out], values } = parseArgs({ allowPositionals: true, options: { dir: { type: "string" }, install: { type: "string" } } });
const started = Date.now();
const repo = new RepoReader(dir);
const recipe = await detectRecipe(repo.reader(commit, values.dir));
if (values.install) recipe.install = values.install;
const isTest = frameworkDef(recipe.framework).isTestFile;
const { found } = await findFixes(dir, commit, recipe.framework, { within: values.dir });
const open: OpenWorkspace = (sha) => DockerWorkspace.open({ repo: dir, sha, recipe, workdir: values.dir });
const today = await open(commit);
if ("error" in today) throw new Error(today.error);
const o = { dir, name: dir, repo, head: commit, recipe, workdir: values.dir, limit: 1, parallel: 1, trace: true, say: () => undefined };
const bench = { o, ws: today.workspace, open, steady: new Set<string>(), paths: new Set([...(await repo.files(commit)), ...found.flatMap((c) => c.tests)]), checker: null, typesBefore: [] };

const rows: { sha: string; title: string; proven: boolean; introduced?: unknown; seconds: number; error?: string }[] = [];
const queue = found.filter((c) => c.tests.some(isTest));
const withTests = queue.length;
const proven = () => rows.filter((r) => r.proven).length;
const save = () => fs.writeFileSync(out, `${JSON.stringify({ commit, withTests, tried: rows.length, proven: proven(), introduced: rows.filter((r) => r.introduced && "sha" in (r.introduced as object)).length, minutes: Math.round((Date.now() - started) / 6_000) / 10, rows }, null, 2)}\n`);
await Promise.all([1, 2, 3].map(async () => {
  while (queue.length && proven() < Number(want) && Date.now() - started < Number(minutes) * 60_000) {
    const c = queue.shift()!;
    if (!(await changesBehaviour(repo, c))) continue;
    const t = Date.now();
    const row: (typeof rows)[number] = { sha: c.sha, title: c.title, proven: false, seconds: 0 };
    try {
      const i = await withProof(bench, c, (p) => introducedBy(repo, c, p));
      if (i) Object.assign(row, { proven: true, introduced: i });
    } catch (err) {
      row.error = String(err).slice(0, 200);
    }
    row.seconds = Math.round((Date.now() - t) / 1000);
    rows.push(row);
    save();
  }
}));
save();
await today.workspace.close();
