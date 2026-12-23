import fs from "node:fs";
import path from "node:path";
import { readBrief } from "@/lib/close/brief";
import { closeGap, planTest, promptSize, readBaseline, TOO_LARGE, type Closed } from "@/lib/close/close";
import { buildsFirst } from "@/lib/drill/run";
import { undoFix } from "@/lib/drill/undo";
import { closeUpload, type ClosedGap } from "@/lib/drill/upload";
import { isSourcePath, otherFiles, titleOf } from "@/lib/history/find";
import { resolveModelConfig } from "@/lib/model/provider";
import { askModel } from "@/lib/reviewers/reviewers";
import { DockerWorkspace } from "@/lib/runner/batch";
import type { Args } from "./args";
import { goAhead, prepare, readReport } from "./drill";
import { destination, send } from "./upload";

/** After this many failures in a row the model or Docker is not going to recover by itself. */
const GIVE_UP = 3;

/** `aftershock close`: writes a proven test for each gap a drill found, and leaves it in the working copy. */
export async function runClose(a: Extract<Args, { command: "close" }>, out: (s: string) => void): Promise<number> {
  const cfg = resolveModelConfig(null, process.env);
  if (!cfg) throw new Error("Writing tests needs a model. Set ANTHROPIC_API_KEY and try again. To prove a test you wrote yourself, use: aftershock prove --today");
  const to = a.upload ? await destination(path.resolve(a.repo)) : null;
  const report = a.from ? readGaps(a.from) : null;
  const wanted = report ? report.gaps : [a.fix!];
  if (!wanted.length) {
    out("That drill found no gaps, so there is nothing to close.");
    return 0;
  }
  if (!a.dir && report?.dir) a = { ...a, dir: report.dir }; // the folder it drilled
  const { dir, repo, head, recipe } = await prepare({ ...a, head: "HEAD" });
  const files = await repo.files(head);
  const known = report?.head === head;
  if (report && !known) out("This report is from another commit, so each gap is checked again first.");

  const gaps = [];
  for (const ref of wanted.slice(0, a.limit)) {
    const sha = await repo.resolve(ref);
    const parent = sha && (await repo.parentOf(sha));
    if (!sha || !parent) {
      if (!report) throw new Error(`${ref} is not a commit with one before it`);
      out(`  skipped  ${ref.slice(0, 7)}\n           This repository doesn't have that commit. Is the report from another one?`);
      continue;
    }
    const changed = await repo.changed(parent, sha);
    const fix = { sha, title: titleOf(await repo.subject(sha), await repo.message(sha)).title, parent, sources: changed.filter((f) => isSourcePath(recipe.framework, f)), others: otherFiles(recipe.framework, changed) };
    const undone = await undoFix(repo, head, files, fix);
    if (undone.ok) gaps.push({ fix, undone: undone.changes, brief: await readBrief(repo, head, recipe.framework, fix, undone.changes, { within: a.dir }) });
    else out(`  skipped  ${sha.slice(0, 7)} ${fix.title.slice(0, 80)}\n           It can't be undone in today's code: ${undone.reason}`);
  }
  if (!gaps.length) return 2;

  const size = gaps.map((g) => promptSize(g.brief)).reduce((x, y) => ({ usual: x.usual + y.usual, most: x.most + y.most }));
  const k = (chars: number) => `${Math.ceil(chars / 3_500)}k`;
  out(`Ready to send ${gaps.length} past ${gaps.length === 1 ? "fix" : "fixes"} to ${[...new Set([cfg.model, cfg.hardModel ?? cfg.model])].join(" and ")}, with the code around ${gaps.length === 1 ? "it" : "them"}, nearby tests, and what the new tests print when they run. About ${k(size.usual)} tokens if every first test works, at most about ${k(size.most)}.`);
  if (to) out(`What becomes of each fix will be sent to ${to.url}: commit ids, the outcome, the path of a new test, and the reason for a skipped one. No code and no test output.`);
  if (!(await goAhead(a.yes, out))) return 2;

  out("Installing today's code and running your tests twice…");
  const opened = await DockerWorkspace.open({ repo: dir, sha: head, recipe, workdir: a.dir });
  if ("error" in opened) throw new Error(`${opened.error}\n${opened.log.slice(-1_500)}`);
  const n = { closed: 0, caught: 0, skipped: 0, open: 0, failed: 0 };
  const became: ClosedGap[] = [];
  let inARow = 0;
  let tried = 0;
  try {
    const baseline = await readBaseline(opened.workspace, a.dir, files);
    if ("error" in baseline) throw new Error(baseline.error);
    const ask = askModel(cfg);
    const used = new Set<string>();
    for (const g of gaps) {
      if (inARow >= GIVE_UP) break;
      tried++;
      const name = `${g.fix.sha.slice(0, 7)} ${g.fix.title.slice(0, 80)}`;
      try {
        // Placed again, now that it is known which test files the project really runs.
        const brief = { ...(await readBrief(repo, head, recipe.framework, g.fix, g.undone, { within: a.dir, ran: baseline.files, taken: (p) => used.has(p) })), built: buildsFirst(recipe) };
        if (fs.existsSync(path.join(dir, brief.path))) {
          n.skipped++;
          out(`  skipped  ${name}\n           ${brief.path} is already in your working copy. Commit it, or move it, and run this again.`);
          continue;
        }
        used.add(brief.path);
        const r = await closeGap(brief, await planTest(brief, ask), { ws: opened.workspace, repo, head, fix: g.fix, undone: g.undone, runs: a.runs, ask, baseline, knownGap: known });
        inARow = 0;
        n[r.status]++;
        const lost = r.status === "closed" ? save(dir, r.path, r.code) : null;
        out(`  ${r.status.padEnd(7)}  ${name}\n${told(r, lost)}`);
        // A fix too large to read was never judged, and a test that couldn't be saved holds nothing back.
        became.push(r.status === "closed" ? (lost ? { sha: g.fix.sha, status: "open" } : { sha: g.fix.sha, status: "closed", test: r.path }) : { sha: g.fix.sha, status: r.status === "skipped" && r.reason === TOO_LARGE ? "open" : r.status, reason: r.reason });
      } catch (err) {
        n.failed++;
        inARow++;
        out(`  failed   ${name}\n           ${(err instanceof Error ? err.message : String(err)).split("\n")[0].slice(0, 200)}`);
      }
    }
  } finally {
    await opened.workspace.close();
  }
  if (inARow >= GIVE_UP) out(`\nStopped after ${GIVE_UP} failures in a row.`);
  out(`\n${[`${n.closed} closed with a proven test`, ...(n.caught ? [`${n.caught} already caught`] : []), `${n.skipped} skipped`, `${n.open} still open`, ...(n.failed ? [`${n.failed} failed`] : [])].join(", ")}.`);
  const left = wanted.length - Math.min(wanted.length, a.limit) + (gaps.length - tried);
  if (left) out(`${left} more ${left === 1 ? "gap was" : "gaps were"} not tried.${wanted.length > a.limit ? ` Use --limit ${wanted.length} for all of them.` : ""}`);
  if (n.closed) out("The new tests are in your working copy. Read them before you commit them.");
  if (to && became.length) {
    const { recorded, unknown } = await send<{ recorded: number; unknown: number }>(to, closeUpload(to.repository, became)).catch((err: Error) => {
      throw new Error(`That is all done, but what became of each fix wasn't uploaded: ${err.message}`);
    });
    if (recorded) out(`Recorded ${recorded} at ${to.url}/drills`);
    if (unknown) out(`${unknown} of them ${unknown === 1 ? "isn't" : "aren't"} in any drill you uploaded, so ${unknown === 1 ? "it wasn't" : "they weren't"} recorded. Upload the drill first, with: aftershock drill --upload`);
  }
  return n.failed && !n.closed && !n.skipped && !n.open && !n.caught ? 2 : 0;
}

function told(r: Closed, lost: string | null): string {
  const say = (s: string) => `           ${s.split("\n")[0].slice(0, 200)}`;
  if (r.status !== "closed") return say(r.reason);
  // A proven test is never lost, even when it can't be saved.
  return lost ? `${say(r.symptom)}\n${say(lost)} Here it is:\n\n${r.code}` : `${say(r.symptom)}\n${say(`${r.path} · ${r.reason}`)}`;
}

/** Fixes a drill could undo without anything failing. */
function readGaps(file: string): { head: string; dir?: string; gaps: string[] } {
  const report = readReport(file);
  return { head: String(report.head ?? ""), dir: typeof report.dir === "string" ? report.dir : undefined, gaps: report.results.filter((r) => r.outcome === "through" || r.outcome === "lead").map((r) => String(r.fix.sha)) };
}

/** Never replaces a file, and never goes through a link that leads out of the repository. Returns why it couldn't be saved. */
function save(root: string, file: string, code: string): string | null {
  const to = path.join(root, file);
  let there = path.dirname(to);
  while (!fs.existsSync(there)) there = path.dirname(there);
  if (path.relative(fs.realpathSync(root), fs.realpathSync(there)).startsWith("..")) return `It wasn't saved: ${file} leads outside the repository.`;
  try {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    fs.writeFileSync(to, code.endsWith("\n") ? code : `${code}\n`, { flag: "wx" });
    return null;
  } catch (err) {
    return `It couldn't be saved as ${file} (${(err as NodeJS.ErrnoException).code ?? "unknown error"}).`;
  }
}
