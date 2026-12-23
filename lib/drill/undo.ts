import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exec } from "@/lib/runner/exec";
import { sameBehaviour } from "@/lib/history/sameBehaviour";
import type { Change } from "@/lib/runner/batch";
import type { Candidate } from "@/lib/history/find";
import type { RepoReader } from "./repo";

export type Undone = { ok: true; changes: Change[] } | { ok: false; reason: string };

/** Where a file from history lives today: the same path, or the one file whose path ends the same way (`click/core.py` → `src/click/core.py`). */
export function pathToday(old: string, files: Set<string>): string | null {
  if (files.has(old)) return old;
  const parts = old.split("/");
  for (let i = 0; i < Math.max(1, parts.length - 1); i++) {
    const tail = parts.slice(i).join("/");
    const matches = [...files].filter((f) => f === tail || f.endsWith(`/${tail}`));
    if (matches.length === 1) return matches[0];
    if (matches.length > 1) return null;
  }
  return null;
}

/** Three-way merge: today's file, with the change from `fix` back to `parent` applied. Null when they touch the same lines. */
export async function mergeUndo(head: string, fix: string, parent: string): Promise<string | null> {
  if (head === fix) return parent;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-undo-"));
  try {
    for (const [name, text] of Object.entries({ head, fix, parent })) fs.writeFileSync(path.join(dir, name), text);
    const r = await exec("git", ["merge-file", "-p", "-q", "head", "fix", "parent"], { cwd: dir, timeoutMs: 20_000, tail: 8_000_000, stdoutOnly: true });
    return r.code === 0 ? r.out : null;
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** Whether a fix changed what its code does, not only types, comments or layout. */
export async function changesBehaviour(repo: RepoReader, c: Pick<Candidate, "sha" | "parent" | "sources">): Promise<boolean> {
  for (const p of c.sources) {
    const [a, b] = await Promise.all([repo.file(c.parent, p), repo.file(c.sha, p)]);
    if (a === null || b === null || !sameBehaviour(p, a, b)) return true;
  }
  return false;
}

const BINARY = Symbol("not UTF-8 text");
/** Text that survives being read and written: anything else would be damaged by undoing a fix in it. */
async function text(repo: RepoReader, sha: string, path: string): Promise<string | null | typeof BINARY> {
  const bytes = await repo.bytes(sha, path);
  if (bytes === null) return null;
  const s = bytes.toString("utf8");
  return Buffer.from(s, "utf8").equals(bytes) && !s.includes("\0") ? s : BINARY;
}

/**
 * Today's code with one fix undone, keeping every later change; or why that isn't possible.
 * `others` are files the fix changed that can carry behaviour without being source, such as data or SQL.
 */
export async function undoFix(repo: RepoReader, head: string, files: Set<string>, c: Pick<Candidate, "sha" | "parent" | "sources"> & { others?: string[] }): Promise<Undone> {
  const changes: Change[] = [];
  let matters = false;
  for (const path of [...c.sources, ...(c.others ?? [])]) {
    const today = pathToday(path, files);
    const [parent, fix, now, kind] = await Promise.all([text(repo, c.parent, path), text(repo, c.sha, path), today ? text(repo, head, today) : null, today ? repo.kind(head, today) : repo.kind(c.parent, path)]);
    if (parent === BINARY || fix === BINARY || now === BINARY || kind === "link" || kind === "other") return { ok: false, reason: `${path} isn't plain UTF-8 text` };
    if (parent === fix) continue;
    const executable = kind === "executable";
    if (fix === null) {
      if (parent !== null && now === null) changes.push({ path, content: parent, executable });
      matters ||= parent !== null && now === null;
      continue;
    }
    if (now === null || today === null) return { ok: false, reason: `${path} no longer exists` };
    if (parent === null) {
      if (now !== fix) return { ok: false, reason: `${path} was added by the fix and has changed since` };
      changes.push({ path: today, content: null }); // removed, not emptied: an empty module still imports
      matters = true;
      continue;
    }
    const undone = await mergeUndo(now, fix, parent);
    if (undone === null) return { ok: false, reason: `The lines the fix changed in ${path} have changed since` };
    if (sameBehaviour(path, undone, now)) continue;
    changes.push({ path: today, content: undone, executable });
    matters = true;
  }
  return matters ? { ok: true, changes } : { ok: false, reason: "Undoing the fix changes nothing a test could notice" };
}
