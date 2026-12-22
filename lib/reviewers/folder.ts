import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportCommit } from "@/lib/runner/checkout";
import { exec, removeTree } from "@/lib/runner/exec";

/** A past pull request, laid out as it looked on the day: two commits and nothing that came later. */
export type PastPr = { dir: string; title: string; diff: string; files: string[]; close(): void };

/** Pull request numbers and links would let a reviewer look up what happened next. */
export const neutralTitle = (t: string) => t.replace(/^Merge pull request #\d+ from (\S+)$/, "Merge a branch").replace(/\s*\(?#\d+\)?/g, "").replace(/https?:\/\/\S+/g, "").trim() || "Update";

export async function pastPr(repo: string, base: string, head: string, title: string): Promise<PastPr> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-review-")));
  const dir = path.join(root, "repo");
  const git = async (...a: string[]) => {
    const r = await exec("git", ["-C", dir, "-c", "user.name=author", "-c", "user.email=author@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", ...a], { timeoutMs: 120_000, tail: 8_000_000, stdoutOnly: true });
    if (r.code !== 0) throw new Error(`Could not lay out the past pull request: ${r.out.trim().split("\n").at(-1)}`);
    return r.out;
  };
  try {
    fs.mkdirSync(dir);
    await git("init", "-q", "-b", "main");
    const place = async (sha: string, message: string) => {
      for (const f of fs.readdirSync(dir)) if (f !== ".git") removeTree(path.join(dir, f));
      await exportCommit(repo, sha, undefined, dir);
      await git("add", "-A", "-f");
      await git("commit", "-q", "--allow-empty", "-m", message);
    };
    await place(base, "Base");
    await git("checkout", "-q", "-b", "change");
    await place(head, neutralTitle(title));
    return { dir, title: neutralTitle(title), diff: await git("diff", "main", "change"), files: (await git("diff", "--name-only", "main", "change")).split("\n").filter(Boolean), close: () => removeTree(root) };
  } catch (err) {
    removeTree(root);
    throw err;
  }
}
