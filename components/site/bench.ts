import results from "@/bench/results.json";
import repos from "@/bench/repos.json";
import closed from "@/bench/close.json";
import byHand from "@/bench/judging/answers.json";
import judged from "@/bench/judging/close-answers.json";

/**
 * Every number on the site about the evidence is counted here from the files in bench/, so a new run updates the
 * pages by itself. Nothing below is typed by hand except the pass marks, which were set before the runs.
 */
export type Outcome = "own-test" | "tests" | "types" | "lead" | "unclear";
type Repo = {
  name: string; kind: string; commit: string; ran: boolean; tests: number; provenBugs: number; why?: string; setting?: string;
  passes: Record<"second" | "third", { minutes: number } | null>;
  history: { changesThatIntroducedThem: number } | null;
  types: string | null;
  results: { fix: string; title: string; date: string; outcome: string; proven: boolean; by: string[] }[];
};
type Tried = { repo: string; fix: string; title: string; status: string; reason?: string; symptom?: string; by?: string; tries?: number; path?: string; code?: string };
type Card = { repo: string; fix?: string; kind: string; counts: boolean };

const REPOS = results as unknown as Repo[];
const TRIED = closed as unknown as Tried[];
const HAND = (byHand as unknown as Card[]).filter((c) => c.counts);
const URLS = new Map((repos as { name: string; url: string }[]).map((r) => [r.name, r.url]));

export const GITHUB = "https://github.com/MaanavKrishna/Aftershock";
export const raw = (file: string) => `${GITHUB}/blob/main/bench/${file}`;
export const fixUrl = (repo: string, fix: string) => `${URLS.get(repo)}/commit/${fix}`;
export const repoUrl = (repo: string) => URLS.get(repo) ?? GITHUB;

const count = (r: Repo[], ...o: Outcome[]) => r.reduce((n, x) => n + x.results.filter((f) => o.includes(f.outcome as Outcome)).length, 0);
const proved = TRIED.filter((t) => t.status === "closed");
const wanted = new Set((judged as unknown as Card[]).filter((c) => c.counts).map((c) => `${c.repo} ${c.fix}`));
const gapRepos = new Set([...proved.filter((t) => wanted.has(`${t.repo} ${t.fix}`)).map((t) => t.repo), ...HAND.map((h) => h.repo)]);
const apps = REPOS.filter((r) => r.kind === "application");

export const BENCH = {
  projects: REPOS.length,
  ran: REPOS.filter((r) => r.ran).length,
  undone: count(REPOS, "own-test", "tests", "types", "lead", "unclear"),
  noticed: count(REPOS, "own-test", "tests", "types"),
  ownTest: count(REPOS, "own-test"),
  otherTests: count(REPOS, "tests"),
  types: count(REPOS, "types"),
  nothing: count(REPOS, "lead"),
  unclear: count(REPOS, "unclear"),
  /** Given to Close, with nobody picking or helping. The rest of `nothing` had been tried by hand before. */
  tried: TRIED.length,
  skipped: TRIED.filter((t) => t.status === "skipped").length,
  worth: TRIED.filter((t) => t.status !== "skipped").length,
  proved: proved.length,
  byHand: HAND.length,
  gaps: proved.filter((t) => wanted.has(`${t.repo} ${t.fix}`)).length + HAND.length,
  gapProjects: gapRepos.size,
  enoughBugs: REPOS.filter((r) => r.provenBugs >= 10).length,
  apps: apps.length,
  appsWithGap: apps.filter((r) => HAND.some((h) => h.repo === r.name)).length,
  reviewable: REPOS.filter((r) => (r.history?.changesThatIntroducedThem ?? 0) >= 8).length,
};

export const PROJECTS = REPOS.map((r) => ({
  name: r.name, kind: r.kind, ran: r.ran, why: r.why ?? "", tests: r.tests, undone: r.results.length,
  ownTest: count([r], "own-test"), other: count([r], "tests", "types"), nothing: count([r], "lead"), unclear: count([r], "unclear"),
}));

/** What a user would see for the gaps found by hand, shortened from the cards the judges read (bench/judging/cards.md). */
const HAND_SYMPTOMS: Record<string, string> = {
  "5e9a021": "`sqlite-utils install -e '.[test]'` stops with \"Directory '.[test]' does not exist\".",
  f6d7311: "`import sqlite_utils` and every command fail with ModuleNotFoundError when typing_extensions isn't installed.",
  "6434fd8": "The question counter includes questions that are never asked, so it shows [1/3], [2/3] and then finishes.",
  e751eb2: "Using a template with a pre_prompt hook by the path `.` stops with FileExistsError.",
  "88a81c5": "The asynchronous client ignores the TLS settings given for a proxy and uses defaults.",
  "89599a9": "With both verify=False and cert=..., the client certificate is never sent, and nothing says so.",
  d4ac8b56: "`npm init slidev` prints \"[object Object] install\", and answering yes tries to run a command with that name.",
};
/** One reason in close.json only makes sense beside its fix, so it is told in full here. */
const RETOLD: Record<string, string> = { "987c6e66": "When any other module called attr is on the path, rich.pretty.pprint of ordinary objects raises AttributeError: module 'attr' has no attribute 'has'." };
const titleOf = (repo: string, fix: string) => REPOS.find((r) => r.name === repo)?.results.find((f) => f.fix.startsWith(fix) || fix.startsWith(f.fix))?.title ?? "";
export const GAPS = [
  ...proved.map((t) => ({ repo: t.repo, fix: t.fix, title: t.title, symptom: RETOLD[t.fix] ?? t.symptom ?? "", by: t.by ?? "" })),
  ...HAND.map((h) => ({ repo: h.repo, fix: h.fix!, title: titleOf(h.repo, h.fix!), symptom: HAND_SYMPTOMS[h.fix!] ?? "", by: "" })),
];
export const SKIPPED = TRIED.filter((t) => t.status === "skipped").map((t) => ({ repo: t.repo, fix: t.fix, title: t.title, reason: t.reason ?? "" }));

export type Undone = { fix: string; title: string; date: string; outcome: Outcome; by: string[]; /** What became of a fix that nothing noticed. */ after?: { kind: "test" | "skipped" | "tried"; text: string; by?: string } };
/** One project's drill as it ran, with what was done about each fix that nothing noticed. */
export function projectDrill(name: string): { name: string; url: string; commit: string; tests: number; types: string | null; setting?: string; minutes: number; results: Undone[] } | null {
  const r = REPOS.find((x) => x.name === name && x.ran);
  if (!r) return null;
  const same = (a: string, b?: string) => Boolean(b) && (a.startsWith(b!) || b!.startsWith(a));
  const results = r.results.map((f): Undone => {
    const gap = GAPS.find((g) => g.repo === name && same(f.fix, g.fix));
    const skipped = SKIPPED.find((g) => g.repo === name && same(f.fix, g.fix));
    const after: Undone["after"] = f.outcome !== "lead" ? undefined : gap ? { kind: "test", text: gap.symptom, by: gap.by } : skipped ? { kind: "skipped", text: skipped.reason } : { kind: "tried", text: "Tried by hand. No test was proven that both judges wanted." };
    return { fix: f.fix, title: f.title, date: f.date, outcome: f.outcome as Outcome, by: f.by, ...(after ? { after } : {}) };
  });
  return { name, url: repoUrl(name), commit: r.commit, tests: r.tests, types: r.types, setting: r.setting, minutes: (r.passes.third ?? r.passes.second)?.minutes ?? 0, results };
}

/** The case the home page and the product page tell: a real past bug, the project's own tests, and the test Close kept. */
export const CASE = (() => {
  const t = proved.find((x) => x.fix === "5429f0d4")!;
  const r = REPOS.find((x) => x.name === t.repo)!;
  return { repo: r.name, commit: r.commit.slice(0, 7), tests: r.tests, fix: t.fix, url: fixUrl(r.name, t.fix), title: t.title, symptom: t.symptom!, path: t.path!, code: t.code!.trimEnd(), undone: r.results.length, ownTest: count([r], "own-test"), other: count([r], "tests", "types"), nothing: count([r], "lead"), unclear: count([r], "unclear") };
})();

export const n = (x: number) => x.toLocaleString("en-US");
