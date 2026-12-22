import { exec } from "@/lib/runner/exec";

/** Read-only access to a local checkout's history. */
export class RepoReader {
  constructor(private dir: string) {}

  private async git(...a: string[]): Promise<string | null> {
    const r = await exec("git", ["-C", this.dir, "-c", "core.quotePath=false", ...a], { timeoutMs: 60_000, tail: 8_000_000 });
    return r.code === 0 ? r.out : null;
  }
  file = (sha: string, path: string) => this.git("show", `${sha}:${path}`);
  diff = async (from: string, to: string) => (await this.git("diff", "--unified=3", from, to)) ?? "";
  files = async (sha: string) => new Set(((await this.git("ls-tree", "-r", "--name-only", sha)) ?? "").split("\n").filter(Boolean));
  resolve = async (ref: string) => (await this.git("rev-parse", "--verify", "--quiet", `${ref}^{commit}`))?.trim() ?? null;
  reader = (sha: string, within = "") => (f: string) => this.file(sha, within ? `${within}/${f}` : f);
}
