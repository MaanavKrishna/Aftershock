import { brokenTests, caseKey, steadyTests, type Broken } from "@/lib/domain/catch";
import { sameFailure } from "@/lib/domain/missing";
import { findEpicenter, type Probe } from "@/lib/domain/epicenter";
import type { Candidate } from "@/lib/history/find";
import type { Change, Workspace } from "@/lib/runner/batch";
import type { RepoReader } from "./repo";
import type { OpenWorkspace } from "./run";

/**
 * A bug proven in history: these tests fail before its fix and pass on it, in this installation.
 * `failures` holds how each one failed just before the fix: only that same failure is the same bug.
 */
export type Proof = { ws: Workspace; overlay: Change[]; files: string[]; failures: Map<string, string | undefined>; /** True when a failure only says that code isn't there yet. */ absent: (t: Broken) => boolean };
export type Introduced = { sha: string; parent: string; subject: string; arrivedWithCode: boolean; runs: number } | { unavailable: string };

/**
 * Runs a fix's own tests on the fix and on the commit before it, inside an installation that may belong
 * to another commit. Returns the tests that prove the bug, or null when they can't.
 * `overlay` is everything the fix changed in its tests (helpers and data too), so only the fix itself
 * differs. `slim` is the same with unrelated parts of the test files left out, which older code may not support.
 */
export async function proveInHistory(
  ws: Workspace,
  c: Pick<Candidate, "sha" | "parent">,
  o: { overlay: Change[]; files: string[]; slim: Change[] | null; isOwn: (t: { file: string; name: string }) => boolean; addedByFix: (t: Broken) => boolean; absent: (t: Broken) => boolean },
): Promise<Proof | null> {
  const on = (tree: string) => ws.suite({ tree, changes: o.overlay, files: o.files });
  const fixed = await on(c.sha);
  if (!fixed.ok) return null;
  const passing = new Set([...steadyTests([fixed.cases])].filter((k) => fixed.cases.some((t) => caseKey(t) === k && o.isOwn(t))));
  if (!passing.size) return null;
  // Only a test that ran and failed proves anything: one that could not be set up or loaded does not.
  const failing = async () => {
    const run = await on(c.parent);
    return run.ok ? brokenTests(passing, run.cases).filter((t) => t.outcome === "failed" && !t.loadError && !o.addedByFix(t)) : [];
  };
  const one = await failing();
  if (!one.length) return null;
  const again = new Set((await failing()).map(caseKey));
  const failures = new Map(one.filter((t) => again.has(caseKey(t))).map((t) => [caseKey(t), t.message]));
  if (!failures.size) return null;
  const proof: Proof = { ws, overlay: o.overlay, files: o.files, failures, absent: o.absent };
  // The slim version replaces the full one only if it proves the same bug.
  if (o.slim) {
    const lean = { ...proof, overlay: o.slim };
    if ((await probeAt(lean, c.sha)) === "pass" && (await probeAt(lean, c.parent)) === "fail") return lean;
  }
  return proof;
}

/** What the proving tests say about one commit. */
async function probeAt(p: Proof, sha: string): Promise<Probe> {
  const r = await probeWith(p, sha, false);
  // Old test configuration may not suit the tools installed today.
  return r === "error" ? probeWith(p, sha, true) : r;
}
async function probeWith(p: Proof, sha: string, ownSetup: boolean): Promise<Probe> {
  const run = await p.ws.suite({ tree: sha, changes: p.overlay, files: p.files, ownSetup });
  if (!run.ok) return "error";
  const failed = brokenTests(new Set(p.failures.keys()), run.cases);
  if (!failed.length) return run.cases.some((t) => p.failures.has(caseKey(t)) && t.outcome === "passed") ? "pass" : "error";
  if (failed.some((t) => sameFailure(t.message, p.failures.get(caseKey(t))))) return "fail";
  // Failing in some other way is neither the bug nor its absence, unless the code simply isn't there yet.
  return failed.every((t) => p.absent(t)) ? "absent" : "error";
}

/** Lines the fix removed or changed; for a fix that only adds, the lines around the addition. Numbered as before the fix. */
export function linesBeforeFix(diff: string): Map<string, number[]> {
  const out = new Map<string, number[]>();
  let path = "";
  let n = 0;
  let last = 0;
  let removed: number[] = [];
  let beside: number[] = [];
  const flush = () => {
    if (path && (removed.length || beside.length)) out.set(path, [...(out.get(path) ?? []), ...(removed.length ? removed : beside)]);
    removed = [];
    beside = [];
  };
  let inHunk = false;
  for (const l of diff.split("\n")) {
    if (l.startsWith("diff --git ")) {
      flush();
      path = "";
      inHunk = false;
    } else if (!inHunk && l.startsWith("--- ")) path = l.startsWith("--- a/") ? l.slice(6).trimEnd() : "";
    else if (/^@@ /.test(l)) {
      flush();
      const [, from, count = "1"] = l.match(/^@@ -(\d+)(?:,(\d+))?/) ?? ["", "0", "0"];
      n = Number(from);
      last = n + Number(count) - 1; // the file may end here, and asking git for a line it doesn't have fails for all of them
      inHunk = true;
    } else if (inHunk && l.startsWith("-")) removed.push(n++);
    else if (inHunk && l.startsWith("+")) {
      for (const k of [n - 1, n]) if (k > 0 && k <= last && !beside.includes(k)) beside.push(k);
    } else if (inHunk && l.startsWith(" ")) n++;
  }
  flush();
  return out;
}

/**
 * The main-line change that introduced a proven bug, established by running its test: it fails there and
 * passes, or its code doesn't exist, just before. Starts from the commits that last wrote the lines the
 * fix changed, then searches. When a commit is too old for this installation, it is installed the way it was
 * then (at most `INSTALLS` times). Never guesses: when old code still can't run, it says so.
 */
const INSTALLS = 3;
export async function introducedBy(repo: RepoReader, c: Pick<Candidate, "sha" | "parent" | "sources">, proof: Proof, open?: OpenWorkspace, maxRuns = 26): Promise<Introduced> {
  const seen = new Map<string, { result: Probe; by: Proof }>();
  const installed: Proof[] = [];
  let attempts = 0;
  const run = async (sha: string): Promise<{ result: Probe; by: Proof }> => {
    // The oldest installation suits older commits best, and the search mostly goes back in time.
    for (const by of [...installed].reverse().concat(proof)) {
      const result = await probeAt(by, sha);
      if (result !== "error") return { result, by };
    }
    if (open && attempts < INSTALLS) {
      attempts++;
      const opened = await open(sha);
      if ("workspace" in opened) {
        const by = { ...proof, ws: opened.workspace };
        installed.push(by);
        return { result: await probeAt(by, sha), by };
      }
    }
    return { result: "error", by: proof };
  };
  const probe = async (sha: string) => {
    if (!seen.has(sha)) seen.set(sha, await run(sha));
    return seen.get(sha)!.result;
  };
  // Different installations could disagree about the same code, so both sides must be seen in one.
  const inOne = async (sha: string, before: string) => {
    const [a, b] = [seen.get(sha)!, seen.get(before)!];
    return a.by === b.by || (await probeAt(b.by, sha)) === "fail" || (await probeAt(a.by, before)) === b.result;
  };
  try {
    return await search(repo, c, { probe, inOne, runs: () => seen.size, maxRuns });
  } finally {
    for (const p of installed) await p.ws.close();
  }
}

type Tries = { probe: (sha: string) => Promise<Probe>; inOne: (sha: string, before: string) => Promise<boolean>; runs: () => number; maxRuns: number };
async function search(repo: RepoReader, c: Pick<Candidate, "sha" | "parent" | "sources">, { probe, inOne, runs, maxRuns }: Tries): Promise<Introduced> {
  const chain = await repo.mainline(c.parent, 2000);
  const at = new Map(chain.map((x, i) => [x.sha, i]));
  const result = async (i: number, before: Probe): Promise<Introduced> =>
    (await inOne(chain[i].sha, chain[i + 1].sha))
      ? { sha: chain[i].sha, parent: chain[i + 1].sha, subject: chain[i].subject, arrivedWithCode: before === "absent", runs: runs() }
      : { unavailable: "The commits on either side only run with different dependencies, so the change that introduced it isn't certain" };

  const lines = linesBeforeFix(await repo.diff(c.parent, c.sha));
  const suspects: number[] = [];
  for (const f of c.sources) {
    for (const s of await repo.blame(c.parent, f, lines.get(f) ?? [])) {
      const main = await repo.landed(s, c.parent);
      const i = main ? at.get(main) : undefined;
      if (i !== undefined && !suspects.includes(i)) suspects.push(i);
    }
  }
  for (const i of suspects.slice(0, 3)) {
    if (i + 1 >= chain.length || (await probe(chain[i].sha)) !== "fail") continue;
    const before = await probe(chain[i + 1].sha);
    if (before === "pass" || before === "absent") return result(i, before);
  }
  const left = maxRuns - runs();
  if (left < 2) return { unavailable: "Could not tell which change introduced it" };
  const r = await findEpicenter(chain, probe, left, { reachedRoot: chain.length < 2000 });
  if ("unavailable" in r) return r;
  const i = at.get(r.sha)!;
  // "Not there yet" may only mean a helper the test imports is newer, so it needs the change to have written the faulty lines too.
  if (r.arrivedWithCode && !suspects.includes(i)) return { unavailable: "The test can't run on older code, so the change that introduced it isn't certain" };
  return result(i, r.arrivedWithCode ? "absent" : "pass");
}
