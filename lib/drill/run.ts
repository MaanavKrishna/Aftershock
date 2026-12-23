import { brokenTests, judge, repeated, steadyTests, caseKey, testRate, type Broken, type Judged } from "@/lib/domain/catch";
import { absentCode, addedByFix, ARITY, changesSignature, missingName } from "@/lib/domain/missing";
import { findFixes, isSourcePath, isTestPath, type Candidate } from "@/lib/history/find";
import { isOwn, movedTests, ownTests, type OwnTests } from "@/lib/history/ownTests";
import { slimPytest } from "@/lib/history/slimTest";
import { DockerWorkspace, type Change, type Workspace } from "@/lib/runner/batch";
import { frameworkDef } from "@/lib/runner/frameworks";
import { detectRecipe, type Recipe } from "@/lib/runner/recipe";
import { estimateTokens, pickPrs, runReviewer, type ReviewerReport } from "@/lib/reviewers/lane";
import type { Ask, Reviewer } from "@/lib/reviewers/reviewers";
import type { RepoReader } from "./repo";
import { introducedBy, proveInHistory, type Proof } from "./introduced";
import { changesBehaviour, undoFix, type Undone } from "./undo";
import type { DrillReport, DrillResult } from "./types";
import { checkTypes, findTypeChecker, newErrors, noticesMistakes, type TypeChecker } from "./typeChecker";

export type OpenWorkspace = (sha: string) => Promise<{ workspace: Workspace } | { error: string }>;
export type DrillOptions = {
  dir: string;
  name: string;
  repo: RepoReader;
  head: string;
  recipe: Recipe;
  workdir?: string;
  limit: number;
  commits?: number;
  parallel: number;
  /** Start no new replay after this long. */
  minutes?: number;
  /** Also find the change that introduced each proven bug. */
  trace?: boolean;
  /** Also show an AI reviewer the past changes that introduced bugs, mixed with sound ones. */
  review?: { reviewer: Reviewer; ask: Ask; count: number; /** Asked once the size is known. No reviewer sees any code before this says yes. */ confirm: (o: { bugs: number; good: number; tokens: number | null }) => Promise<boolean> };
  say: (line: string) => void;
  /** Tests replace Docker. */
  open?: OpenWorkspace;
};

/** Installs a commit. An older one is set up the way it was then: its own package manager, and the Python and packages of its time. */
export function installer(o: Pick<DrillOptions, "dir" | "repo" | "head" | "recipe" | "workdir">): OpenWorkspace {
  return async (sha) => {
    let recipe = o.recipe;
    if (sha !== o.head && !recipe.custom) {
      const then = await detectRecipe(o.repo.reader(sha), { within: o.workdir, asOf: await o.repo.date(sha) });
      if (then.framework !== recipe.framework) return { error: `This commit was tested with ${then.framework}` };
      recipe = then;
    }
    return DockerWorkspace.open({ repo: o.dir, sha, recipe, workdir: o.workdir });
  };
}

export async function drill(o: DrillOptions): Promise<DrillReport> {
  const started = Date.now();
  const open: OpenWorkspace = o.open ?? installer(o);
  const { found: likely, searched, shallow } = await findFixes(o.dir, o.head, o.recipe.framework, { commits: o.commits, within: o.workdir });
  const { picked, movedOn } = await replayable(o, likely);
  const report: DrillReport = {
    schema: 1, repository: o.name, head: o.head, framework: o.recipe.framework, startedAt: new Date(started).toISOString(), minutes: 0,
    searched: { commits: searched, fixes: likely.length, movedOn, shallow }, suite: { tests: 0, steady: 0, seconds: 0, types: null, ...(buildsFirst(o.recipe) ? { built: true as const } : {}) }, results: [], rate: { caught: 0, total: 0 },
  };
  const done = (invalid?: string): DrillReport => ({ ...report, ...(invalid ? { invalid, results: [] } : {}), rate: testRate(invalid ? [] : report.results), minutes: Math.round((Date.now() - started) / 6000) / 10 });
  if (!likely.length) return done(shallow ? "This is a shallow clone, so there is little history to search. Run `git fetch --unshallow` first." : `No bug fixes found in the last ${searched} commits.`);
  if (!picked.length) return done(`All ${likely.length} likely fixes have been rewritten since, so none can be brought back.`);

  o.say(`Found ${likely.length} likely bug fixes in ${searched} commits. Picked the best ${picked.length} that still fit today's code. Installing it…`);
  const opened = await open(o.head);
  if ("error" in opened) return done(opened.error);
  const ws = opened.workspace;
  try {
    o.say("Running your tests twice, to know which ones are steady…");
    const [first, second] = await Promise.all([ws.suite(), ws.suite()]);
    if (!first.ok) return done(noRun(first));
    if (!second.ok) return done(noRun(second));
    const steady = steadyTests([first.cases, second.cases]);
    report.suite = { ...report.suite, tests: first.cases.length, steady: steady.size, seconds: Math.round(second.ms / 1000) };
    if (!steady.size) return done("None of your tests pass in a clean copy with no network, so they can't catch anything here.");

    const checker = await findTypeChecker(o.repo.reader(o.head, o.workdir));
    const typesBefore = checker ? await checkTypes(ws, checker) : null;
    const typed = checker && typesBefore && (await noticesMistakes(ws, checker, typesBefore, await typedFiles(o, picked))) ? checker : null;
    if (typed) report.suite.types = typed.name;

    const paths = new Set([...(await o.repo.files(o.head)), ...likely.flatMap((c) => c.tests)]);
    const unusable = second.cases.filter((t) => !steady.has(caseKey(t)));
    const bench: Bench = { o, ws, open, steady, unusable, paths, checker: typed, typesBefore: typesBefore ?? [] };
    if (!(await control(bench, picked))) return done("Breaking your code on purpose made no test fail, so the tests aren't running against this copy of the code. If they need a build first, add it to the install command with --install.");

    o.say(`${steady.size} steady tests. Bringing back ${picked.length} old bugs, one at a time…`);
    const until = o.minutes ? started + o.minutes * 60_000 : Infinity;
    report.results = await pool(picked, o.parallel, () => Date.now() < until, async ({ fix: c, undone }) => {
      const r = await replay(bench, c, undone).catch((err): Judged => ({ outcome: "unclear", proven: false, by: [], reason: err instanceof Error ? err.message : String(err) }));
      const introduced = o.trace && r.proven ? await withProof(bench, c, (proof) => introducedBy(o.repo, c, proof, open)).catch(() => null) : null;
      o.say(`  ${r.outcome.padEnd(9)} ${c.sha.slice(0, 7)} ${c.title.slice(0, 80)}`);
      const { sha, date, title, pr, sources } = c;
      return { ...r, ...(introduced ? { introduced } : {}), fix: { sha, date, title, sources, ...(pr ? { pr } : {}) } } satisfies DrillResult;
    });
    if (report.results.length < picked.length) report.stoppedEarly = { planned: picked.length };
    // Everything above is already worth reporting, whatever happens to the reviewer.
    if (o.review) {
      report.reviewer = (await reviewLane(bench, likely, o.review).catch((err) => {
        o.say(`The reviewer could not be tested: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      })) ?? undefined;
    }
    return done();
  } finally {
    await ws.close();
  }
}

/** Whether the setup someone gave builds the code. Undoing a fix afterwards doesn't rebuild it. */
export const buildsFirst = (r: Recipe) => Boolean(r.custom) && /\bbuild\b/.test(r.install);

const noRun = (r: { reason: string; timedOut?: boolean }) => (r.timedOut ? `${r.reason}. Every bug needs at least one full run, so try one package of it with --dir.` : r.reason);

/** Bugs for a reviewer come from every fix with a test of its own, whether or not it can still be undone today. */
async function reviewLane(b: Bench, likely: Candidate[], r: NonNullable<DrillOptions["review"]>): Promise<ReviewerReport | null> {
  const { o } = b;
  o.say("Finding the changes that introduced past bugs, for the reviewer…");
  const isTest = frameworkDef(o.recipe.framework).isTestFile;
  const lane = await pickPrs({ repo: o.repo, head: o.head, framework: o.recipe.framework, fixes: likely.filter((c) => c.tests.some(isTest)), count: r.count, introduced: (c) => withProof({ ...b, o: { ...o, trace: true } }, c, (proof) => introducedBy(o.repo, c, proof, b.open)).catch(() => null), matters: (c) => changesBehaviour(o.repo, c) });
  if (!lane.bugs.length) {
    o.say("No past change could be proven to have introduced a bug, so there is nothing to show the reviewer.");
    return null;
  }
  if (!(await r.confirm({ bugs: lane.bugs.length, good: lane.good.length, tokens: await estimateTokens(o.dir, lane, r.reviewer) }))) return null;
  o.say(`Showing ${lane.bugs.length + lane.good.length} past changes to the reviewer: ${r.reviewer.label}`);
  return runReviewer({ dir: o.dir, repo: o.repo, lane, reviewer: r.reviewer, ask: r.ask, parallel: Math.min(2, o.parallel), say: o.say });
}

type Picked = { fix: Candidate; undone: Extract<Undone, { ok: true }> };

/**
 * The best fixes that can still be undone in today's code, half with a test of their own and half
 * without: the first kind can be proven, the second kind is where gaps hide. Checked before anything
 * runs, so no time goes on ones that can't be brought back.
 */
async function replayable(o: DrillOptions, likely: Candidate[]): Promise<{ picked: Picked[]; movedOn: number }> {
  const files = await o.repo.files(o.head);
  const isTest = frameworkDef(o.recipe.framework).isTestFile;
  const queues = [likely.filter((c) => c.tests.some(isTest)), likely.filter((c) => !c.tests.some(isTest))];
  const picked: Picked[] = [];
  let movedOn = 0;
  for (let turn = 0; picked.length < o.limit && queues.some((q) => q.length); turn ^= 1) {
    for (let fix = queues[turn].shift(); fix; fix = queues[turn].shift()) {
      const undone = await undoFix(o.repo, o.head, files, fix);
      if (undone.ok) {
        picked.push({ fix, undone });
        break;
      }
      movedOn++;
    }
  }
  return { picked, movedOn };
}

type Bench = { o: DrillOptions; ws: Workspace; open: OpenWorkspace; steady: Set<string>; /** Tests that exist today but don't pass here even on healthy code. */ unusable: { file: string; name: string }[]; /** Every path today, and the tests of past fixes. */ paths: Set<string>; checker: TypeChecker | null; typesBefore: string[] };

/** Makes a file unusable. If no test notices for any of the busiest files, the tests are not testing this code. */
async function control({ o, ws, steady }: Bench, picked: Picked[]): Promise<boolean> {
  const count = new Map<string, number>();
  for (const f of picked.flatMap((c) => c.undone.changes.map((x) => x.path))) count.set(f, (count.get(f) ?? 0) + 1);
  const files = [...count].sort((a, b) => b[1] - a[1]).map(([f]) => f).filter((f) => isSourcePath(o.recipe.framework, f));
  const changes: Change[] = [];
  for (const path of files.slice(0, 5)) if ((await o.repo.file(o.head, path)) !== null) changes.push({ path, content: path.endsWith(".py") ? 'raise RuntimeError("aftershock control")\n' : 'throw new Error("aftershock control");\n' });
  if (!changes.length) return true; // every file is gone from today's code, so there is nothing to undo either
  const run = await ws.suite({ changes });
  // A run that didn't happen only counts when the broken file is why: not when Docker failed or time ran out.
  return run.ok ? brokenTests(steady, run.cases).length > 0 : run.log.includes("aftershock control");
}

/** Brings one bug back into today's code and sees what notices. */
async function replay(b: Bench, c: Candidate, undone: Picked["undone"]): Promise<Judged> {
  const { o } = b;
  const { own: landed, tests, diff } = await ownOf(o, c);
  const own = [...landed, ...(await movedSince(o, c, landed, tests))];
  const evidence = {
    broken: [] as Broken[], typeErrors: [] as string[], provenInHistory: false, ownPassing: [] as string[],
    isOwn: (t: { file: string; name: string }) => isOwn(own, inRepo(b, t)),
    onlyMissingCode: addedBy(o, c, diff),
  };
  // Tests that import the changed files come first, because a full suite can take minutes. Only a full run can say nothing failed.
  const present = undone.changes.filter((x) => x.content !== null).map((x) => x.path);
  if (frameworkDef(o.recipe.framework).findsRelated && present.length === undone.changes.length) {
    const quick = await b.ws.suite({ changes: undone.changes, related: present });
    if (quick.ok) evidence.broken = brokenTests(b.steady, quick.cases);
  }
  if (!evidence.broken.some((t) => !evidence.isOwn(t) && !evidence.onlyMissingCode(t))) {
    const run = await b.ws.suite({ changes: undone.changes });
    if (!run.ok) return judge({ ...evidence, broken: [], unclear: run.reason });
    evidence.broken = brokenTests(b.steady, run.cases);
    evidence.ownPassing = [...steadyTests([run.cases])].filter((k) => b.steady.has(k) && run.cases.some((t) => caseKey(t) === k && evidence.isOwn(t)));
  }
  if (evidence.broken.length) {
    const sure = await confirmed(b, undone.changes, evidence.broken);
    if ("unclear" in sure) return judge({ ...evidence, broken: [], unclear: sure.unclear });
    evidence.broken = sure.broken;
  }
  if (!evidence.broken.length && b.unusable.some((t) => evidence.isOwn(t))) return judge({ ...evidence, unclear: "Its own test exists today but can't pass in this copy even on healthy code, so it couldn't notice" });
  if (b.checker) {
    const after = await checkTypes(b.ws, b.checker, undone.changes);
    const isNewCode = (e: string) => [...e.matchAll(/['"`]([\w$.]+)['"`]/g)].some((m) => addedByFix(m[1], diff, [...c.sources, ...c.tests])) || (ARITY.test(e) && changesSignature(diff));
    evidence.typeErrors = after ? newErrors(b.typesBefore, after).filter((e) => !isNewCode(e)) : [];
  }
  const verdict = judge(evidence);
  if (verdict.proven || verdict.outcome === "unclear" || !own.length) return verdict;
  evidence.provenInHistory = (await withProof(b, c, async () => true)) ?? false;
  return judge(evidence);
}

/**
 * Of these failures, the ones that happen again and don't happen without the bug, which a busy machine
 * can cause for several runs in a row. The run without the bug still edits the same files, because some tests
 * (a snapshot of a build, a style check) fail on any edit. Their files are run alone first, because a full suite can take
 * minutes. Some tests only pass as part of the whole suite, so what that doesn't settle is run whole.
 */
async function confirmed(b: Bench, changes: Change[], broken: Broken[]): Promise<{ broken: Broken[] } | { unclear: string }> {
  const files = [...new Set(broken.map((t) => inRepo(b, t).file))].slice(0, 40);
  const harmless = await harmlessEdit(b.o, changes);
  let open = broken.filter((t) => files.includes(inRepo(b, t).file));
  const sure: Broken[] = [];
  let without = false;
  for (const only of [files, undefined]) {
    // Side by side, so both see the same machine.
    const [again, sound] = await Promise.all([b.ws.suite({ changes, files: only }), b.ws.suite({ changes: harmless, files: only })]);
    if (!again.ok) return { unclear: again.reason };
    if (!sound.ok) return { unclear: sound.reason };
    const twice = repeated(open, again.cases);
    without = false;
    if (twice.length) {
      const healthy = steadyTests([sound.cases]);
      const real = twice.filter((t) => healthy.has(caseKey(t)));
      without = real.length < twice.length;
      sure.push(...real);
      open = open.filter((t) => !real.includes(t));
    }
    if (!open.length) break;
  }
  return !sure.length && without ? { unclear: "The tests that failed then failed without the bug too" } : { broken: sure };
}

/** Today's version of the changed files with a comment, or at least an empty line, added at the end. */
async function harmlessEdit(o: DrillOptions, changes: Change[]): Promise<Change[]> {
  const edited = await Promise.all(changes.map(async ({ path }) => {
    const today = await o.repo.file(o.head, path);
    const note = path.endsWith(".py") ? "# aftershock\n" : /\.[cm]?[jt]sx?$/.test(path) ? "// aftershock\n" : "";
    return today === null ? [] : [{ path, content: `${today}\n${note}` }];
  }));
  return edited.flat();
}

/**
 * Proves a bug at the time of its fix: its own test fails just before the fix and passes on it. Tried in
 * today's installation first, which needs no new install, then in one made for that commit.
 */
export async function withProof<T>(b: Bench, fix: Candidate, use: (proof: Proof) => Promise<T>): Promise<T | null> {
  const { o } = b;
  const { own, tests, diff } = await ownOf(o, fix);
  const present = tests.flatMap((t) => (t.fix === null ? [] : [{ path: t.path, content: t.fix }]));
  if (!present.length || !own.length) return null;
  const overlay = await testFilesOf(o, fix);
  const code = present.map((f) => f.content).join("\n");
  const slim = o.trace && o.recipe.framework === "pytest" ? slimTests(present, own) : null;
  const how = {
    overlay, files: present.map((f) => f.path),
    slim: slim && overlay.map((f) => slim.find((s) => s.path === f.path) ?? f),
    isOwn: (t: { file: string; name: string }) => isOwn(own, inRepo(b, t)),
    addedByFix: addedBy(o, fix, diff),
    absent: (t: Broken) => absentCode({ outcome: "failed", durationMs: 0, message: t.message }, { framework: o.recipe.framework, testCode: code }) || ARITY.test(t.message ?? ""), // older code may not take those arguments yet
  };
  const here = await proveInHistory(b.ws, fix, how);
  if (here) return use(here);
  const opened = await b.open(fix.sha);
  if ("error" in opened) return null;
  try {
    const then = await proveInHistory(opened.workspace, fix, how);
    return then && (await use(then));
  } finally {
    await opened.workspace.close();
  }
}

/** Each test file reduced to the tests that arrived with the fix, or null when that isn't possible for all of them. */
export function slimTests(files: { path: string; content: string }[], own: ReturnType<typeof ownTests>): Change[] | null {
  const out = files.map((f) => {
    const mine = own.find((t) => t.file === f.path);
    return { path: f.path, content: mine?.tests.length ? slimPytest(f.content, mine.tests.map((x) => x.name)) : null };
  });
  return out.every((f) => f.content !== null) ? out : null;
}

/** The tests that arrived with a fix, and what the fix changed. */
async function ownOf(o: DrillOptions, c: Candidate) {
  const isTest = frameworkDef(o.recipe.framework).isTestFile;
  const tests = await Promise.all(c.tests.filter(isTest).map(async (path) => ({ path, parent: await o.repo.file(c.parent, path), fix: await o.repo.file(c.sha, path) })));
  return { tests, own: ownTests(tests, o.recipe.framework), diff: await o.repo.diff(c.parent, c.sha) };
}

/** Where a fix's tests are now, for those that later moved to another file. */
async function movedSince(o: DrillOptions, c: Candidate, own: OwnTests, tests: { path: string; fix: string | null }[]): Promise<OwnTests> {
  const names = own.flatMap((t) => t.tests.map((x) => x.name)).filter((n) => !n.includes("\n"));
  const isTest = frameworkDef(o.recipe.framework).isTestFile;
  const files = (await o.repo.holding(o.head, names)).filter(isTest).slice(0, 40);
  const today = await Promise.all(files.map(async (path) => ({ path, now: (await o.repo.file(o.head, path)) ?? "", then: await o.repo.file(c.sha, path) })));
  return movedTests(own, tests, today, o.recipe.framework);
}

/** Whether a failure only says that something this fix added is gone. */
const addedBy = (o: DrillOptions, c: Candidate, diff: string) => (t: Broken) => {
  if (ARITY.test(t.message ?? "") && changesSignature(diff)) return true; // called in a way the fix made possible
  const name = missingName(o.recipe.framework, t.message);
  return name !== null && addedByFix(name, diff, [...c.sources, ...c.tests]);
};

/** Everything a fix changed in its test folders, exactly as it left it: tests, helpers, fixtures and data. */
async function testFilesOf(o: DrillOptions, c: Candidate): Promise<Change[]> {
  const paths = (await o.repo.changed(c.parent, c.sha)).filter((f) => isTestPath(o.recipe.framework, f));
  const files = await Promise.all(paths.map(async (path): Promise<Change | null> => {
    const [content, kind] = await Promise.all([o.repo.bytes(c.sha, path), o.repo.kind(c.sha, path)]);
    return kind === "link" || kind === "other" ? null : { path, content, executable: kind === "executable" };
  }));
  return files.filter((f) => f !== null);
}

/** Source files the type checker should be able to see. */
async function typedFiles(o: DrillOptions, picked: Picked[]): Promise<{ path: string; content: string }[]> {
  const out: { path: string; content: string }[] = [];
  for (const path of new Set(picked.flatMap((p) => p.undone.changes.map((c) => c.path)))) {
    const content = /\.(py|[cm]?tsx?)$/.test(path) && isSourcePath(o.recipe.framework, path) ? await o.repo.file(o.head, path) : null;
    if (content !== null) out.push({ path, content });
    if (out.length === 3) break;
  }
  return out;
}

/** Reports name files from the folder tests run in; history names them from the repository root. */
const inRepo = <T extends { file: string }>({ o, paths }: Bench, t: T): T => {
  const full = o.workdir ? `${o.workdir}/${t.file}` : t.file;
  return !o.workdir || (!paths.has(full) && (paths.has(t.file) || t.file.startsWith(`${o.workdir}/`))) ? t : { ...t, file: full };
};

async function pool<T, R>(items: T[], size: number, more: () => boolean, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length && more()) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}
