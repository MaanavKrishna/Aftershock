import type { Candidate } from "./find";

/** A word without its ending, so that "proxy" finds "proxies" and "crash" finds "crashed". */
const stem = (w: string) => (w.length < 5 ? w : w.replace(/ies$/, "y").replace(/(?:ing|ed|es|s)$/, ""));
const wordsOf = (s: string) => s.toLowerCase().split(/[^a-z0-9_#]+/).filter(Boolean);

function matches(c: Candidate, words: string[]): number {
  const title = c.title.toLowerCase();
  const own = wordsOf(title).map(stem);
  const where = c.sources.join("\n").toLowerCase();
  return words.filter((w) => {
    const s = stem(w);
    return title.includes(w) || where.includes(w) || `#${c.pr}` === w || own.some((t) => t.startsWith(s) || (t.length > 3 && s.startsWith(t)));
  }).length;
}

/** Past fixes by the words of their title, files or pull request, newest first. When none has every word, those with the most of them, and `some` is set. */
export function searchFixes(all: Candidate[], query: string): { found: Candidate[]; some: boolean } {
  const words = [...new Set(wordsOf(query))];
  const newest = (a: Candidate, b: Candidate) => b.date.localeCompare(a.date);
  if (!words.length) return { found: [...all].sort(newest), some: false };
  const hits = all.map((c) => ({ c, n: matches(c, words) })).filter((x) => x.n);
  const whole = hits.filter((x) => x.n === words.length);
  const most = Math.max(0, ...hits.map((x) => x.n));
  return whole.length ? { found: whole.map((x) => x.c).sort(newest), some: false } : { found: hits.filter((x) => x.n === most).map((x) => x.c).sort(newest), some: hits.length > 0 };
}
