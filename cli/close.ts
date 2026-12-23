import fs from "node:fs";
import path from "node:path";
import { readBrief, type Brief } from "@/lib/close/brief";
import { closeGap, draftPrompt, planTest } from "@/lib/close/close";
import type { DrillReport } from "@/lib/drill/types";
import { buildsFirst } from "@/lib/drill/run";
import { undoFix, type Undone } from "@/lib/drill/undo";
import { isSourcePath, otherFiles } from "@/lib/history/find";
import { resolveModelConfig } from "@/lib/model/provider";
import { askModel } from "@/lib/reviewers/reviewers";
import { DockerWorkspace } from "@/lib/runner/batch";
import type { Args } from "./args";
import { goAhead, prepare } from "./drill";

type Gap = { fix: { sha: string; title: string; parent: string; sources: string[]; others: string[] }; undone: Extract<Undone, { ok: true }>["changes"]; brief: Brief };

/** `aftershock close`: writes a proven test for each gap a drill found, and leaves it in the working copy. */
export async function runClose(a: Extract<Args, { command: "close" }>, out: (s: string) => void): Promise<number> {
  const cfg = resolveModelConfig(null, process.env);
  if (!cfg) throw new Error("Writing tests needs a model. Set ANTHROPIC_API_KEY and try again. To prove a test you wrote yourself, use: aftershock prove --today");
  const wanted = a.fix ? [a.fix] : gapsIn(a.from!);
  if (!wanted.length) {
    out("That drill found no gaps, so there is nothing to close.");
    return 0;
  }
  const { dir, repo, head, recipe } = await prepare(a);
  const files = await repo.files(head);
  const gaps: Gap[] = [];
  for (const ref of wanted.slice(0, a.limit)) {
    const sha = await repo.resolve(ref);
    const parent = sha && (await repo.parentOf(sha));
    if (!sha || !parent) throw new Error(`${ref} is not a commit with one before it`);
    const changed = await repo.changed(parent, sha);
    const fix = { sha, title: await repo.subject(sha), parent, sources: changed.filter((f) => isSourcePath(recipe.framework, f)), others: otherFiles(recipe.framework, changed) };
    const undone = await undoFix(repo, head, files, fix);
    if (undone.ok) gaps.push({ fix, undone: undone.changes, brief: { ...(await readBrief(repo, head, recipe.framework, fix, undone.changes, a.dir)), built: buildsFirst(recipe) } });
    else out(`  skipped  ${sha.slice(0, 7)} ${fix.title.slice(0, 80)}\n           It can't be undone in today's code: ${undone.reason}`);
  }
  if (!gaps.length) return 2;
  const tokens = gaps.reduce((n, g) => n + draftPrompt(g.brief, { worth: true, reason: "", symptom: "", how: "" }).length / 3.5, 0);
  out(`Ready to send the code around ${gaps.length} past ${gaps.length === 1 ? "fix" : "fixes"} to ${[...new Set([cfg.model, cfg.hardModel ?? cfg.model])].join(" and ")}: about ${Math.ceil((tokens * 2) / 1000)}k tokens if every first test works, and up to three times that if none do.`);
  if (!(await goAhead(a.yes, out))) return 2;

  const opened = await DockerWorkspace.open({ repo: dir, sha: head, recipe, workdir: a.dir });
  if ("error" in opened) throw new Error(`${opened.error}\n${opened.log.slice(-1_500)}`);
  const ask = askModel(cfg);
  const n = { closed: 0, skipped: 0, open: 0 };
  try {
    for (const g of gaps) {
      const r = await closeGap(g.brief, await planTest(g.brief, ask), { ws: opened.workspace, repo, head, fix: g.fix, undone: g.undone, runs: a.runs, ask });
      n[r.status]++;
      out(`  ${r.status.padEnd(7)}  ${g.fix.sha.slice(0, 7)} ${g.fix.title.slice(0, 80)}`);
      if (r.status === "closed") {
        save(dir, r.path, r.code);
        out(`           ${r.symptom}\n           ${r.path} · ${r.reason}`);
      } else out(`           ${r.reason.split("\n")[0].slice(0, 200)}`);
    }
  } finally {
    await opened.workspace.close();
  }
  out(`\n${n.closed} closed with a proven test. ${n.skipped} not worth a test. ${n.open} still open.`);
  if (n.closed) out("The new tests are in your working copy. Read them before you commit them.");
  return 0;
}

/** Fixes a drill could undo without anything failing. */
function gapsIn(file: string): string[] {
  const report = JSON.parse(fs.readFileSync(path.resolve(file), "utf8")) as Partial<DrillReport>;
  if (!Array.isArray(report.results)) throw new Error(`${file} is not a drill report. Make one with: aftershock drill --json report.json`);
  return report.results.filter((r) => r.outcome === "through" || r.outcome === "lead").map((r) => r.fix.sha);
}

/** Never replaces a file, and never writes through a link that leads out of the repository. */
function save(root: string, file: string, code: string) {
  const to = path.join(root, file);
  fs.mkdirSync(path.dirname(to), { recursive: true });
  if (path.relative(fs.realpathSync(root), fs.realpathSync(path.dirname(to))).startsWith("..")) throw new Error(`${file} leads outside the repository`);
  fs.writeFileSync(to, code.endsWith("\n") ? code : `${code}\n`, { flag: "wx" });
}
