import { brokenTests, caseKey, judge, steadyTests, testRate, type Broken, type Judged } from "@/lib/domain/catch";
import { addedByFix, missingName } from "@/lib/domain/missing";
import { findFixes, type Candidate } from "@/lib/history/find";
import { isOwn, ownTests } from "@/lib/history/ownTests";
import { DockerWorkspace, type Change, type Workspace } from "@/lib/runner/batch";
import { frameworkDef } from "@/lib/runner/frameworks";
import type { Recipe } from "@/lib/runner/recipe";
import type { RepoReader } from "./repo";
import { undoFix, type Undone } from "./undo";
import type { DrillReport, DrillResult } from "./types";
import { checkTypes, findTypeChecker, newErrors, type TypeChecker } from "./typeChecker";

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
  say: (line: string) => void;
  /** Tests replace Docker. */
  open?: OpenWorkspace;
};

export async function drill(o: DrillOptions): Promise<DrillReport> {
  const started = Date.now();
  const open: OpenWorkspace = o.open ?? ((sha) => DockerWorkspace.open({ repo: o.dir, sha, recipe: o.recipe, workdir: o.workdir }));
  const { found: likely, searched, shallow } = await findFixes(o.dir, o.head, o.recipe.framework, { commits: o.commits, within: o.workdir });
  const { picked, movedOn } = await replayable(o, likely);
  const report: DrillReport = {
    schema: 1, repository: o.name, head: o.head, framework: o.recipe.framework, startedAt: new Date(started).toISOString(), minutes: 0,
    searched: { commits: searched, fixes: likely.length, movedOn, shallow }, suite: { tests: 0, steady: 0, seconds: 0, types: null }, results: [], rate: { caught: 0, total: 0 },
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
    const first = await ws.suite();
    if (!first.ok) return done(first.reason);
    const second = await ws.suite();
    if (!second.ok) return done(second.reason);
    const steady = steadyTests([first.cases, second.cases]);
    report.suite = { tests: first.cases.length, steady: steady.size, seconds: Math.round(second.ms / 1000), types: null };
    if (!steady.size) return done("None of your tests pass in a clean copy with no network, so they can't catch anything here.");

    const checker = await findTypeChecker(o.repo.reader(o.head, o.workdir));
    const typesBefore = checker ? await checkTypes(ws, checker) : null;
    if (checker && typesBefore) report.suite.types = checker.name;

    const bench: Bench = { o, ws, open, steady, checker: typesBefore ? checker : null, typesBefore: typesBefore ?? [] };
    if (!(await control(bench, picked))) return done("Breaking your code on purpose made no test fail, so the tests aren't running against this copy of the code.");

    o.say(`${steady.size} steady tests. Bringing back ${picked.length} old bugs, one at a time…`);
    report.results = await pool(picked, o.parallel, async ({ fix: c, undone }) => {
      const r = await replay(bench, c, undone).catch((err): Judged => ({ outcome: "unclear", proven: false, by: [], reason: err instanceof Error ? err.message : String(err) }));
      o.say(`  ${r.outcome.padEnd(9)} ${c.sha.slice(0, 7)} ${c.title.slice(0, 80)}`);
      const { sha, date, title, pr, sources } = c;
      return { ...r, fix: { sha, date, title, sources, ...(pr ? { pr } : {}) } } satisfies DrillResult;
    });
    return done();
  } finally {
    await ws.close();
  }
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

type Bench = { o: DrillOptions; ws: Workspace; open: OpenWorkspace; steady: Set<string>; checker: TypeChecker | null; typesBefore: string[] };

/** Makes a file unusable. If no test notices for any of the busiest files, the tests are not testing this code. */
async function control({ o, ws, steady }: Bench, picked: Picked[]): Promise<boolean> {
  const count = new Map<string, number>();
  for (const f of picked.flatMap((c) => c.undone.changes.map((x) => x.path))) count.set(f, (count.get(f) ?? 0) + 1);
  const files = [...count].sort((a, b) => b[1] - a[1]).map(([f]) => f);
  const changes: Change[] = [];
  for (const path of files.slice(0, 5)) if ((await o.repo.file(o.head, path)) !== null) changes.push({ path, content: path.endsWith(".py") ? 'raise RuntimeError("aftershock control")\n' : 'throw new Error("aftershock control");\n' });
  if (!changes.length) return true; // every file is gone from today's code, so there is nothing to undo either
  const run = await ws.suite({ changes });
  return !run.ok || brokenTests(steady, run.cases).length > 0;
}

/** Brings one bug back into today's code and sees what notices. */
async function replay(b: Bench, c: Candidate, undone: Picked["undone"]): Promise<Judged> {
  const { o } = b;
  const at = async (path: string) => ({ path, parent: await o.repo.file(c.parent, path), fix: await o.repo.file(c.sha, path) });
  const def = frameworkDef(o.recipe.framework);
  const testFiles = await Promise.all(c.tests.filter((p) => def.isTestFile(p)).map(at));
  const own = ownTests(testFiles, o.recipe.framework);
  const diff = await o.repo.diff(c.parent, c.sha);
  const evidence = {
    broken: [] as Broken[], typeErrors: [] as string[], provenInHistory: false,
    isOwn: (t: { file: string; name: string }) => isOwn(own, inRepo(o, t)),
    onlyMissingCode: (t: Broken) => {
      const name = missingName(o.recipe.framework, t.message);
      return name !== null && addedByFix(name, diff, [...c.sources, ...c.tests]);
    },
  };
  const run = await b.ws.suite({ changes: undone.changes });
  if (!run.ok) return judge({ ...evidence, unclear: run.reason });
  evidence.broken = brokenTests(b.steady, run.cases);
  if (evidence.broken.length) {
    // A failure that doesn't repeat is noise, not a catch.
    const files = [...new Set(evidence.broken.map((t) => inRepo(o, t).file))].slice(0, 40);
    const again = await b.ws.suite({ changes: undone.changes, files });
    if (!again.ok) return judge({ ...evidence, broken: [], unclear: again.reason });
    const keys = new Set(again.cases.filter((t) => t.outcome === "passed").map(caseKey));
    const checked = new Set(files);
    evidence.broken = evidence.broken.filter((t) => checked.has(inRepo(o, t).file) && !keys.has(caseKey(t)));
  }
  if (b.checker) {
    const after = await checkTypes(b.ws, b.checker, undone.changes);
    const isNewCode = (e: string) => [...e.matchAll(/['"`]([\w$.]+)['"`]/g)].some((m) => addedByFix(m[1], diff, [...c.sources, ...c.tests]));
    evidence.typeErrors = after ? newErrors(b.typesBefore, after).filter((e) => !isNewCode(e)) : [];
  }
  const verdict = judge(evidence);
  if (verdict.proven || verdict.outcome === "unclear" || !own.length) return verdict;
  evidence.provenInHistory = await provenThen(b, c, undone.sources, testFiles, own, evidence.onlyMissingCode);
  return judge(evidence);
}

/** At the time of the fix: did its own test fail without it and pass with it? Everything but the fix stays the same. */
async function provenThen(b: Bench, c: Candidate, sources: { path: string; parent: string | null }[], tests: { path: string; fix: string | null }[], own: ReturnType<typeof ownTests>, onlyMissingCode: (t: Broken) => boolean): Promise<boolean> {
  const files = tests.filter((t) => t.fix !== null).map((t) => t.path);
  if (!files.length) return false;
  const opened = await b.open(c.sha);
  if ("error" in opened) return false;
  try {
    const mine = (t: { file: string; name: string }) => isOwn(own, inRepo(b.o, t));
    const fixed = await opened.workspace.suite({ files });
    if (!fixed.ok) return false;
    const passing = new Set([...steadyTests([fixed.cases])].filter((k) => fixed.cases.some((t) => caseKey(t) === k && mine(t))));
    if (!passing.size) return false;
    const undone = { files, changes: sources.map((f) => ({ path: f.path, content: f.parent })) };
    const [one, two] = [await opened.workspace.suite(undone), await opened.workspace.suite(undone)];
    if (!one.ok || !two.ok) return false;
    const failsAgain = new Set(brokenTests(passing, two.cases).map(caseKey));
    return brokenTests(passing, one.cases).some((t) => failsAgain.has(caseKey(t)) && !onlyMissingCode(t));
  } finally {
    await opened.workspace.close();
  }
}

/** Reports name files from the folder tests run in; history names them from the repository root. */
const inRepo = <T extends { file: string }>(o: DrillOptions, t: T): T => (o.workdir && !t.file.startsWith(`${o.workdir}/`) ? { ...t, file: `${o.workdir}/${t.file}` } : t);

async function pool<T, R>(items: T[], size: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(size, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i]);
    }
  }));
  return out;
}
