import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exec } from "@/lib/runner/exec";
import { sameBehaviour } from "@/lib/history/sameBehaviour";
import type { Change } from "@/lib/runner/batch";
import type { Candidate } from "@/lib/history/find";
import type { RepoReader } from "./repo";

export type Source = { path: string; parent: string | null; fix: string | null; /** Where the file lives today. */ today: string | null; head: string | null };
export type Undone = { ok: true; changes: Change[]; sources: Source[] } | { ok: false; reason: string };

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

/** Today's code with one fix undone, keeping every later change; or why that isn't possible. */
export async function undoFix(repo: RepoReader, head: string, files: Set<string>, c: Pick<Candidate, "sha" | "parent" | "sources">): Promise<Undone> {
  const sources = await Promise.all(
    c.sources.map(async (p): Promise<Source> => {
      const today = pathToday(p, files);
      const [parent, fix, now] = await Promise.all([repo.file(c.parent, p), repo.file(c.sha, p), today ? repo.file(head, today) : null]);
      return { path: p, parent, fix, today, head: now };
    }),
  );
  const changes: Change[] = [];
  for (const f of sources) {
    if (f.parent === f.fix) continue;
    if (f.fix === null) {
      if (f.parent !== null && f.head === null) changes.push({ path: f.path, content: f.parent });
      continue;
    }
    if (f.head === null || f.today === null) return { ok: false, reason: `${f.path} no longer exists` };
    if (f.parent === null) {
      if (f.head !== f.fix) return { ok: false, reason: `${f.path} was added by the fix and has changed since` };
      changes.push({ path: f.today, content: null }); // removed, not emptied: an empty module still imports
      continue;
    }
    const undone = await mergeUndo(f.head, f.fix, f.parent);
    if (undone === null) return { ok: false, reason: `The lines the fix changed in ${f.path} have changed since` };
    if (!sameBehaviour(f.path, undone, f.head)) changes.push({ path: f.today, content: undone });
  }
  return changes.length ? { ok: true, changes, sources } : { ok: false, reason: "Undoing the fix changes nothing a test could notice" };
}
