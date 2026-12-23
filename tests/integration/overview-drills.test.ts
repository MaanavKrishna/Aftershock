import { expect, test } from "vitest";
import { getDb } from "@/lib/db/client";
import { scoped } from "@/lib/db/queries/scope";
import * as s from "@/lib/db/schema";
import { insightsFrom } from "@/lib/domain/insights";
import { askAftershock } from "@/lib/model/ask";
import { setModelClient } from "@/lib/model/provider";

const sha = (n: number) => n.toString(16).padStart(40, "0");
type Result = Partial<typeof s.drillResults.$inferInsert>;

async function world() {
  const db = await getDb();
  const login = `ov-${crypto.randomUUID().slice(0, 8)}`;
  const [ws] = await db.insert(s.workspaces).values({ login, name: login }).returning();
  const repo = async (name: string, extra: Partial<typeof s.repositories.$inferInsert> = {}) => (await db.insert(s.repositories).values({ workspaceId: ws.id, fullName: `${login}/${name}`, name, cloneUrl: "x", framework: "pytest", installCmd: "x", ...extra }).returning())[0];
  const drill = async (repoId: string, day: number, results: Result[], dir = "") => {
    const [d] = await db.insert(s.drills).values({ workspaceId: ws.id, repoId, headSha: sha(day), dir, framework: "pytest", startedAt: new Date(Date.UTC(2026, 11, day)), facts: { commits: 1, fixes: 1, movedOn: 0, shallow: false, tests: 1, steady: 1, types: null } }).returning();
    if (results.length) await db.insert(s.drillResults).values(results.map((r, i) => ({ drillId: d.id, workspaceId: ws.id, repoId, fixSha: sha(100 + i), title: `Fix ${i}`, fixedOn: "2026-05-01", outcome: "lead" as const, proven: false, ...r })));
    return d;
  };
  return { db, ws, repo, drill, scope: scoped(ws.id) };
}

test("open gaps come from the newest drill of each repository and folder, by the Drills page's own rule", async () => {
  const w = await world();
  const [api, web, gone] = [await w.repo("api"), await w.repo("web"), await w.repo("gone", { archivedAt: new Date() })];
  await w.drill(api.id, 1, [{}, {}, {}, {}]); // out of date
  const newest = await w.drill(api.id, 5, [
    { outcome: "through", proven: true }, {}, { outcome: "own-test" }, { outcome: "unclear" }, { state: "dismissed" },
    { state: "closed", stateAt: new Date(Date.UTC(2026, 11, 6)) }, // closed after this drill
    { state: "closed", stateAt: new Date(Date.UTC(2026, 11, 4)) }, // closed before it, and found again
  ]);
  await w.drill(api.id, 3, [{}], "packages/a");
  await w.drill(web.id, 5, [{ outcome: "tests" }]);
  await w.drill(gone.id, 5, [{}]);
  expect(await w.scope.openGaps()).toMatchObject([{ drillId: newest.id, repoName: "api", dir: "", gaps: 3, proven: 1 }, { repoName: "api", dir: "packages/a", gaps: 1, proven: 0 }]);
  expect(await w.scope.navCounts()).toMatchObject({ gaps: 4 });
  const sum = await w.scope.overviewSummary();
  expect(sum.counts).toMatchObject({ drills: 5, openGaps: 4, incidents: 0 });
  expect(sum.decisions.map((d) => d.kind)).toEqual(["gaps", "gaps"]);
  expect(sum.decisionCount).toBe(2);
  // Another workspace sees none of it.
  expect(await (await world()).scope.openGaps()).toEqual([]);
});

test("the Overview and Insights agree on what was blocked, and leave out what wasn't", async () => {
  const w = await world();
  const [a, b] = [await w.repo("a"), await w.repo("b")];
  const check = (repoId: string, prNumber: number, more: Partial<typeof s.prChecks.$inferInsert>) => w.db.insert(s.prChecks).values({ workspaceId: w.ws.id, repoId, prNumber, title: "t", headSha: "h", baseSha: "b", status: "done", verdict: "recur", ...more });
  await check(a.id, 1, { blocked: true });
  await check(a.id, 1, { blocked: true });
  await check(b.id, 1, { blocked: true });
  await check(a.id, 2, { blocked: false }); // set to Warn
  await check(a.id, 3, { blocked: true, overridden: true });
  await check(a.id, 4, { blocked: null }); // from before this was recorded
  const [sum, i] = [await w.scope.overviewSummary(), insightsFrom(await w.scope.insightsData())];
  expect(sum.counts.recurrencesBlocked).toBe(2);
  expect(i).toMatchObject({ recurrencesBlocked: 2, overridden: 1, blockingUnknown: 1 });
});

test("everything waiting is on the page or linked to", async () => {
  const w = await world();
  const repo = await w.repo("api");
  for (let n = 1; n <= 9; n++) await w.db.insert(s.incidents).values({ workspaceId: w.ws.id, repoId: repo.id, number: n, title: `I${n}`, source: "form", status: n <= 4 ? "unproven" : "awaiting_fix" });
  await w.drill(repo.id, 1, [{}]);
  const sum = await w.scope.overviewSummary();
  expect(sum.decisions.map((d) => d.kind)).toEqual(["gaps", "unproven", "unproven", "unproven", "unproven", "awaiting_fix"]);
  expect(sum).toMatchObject({ decisionCount: 10, moreDecisions: [{ kind: "awaiting_fix", count: 4 }] });
});

test("Ask sends questions about old bugs to Drills, and never to the model", async () => {
  const w = await world();
  const repo = await w.repo("api");
  await w.db.insert(s.incidents).values({ workspaceId: w.ws.id, repoId: repo.id, number: 1, title: "Old coupon bugs come back", observed: "nothing noticed", source: "form", status: "proven" });
  let asked = 0;
  setModelClient(async () => (asked++, { text: '{"answer":"INC-1 did.","cite":["INC-1"]}', tokens: 1, model: "m" }));
  try {
    for (const q of ["which old bugs would come back unnoticed?", "What would no test catch?", "do we have open gaps", "what did the last drill find", "Which past bugs could return?", "would anything break without anyone noticing?"]) expect(await askAftershock(w.ws.id, q), q).toMatchObject({ answered: false, drills: true, citations: [] });
    expect(asked).toBe(0);
    for (const q of ["What breaks when we touch the coupon?", "Did the coupon incident come back?", "how did we notice the coupon problem"]) expect(await askAftershock(w.ws.id, q), q).toMatchObject({ answered: true, citations: [{ key: "INC-1" }] });
  } finally {
    setModelClient(null);
  }
});
