import { execFile } from "node:child_process";
import { cleanEnv, exec } from "@/lib/runner/exec";

/** Settings that would change what git prints, reset so a person's own configuration can't alter a result. */
const PLAIN = ["core.quotePath=false", "color.ui=false", "log.showSignature=false", "diff.renames=true", "core.fsmonitor=false", "core.hooksPath=/dev/null", "blame.ignoreRevsFile="].flatMap((c) => ["-c", c]);
/** The same for diffs, which also have external programs and other prefixes. */
export const PLAIN_DIFF = ["--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];

/** More commits than this aren't one piece of work, but a long-lived branch. */
export const MOST_COMMITS = 50;

export type FileKind = "file" | "executable" | "link" | "other";

/** Read-only access to a local checkout's history. */
export class RepoReader {
  constructor(private dir: string) {}
  private mains: Record<string, Promise<Set<string>>> = {};

  private async git(...a: string[]): Promise<string | null> {
    const r = await exec("git", ["-C", this.dir, ...PLAIN, ...a], { timeoutMs: 60_000, tail: 16_000_000, stdoutOnly: true });
    return r.code === 0 ? r.out : null;
  }
  file = (sha: string, path: string) => this.git("show", `${sha}:${path}`);
  /** The file exactly as stored. */
  bytes = (sha: string, path: string) =>
    new Promise<Buffer | null>((resolve) => execFile("git", ["-C", this.dir, "cat-file", "blob", `${sha}:${path}`], { encoding: "buffer", maxBuffer: 64 * 1024 * 1024, env: cleanEnv() }, (err, out) => resolve(err ? null : out)));
  kind = async (sha: string, path: string): Promise<FileKind | null> => {
    const mode = (await this.git("ls-tree", sha, "--", path))?.split(" ")[0];
    return mode ? ({ "100644": "file", "100755": "executable", "120000": "link" } as Record<string, FileKind>)[mode] ?? "other" : null;
  };
  diff = async (from: string, to: string) => (await this.git("diff", ...PLAIN_DIFF, "--unified=3", from, to)) ?? "";
  files = async (sha: string) => new Set(((await this.git("ls-tree", "-r", "--name-only", sha)) ?? "").split("\n").filter(Boolean));
  /** Files that hold any of these texts, word for word. */
  holding = async (sha: string, texts: string[]) =>
    texts.length ? ((await this.git("grep", "-lzF", "--no-color", ...texts.flatMap((t) => ["-e", t]), sha, "--")) ?? "").split("\0").filter(Boolean).map((f) => f.slice(sha.length + 1)) : [];
  resolve = async (ref: string) => (await this.git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`))?.trim() ?? null;
  stats = async (from: string, to: string) => ((await this.git("diff", "--no-ext-diff", "--numstat", "--no-renames", from, to)) ?? "").split("\n").flatMap((l) => {
    const m = l.match(/^(\d+)\t(\d+)\t(.+)$/);
    return m ? [{ path: m[3], changed: Number(m[1]) + Number(m[2]) }] : [];
  });
  /** Every path that differs, binary files included. */
  changed = async (from: string, to: string) => ((await this.git("diff", "--no-ext-diff", "--name-only", "--no-renames", from, to)) ?? "").split("\n").filter(Boolean);
  /** What files of `from` were called in `to`, for those renamed in between: today's name → the old one. */
  renames = async (from: string, to: string) => new Map(((await this.git("diff", "--no-ext-diff", "-M", "--diff-filter=R", "--name-status", from, to)) ?? "").split("\n").flatMap((l): [string, string][] => {
    const [kind, old, now] = l.split("\t");
    return kind?.startsWith("R") && now ? [[now, old]] : [];
  }));
  /** Main-line commits from `sha` back, newest first. */
  mainline = async (sha: string, limit: number) => ((await this.git("log", "--first-parent", `-n${limit}`, "--format=%H%x1f%s", sha, "--")) ?? "").split("\n").filter(Boolean).map((l) => ({ sha: l.split("\x1f")[0], subject: l.split("\x1f")[1] ?? "" }));
  /** Changes that a later commit took back: full commit ids, and the titles named in "Revert" commits. */
  reverted = async (sha: string): Promise<Set<string>> => {
    const log = (await this.git("log", "-i", "--grep=revert", "-n2000", "--format=%s%x1f%b%x1e", sha, "--")) ?? "";
    return new Set(log.split("\x1e").flatMap((c) => [...[...c.matchAll(/reverts? (?:commit )?([0-9a-f]{40})/gi)].map((m) => m[1]), ...[...c.matchAll(/^\s*(?:revert:?\s+)"?(.+?)"?(?:\s*\(#\d+\))?\x1f/gim)].map((m) => bareTitle(m[1]))]));
  };
  /** The commits that last wrote the given lines of a file, most lines first. */
  blame = async (sha: string, path: string, lines: number[]): Promise<string[]> => {
    if (!lines.length) return [];
    const out = (await this.git("blame", "-w", "-M", "--porcelain", ...lines.flatMap((n) => ["-L", `${n},${n}`]), sha, "--", path)) ?? "";
    const count = new Map<string, number>();
    for (const m of out.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) count.set(m[1], (count.get(m[1]) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  };
  /** The commit that last wrote each of the given lines. */
  blameLines = async (sha: string, path: string, lines: number[]): Promise<{ sha: string; line: number }[]> => {
    if (!lines.length) return [];
    const out = (await this.git("blame", "-w", "-M", "--porcelain", ...lines.flatMap((n) => ["-L", `${n},${n}`]), sha, "--", path)) ?? "";
    return [...out.matchAll(/^([0-9a-f]{40}) \d+ (\d+)/gm)].map((m) => ({ sha: m[1], line: Number(m[2]) }));
  };
  /** Where the work at hand started: this branch's own commits count as part of it, unless there are more than `MOST_COMMITS`. */
  base = async (ref = "HEAD"): Promise<{ sha: string | null; tooMany?: true }> => {
    const head = await this.resolve(ref);
    let from: string | null = null;
    for (const main of ["refs/remotes/origin/HEAD", "refs/remotes/origin/main", "refs/remotes/origin/master", "refs/heads/main", "refs/heads/master"]) {
      const at = from ? null : await this.resolve(main);
      if (at && head) from = await this.mergeBase(at, head);
    }
    if (!from || from === head) return { sha: head };
    return Number(await this.git("rev-list", "--count", `${from}..${head}`)) <= MOST_COMMITS ? { sha: from } : { sha: head, tooMany: true };
  };
  /** Commits after `from`, up to `to`. Null when either isn't here. */
  ahead = async (from: string, to: string) => {
    const n = await this.git("rev-list", "--count", `${from}..${to}`);
    return n === null ? null : Number(n);
  };
  mergeBase = async (a: string, b: string) => ((await this.git("merge-base", a, b)) ?? "").trim() || null;
  /** Everything changed since a commit, committed or not. */
  since = async (sha: string) => (await this.git("diff", ...PLAIN_DIFF, "--unified=3", sha, "--")) ?? "";
  diffOf = async (from: string, to: string, paths: string[]) => (paths.length ? ((await this.git("diff", ...PLAIN_DIFF, "--unified=3", from, to, "--", ...paths)) ?? "") : "");
  /** Where git keeps something of ours, outside the files it tracks. */
  gitPath = async (name: string) => ((await this.git("rev-parse", "--git-path", name)) ?? `.git/${name}`).trim();
  /** The main-line commit that brought `sha` in: itself, or the merge that did. Remembered, because many lines come from one commit. */
  landed = (sha: string, upTo: string): Promise<string | null> => (this.lands[`${sha} ${upTo}`] ??= this.findLanding(sha, upTo));
  private lands: Record<string, Promise<string | null>> = {};
  private async findLanding(sha: string, upTo: string): Promise<string | null> {
    const main = await (this.mains[upTo] ??= this.mainline(upTo, 100_000).then((l) => new Set(l.map((c) => c.sha))));
    if (main.has(sha)) return sha;
    // Through every parent: a branch's own later commits lie between it and the merge.
    const path = ((await this.git("rev-list", "--ancestry-path", "--topo-order", "--reverse", `${sha}..${upTo}`)) ?? "").split("\n").filter(Boolean);
    return path.find((p) => main.has(p)) ?? null;
  }
  date = async (sha: string) => new Date(((await this.git("log", "-1", "--format=%cI", sha, "--")) ?? "").trim());
  subject = async (sha: string) => ((await this.git("log", "-1", "--format=%s", sha, "--")) ?? "").trim();
  message = async (sha: string) => ((await this.git("log", "-1", "--format=%b", sha, "--")) ?? "").trim();
  /** Where this folder is inside its repository; empty at the top. */
  prefix = async () => ((await this.git("rev-parse", "--show-prefix")) ?? "").trim();
  /** The repository's own folder. */
  top = async () => ((await this.git("rev-parse", "--show-toplevel")) ?? "").trim() || null;
  shallow = async () => (await this.git("rev-parse", "--is-shallow-repository"))?.trim() === "true";
  parentOf = async (sha: string) => this.resolve(`${sha}^1`);
  reader = (sha: string, within = "") => (f: string) => this.file(sha, within ? `${within}/${f}` : f);
}

/** A title without its pull request number, so a revert can be matched to what it reverted. */
export const bareTitle = (t: string) => t.replace(/\s*\(#\d+\)\s*$/, "").trim();
