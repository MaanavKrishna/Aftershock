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
  if (isLocal(repoUrl)) {
    gitDir = repoUrl.replace(/^file:\/\//, "");
  } else {
    const cache = path.join(os.homedir(), ".cache", "aftershock", "repos", createHash("sha1").update(repoUrl).digest("hex"));
    const auth = token ? ["-c", `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`] : [];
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
  const archive = path.join(dest, "..", `${path.basename(dest)}.tar`);
  const a = await exec("git", ["-C", gitDir, "archive", "--format=tar", "-o", archive, sha], { timeoutMs: 120_000 });
  if (a.code !== 0) throw new Error(`Commit ${sha} does not exist in the repository`);
  fs.mkdirSync(dest, { recursive: true });
  const x = await exec("tar", ["-xf", archive, "-C", dest], { timeoutMs: 120_000 });
  fs.rmSync(archive, { force: true });
  if (x.code !== 0) throw new Error("Could not unpack the commit");
}
