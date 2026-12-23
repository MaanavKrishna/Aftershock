/**
 * Which fixes have lost the test that came with them? Reads git only. A lost test is one whose name is in no test
 * file today (deleted), or whose lines of checking have changed (edited). Only running it can show whether that matters.
 *
 *   node lostTests.mjs <repo> <commit> <framework> <out.json> [folder]
 */
import fs from "node:fs";
import { RepoReader } from "@/lib/drill/repo";
import { changesBehaviour, undoFix } from "@/lib/drill/undo";
import { findFixes } from "@/lib/history/find";
import { ownTests, testBlocks } from "@/lib/history/ownTests";
import { frameworkDef, type Framework } from "@/lib/runner/frameworks";

const [dir, head, fw, out, within] = process.argv.slice(2);
const framework = fw as Framework;
const repo = new RepoReader(dir);
const isTest = frameworkDef(framework).isTestFile;
const files = await repo.files(head);
const today = new Map<string, string[]>(); // test name → bodies today
for (const f of [...files].filter(isTest)) for (const b of testBlocks((await repo.file(head, f)) ?? "", framework)) today.set(b.name, [...(today.get(b.name) ?? []), b.body]);

const checks = (body: string) => body.split("\n").map((l) => l.replace(/\s+/g, "")).filter((l) => /assert|expect|raises|toBe|toEqual|warns/.test(l));
const { found } = await findFixes(dir, head, framework, { within, commits: 100_000 });
const n = { fixes: found.length, withNamedTests: 0, canComeBack: 0, kept: 0, edited: 0, deleted: 0 };
const rows: { sha: string; date: string; title: string; state: "edited" | "deleted"; tests: { file: string; name: string }[] }[] = [];
for (const c of found) {
  const tests = await Promise.all(c.tests.filter(isTest).map(async (path) => ({ path, parent: await repo.file(c.parent, path), fix: await repo.file(c.sha, path) })));
  const own = ownTests(tests, framework).flatMap((o) => o.tests.map((t) => ({ file: o.file, name: t.name, body: testBlocks(tests.find((x) => x.path === o.file)?.fix ?? "", framework).find((b) => b.name === t.name)?.body ?? "" })));
  if (!own.length) continue;
  n.withNamedTests++;
  if (!(await changesBehaviour(repo, c)) || !(await undoFix(repo, head, files, c)).ok) continue;
  n.canComeBack++;
  const state = (t: (typeof own)[number]) => {
    const now = today.get(t.name);
    return !now ? "deleted" : now.some((b) => { const has = new Set(checks(b)); return checks(t.body).every((l) => has.has(l)); }) ? "kept" : "edited";
  };
  const states = own.map(state);
  if (states.includes("kept")) { n.kept++; continue; }
  const s = states.includes("edited") ? "edited" : "deleted";
  n[s]++;
  rows.push({ sha: c.sha, date: c.date, title: c.title, state: s, tests: own.map(({ file, name }) => ({ file, name })) });
}
fs.writeFileSync(out, `${JSON.stringify({ ...n, rows }, null, 1)}\n`);
console.log(dir.split("/").at(-1), JSON.stringify(n));
