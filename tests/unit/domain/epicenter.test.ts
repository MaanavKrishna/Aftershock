import { test, expect } from "vitest";
import { findEpicenter, healthFrom, prFromSubject } from "@/lib/domain/epicenter";

const chain = (n: number) => Array.from({ length: n }, (_, i) => ({ sha: `c${i}`, subject: `commit ${i}` }));

test("binary search finds the commit that introduced the bug within the run cap", async () => {
  let runs = 0;
  const r = await findEpicenter(chain(40), async (sha) => (runs++, Number(sha.slice(1)) <= 17 ? "fail" : "pass"), 12);
  expect(r).toEqual({ sha: "c17", subject: "commit 17", testedCommits: runs });
  expect(runs).toBeLessThanOrEqual(12);
});

test("if no ancestor passes, the epicenter is unavailable", async () => {
  const r = await findEpicenter(chain(10), async () => "fail", 12);
  expect(r).toEqual({ unavailable: "The bug is older than the 10 commits searched." });
});

test("when the search reaches the first commit, it says so instead of blaming older history", async () => {
  const r = await findEpicenter(chain(5), async () => "fail", 12, { reachedRoot: true });
  expect(r).toEqual({ unavailable: "The test fails on every commit back to the repository's first, so no commit shows where the bug started." });
});

test("when the test can't run just before the oldest failure, it says so instead of guessing", async () => {
  const r = await findEpicenter(chain(40), async (sha) => (sha === "c0" || sha === "c1" ? "fail" : "error"), 12);
  expect("unavailable" in r && r.unavailable).toMatch(/already there at c1.*can't run on the commit before/);
});
test("very old commits that can't run don't hide a boundary that can", async () => {
  const r = await findEpicenter(chain(200), async (sha) => { const n = Number(sha.slice(1)); return n <= 20 ? "fail" : n <= 40 ? "pass" : "error"; }, 20);
  expect(r).toMatchObject({ sha: "c20" });
});

test("the bug introduced in the newest ancestor is found", async () => {
  const r = await findEpicenter(chain(5), async (sha) => (sha === "c0" ? "fail" : "pass"), 12);
  expect(r).toMatchObject({ sha: "c0" });
});

test("PR numbers come from merge and squash subjects", () => {
  expect(prFromSubject("Merge pull request #31 from x/y")).toBe(31);
  expect(prFromSubject("feat: mock payments endpoint (#31)")).toBe(31);
  expect(prFromSubject("plain commit")).toBeUndefined();
});

test("health: latest night failing is failing, an older failure is flaky, else healthy", () => {
  expect(healthFrom([true, true, false])).toBe("failing");
  expect(healthFrom([true, false, true])).toBe("flaky");
  expect(healthFrom([true, true])).toBe("healthy");
  expect(healthFrom([])).toBe("healthy");
});

test("commits where the tested code does not exist yet bound the search like a pass", async () => {
  // c0..c2 fail; c3 onwards cannot even load the code under test.
  const r = await findEpicenter(chain(7), async (sha) => (Number(sha.slice(1)) <= 2 ? "fail" : "absent"), 12);
  expect(r).toMatchObject({ sha: "c2", subject: "commit 2", arrivedWithCode: true });
});

test("a passing commit hidden between failing and absent commits is still found", async () => {
  // c0, c1 fail (bug); c2 passes (code correct); c3+ predate the code.
  const r = await findEpicenter(chain(9), async (sha) => { const n = Number(sha.slice(1)); return n <= 1 ? "fail" : n === 2 ? "pass" : "absent"; }, 12);
  expect(r).toEqual({ sha: "c1", subject: "commit 1", testedCommits: expect.any(Number) });
});
