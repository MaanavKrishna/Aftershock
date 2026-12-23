import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { pastFixesUnder } from "@/lib/history/touched";
import { history, type Files } from "../support/drillRepo";

const cart = (clamp: boolean, extra = "") => `def total(a, b):\n    t = a - b\n${clamp ? "    if t < 0:\n        return 0\n" : ""}    return t\n${extra}`;
const start: Files = { "requirements.txt": "", "shop/cart.py": cart(false), "shop/other.py": "X = 1\n", "CHANGELOG.md": "# Changes\n" };

/** A repository with one past fix, and a branch `pr` that undoes its lines, merged the way GitHub merges for Actions. */
function pullRequest(change: Files = { "shop/cart.py": cart(false) }) {
  const h = history(["feat", start], ["Fix negative total (#7)", { "shop/cart.py": cart(true), "CHANGELOG.md": "# Changes\n- totals\n" }], ["feat: later", { "README.md": "hi\n" }]);
  const fix = h.git("rev-parse", "HEAD~1");
  h.git("checkout", "-qb", "pr");
  for (const [f, c] of Object.entries(change)) fs.writeFileSync(path.join(h.dir, f), c as string);
  h.git("commit", "-qam", "Fix: simplify totals");
  const prHead = h.git("rev-parse", "HEAD");
  h.git("checkout", "-q", "main");
  fs.writeFileSync(path.join(h.dir, "MAIN.md"), "moved on\n");
  h.git("add", "-A");
  h.git("commit", "-qm", "docs: moved on");
  h.git("update-ref", "refs/remotes/origin/main", "main");
  h.git("checkout", "-q", "--detach");
  h.git("merge", "-q", "--no-ff", "-m", "Merge", "pr");
  return { ...h, fix, prHead, merge: h.git("rev-parse", "HEAD") };
}
const look = (dir: string, more: object = {}) => pastFixesUnder(dir, { framework: "pytest", ...more });

describe("past fixes under a change", () => {
  test("on GitHub's merge commit, the pull request is compared with its base", async () => {
    const p = pullRequest();
    expect(await look(p.dir, { prHead: p.prHead })).toEqual({ fixes: [{ sha: p.fix, date: expect.stringMatching(/^\d{4}-\d\d-\d\d$/), title: "Fix negative total", files: ["shop/cart.py"] }] });
  });

  test("so it is on the branch itself, and its own commits are never past fixes", async () => {
    const p = pullRequest();
    p.git("checkout", "-q", "pr");
    expect((await look(p.dir, { prHead: p.prHead, baseRef: "main" })).fixes.map((f) => f.sha)).toEqual([p.fix]);
    expect((await look(p.dir)).fixes.map((f) => f.sha)).toEqual([p.fix]);
  });

  test("a fix that isn't the last commit of the branch it was merged with", async () => {
    const h = history(["feat", start]);
    const commit = (m: string, f: string, c: string) => (fs.writeFileSync(path.join(h.dir, f), c), h.git("add", "-A"), h.git("commit", "-qm", m));
    h.git("checkout", "-qb", "fix-total");
    commit("wip", "shop/cart.py", cart(true));
    commit("more", "shop/more.py", "A = 1\n");
    commit("and more", "shop/more.py", "A = 2\n");
    h.git("checkout", "-q", "main");
    commit("feat: meanwhile", "shop/other.py", "X = 2\n");
    h.git("merge", "-q", "--no-ff", "-m", "Merge pull request #7 from x/fix-total\n\nFix negative total", "fix-total");
    const merge = h.git("rev-parse", "HEAD");
    h.git("checkout", "-qb", "work");
    commit("refactor", "shop/cart.py", cart(false));
    expect((await look(h.dir)).fixes).toMatchObject([{ sha: merge, title: "Fix negative total" }]);
  });

  test("from a folder below the top, only that folder counts", async () => {
    const p = pullRequest();
    expect((await look(path.join(p.dir, "shop"), { prHead: p.prHead })).fixes).toHaveLength(1);
    const q = pullRequest({ "shop/other.py": "X = 2\n" });
    expect((await look(q.dir, { prHead: q.prHead })).fixes).toEqual([]);
  });

  test("a line of the change log that a fix wrote is not worth a word", async () => {
    const p = pullRequest({ "CHANGELOG.md": "# Changes\n- other words\n" });
    expect(await look(p.dir, { prHead: p.prHead })).toEqual({ fixes: [] });
  });

  test("nothing changed, nothing said", async () => {
    const h = history(["feat", start], ["Fix a", { "shop/cart.py": cart(true) }]);
    expect(await look(h.dir)).toEqual({ fixes: [] });
  });

  test.each([1, 2])("a clone of depth %i gives a hint and no error", async (depth) => {
    const p = pullRequest();
    p.git("update-ref", "refs/heads/merge", p.merge);
    const to = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-shallow-"));
    execFileSync("git", ["clone", "-q", "--depth", String(depth), "--branch", "merge", `file://${p.dir}`, to], { stdio: "ignore" });
    expect(await look(to, { prHead: p.prHead })).toEqual({ fixes: [], hint: expect.stringContaining("fetch-depth: 0") });
  });

  test("outside a repository it stays quiet", async () => {
    expect(await look(os.tmpdir())).toEqual({ fixes: [] });
  });
});
