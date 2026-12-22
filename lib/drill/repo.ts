import { exec } from "@/lib/runner/exec";

/** Read-only access to a local checkout's history. */
export class RepoReader {
  constructor(private dir: string) {}
  private mains: Record<string, Promise<Set<string>>> = {};

  private async git(...a: string[]): Promise<string | null> {
    const r = await exec("git", ["-C", this.dir, "-c", "core.quotePath=false", ...a], { timeoutMs: 60_000, tail: 8_000_000, stdoutOnly: true });
    return r.code === 0 ? r.out : null;
  }
  file = (sha: string, path: string) => this.git("show", `${sha}:${path}`);
  diff = async (from: string, to: string) => (await this.git("diff", "--unified=3", from, to)) ?? "";
  files = async (sha: string) => new Set(((await this.git("ls-tree", "-r", "--name-only", sha)) ?? "").split("\n").filter(Boolean));
  resolve = async (ref: string) => (await this.git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`))?.trim() ?? null;
  stats = async (from: string, to: string) => ((await this.git("diff", "--numstat", "--no-renames", from, to)) ?? "").split("\n").flatMap((l) => {
    const m = l.match(/^(\d+)\t(\d+)\t(.+)$/);
    return m ? [{ path: m[3], changed: Number(m[1]) + Number(m[2]) }] : [];
  });
  /** Main-line commits from `sha` back, newest first. */
  mainline = async (sha: string, limit: number) => ((await this.git("log", "--first-parent", `-n${limit}`, "--format=%H%x1f%s", sha, "--")) ?? "").split("\n").filter(Boolean).map((l) => ({ sha: l.split("\x1f")[0], subject: l.split("\x1f")[1] ?? "" }));
  /** The commits that last wrote the given lines of a file, most lines first. */
  blame = async (sha: string, path: string, lines: number[]): Promise<string[]> => {
    if (!lines.length) return [];
    const out = (await this.git("blame", "-w", "-M", "--porcelain", ...lines.flatMap((n) => ["-L", `${n},${n}`]), sha, "--", path)) ?? "";
    const count = new Map<string, number>();
    for (const m of out.matchAll(/^([0-9a-f]{40}) \d+ \d+/gm)) count.set(m[1], (count.get(m[1]) ?? 0) + 1);
    return [...count].sort((a, b) => b[1] - a[1]).map(([s]) => s);
  };
  /** The main-line commit that brought `sha` in: itself, or the merge that did. */
  landed = async (sha: string, upTo: string): Promise<string | null> => {
    const main = await (this.mains[upTo] ??= this.mainline(upTo, 100_000).then((l) => new Set(l.map((c) => c.sha))));
    if (main.has(sha)) return sha;
    const path = ((await this.git("rev-list", "--ancestry-path", "--first-parent", "--reverse", `${sha}..${upTo}`)) ?? "").split("\n").filter(Boolean);
    return path.find((p) => main.has(p)) ?? null;
  };
  parentOf = async (sha: string) => this.resolve(`${sha}^1`);
  reader = (sha: string, within = "") => (f: string) => this.file(sha, within ? `${within}/${f}` : f);
}
