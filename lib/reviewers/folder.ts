import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportCommit } from "@/lib/runner/checkout";
import { PLAIN_DIFF } from "@/lib/drill/repo";
import { cleanUpWhenInterrupted, made } from "@/lib/runner/batch";
import { exec, removeTree } from "@/lib/runner/exec";

/** A past pull request, laid out as it looked on the day: two commits and nothing that came later. */
export type PastPr = { dir: string; title: string; diff: string; files: string[]; close(): void };

/** Pull request numbers, branch names and links would let a reviewer look up what happened next. */
export const neutralTitle = (t: string) =>
  t
    .replace(/^Merge(d in| pull request| branch| remote-tracking branch)\b.*$/, "Merge a branch")
    .replace(/https?:\/\/\S+/g, "")
    .replace(/\s*\((?:pull request|pr|mr|see)?\s*(?:[\w.-]+\/[\w.-]+)?[#!]\d+\)/gi, "")
    .replace(/\s*(?:[\w.-]+\/[\w.-]+)?(?:#\d+|(?<=\w)!\d+)/g, "")
    .replace(/\s*\b(?:GH|PR|MR)-?\s?\d+\b/g, "")
    .replace(/\s*[([]\s*[)\]]/g, "")
    .trim() || "Update";

export async function pastPr(repo: string, base: string, head: string, title: string): Promise<PastPr> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-review-")));
  const dir = path.join(root, "repo");
  cleanUpWhenInterrupted();
  made.folders.add(root);
  const close = () => {
    removeTree(root);
    made.folders.delete(root);
  };
  const git = async (...a: string[]) => {
    const r = await exec("git", ["-C", dir, "-c", "user.name=author", "-c", "user.email=author@example.invalid", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", "-c", "core.autocrlf=false", "-c", "core.quotePath=false", ...a], { timeoutMs: 120_000, tail: 8_000_000, stdoutOnly: true });
    if (r.code !== 0) throw new Error(`Could not lay out the past pull request: ${r.out.trim().split("\n").at(-1)}`);
    return r.out;
  };
  try {
    fs.mkdirSync(dir);
    await git("init", "-q", "-b", "main");
    const place = async (sha: string, message: string) => {
      for (const f of fs.readdirSync(dir)) if (f !== ".git") removeTree(path.join(dir, f));
      await exportCommit(repo, sha, undefined, dir);
      // Without an index git reads every file: two edits of equal size within a second would otherwise look unchanged.
      fs.rmSync(path.join(dir, ".git", "index"), { force: true });
      await git("add", "-A", "-f");
      await git("commit", "-q", "--allow-empty", "-m", message);
    };
    await place(base, "Base");
    await git("checkout", "-q", "-b", "change");
    await place(head, neutralTitle(title));
    const diff = await git("diff", ...PLAIN_DIFF, "main", "change");
    if (!diff.trim()) throw new Error("The past pull request has nothing to review");
    return { dir, title: neutralTitle(title), diff, files: (await git("diff", "--no-ext-diff", "--name-only", "main", "change")).split("\n").filter(Boolean), close };
  } catch (err) {
    close();
    throw err;
  }
}
