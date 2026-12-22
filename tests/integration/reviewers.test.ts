import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { RepoReader } from "@/lib/drill/repo";
import { findFixes } from "@/lib/history/find";
import { neutralTitle, pastPr } from "@/lib/reviewers/folder";
import { pickPrs, runReviewer } from "@/lib/reviewers/lane";
import { commandReviewer, findMatch, readFindings, type Ask, type Finding, type Reviewer } from "@/lib/reviewers/reviewers";

function shop() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-rev-"));
  const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.email=f@example.invalid", "-c", "user.name=F", ...a], { encoding: "utf8" }).trim();
  git("init", "-q", "-b", "main");
  const commit = (message: string, files: Record<string, string>) => {
    for (const [f, c] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), c);
    }
    git("add", "-A");
    git("commit", "-qm", message);
    return git("rev-parse", "HEAD");
  };
  const module = (n: number, x: string) => Array.from({ length: 14 }, (_, i) => `def f${n}_${i}(a):\n    return a + ${i}${x}\n`).join("\n");
  commit("feat: start", { "shop/__init__.py": "", "shop/cart.py": "def total(a, b):\n    return max(0, a - b)\n" });
  const good = [1, 2, 3, 4].map((n) => commit(`feat: module ${n}`, { [`shop/m${n}.py`]: module(n, "") }));
  const bug = commit("refactor: simplify total (#7)", { "shop/cart.py": "def total(a, b):\n    return a - b\n" });
  const fix = commit("Fix negative total (#9)", { "shop/cart.py": "def total(a, b):\n    return max(0, a - b)\n", "tests/test_cart.py": "SECRET_FIX = 1\n" });
  return { dir, git, good, bug, fix, head: git("rev-parse", "HEAD") };
}
const serious = (file: string, text: string): Finding => ({ file, line: 2, serious: true, text });
const askSays = (match: number): Ask => async () => JSON.stringify({ match, why: "same line" });

async function lane(h: ReturnType<typeof shop>) {
  const repo = new RepoReader(h.dir);
  const { found } = await findFixes(h.dir, h.head, "pytest");
  return { repo, lane: await pickPrs({ repo, head: h.head, framework: "pytest", fixes: found, count: 4, introduced: async () => ({ sha: h.bug, parent: h.git("rev-parse", `${h.bug}^`), subject: "refactor: simplify total (#7)", arrivedWithCode: false, runs: 2 }), matters: async () => true }) };
}

describe("a past pull request, as it looked on the day", () => {
  test("holds nothing that came later and no way to look it up", async () => {
    const h = shop();
    const p = await pastPr(h.dir, h.git("rev-parse", `${h.bug}^`), h.bug, "refactor: simplify total (#7)");
    try {
      const all = execFileSync("grep", ["-rl", "-e", "SECRET_FIX", "-e", "#7", "-e", h.fix, "-e", h.bug, "."], { cwd: p.dir, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });
      expect(all).toBe("");
    } catch (err) {
      expect((err as { status?: number }).status).toBe(1); // grep found nothing
    }
    expect(p.files).toEqual(["shop/cart.py"]);
    expect(p.diff).toContain("-    return max(0, a - b)");
    expect(execFileSync("git", ["-C", p.dir, "log", "--all", "--format=%s"], { encoding: "utf8" }).trim().split("\n")).toEqual(["refactor: simplify total", "Base"]);
    p.close();
    expect(fs.existsSync(p.dir)).toBe(false);
  });
  test("titles lose numbers and links", () => {
    expect(neutralTitle("Merge pull request #12 from ann/fix")).toBe("Merge a branch");
    expect(neutralTitle("Speed up (#12) https://x.y/z")).toBe("Speed up");
  });
});

describe("the reviewer lane", () => {
  const reviewer = (review: Reviewer["review"]): Reviewer => ({ label: "test", estimate: () => null, review });
  const run = async (review: Reviewer["review"], ask: Ask) => {
    const h = shop();
    const { repo, lane: l } = await lane(h);
    expect(l.bugs).toHaveLength(1);
    expect(l.good).toHaveLength(1);
    expect(h.good).toContain(l.good[0].sha);
    return runReviewer({ dir: h.dir, repo, lane: l, reviewer: reviewer(review), ask, parallel: 1, say: () => undefined });
  };
  test("a careful reviewer: catches the bug, quiet on the good change", async () => {
    const r = await run(async (pr) => (pr.files.includes("shop/cart.py") ? [serious("shop/cart.py", "total can be negative")] : []), askSays(1));
    expect(r).toMatchObject({ caught: { caught: 1, total: 1 }, alarms: { caught: 0, total: 1 } });
    expect(r.caught.range).toBeUndefined();
  });
  test("one that flags everything is caught out by the good change", async () => {
    const r = await run(async (pr) => [serious(pr.files[0], "this is broken")], askSays(0));
    expect(r).toMatchObject({ caught: { caught: 0, total: 1 }, alarms: { caught: 1, total: 1 }, bugs: [{ outcome: "missed", others: 1 }] });
  });
  test("one that flags nothing misses, and needs no check", async () => {
    const r = await run(async () => [], async () => { throw new Error("should not be asked"); });
    expect(r).toMatchObject({ caught: { caught: 0, total: 1 }, alarms: { caught: 0, total: 1 } });
  });
  test("one that crashes is not counted as a miss", async () => {
    const r = await run(async () => { throw new Error("no login"); }, askSays(1));
    expect(r).toMatchObject({ caught: { caught: 0, total: 0 }, alarms: { total: 0 }, bugs: [{ outcome: "failed", reason: "no login" }] });
  });
});

describe("matching a finding to the bug", () => {
  const bug = { title: "Fix negative total", fixDiff: "", files: ["shop/cart.py"] };
  test("minor findings and other files never count", async () => {
    const never: Ask = async () => { throw new Error("asked"); };
    expect(await findMatch(bug, [{ ...serious("shop/cart.py", "x"), serious: false }, serious("shop/other.py", "y")], never)).toBeNull();
  });
  test("the number refers to the serious findings that were listed", async () => {
    const m = await findMatch(bug, [serious("shop/other.py", "no"), serious("cart.py", "yes")], askSays(1));
    expect(m?.finding.text).toBe("yes");
    expect(await findMatch(bug, [serious("cart.py", "yes")], askSays(9))).toBeNull();
  });
});

describe("any reviewer with a command line", () => {
  const pr = async () => { const h = shop(); return pastPr(h.dir, h.git("rev-parse", `${h.bug}^`), h.bug, "t"); };
  const never: Ask = async () => { throw new Error("asked"); };
  test("runs in the folder, gets the diff, and may answer in JSON", async () => {
    const p = await pr();
    const out = await commandReviewer(`test -f shop/cart.py && git diff main...change | cmp - /dev/stdin && echo '{"findings":[{"file":"shop/cart.py","line":2,"serious":true,"text":"bad"}]}'`, never).review(p);
    expect(out).toEqual([serious("shop/cart.py", "bad")]);
    p.close();
  });
  test("plain words are turned into a list by the model", async () => {
    const p = await pr();
    let sent = "";
    const ask: Ask = async (m) => { sent = m[1].content; return '{"findings":[]}'; };
    expect(await commandReviewer("echo Looks good to me", ask).review(p)).toEqual([]);
    expect(sent).toContain("Looks good to me");
    p.close();
  });
  test("a failure or silence is an error, never a clean review", async () => {
    const p = await pr();
    await expect(commandReviewer("echo not logged in >&2; exit 3", never).review(p)).rejects.toThrow(/exit 3.*not logged in/);
    await expect(commandReviewer("true", never).review(p)).rejects.toThrow(/printed nothing/);
    p.close();
  });
  test("odd model output is refused", () => {
    expect(() => readFindings({ nope: 1 })).toThrow(/no list/);
    expect(readFindings([null, { text: "" }, { text: "a", serious: "yes" }])).toEqual([{ file: "", line: 0, serious: false, text: "a" }]);
  });
});
