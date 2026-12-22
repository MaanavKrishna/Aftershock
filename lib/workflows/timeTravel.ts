import { decideAdmission } from "@/lib/domain/admission";
import type { RunResult } from "@/lib/domain/verdict";
import type { RunStep } from "@/lib/db/schema";
import type { Framework } from "@/lib/runner/types";

export const RUNS_PER_COMMIT = 3;
export const DRAFTS_PER_TRAVEL = 3;

export type TravelContext = {
  incidentId: string;
  workspaceId: string;
  repoId: string;
  repoUrl: string;
  fullName: string;
  key: string;
  incident: { title: string; trigger: string; observed: string; expected: string };
  framework: Framework;
  install: string;
  testDir: string;
  /** Monorepo package folder ("" = repository root). */
  workdir: string;
  fixSha: string;
  parentSha: string;
  fixTitle: string;
  changedFiles: string[];
  diff: string;
  context: { name: string; note: string; content: string }[];
  firstAttempt: number;
  /** Paths of the incident's memory tests already admitted. */
  existingTests: string[];
};

export type TravelOptions = { hint?: string; additional?: boolean };

/** test_inc_3.py → test_inc_3_2.py: an additional test never overwrites an existing file. */
export function nextTestPath(path: string, taken: string[]): string {
  if (!taken.includes(path)) return path;
  const dot = path.lastIndexOf(".");
  const [stem, ext] = dot > path.lastIndexOf("/") ? [path.slice(0, dot), path.slice(dot)] : [path, ""];
  for (let n = 2; ; n++) if (!taken.includes(`${stem}_${n}${ext}`)) return `${stem}_${n}${ext}`;
}

const STEP_KEYS: [string, string][] = [
  ["load", "Load incident and fix"],
  ["context", "Read context"],
  ["draft", "Draft test"],
  ["before", `Run before the fix ×${RUNS_PER_COMMIT}`],
  ["fix", `Run on the fix ×${RUNS_PER_COMMIT}`],
  ["admit", "Admit to memory"],
  ["pr", "Open bot pull request"],
];

// ---------------------------------------------------------------------------------------------
// Steps: full Node.js access, retried by the Workflow runtime, inline when called outside it.
// ---------------------------------------------------------------------------------------------

async function prepare(incidentId: string): Promise<{ ok: true; ctx: TravelContext } | { ok: false }> {
  "use step";
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { incidentKey } = await import("@/lib/domain/ids");
  const git = await import("@/lib/git/source");
  const { deps } = await import("@/lib/timetravel/deps");
  const db = await getDb();
  const [inc] = await db.select().from(s.incidents).where(eq(s.incidents.id, incidentId));
  if (!inc) return { ok: false };
  const [ws] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, inc.workspaceId));
  const [repo] = inc.repoId ? await db.select().from(s.repositories).where(eq(s.repositories.id, inc.repoId)) : [];
  const key = incidentKey(ws.incidentPrefix, inc.number);
  const fail = async (reason: string) => {
    // A retry that can't start takes nothing away: tests already proven keep the incident proven.
    const [proven] = await db.select({ id: s.memoryTests.id }).from(s.memoryTests).where(eq(s.memoryTests.incidentId, inc.id)).limit(1);
    await db.update(s.incidents).set({ status: proven ? "proven" : "awaiting_fix", statusReason: proven ? null : reason, updatedAt: new Date() }).where(eq(s.incidents.id, inc.id));
    await (await import("@/lib/notify/outbox")).recordActivity({ workspaceId: inc.workspaceId, incidentId: inc.id, title: `${key} cannot time travel yet`, detail: reason, tone: "neutral" });
    return { ok: false as const };
  };
  if (!repo) return fail("Choose the repository this incident happened in.");
  if (!inc.fixSha && !inc.fixPr) return fail("No fix linked yet. Link the fix commit or PR to start time travel.");
  try {
    const token = await (await deps()).tokenFor(repo);
    const src = await git.sourceFor(repo, token);
    const { applyRepoConfig, loadRepoConfig } = await import("@/lib/config/repoConfig");
    const rawCfg = await loadRepoConfig(src, repo.defaultBranch);
    const cfg = applyRepoConfig(repo, rawCfg);
    const { frameworkDef } = await import("@/lib/runner/frameworks");
    const { FLAGS, flagEnabled } = await import("@/lib/flags");
    let fixRef = inc.fixSha;
    if (!fixRef && inc.fixPr) {
      const { mergeCommitForPr } = await import("@/lib/github/pulls");
      const { octokitFor } = await import("@/lib/github/app");
      fixRef = await mergeCommitForPr((await octokitFor(inc.workspaceId)) as Parameters<typeof mergeCommitForPr>[0], repo.fullName, inc.fixPr);
      if (!fixRef) return fail(`Pull request #${inc.fixPr} is not merged yet. Time travel starts when it merges.`);
    }
    const resolved = await src.resolveFix(fixRef!);
    // Monorepos: the fix belongs to the package that contains most of its changed files.
    const { resolvePackage } = await import("@/lib/domain/packages");
    const pkg = resolvePackage(resolved.changedFiles, rawCfg.packages ?? []);
    const framework = pkg?.framework ?? cfg.framework;
    const lang = frameworkDef(framework);
    if (lang.flag && !flagEnabled(lang.flag, ws.settings)) return fail(`${lang.language} support is in Labs. Turn on “${FLAGS[lang.flag]}” in Settings → Labs, then start time travel again.`);
    const workdir = pkg?.path ?? "";
    const testDir = pkg ? [pkg.path, pkg.testDir ?? lang.defaultTestDir].filter(Boolean).join("/") : cfg.testDir;
    const install = pkg?.installCmd ?? cfg.installCmd;
    const context = await git.draftContext(src, resolved.parentSha, resolved.changedFiles, framework);
    const { sql } = await import("drizzle-orm");
    const [{ max }] = await db.select({ max: sql<number>`coalesce(max(${s.timeTravelRuns.attempt}), 0)` }).from(s.timeTravelRuns).where(eq(s.timeTravelRuns.incidentId, inc.id));
    const existingTests = (await db.select({ path: s.memoryTests.path }).from(s.memoryTests).where(eq(s.memoryTests.incidentId, inc.id))).map((m) => m.path);
    await db
      .update(s.incidents)
      // A proven incident keeps pointing at the commits it was proven on until a new proof replaces them.
      .set({ status: "traveling", statusReason: null, ...(existingTests.length ? {} : { fixSha: resolved.fixSha, parentSha: resolved.parentSha }), fixTitle: inc.fixTitle ?? resolved.title, updatedAt: new Date() })
      .where(eq(s.incidents.id, inc.id));
    await (await import("@/lib/notify/outbox")).recordActivity({ workspaceId: inc.workspaceId, incidentId: inc.id, title: `${key} time travel started`, detail: `${resolved.parentSha.slice(0, 7)} → ${resolved.fixSha.slice(0, 7)}`, tone: "pending" });
    return {
      ok: true,
      ctx: {
        incidentId: inc.id, workspaceId: inc.workspaceId, repoId: repo.id, repoUrl: repo.cloneUrl, fullName: repo.fullName, key,
        incident: { title: inc.title, trigger: inc.trigger, observed: inc.observed, expected: inc.expected },
        framework, install, testDir, workdir,
        fixSha: resolved.fixSha, parentSha: resolved.parentSha, fixTitle: resolved.title,
        changedFiles: resolved.changedFiles, diff: resolved.diff, context, firstAttempt: Number(max) + 1,
        existingTests,
      },
    };
  } catch (err) {
    if (err instanceof git.NotReproducible) return fail(err.message);
    throw err;
  }
}

async function startAttempt(ctx: TravelContext, attempt: number): Promise<string> {
  "use step";
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const db = await getDb();
  const steps: RunStep[] = STEP_KEYS.map(([key, label]) => ({ key, label, detail: "Waiting", state: "pending" }));
  steps[0] = { ...steps[0], state: "ok", detail: `${ctx.fixTitle ? `“${ctx.fixTitle}” · ` : ""}${ctx.fixSha.slice(0, 7)}, parent ${ctx.parentSha.slice(0, 7)}` };
  steps[1] = { ...steps[1], state: "ok", detail: `Fix diff and ${ctx.context.length} file${ctx.context.length === 1 ? "" : "s"}` };
  steps[2] = { ...steps[2], state: "running", detail: "Drafting" };
  const inputs = [
    { name: `incident ${ctx.key}`, note: "title + 3 fields" },
    { name: `fix diff ${ctx.fixSha.slice(0, 7)}`, note: `${ctx.changedFiles.length} file${ctx.changedFiles.length === 1 ? "" : "s"}` },
    ...ctx.context.map((c) => ({ name: c.name, note: c.note })),
  ];
  const [run] = await db.insert(s.timeTravelRuns).values({ incidentId: ctx.incidentId, attempt, parentSha: ctx.parentSha, fixSha: ctx.fixSha, status: "running", steps, inputs }).returning();
  return run.id;
}

async function patchStep(runId: string, key: string, patch: Partial<RunStep>, extra: Record<string, unknown> = {}) {
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const db = await getDb();
  const [run] = await db.select().from(s.timeTravelRuns).where(eq(s.timeTravelRuns.id, runId));
  const steps = run.steps.map((st) => (st.key === key ? { ...st, ...patch } : st));
  await db.update(s.timeTravelRuns).set({ steps, ...extra }).where(eq(s.timeTravelRuns.id, runId));
}

type DraftOutcome = { ok: true; path: string; code: string; model: string } | { ok: false; reason: string; fatal: boolean };

async function draftTest(runId: string, ctx: TravelContext, feedback?: string, hint?: string, previous?: string, retry = false): Promise<DraftOutcome> {
  "use step";
  const { deps } = await import("@/lib/timetravel/deps");
  const { safeTestPath } = await import("@/lib/runner/paths");
  const started = Date.now();
  try {
    const { withModelRetry } = await import("@/lib/model/retry");
    const dep = await deps();
    const d = await withModelRetry(() => dep.drafter().draft({ workspaceId: ctx.workspaceId, key: ctx.key, incident: ctx.incident, framework: ctx.framework, testDir: ctx.testDir, fixTitle: ctx.fixTitle, diff: ctx.diff, changedFiles: ctx.changedFiles, context: ctx.context, feedback, hint, previous, retry }), dep.retryDelayMs);
    const path = safeTestPath(d.path);
    const { frameworkDef } = await import("@/lib/runner/frameworks");
    const pathProblem = frameworkDef(ctx.framework).checkDraftPath(path, ctx.testDir);
    if (pathProblem) throw Object.assign(new Error(pathProblem), { name: "InvalidModelOutput" });
    await patchStep(runId, "draft", { state: "ok", detail: `${d.model}${feedback ? " · with the previous failure as feedback" : ""}`, ms: Date.now() - started }, { testPath: path, testCode: d.code, model: d.model, tokens: d.tokens ?? null });
    await patchStep(runId, "before", { state: "running", detail: "Running" });
    const { getDb } = await import("@/lib/db/client");
    const s = await import("@/lib/db/schema");
    const { sql } = await import("drizzle-orm");
    const month = new Date().toISOString().slice(0, 7);
    await (await getDb()).insert(s.usage).values({ workspaceId: ctx.workspaceId, month, drafts: 1 }).onConflictDoUpdate({ target: [s.usage.workspaceId, s.usage.month], set: { drafts: sql`${s.usage.drafts} + 1` } });
    return { ok: true, path, code: d.code, model: d.model };
  } catch (err) {
    const message = err instanceof Error ? err.message : "The model did not return a draft.";
    const invalid = err instanceof Error && (err.name === "InvalidModelOutput" || /Unsafe test path/.test(message));
    await patchStep(runId, "draft", { state: "bad", detail: message, ms: Date.now() - started });
    return { ok: false, reason: invalid ? `The model’s draft was rejected: ${message}` : message, fatal: !invalid };
  }
}

async function runOn(runId: string, ctx: TravelContext, which: "before" | "fix", draft: { path: string; code: string }): Promise<{ results: RunResult[]; log: string }> {
  "use step";
  const { deps } = await import("@/lib/timetravel/deps");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { sql } = await import("drizzle-orm");
  const d = await deps();
  const token = await d.tokenFor({ workspaceId: ctx.workspaceId, fullName: ctx.fullName });
  const sha = which === "before" ? ctx.parentSha : ctx.fixSha;
  const report = await d.runner().run({ repoUrl: ctx.repoUrl, token, sha, framework: ctx.framework, install: ctx.install, testPath: draft.path, testCode: draft.code, runs: RUNS_PER_COMMIT, timeoutMs: 120_000, workdir: ctx.workdir, cache: { workspaceId: ctx.workspaceId, repoId: ctx.repoId, trusted: true } });
  const outcomes = report.results.map((r) => r.outcome);
  const failed = outcomes.filter((o) => o === "failed").length;
  const passed = outcomes.filter((o) => o === "passed").length;
  const errored = outcomes.length - failed - passed;
  const detail = errored ? `Environment error: ${report.results.find((r) => r.outcome === "error")?.message ?? "the test did not run"}` : which === "before" ? (failed === outcomes.length ? `Failed ${failed}/${outcomes.length} — the incident reproduces` : `Passed ${passed}/${outcomes.length} — expected failures`) : `Passed ${passed}/${outcomes.length}`;
  const good = !errored && (which === "before" ? failed === outcomes.length : passed === outcomes.length);
  await patchStep(runId, which, { state: good ? "ok" : "bad", detail, ms: report.wallMs }, which === "before" ? { beforeResults: report.results, runner: d.runner().kind } : { fixResults: report.results });
  const db = await getDb();
  const month = new Date().toISOString().slice(0, 7);
  if (d.runner().kind === "sandbox") {
    await db.insert(s.usage).values({ workspaceId: ctx.workspaceId, month, sandboxCpuMs: report.cpuMs }).onConflictDoUpdate({ target: [s.usage.workspaceId, s.usage.month], set: { sandboxCpuMs: sql`${s.usage.sandboxCpuMs} + ${report.cpuMs}` } });
  }
  await db.update(s.timeTravelRuns).set({ cpuMs: sql`${s.timeTravelRuns.cpuMs} + ${report.cpuMs}`, wallMs: sql`${s.timeTravelRuns.wallMs} + ${report.wallMs}` }).where(sql`${s.timeTravelRuns.id} = ${runId}`);
  return { results: report.results, log: `# ${which === "before" ? "before the fix" : "on the fix"} · ${sha.slice(0, 7)}\n${report.log}` };
}

async function finishAttempt(runId: string, status: "proven" | "rejected" | "unproven", reason: string, feedback: string | undefined, log: string): Promise<void> {
  "use step";
  (await import("@/lib/obs/log")).log.info("time travel attempt finished", { runId, status, reason: reason.slice(0, 300) });
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const db = await getDb();
  const [run] = await db.select().from(s.timeTravelRuns).where(eq(s.timeTravelRuns.id, runId));
  const steps = run.steps.map((st) => (st.state === "pending" || st.state === "running" ? { ...st, state: "skip" as const, detail: status === "proven" ? st.detail : "Skipped" } : st));
  await db.update(s.timeTravelRuns).set({ status, reason, feedback: feedback ?? null, log: log.slice(-20_000), steps, finishedAt: new Date() }).where(eq(s.timeTravelRuns.id, runId));
}

async function admit(runId: string, ctx: TravelContext, draft: { path: string; code: string }, additional = false): Promise<string> {
  "use step";
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const db = await getDb();
  const { frameworkDef } = await import("@/lib/runner/frameworks");
  const fn = frameworkDef(ctx.framework).testName(draft.code) ?? draft.path.split("/").pop()!;
  const def = frameworkDef(ctx.framework);
  // Watched files are the code the fix changed, not its tests.
  const watched = ctx.changedFiles.filter((f) => !def.isTestFile(f) && !(ctx.testDir && f.startsWith(ctx.testDir)) && !/(^|\/)(tests?|__tests__|spec)\//.test(f));
  // A new proof replaces the incident's test (the one at the same path, else the first); an additional test is added beside it.
  const { and } = await import("drizzle-orm");
  const [samePath] = await db.select({ id: s.memoryTests.id }).from(s.memoryTests).where(and(eq(s.memoryTests.incidentId, ctx.incidentId), eq(s.memoryTests.path, draft.path)));
  const [first] = await db.select({ id: s.memoryTests.id }).from(s.memoryTests).where(eq(s.memoryTests.incidentId, ctx.incidentId));
  const existing = additional ? samePath : (samePath ?? first);
  const values = { repoId: ctx.repoId, runId, path: draft.path, fn, code: draft.code, health: "healthy" as const, nights: [], workdir: ctx.workdir, framework: ctx.framework, installCmd: ctx.install, guardStatus: null, guardDetail: "", guardSha: null, guardCheckedAt: null };
  const [mem] = existing
    ? await db.update(s.memoryTests).set(values).where(eq(s.memoryTests.id, existing.id)).returning()
    : await db.insert(s.memoryTests).values({ workspaceId: ctx.workspaceId, incidentId: ctx.incidentId, ...values }).returning();
  await db.update(s.incidents).set({ status: "proven", statusReason: null, fixSha: ctx.fixSha, parentSha: ctx.parentSha, watchedFiles: watched.length ? watched : ctx.changedFiles, updatedAt: new Date() }).where(eq(s.incidents.id, ctx.incidentId));
  await (await import("@/lib/notify/outbox")).recordActivity({ workspaceId: ctx.workspaceId, incidentId: ctx.incidentId, title: `${ctx.key} proven · ${RUNS_PER_COMMIT}/${RUNS_PER_COMMIT} fail, ${RUNS_PER_COMMIT}/${RUNS_PER_COMMIT} pass`, detail: draft.path, tone: "pass", event: "incident.proven" as const });
  await patchStep(runId, "admit", { state: "ok", detail: "Stored with evidence and both commit SHAs" });
  return mem.id;
}

async function proposeTest(runId: string, memoryTestId: string, ctx: TravelContext, draft: { path: string; code: string }, additional = false): Promise<void> {
  "use step";
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { deps } = await import("@/lib/timetravel/deps");
  const db = await getDb();
  const pr = await (await deps()).openBotPr({ workspaceId: ctx.workspaceId, repoId: ctx.repoId, incidentId: ctx.incidentId, key: ctx.key, title: ctx.incident.title, path: draft.path, code: draft.code, parentSha: ctx.parentSha, fixSha: ctx.fixSha, ...(additional ? { branch: `aftershock/${ctx.key.toLowerCase()}-${ctx.existingTests.length + 1}` } : {}) });
  if (pr) {
    await db.update(s.memoryTests).set({ botPr: pr, botPrState: "open" }).where(eq(s.memoryTests.id, memoryTestId));
    await (await import("@/lib/notify/outbox")).recordActivity({ workspaceId: ctx.workspaceId, incidentId: ctx.incidentId, title: `Bot opened PR #${pr} with the test`, detail: draft.path, tone: "neutral" });
  }
  await patchStep(runId, "pr", { state: pr ? "ok" : "skip", detail: pr ? `PR #${pr} adds the test file` : "GitHub App not installed — download the test from this page" });
}

async function afterProven(memoryTestId: string): Promise<void> {
  "use step";
  const { startRetroCheck, startEpicenter, startStrength } = await import("./start");
  await startEpicenter(memoryTestId);
  await startRetroCheck(memoryTestId);
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { flagEnabled } = await import("@/lib/flags");
  const [row] = await (await getDb()).select({ settings: s.workspaces.settings }).from(s.memoryTests).innerJoin(s.workspaces, eq(s.workspaces.id, s.memoryTests.workspaceId)).where(eq(s.memoryTests.id, memoryTestId));
  if (row && flagEnabled("testStrength", row.settings)) await startStrength(memoryTestId);
}

async function markUnproven(ctx: TravelContext, reason: string, additional = false): Promise<void> {
  "use step";
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const db = await getDb();
  if (ctx.existingTests.length) {
    // The incident stays proven by the tests it already has, whether this was a retry or an additional test.
    await db.update(s.incidents).set({ status: "proven", statusReason: null, updatedAt: new Date() }).where(eq(s.incidents.id, ctx.incidentId));
    await (await import("@/lib/notify/outbox")).recordActivity({ workspaceId: ctx.workspaceId, incidentId: ctx.incidentId, title: `${additional ? "Additional" : "New"} test for ${ctx.key} not proven`, detail: reason, tone: "neutral" });
    return;
  }
  await db.update(s.incidents).set({ status: "unproven", statusReason: reason, updatedAt: new Date() }).where(eq(s.incidents.id, ctx.incidentId));
  await (await import("@/lib/notify/outbox")).recordActivity({ workspaceId: ctx.workspaceId, incidentId: ctx.incidentId, title: `${ctx.key} unproven`, detail: reason, tone: "neutral", event: "incident.unproven" as const });
}

// ---------------------------------------------------------------------------------------------
// Workflow: deterministic orchestration. Every side effect happens in a step above.
// ---------------------------------------------------------------------------------------------

/** Last resort: an incident must never stay "traveling" because something unexpected failed. */
async function abandonTravel(incidentId: string, reason: string): Promise<void> {
  "use step";
  const { eq, and } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const db = await getDb();
  const msg = `Time travel could not finish: ${reason.slice(0, 300)}`;
  const [hasTest] = await db.select({ id: s.memoryTests.id }).from(s.memoryTests).where(eq(s.memoryTests.incidentId, incidentId)).limit(1);
  const [inc] = await db.update(s.incidents).set({ status: hasTest ? "proven" : "unproven", statusReason: hasTest ? null : msg, updatedAt: new Date() }).where(and(eq(s.incidents.id, incidentId), eq(s.incidents.status, "traveling"))).returning();
  if (inc) await (await import("@/lib/notify/outbox")).recordActivity({ workspaceId: inc.workspaceId, incidentId, title: "Time travel stopped", detail: msg, tone: "fail", event: "incident.unproven" as const });
  (await import("@/lib/obs/log")).log.error("time travel abandoned", { incidentId, reason });
}

export async function timeTravel(incidentId: string, opts: TravelOptions): Promise<{ status: string }> {
  "use workflow";
  try {
    return await travel(incidentId, opts);
  } catch (err) {
    await abandonTravel(incidentId, err instanceof Error ? err.message : String(err));
    return { status: "failed" };
  }
}

async function travel(incidentId: string, opts: TravelOptions): Promise<{ status: string }> {
  const prepared = await prepare(incidentId);
  if (!prepared.ok) return { status: "not_reproducible" };
  const ctx = prepared.ctx;
  let feedback: string | undefined;
  let previous: string | undefined;
  let lastReason = "Every draft passed before the fix.";
  const additional = Boolean(opts.additional && ctx.existingTests.length);
  const hint = additional
    ? [`Write a different test from the existing one${ctx.existingTests.length === 1 ? "" : "s"} (${ctx.existingTests.join(", ")}): cover the same incident another way, for example at the API or integration level instead of a unit. Use a new file name and new test names.`, opts.hint].filter(Boolean).join("\n")
    : opts.hint;
  for (let i = 0; i < DRAFTS_PER_TRAVEL; i++) {
    const attempt = ctx.firstAttempt + i;
    const runId = await startAttempt(ctx, attempt);
    const drafted = await draftTest(runId, ctx, feedback, i === 0 ? hint : additional ? hint : undefined, previous, i > 0);
    const draft = drafted.ok && additional ? { ...drafted, path: nextTestPath(drafted.path, ctx.existingTests) } : drafted;
    if (!draft.ok) {
      await finishAttempt(runId, "unproven", draft.reason, undefined, "");
      lastReason = draft.reason;
      if (draft.fatal) break;
      continue;
    }
    const before = await runOn(runId, ctx, "before", draft);
    const proof = { framework: ctx.framework, testCode: draft.code, diff: ctx.diff, changedFiles: ctx.changedFiles, incident: `${ctx.incident.title}\n${ctx.incident.trigger}\n${ctx.incident.observed}` };
    const quick = decideAdmission(before.results, before.results.map(() => ({ outcome: "passed" as const, durationMs: 0 })), RUNS_PER_COMMIT, proof);
    if (quick.status !== "proven") {
      await finishAttempt(runId, quick.status, quick.reason, quick.feedback, before.log);
      lastReason = quick.reason;
      if (!quick.feedback) break; // environment errors: redrafting cannot help
      feedback = quick.feedback;
      previous = draft.code;
      continue;
    }
    const fix = await runOn(runId, ctx, "fix", draft);
    const decision = decideAdmission(before.results, fix.results, RUNS_PER_COMMIT, proof);
    await finishAttempt(runId, decision.status, decision.reason, decision.feedback, `${before.log}\n\n${fix.log}`);
    if (decision.status === "proven") {
      const memoryTestId = await admit(runId, ctx, draft, additional);
      await proposeTest(runId, memoryTestId, ctx, draft, additional);
      await afterProven(memoryTestId);
      return { status: "proven" };
    }
    lastReason = decision.reason;
    if (!decision.feedback) break;
    feedback = decision.feedback;
    previous = draft.code;
  }
  await markUnproven(ctx, lastReason, additional);
  return { status: "unproven" };
}
