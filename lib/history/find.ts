import { exec } from "@/lib/runner/exec";
import { frameworkDef, type Framework } from "@/lib/runner/frameworks";

/** A commit on the main line that looks like a bug fix. Only running it can prove that it is one. */
export type Candidate = { sha: string; parent: string; date: string; title: string; pr?: number; sources: string[]; tests: string[]; score: number };

const FIX = /\b(fix(e[sd])?|bug|regression|hotfix|crash(es|ed)?|incorrect(ly)?|wrong(ly)?|broken|prevent|race condition|deadlock|leak(s|ed)?|off[- ]by[- ]one|infinite loop|fail(s|ed)? to|no longer)\b/i;
const NOT_A_BUG = /\b(typos?|docs?|documentation|readme|lint(ing)?|format(ting)?|prettier|eslint|ruff|black|isort|mypy|typing|type (hints?|annotations?)|changelog|ci|workflows?|pre-commit|flaky|tests? only|bump|release|version|spelling|grammar|comment)\b/i;
const SOURCE = /\.(py|[cm]?[jt]sx?|vue|svelte)$/;
const NOT_SOURCE = /(^|\/)(docs?|examples?|benchmarks?|scripts|\.github|fixtures?|__mocks__|node_modules|dist|build|vendor|migrations?)\/|\.d\.ts$|\.config\.[cm]?[jt]s$|(^|\/)(setup|conftest|noxfile|tasks)\.py$/;

export const isTestPath = (framework: Framework, file: string) => frameworkDef(framework).isTestFile(file) || /(^|\/)(tests?|__tests__|testing|spec)\//.test(file);
export const isSourcePath = (framework: Framework, file: string) => SOURCE.test(file) && !NOT_SOURCE.test(file) && !isTestPath(framework, file);

/** The commit's own words: a merge commit's title is on its first body line. */
export function titleOf(subject: string, body: string): { title: string; pr?: number } {
  const merge = subject.match(/^Merge pull request #(\d+)/);
  if (merge) return { title: body.split("\n").find((l) => l.trim())?.trim() ?? subject, pr: Number(merge[1]) };
  const squash = subject.match(/^(.*?)\s*\(#(\d+)\)\s*$/);
  return squash ? { title: squash[1], pr: Number(squash[2]) } : { title: subject };
}

/** How likely this commit is a real bug fix worth replaying, or null when it can't be one. */
export function scoreCommit(c: { title: string; body: string; branch?: string }, files: { path: string; changed: number }[], framework: Framework): { score: number; sources: string[]; tests: string[] } | null {
  const sources = files.filter((f) => isSourcePath(framework, f.path));
  const tests = files.filter((f) => isTestPath(framework, f.path)).map((f) => f.path);
  const lines = sources.reduce((n, f) => n + f.changed, 0);
  if (!sources.length || sources.length > 8 || lines > 300 || /^revert\b/i.test(c.title)) return null;
  const said = FIX.test(c.title);
  const linked = /\b(fix(e[sd])?|close[sd]?|resolve[sd]?)\s+#\d+/i.test(`${c.title}\n${c.body}`);
  if (!said && !linked && !/\bfix/i.test(c.branch ?? "")) return null;
  if (NOT_A_BUG.test(c.title) && !/\b(crash|regression|bug)\b/i.test(c.title)) return null;
  const score = (said ? 3 : 0) + (linked ? 1 : 0) + (frameworkTests(framework, tests) ? 4 : 0) + (lines <= 40 ? 2 : lines <= 120 ? 1 : 0) + (sources.length <= 2 ? 1 : 0);
  return { score, sources: sources.map((f) => f.path), tests };
}
const frameworkTests = (framework: Framework, files: string[]) => files.some((f) => frameworkDef(framework).isTestFile(f));

const RECORD = "\x1e";
const FIELD = "\x1f";

/** Likely fixes on the main line up to `head`, best first. Reads git only; `within` limits it to one folder. */
export async function findFixes(repo: string, head: string, framework: Framework, o: { commits?: number; limit?: number; within?: string } = {}): Promise<{ found: Candidate[]; total: number; searched: number; shallow: boolean }> {
  const git = async (...a: string[]) => {
    const r = await exec("git", ["-C", repo, "-c", "core.quotePath=false", ...a], { timeoutMs: 120_000, tail: 64_000_000, stdoutOnly: true });
    if (r.code !== 0) throw new Error(`git ${a[0]} failed: ${r.out.trim().split("\n").at(-1)}`);
    return r.out;
  };
  const log = await git("log", "--first-parent", "-m", "--no-renames", `-n${o.commits ?? 2000}`, "--numstat", `--format=${RECORD}%H${FIELD}%P${FIELD}%cs${FIELD}%s${FIELD}%b${FIELD}`, head, "--");
  const commits = log.split(RECORD).slice(1);
  const found: Candidate[] = [];
  const touched = new Map<string, number>();
  const parsed = commits.map((record) => {
    const [sha, parents, date, subject, body, stats = ""] = record.split(FIELD);
    const files = stats.split("\n").flatMap((l) => {
      const m = l.match(/^(\d+)\t(\d+)\t(.+)$/);
      return m && (!o.within || m[3].startsWith(`${o.within}/`)) ? [{ path: m[3], changed: Number(m[1]) + Number(m[2]) }] : [];
    });
    for (const f of files) touched.set(f.path, (touched.get(f.path) ?? 0) + 1);
    return { sha, parent: parents.split(" ")[0], date, subject, body, files };
  });
  parsed.forEach((c, i) => {
    if (!c.parent) return;
    const { title, pr } = titleOf(c.subject, c.body);
    const s = scoreCommit({ title, body: c.body, branch: c.subject.match(/^Merge pull request #\d+ from (\S+)/)?.[1] }, c.files, framework);
    if (!s) return;
    // Recent fixes in files that change often matter most today.
    const recency = 2 * (1 - i / parsed.length);
    const busy = Math.min(2, Math.log10(1 + Math.max(...s.sources.map((f) => touched.get(f) ?? 0))));
    found.push({ sha: c.sha, parent: c.parent, date: c.date, title, ...(pr ? { pr } : {}), sources: s.sources, tests: s.tests, score: s.score + recency + busy });
  });
  found.sort((a, b) => b.score - a.score);
  const shallow = (await git("rev-parse", "--is-shallow-repository")).trim() === "true";
  return { found: found.slice(0, o.limit ?? found.length), total: found.length, searched: parsed.length, shallow };
}
