import { linesBeforeFix } from "@/lib/drill/introduced";
import { bareTitle, type RepoReader } from "@/lib/drill/repo";
import { isSourcePath, type Candidate } from "@/lib/history/find";
import type { Framework } from "@/lib/runner/frameworks";

export type Pr = { sha: string; parent: string; title: string };

/**
 * Past changes with no known bug: old enough for one to have surfaced, similar in size, and none of the
 * likely fixes since then rewrote their lines. A reviewer that raises a serious alarm on these is probably wrong,
 * though such a change can still hold a bug nobody has found.
 */
export async function goodPrs(repo: RepoReader, head: string, framework: Framework, fixes: Candidate[], o: { count: number; avoid: Set<string>; settledFor?: number }): Promise<Pr[]> {
  const chain = await repo.mainline(head, 2000);
  const order = new Map(chain.map((c, i) => [c.sha, i]));
  const isFix = new Set(fixes.map((f) => f.sha));
  const reverted = await repo.reverted(head);
  const out: Pr[] = [];
  let looked = 0;
  // Spread over the history instead of taking neighbours, which tend to touch the same code.
  const from = Math.min(o.settledFor ?? 100, Math.floor(chain.length / 3));
  const step = Math.max(1, Math.floor((chain.length - from) / (o.count * 8)));
  for (let i = from; i < chain.length - 1 && out.length < o.count && looked < o.count * 12; i += step) {
    const c = chain[i];
    // A change that was taken back was probably wrong, and a revert is no ordinary change.
    if (isFix.has(c.sha) || o.avoid.has(c.sha) || /^revert\b/i.test(c.subject) || reverted.has(c.sha) || reverted.has(bareTitle(c.subject))) continue;
    const parent = chain[i + 1].sha;
    const stats = await repo.stats(parent, c.sha);
    const sources = stats.filter((f) => isSourcePath(framework, f.path));
    const lines = sources.reduce((n, f) => n + f.changed, 0);
    if (lines < 10 || lines > 600 || stats.length > 25 || stats.reduce((n, f) => n + f.changed, 0) > 2_000) continue;
    looked++;
    const paths = new Set(sources.map((f) => f.path));
    const later = fixes.filter((f) => (order.get(f.sha) ?? Infinity) < i && f.sources.some((p) => paths.has(p)));
    if (later.length > 25) continue; // too busy to check properly
    let clean = true;
    for (const f of later) {
      const changed = linesBeforeFix(await repo.diff(f.parent, f.sha));
      for (const p of f.sources.filter((x) => paths.has(x))) {
        const wrote = await repo.blame(f.parent, p, changed.get(p) ?? []);
        if ((await Promise.all(wrote.slice(0, 5).map((s) => repo.landed(s, f.parent)))).includes(c.sha)) clean = false;
      }
      if (!clean) break;
    }
    if (clean) out.push({ sha: c.sha, parent, title: c.subject });
  }
  return out;
}
