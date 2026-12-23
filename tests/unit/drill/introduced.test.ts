import { afterAll, describe, expect, test } from "vitest";
import fs from "node:fs";
import { introducedBy, type Proof } from "@/lib/drill/introduced";
import { RepoReader } from "@/lib/drill/repo";
import type { OpenWorkspace } from "@/lib/drill/run";
import type { Workspace } from "@/lib/runner/batch";
import { history } from "../../support/drillRepo";

// Ten changes to other files, so the search can't lean on who wrote the faulty line. The bug arrives with n3.
const h = history(...Array.from({ length: 10 }, (_, i): [string, Record<string, string>] => [`feat: n${i}`, { [`n${i}.py`]: "" }]));
afterAll(() => fs.rmSync(h.dir, { recursive: true, force: true }));
const shas = h.git("rev-list", "--reverse", "HEAD").split("\n");
const at = (n: number) => shas[n];

/** An installation that can only run commits `from` to `to`; the bug is there from `bugFrom` on. */
let closed = 0;
const install = (from: number, to = 9, bugFrom = 3): Workspace => ({
  suite: async ({ tree } = {}) => {
    const n = shas.indexOf(tree!);
    if (n < from || n > to) return { ok: false, reason: "No module named 'imp'", ms: 1, log: "" };
    const bug = n >= bugFrom;
    return { ok: true, ms: 1, log: "", cases: [{ file: "t.py", name: "test_bug", outcome: bug ? "failed" : "passed", ...(bug ? { message: "AssertionError: assert 2 == 1" } : {}) }] };
  },
  command: async () => ({ code: 0, out: "", timedOut: false, ms: 1 }),
  close: async () => void closed++,
});
const trace = (ws: Workspace, open?: OpenWorkspace) => {
  const proof: Proof = { ws, overlay: [], files: ["t.py"], failures: new Map([["t.py::test_bug", "AssertionError: assert 2 == 1"]]), absent: () => false };
  return introducedBy(new RepoReader(h.dir), { sha: at(9), parent: at(8), sources: [] }, proof, open);
};

describe("tracing past what today's installation can run", () => {
  test("says so when old commits can't be installed", async () => {
    expect(await trace(install(5))).toMatchObject({ unavailable: expect.stringContaining("old dependencies") });
    expect(await trace(install(5), async () => ({ error: "no" }))).toMatchObject({ unavailable: expect.stringContaining("old dependencies") });
  });
  test("installs an old commit as it was, finds the change and cleans up", async () => {
    closed = 0;
    let opened = 0;
    const r = await trace(install(5), async () => (opened++, { workspace: install(0, 6) }));
    expect(r).toMatchObject({ sha: at(3), parent: at(2), subject: "feat: n3" });
    expect([opened, closed]).toEqual([1, 1]);
  });
  test("doesn't blame a change when only the dependencies differ", async () => {
    // Commits from 5 on fail in one installation, and earlier ones pass in another that never shows the bug.
    const r = await trace(install(5, 9, 0), async () => ({ workspace: install(0, 4, 99) }));
    expect(r).toMatchObject({ unavailable: expect.stringContaining("different dependencies") });
  });
});
