import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exec } from "./exec";

const isLocal = (url: string) => url.startsWith("/") || url.startsWith("file://");

/** Exports exactly one commit's files into dest, without a .git directory. */
export async function exportCommit(repoUrl: string, sha: string, token: string | undefined, dest: string): Promise<void> {
  if (!/^[0-9a-f]{7,40}$/i.test(sha) && !/^[A-Za-z0-9._/-]{1,100}$/.test(sha)) throw new Error("Invalid commit reference");
  let gitDir: string;
  const auth = token ? ["-c", `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`] : [];
  if (isLocal(repoUrl)) {
    gitDir = repoUrl.replace(/^file:\/\//, "");
  } else {
    const cache = path.join(os.homedir(), ".cache", "aftershock", "repos", createHash("sha1").update(repoUrl).digest("hex"));
    if (!fs.existsSync(cache)) {
      fs.mkdirSync(path.dirname(cache), { recursive: true });
      const c = await exec("git", [...auth, "clone", "--quiet", "--bare", "--filter=blob:none", repoUrl, cache], { timeoutMs: 300_000 });
      if (c.code !== 0) throw new Error("Could not clone the repository");
    }
    const f = await exec("git", [...auth, "-C", cache, "fetch", "--quiet", "origin", sha], { timeoutMs: 300_000 });
    if (f.code !== 0) {
      const has = await exec("git", ["-C", cache, "cat-file", "-e", `${sha}^{commit}`], { timeoutMs: 30_000 });
      if (has.code !== 0) throw new Error(`Commit ${sha} could not be fetched`);
    }
    gitDir = cache;
  }
  fs.mkdirSync(dest, { recursive: true });
  // Not `git archive`: it follows export-ignore and export-subst, which drop files and write commit details into others.
  const at = await exec("git", ["-C", gitDir, "rev-parse", "--absolute-git-dir"], { timeoutMs: 30_000, stdoutOnly: true });
  if (at.code !== 0) throw new Error(`${gitDir} is not a git repository`);
  const index = `${dest}.index`;
  const plain = ["core.sparseCheckout=false", "core.fsmonitor=false", "core.autocrlf=false", "filter.lfs.smudge=", "filter.lfs.process=", "filter.lfs.required=false"].flatMap((c) => ["-c", c]);
  const x = await exec("git", [...auth, ...plain, `--git-dir=${at.out.trim()}`, `--work-tree=${dest}`, "read-tree", "--reset", "-u", `${sha}^{tree}`], { cwd: dest, timeoutMs: 300_000, env: { GIT_INDEX_FILE: index } });
  fs.rmSync(index, { force: true });
  if (x.code !== 0) throw new Error(`Commit ${sha} does not exist in the repository or could not be unpacked`);
}

/** Writes one file into an exported commit. The commit may hold links, which must never lead a write outside the folder. */
export function placeFile(root: string, file: string, content: string | Buffer, executable = false): void {
  const at = path.join(root, file);
  const base = fs.realpathSync(root);
  // The nearest folder that exists decides where the file would land.
  let parent = path.dirname(at);
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  if (!inside(base, fs.realpathSync(parent))) throw new Error(`${file} leads outside the repository through a link`);
  fs.mkdirSync(path.dirname(at), { recursive: true });
  fs.rmSync(at, { force: true, recursive: true });
  fs.writeFileSync(at, content, { mode: executable ? 0o755 : 0o644 });
}

/** A regular file of an exported commit, or null when it is missing or a link leads outside. */
export function readPlaced(root: string, file: string): Buffer | null {
  const at = path.join(root, file);
  if (!fs.existsSync(at) || !fs.lstatSync(at).isFile() || !inside(fs.realpathSync(root), fs.realpathSync(at))) return null;
  return fs.readFileSync(at);
}
const inside = (base: string, at: string) => at === base || at.startsWith(base + path.sep);
