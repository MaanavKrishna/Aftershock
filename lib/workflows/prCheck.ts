import type { RunResult } from "@/lib/domain/verdict";
import type { TraceStep } from "@/lib/db/schema";

export const PR_RUNS = 3;

type Selected = { memoryTestId: string; incidentId: string; key: string; title: string; path: string; code: string; selectedBy: "files" | "triage"; why: string; workdir: string; framework: import("@/lib/runner/frameworks").Framework | null; install: string | null };
type Plan =
  | { ok: false }
  | {
      ok: true;
      checkId: string;
      workspaceId: string;
      repo: { id: string; url: string; fullName: string; framework: import("@/lib/runner/frameworks").Framework; install: string; mode: "blocking" | "advisory" };
      headSha: string;
      testedSha: string;
      mode: "run" | "actions" | "unavailable";
      selected: Selected[];
      skips: { incidentId: string; reason: string }[];
    };

async function plan(checkId: string): Promise<Plan> {
  "use step";
  const { eq, and } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { relevantTests } = await import("@/lib/domain/relevance");
  const { incidentKey } = await import("@/lib/domain/ids");
  const { pickRunner } = await import("@/lib/runner/select");
  const { triageIncidents } = await import("@/lib/model/triage");
  const { scoped } = await import("@/lib/db/queries/scope");
  const db = await getDb();
  const [check] = await db.select().from(s.prChecks).where(eq(s.prChecks.id, checkId));
  if (!check) return { ok: false };
  const [repo] = await db.select().from(s.repositories).where(eq(s.repositories.id, check.repoId));
  const [ws] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, check.workspaceId));
  await db.delete(s.prCheckResults).where(eq(s.prCheckResults.checkId, checkId));
  await db.delete(s.prCheckSkips).where(eq(s.prCheckSkips.checkId, checkId));
  const tests = await db
    .select({ t: s.memoryTests, i: s.incidents })
    .from(s.memoryTests)
    .innerJoin(s.incidents, eq(s.incidents.id, s.memoryTests.incidentId))
    .where(eq(s.memoryTests.repoId, repo.id));
  const { riskOf } = await import("@/lib/domain/risk");
  const repoIncidents = await db.select({ number: s.incidents.number, status: s.incidents.status, watchedFiles: s.incidents.watchedFiles }).from(s.incidents).where(eq(s.incidents.repoId, repo.id));
  const risk = riskOf(check.changedFiles, repoIncidents.map((i) => ({ key: incidentKey(ws.incidentPrefix, i.number), status: i.status, watchedFiles: i.watchedFiles })));
  await db.update(s.prChecks).set({ risk }).where(eq(s.prChecks.id, checkId));
  const fileSelected = relevantTests(check.changedFiles, tests.map((x) => ({ id: x.t.id, watchedFiles: x.i.watchedFiles })), []);
  const candidates = tests.filter((x) => !fileSelected.run.some((r) => r.id === x.t.id)).map((x) => ({ id: x.t.id, key: incidentKey(ws.incidentPrefix, x.i.number), title: x.i.title, expected: x.i.expected, files: x.i.watchedFiles }));
  const adds = candidates.length && fileSelected.run.length < tests.length ? await triageIncidents(ws.id, { title: check.title, diff: check.diff }, candidates) : [];
  const sel = relevantTests(check.changedFiles, tests.map((x) => ({ id: x.t.id, watchedFiles: x.i.watchedFiles })), adds);
  const byId = Object.fromEntries(tests.map((x) => [x.t.id, x]));
  const { flagEnabled } = await import("@/lib/flags");
  const enforceQuarantine = flagEnabled("quarantineEnforce", ws.settings);
  const quarantinedSkips: { incidentId: string; reason: string }[] = [];
  const selectedAll: Selected[] = sel.run.map((r) => {
    const x = byId[r.id];
    const touched = check.changedFiles.find((f) => x.i.watchedFiles.includes(f));
    return { memoryTestId: x.t.id, incidentId: x.i.id, key: incidentKey(ws.incidentPrefix, x.i.number), title: x.i.title, path: x.t.path, code: x.t.code, selectedBy: r.selectedBy, why: r.selectedBy === "files" ? `Touches ${touched}` : "Added by triage: related behaviour", workdir: x.t.workdir, framework: x.t.framework, install: x.t.installCmd };
  });
  // Flaky tests cannot block a pull request on noise: they are skipped, with the reason, while quarantined.
  const selected = selectedAll.filter((x) => {
    const t = byId[x.memoryTestId].t;
    if (!enforceQuarantine || !t.quarantined) return true;
    quarantinedSkips.push({ incidentId: x.incidentId, reason: `Quarantined — ${t.quarantineReason ?? "flaky on main"}` });
    return false;
  });
  const skips = [...sel.skipped.map((k) => ({ incidentId: byId[k.id].i.id, reason: k.reason })), ...quarantinedSkips];
  // A language still in Labs never runs until the workspace turns it on.
  const { frameworkDef } = await import("@/lib/runner/frameworks");
  const lang = frameworkDef(repo.framework);
  if (lang.flag && !flagEnabled(lang.flag, ws.settings)) {
    for (const x of selected.splice(0)) skips.push({ incidentId: x.incidentId, reason: `${lang.language} support is in Labs and not turned on` });
  }
  const awaiting = await db.select().from(s.incidents).where(and(eq(s.incidents.repoId, repo.id), eq(s.incidents.status, "awaiting_fix")));
  for (const a of awaiting) skips.push({ incidentId: a.id, reason: "Awaiting fix — no proven test yet" });
  const usage = await scoped(ws.id).usage();
  const { sourceFor } = await import("@/lib/git/source");
  const { deps } = await import("@/lib/timetravel/deps");
  const { applyRepoConfig, loadRepoConfig } = await import("@/lib/config/repoConfig");
  const src = await sourceFor(repo, await (await deps()).tokenFor(repo)).catch(() => null);
  const cfg = src ? applyRepoConfig(repo, await loadRepoConfig(src, repo.defaultBranch).catch(() => ({}))) : repo;
  // Test what would land: the PR merged into its base (as CI does), not a head that may predate later fixes.
  const { testMergeCommit } = await import("@/lib/github/pulls");
  const { octokitFor } = await import("@/lib/github/app");
  // A merge queue commit already is the merge; a pull request is tested as GitHub's test merge of head into base.
  const merged = check.mergeGroupRef ? check.headSha : selected.length > 0 ? await testMergeCommit((await octokitFor(ws.id)) as Parameters<typeof testMergeCommit>[0], repo.fullName, check.prNumber) : null;
  const testedSha = merged ?? check.headSha;
  await db.update(s.prChecks).set({ testedSha }).where(eq(s.prChecks.id, checkId));
  // A repository that has reported results from its own GitHub Actions before can take over when sandbox hours run out.
  const { gte } = await import("drizzle-orm");
  const [viaActions] = await db.select({ id: s.prChecks.id }).from(s.prChecks).where(and(eq(s.prChecks.repoId, repo.id), eq(s.prChecks.runner, "actions"), gte(s.prChecks.createdAt, new Date(Date.now() - 90 * 86_400_000)))).limit(1);
  const choice = pickRunner(cfg, { remainingCpuMs: usage.allowanceMs - usage.sandboxCpuMs }, Boolean(viaActions));
  const mode = choice === "actions" ? "actions" : choice === "unavailable" ? "unavailable" : "run";
  await db.update(s.prChecks).set({ status: "running", runner: mode === "actions" ? "actions" : mode === "run" ? "sandbox" : null }).where(eq(s.prChecks.id, checkId));
  return {
    ok: true, checkId, workspaceId: ws.id, headSha: check.headSha, testedSha, mode, selected, skips,
    repo: { id: repo.id, url: repo.cloneUrl, fullName: repo.fullName, framework: cfg.framework, install: cfg.installCmd, mode: cfg.checkMode },
  };
}

async function runSelected(p: Extract<Plan, { ok: true }>, t: Selected): Promise<{ runs: RunResult[]; cpuMs: number; kind: string }> {
  "use step";
  const { deps } = await import("@/lib/timetravel/deps");
  const d = await deps();
  const token = await d.tokenFor({ workspaceId: p.workspaceId, fullName: p.repo.fullName });
  const report = await d.runner().run({ repoUrl: p.repo.url, token, sha: p.testedSha, framework: t.framework ?? p.repo.framework, install: t.install ?? p.repo.install, workdir: t.workdir, testPath: t.path, testCode: t.code, runs: PR_RUNS, timeoutMs: 120_000, cache: { workspaceId: p.workspaceId, repoId: p.repo.id, trusted: false } });
  return { runs: report.results, cpuMs: report.cpuMs, kind: d.runner().kind };
}

/** Saves results, sets the verdict, updates the GitHub check run and the one PR comment. Also used by the Actions report endpoint. */
export async function finalizeCheck(checkId: string, results: { selected: Selected; runs: RunResult[] }[], skips: { incidentId: string; reason: string }[], runner: string, cpuMs: number, mode?: "blocking" | "advisory"): Promise<void> {
  "use step";
  const { eq, sql } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { prVerdict, aggregatePr } = await import("@/lib/domain/verdict");
  const { github } = await import("@/lib/github/api");
  const { renderComment } = await import("@/lib/github/comment");
  const db = await getDb();
  const [check] = await db.select().from(s.prChecks).where(eq(s.prChecks.id, checkId));
  const [repo] = await db.select().from(s.repositories).where(eq(s.repositories.id, check.repoId));
  const { absentCode, sameFailure } = await import("@/lib/domain/missing");
  const { inArray } = await import("drizzle-orm");
  const proofs = results.length
    ? await db.select({ id: s.memoryTests.id, before: s.timeTravelRuns.beforeResults }).from(s.memoryTests).innerJoin(s.timeTravelRuns, eq(s.timeTravelRuns.id, s.memoryTests.runId)).where(inArray(s.memoryTests.id, results.map((x) => x.selected.memoryTestId)))
    : [];
  // A test that cannot even find the code it covers says nothing about a recurrence: the branch predates that code.
  // Unless that is exactly how the incident failed when it was proven: then it is the incident.
  const missing = (r: RunResult, t: Selected): RunResult =>
    absentCode(r, { framework: t.framework ?? repo.framework, testCode: t.code }) && !proofs.find((p) => p.id === t.memoryTestId)?.before.some((b) => b.outcome === r.outcome && sameFailure(b.message, r.message)) ? { outcome: "error", durationMs: r.durationMs, message: `The code this test covers is not on this branch (${(r.message ?? "").slice(0, 160)}). Rebase on ${repo.defaultBranch} and push again.` } : r;
  results = results.map((x) => ({ ...x, runs: x.runs.map((r) => missing(r, x.selected)) }));
  const rows = results.map(({ selected, runs }) => {
    const verdict = prVerdict(runs);
    const failure = runs.find((r) => r.outcome !== "passed")?.message;
    const trace: TraceStep[] = [
      { head: `checkout ${(check.testedSha ?? check.headSha).slice(0, 7)}${check.testedSha && check.testedSha !== check.headSha ? ` (PR merged into ${check.baseSha.slice(0, 7)})` : ""}`, sub: `${selected.path}` },
      { head: `run ×${runs.length}`, sub: runs.map((r) => r.outcome).join(", "), bad: verdict === "recur" },
      ...(failure ? [{ head: "first failure", sub: failure.slice(0, 300), bad: true }] : []),
    ];
    return { checkId, memoryTestId: selected.memoryTestId, selectedBy: selected.selectedBy, why: selected.why, runs, verdict, failureExcerpt: failure ?? null, trace };
  });
  if (rows.length) await db.insert(s.prCheckResults).values(rows);
  if (skips.length) await db.insert(s.prCheckSkips).values(skips.map((k) => ({ checkId, ...k })));
  const ran = aggregatePr(rows.map((r) => r.verdict));
  // GitHub stops listing files on very large changes, so a relevant test may not have been selected: never green.
  const verdict = check.filesTruncated && (ran === "safe" || ran === "skipped") ? "inconclusive" : ran;
  const durationMs = Date.now() - new Date(check.createdAt).getTime();
  const conclusion = verdict === "recur" ? ((mode ?? repo.checkMode) === "blocking" ? "failure" : "neutral") : verdict === "inconclusive" ? "neutral" : "success";
  const blocked = conclusion === "failure";
  await db.update(s.prChecks).set({ status: "done", verdict, runner, durationMs, blocked }).where(eq(s.prChecks.id, checkId));
  (await import("@/lib/obs/log")).log.info("pull request check finished", { checkId, verdict, runner, durationMs, tests: rows.length });
  if (runner === "sandbox" && cpuMs > 0) {
    const month = new Date().toISOString().slice(0, 7);
    await db.insert(s.usage).values({ workspaceId: check.workspaceId, month, sandboxCpuMs: cpuMs }).onConflictDoUpdate({ target: [s.usage.workspaceId, s.usage.month], set: { sandboxCpuMs: sql`${s.usage.sandboxCpuMs} + ${cpuMs}` } });
  }
  const url = `${process.env.APP_URL ?? ""}/pulls/${check.prNumber}?repo=${repo.name}`;
  const body = renderComment({
    verdict, skipped: skips.length, url, runner, risk: check.risk, truncated: check.filesTruncated, repository: repo.fullName, pastFixes: check.pastFixes,
    results: results.map(({ selected, runs }, i) => ({ key: selected.key, title: selected.title, testPath: selected.path, verdict: rows[i].verdict, passed: runs.filter((r) => r.outcome === "passed").length, runs: runs.length, failure: rows[i].failureExcerpt ?? undefined })),
  });
  await github.completeCheckRun(check.workspaceId, repo.fullName, check.checkRunId, conclusion, body, url);
  if (!check.mergeGroupRef && (verdict !== "skipped" || check.commentId || check.risk?.level === "high" || check.pastFixes?.length)) {
    const commentId = await github.upsertComment(check.workspaceId, repo.fullName, check.prNumber, body, check.commentId);
    if (commentId) await db.update(s.prChecks).set({ commentId }).where(eq(s.prChecks.id, checkId));
  }
  if (verdict === "recur") {
    const first = results.find((_, i) => rows[i].verdict === "recur")!;
    await (await import("@/lib/notify/outbox")).recordActivity({ workspaceId: check.workspaceId, incidentId: first.selected.incidentId, title: `${check.mergeGroupRef ? `Merge queue ${blocked ? "blocked" : "warning on"}` : "PR"} #${check.prNumber}${check.mergeGroupRef ? "" : blocked ? " blocked" : " warning"}: ${first.selected.key} would recur`, detail: check.title, tone: "fail", event: "pr.blocked" as const });
  }
}

/** Last resort: a check must never stay "in progress" because something unexpected failed. */
async function abandonCheck(checkId: string, reason: string): Promise<void> {
  "use step";
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { github } = await import("@/lib/github/api");
  const db = await getDb();
  const [check] = await db.select().from(s.prChecks).where(eq(s.prChecks.id, checkId));
  if (!check || check.status === "done") return;
  await db.update(s.prChecks).set({ status: "done", verdict: "inconclusive", blocked: false }).where(eq(s.prChecks.id, checkId));
  const [repo] = await db.select().from(s.repositories).where(eq(s.repositories.id, check.repoId));
  await github
    .completeCheckRun(check.workspaceId, repo.fullName, check.checkRunId, "neutral", `Aftershock could not finish this check: ${reason.slice(0, 300)}`, `${process.env.APP_URL ?? ""}/pulls/${check.prNumber}?repo=${repo.name}`)
    .catch(() => undefined);
  (await import("@/lib/obs/log")).log.error("pull request check abandoned", { checkId, reason });
}

export async function prCheck(checkId: string): Promise<void> {
  "use workflow";
  try {
    await runCheck(checkId);
  } catch (err) {
    await abandonCheck(checkId, err instanceof Error ? err.message : String(err));
  }
}

/** True when a newer push to the same pull request has its own check, so this one's results would be stale. */
async function superseded(checkId: string): Promise<boolean> {
  "use step";
  const { and, eq, gt, isNull } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const db = await getDb();
  const [c] = await db.select().from(s.prChecks).where(eq(s.prChecks.id, checkId));
  if (!c || c.mergeGroupRef) return false;
  const [newer] = await db.select({ id: s.prChecks.id }).from(s.prChecks).where(and(eq(s.prChecks.repoId, c.repoId), eq(s.prChecks.prNumber, c.prNumber), isNull(s.prChecks.mergeGroupRef), gt(s.prChecks.createdAt, c.createdAt))).limit(1);
  return Boolean(newer);
}

/** Ends a superseded check without running anything; the newer check reports the verdict. */
async function retireCheck(checkId: string): Promise<void> {
  "use step";
  const { eq } = await import("drizzle-orm");
  const { getDb } = await import("@/lib/db/client");
  const s = await import("@/lib/db/schema");
  const { github } = await import("@/lib/github/api");
  const db = await getDb();
  const [check] = await db.update(s.prChecks).set({ status: "done", verdict: "skipped" }).where(eq(s.prChecks.id, checkId)).returning();
  if (!check) return;
  const [repo] = await db.select().from(s.repositories).where(eq(s.repositories.id, check.repoId));
  await github.completeCheckRun(check.workspaceId, repo.fullName, check.checkRunId, "neutral", "### Aftershock · Superseded\n\nA newer push to this pull request is being checked instead.", `${process.env.APP_URL ?? ""}/pulls/${check.prNumber}?repo=${repo.name}`).catch(() => undefined);
}

async function runCheck(checkId: string): Promise<void> {
  const p = await plan(checkId);
  if (!p.ok) return;
  if (p.mode === "actions") return; // results arrive from the team's runner via /api/v1/checks/report
  const results: { selected: Selected; runs: RunResult[] }[] = [];
  let cpuMs = 0;
  let kind = "sandbox";
  for (const t of p.selected) {
    if (await superseded(checkId)) return retireCheck(checkId);
    if (p.mode === "unavailable") {
      results.push({ selected: t, runs: [{ outcome: "error", durationMs: 0, message: "Sandbox hours are used up and this repository has no Actions workflow" }] });
      continue;
    }
    const r = await runSelected(p, t);
    cpuMs += r.cpuMs;
    kind = r.kind;
    results.push({ selected: t, runs: r.runs });
  }
  await finalizeCheck(checkId, results, p.skips, p.mode === "unavailable" ? "none" : kind, cpuMs, p.repo.mode);
}
