/**
 * For each fix that has lost its own test (from lostTests.ts): does today's suite still notice when the bug returns,
 * and if not, would the original test have? "confirmed" needs both a silent suite and an original that still works.
 *
 *   node confirmLost.mjs <repo> <commit> <lost.json> <out.json> [folder]
 */
import fs from "node:fs";
import { brokenTests, caseKey, repeated, steadyTests } from "@/lib/domain/catch";
import { RepoReader } from "@/lib/drill/repo";
import { installer } from "@/lib/drill/run";
import { undoFix } from "@/lib/drill/undo";
import { findFixes } from "@/lib/history/find";
import { detectRecipe } from "@/lib/runner/recipe";

const [dir, head, lost, out, within] = process.argv.slice(2);
const repo = new RepoReader(dir);
const recipe = await detectRecipe(repo.reader(head), { within });
const opened = await installer({ dir, repo, head, recipe, workdir: within })(head);
if ("error" in opened) throw new Error(opened.error);
const ws = opened.workspace;
const rows: unknown[] = [];
try {
  const [a, b] = await Promise.all([ws.suite(), ws.suite()]);
  if (!a.ok || !b.ok) throw new Error("The suite did not run");
  const steady = steadyTests([a.cases, b.cases]);
  const { found } = await findFixes(dir, head, recipe.framework, { within, commits: 100_000 });
  const files = await repo.files(head);
  for (const r of JSON.parse(fs.readFileSync(lost, "utf8")).rows as { sha: string; title: string; state: string; tests: { file: string; name: string }[] }[]) {
    const say = (result: string, detail: unknown) => { rows.push({ fix: r.sha.slice(0, 8), title: r.title, state: r.state, result, detail }); console.log(dir.split("/").at(-1), r.sha.slice(0, 8), result, JSON.stringify(detail).slice(0, 300)); };
    const undone = await undoFix(repo, head, files, found.find((c) => c.sha === r.sha)!);
    if (!undone.ok) { say("can't be undone", undone.reason); continue; }
    const first = await ws.suite({ changes: undone.changes });
    if (!first.ok) { say("unclear", first.reason); continue; }
    let broken = brokenTests(steady, first.cases);
    if (broken.length) {
      const [again, without] = await Promise.all([ws.suite({ changes: undone.changes }), ws.suite()]);
      if (!again.ok || !without.ok) { say("unclear", "the repeat did not run"); continue; }
      broken = repeated(broken, again.cases).filter((t) => !brokenTests(steady, without.cases).some((w) => caseKey(w) === caseKey(t)));
    }
    if (broken.length) { say("still noticed", broken.slice(0, 4).map((t) => `${t.name}: ${(t.message ?? "").slice(0, 80)}`)); continue; }
    const paths = [...new Set(r.tests.map((t) => t.file))];
    const original = await Promise.all(paths.map(async (path) => ({ path, content: await repo.file(r.sha, path) })));
    const mine = (run: Awaited<ReturnType<typeof ws.suite>>) => (run.ok ? run.cases.filter((c) => r.tests.some((t) => c.name.includes(t.name))).map((c) => `${c.outcome} ${c.name.slice(-60)} ${(c.message ?? "").slice(0, 100)}`) : [run.reason]);
    const [bug, ok] = await Promise.all([ws.suite({ changes: [...undone.changes, ...original], files: paths }), ws.suite({ changes: original, files: paths })]);
    const [withBug, healthy] = [mine(bug), mine(ok)];
    const holds = healthy.some((h, i) => h.startsWith("passed") && withBug[i]?.startsWith("failed"));
    say(holds ? "CONFIRMED" : "nothing notices, original doesn't either", { withBug, healthy });
  }
} finally {
  await ws.close();
  fs.writeFileSync(out, `${JSON.stringify(rows, null, 1)}\n`);
}
