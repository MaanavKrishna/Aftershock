import { limited } from "@/lib/http/rateLimit";
import { NextResponse, type NextRequest } from "next/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import { apiWriteWorkspace } from "@/lib/auth/api";
import { getDb } from "@/lib/db/client";
import * as s from "@/lib/db/schema";
import { incidentKey } from "@/lib/domain/ids";
import { github } from "@/lib/github/api";
import { testHash } from "@/lib/domain/testHash";
import { finalizeCheck } from "@/lib/workflows/prCheck";

const run = z.object({ outcome: z.enum(["passed", "failed", "error"]), durationMs: z.number().nonnegative(), message: z.string().transform((m) => m.slice(0, 2000)).optional() }); // cut, not refused: the result matters more
const body = z.object({
  repository: z.string().min(3),
  pr: z.number().int().positive(),
  head: z.string().regex(/^[0-9a-f]{7,40}$/i),
  results: z.array(z.object({ path: z.string().max(300), runs: z.array(run).min(1).max(10), hash: z.string().max(100).optional() })).max(200),
  /** `head` is the pull request's own commit, not the merge commit GitHub checks out for Actions. */
  prHead: z.boolean().optional(),
  /** Past bug fixes behind the lines this pull request changes. Only for information, so a bad list never costs the results. */
  pastFixes: z.array(z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/), date: z.iso.date(), title: z.string().max(300), files: z.array(z.string().max(300)).min(1).max(50) })).max(10).optional().catch(undefined),
});

/** Results from a team's own GitHub Actions runner (`aftershock check --in-place --report`). */
export async function POST(req: NextRequest) {
  const tooMany = limited(req, "api");
  if (tooMany) return tooMany;
  const ws = await apiWriteWorkspace(req);
  if (typeof ws !== "string") return ws;
  const parsed = body.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0].message }, { status: 422 });
  const d = parsed.data;
  const db = await getDb();
  const [repo] = await db.select().from(s.repositories).where(and(eq(s.repositories.workspaceId, ws), eq(s.repositories.fullName, d.repository)));
  if (!repo) return NextResponse.json({ error: "Unknown repository" }, { status: 404 });
  const [w] = await db.select().from(s.workspaces).where(eq(s.workspaces.id, ws));
  const recent = await db.select().from(s.prChecks).where(and(eq(s.prChecks.repoId, repo.id), eq(s.prChecks.prNumber, d.pr))).orderBy(desc(s.prChecks.createdAt)).limit(20);
  const known = recent.find((c) => c.headSha.startsWith(d.head.slice(0, 7)));
  // Results for an earlier push must not complete the check of a newer one.
  let check = known ?? (d.prHead ? undefined : recent[0]);
  if (!check || check.status === "done" || !known) {
    // Without a stored check, ask GitHub what the pull request changes. If it can't say, the result is never green.
    const files = check ? null : await github.prFiles(ws, repo.fullName, d.pr).catch(() => null);
    [check] = await db.insert(s.prChecks).values({ workspaceId: ws, repoId: repo.id, prNumber: d.pr, title: (check ?? recent[0])?.title ?? `PR #${d.pr}`, headSha: d.head, baseSha: check?.baseSha ?? "", changedFiles: check?.changedFiles ?? files?.files ?? [], filesChanged: check?.filesChanged ?? files?.count ?? 0, filesTruncated: check?.filesTruncated ?? (files ? Boolean(files.truncated) : true), diff: check?.diff ?? files?.diff ?? "", author: check?.author ?? null, authorIsBot: check?.authorIsBot ?? false, status: "running", runner: "actions", checkRunId: check?.checkRunId ?? null, commentId: (check ?? recent[0])?.commentId ?? null }).returning();
  }
  const tests = await db.select({ t: s.memoryTests, i: s.incidents }).from(s.memoryTests).innerJoin(s.incidents, eq(s.incidents.id, s.memoryTests.incidentId)).where(eq(s.memoryTests.repoId, repo.id));
  const byPath = new Map(tests.map((x) => [x.t.path, x]));
  const entry = (x: (typeof tests)[number], runs: (typeof d.results)[number]["runs"]) => {
    const touched = check.changedFiles.find((f) => x.i.watchedFiles.includes(f));
    return { selected: { memoryTestId: x.t.id, incidentId: x.i.id, key: incidentKey(w.incidentPrefix, x.i.number), title: x.i.title, path: x.t.path, code: x.t.code, selectedBy: "files" as const, why: touched ? `Touches ${touched}` : "Run on your GitHub Actions runner", workdir: x.t.workdir, framework: x.t.framework, install: x.t.installCmd }, runs };
  };
  // The runner uses the branch's copy of each test, so a pull request that rewrites one could make it pass.
  const changed = new Set(check.changedFiles);
  const rewritten = (x: (typeof tests)[number], hash?: string) => changed.has(x.t.path) && hash !== testHash(x.t.code);
  const results = d.results.flatMap((r) => {
    const x = byPath.get(r.path);
    if (!x) return [];
    return [entry(x, rewritten(x, r.hash) ? [{ outcome: "error" as const, durationMs: 0, message: `This pull request changes ${x.t.path}, so it ran a different test from the proven one.` }] : r.runs)];
  });
  const reported = new Set(results.map((r) => r.selected.memoryTestId));
  // The runner only sees test files on the branch, so deleting one would make it silently disappear from the check.
  const missing = tests.filter((x) => !reported.has(x.t.id) && (changed.has(x.t.path) || (x.t.botPrState === "merged" && x.i.watchedFiles.some((f) => changed.has(f)))));
  for (const x of missing) {
    reported.add(x.t.id);
    results.push(entry(x, [{ outcome: "error", durationMs: 0, message: changed.has(x.t.path) ? `This pull request removes or renames ${x.t.path}, so the incident it guards was not checked.` : `${x.t.path} should have run for this change, but the runner did not report it.` }]));
  }
  const skips = tests.filter((x) => !reported.has(x.t.id)).map((x) => ({ incidentId: x.i.id, reason: x.t.botPrState === "merged" ? "Not relevant to this change" : "Its test has not been merged yet" }));
  if (d.pastFixes) await db.update(s.prChecks).set({ pastFixes: d.pastFixes }).where(eq(s.prChecks.id, check.id));
  await finalizeCheck(check.id, results, skips, "actions", 0);
  const [after] = await db.select().from(s.prChecks).where(eq(s.prChecks.id, check.id));
  return NextResponse.json({ verdict: after.verdict, check: after.id });
}
