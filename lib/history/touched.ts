import { linesBeforeFix } from "@/lib/drill/introduced";
import { RepoReader } from "@/lib/drill/repo";
import type { Framework } from "@/lib/runner/frameworks";
import { findFixes, isSourcePath, otherFiles, type Candidate } from "./find";

/** A past bug fix whose lines a change removes or edits, and the files where it does. */
export type PastFix = { sha: string; date: string; title: string; files: string[] };

const MAX_FILES = 300;
const MAX_LINES = 2_000;

/**
 * Which past bug fixes last wrote the lines that a diff from `base` removes or edits, and where, as file:line before the change.
 * Only the commits behind those lines are looked at, so it is quick however long the history. `left` counts files not looked at to the end.
 */
export async function fixesBehind(repo: RepoReader, fixes: (shas: string[]) => Promise<Candidate[]>, o: { base: string; head: string; diff: string; only?: (file: string) => boolean }): Promise<{ behind: { fix: Candidate; at: Set<string> }[]; looked: boolean; left: number }> {
  const old = [...linesBeforeFix(o.diff)].filter(([f]) => !o.only || o.only(f));
  const at = new Map<string, Set<string>>();
  for (const [file, lines] of old.slice(0, MAX_FILES)) {
    for (const { sha, line } of await repo.blameLines(o.base, file, lines.slice(0, MAX_LINES))) {
      const landed = await repo.landed(sha, o.head);
      if (landed) at.set(landed, (at.get(landed) ?? new Set()).add(`${file}:${line}`));
    }
  }
  const behind = (await fixes([...at.keys()])).map((fix) => ({ fix, at: at.get(fix.sha)! })).sort((a, b) => b.fix.date.localeCompare(a.fix.date));
  return { behind, looked: old.length > 0, left: old.filter(([, l], i) => i >= MAX_FILES || l.length > MAX_LINES).length };
}

/** Where the change starts. In GitHub Actions the checkout is a merge commit, and its first parent is the base. */
async function startOf(repo: RepoReader, head: string, o: { prHead?: string; baseRef?: string }): Promise<string | null> {
  if (o.prHead && (await repo.resolve(`${head}^2`)) === o.prHead) return repo.resolve(`${head}^1`);
  return o.baseRef ? repo.mergeBase(`refs/remotes/origin/${o.baseRef}`, head) : (await repo.base(head)).sha;
}

/**
 * The past bug fixes behind the lines a pull request removes or edits. Reads git only. For information: when the history isn't
 * there it finds nothing, and `hint` says how to have it next time.
 */
export async function pastFixesUnder(dir: string, o: { framework: Framework; head?: string; prHead?: string; baseRef?: string }): Promise<{ fixes: PastFix[]; hint?: string }> {
  const here = new RepoReader(dir);
  const [top, below, shallow] = [await here.top(), (await here.prefix()).replace(/\/$/, ""), await here.shallow()];
  if (!top) return { fixes: [] };
  const repo = new RepoReader(top);
  const head = await repo.resolve(o.head ?? "HEAD");
  const base = head && (await startOf(repo, head, o));
  const nothing = shallow ? { fixes: [], hint: "To also see which past bug fixes a pull request touches, check out the whole history (fetch-depth: 0 in actions/checkout)." } : { fixes: [] };
  if (!head || !base || base === head) return nothing;
  const matters = (f: string) => (!below || f.startsWith(`${below}/`)) && (isSourcePath(o.framework, f) || otherFiles(o.framework, [f]).length > 0);
  const { behind } = await fixesBehind(repo, async (only) => (await findFixes(top, base, o.framework, { within: below || undefined, only })).found, { base, head: base, diff: await repo.diff(base, head), only: matters });
  const fixes = behind.map(({ fix, at }): PastFix => ({ sha: fix.sha, date: fix.date, title: fix.title, files: [...new Set([...at].map((w) => w.replace(/:\d+$/, "")))] }));
  return fixes.length ? { fixes: fixes.slice(0, 10) } : nothing;
}
