import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test, vi } from "vitest";
import { RepoReader } from "@/lib/drill/repo";
import { findFixes } from "@/lib/history/find";
import { neutralTitle, pastPr } from "@/lib/reviewers/folder";
import type { ModelConfig } from "@/lib/model/provider";
import { goodPrs } from "@/lib/reviewers/goodPrs";
import { pickPrs, runReviewer } from "@/lib/reviewers/lane";
import { exportCommit, placeFile } from "@/lib/runner/checkout";
import { history, type Files } from "../support/drillRepo";
import { commandReviewer, findMatch, modelReviewer, readFindings, type Ask, type Finding, type Reviewer } from "@/lib/reviewers/reviewers";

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
    expect(neutralTitle("Speed up (GH-12)")).toBe("Speed up");
    expect(neutralTitle("Merge branch 'fix' of github.com:acme/shop")).toBe("Merge a branch");
    expect(neutralTitle("Merged in feature/x (pull request #12)")).toBe("Merge a branch");
    expect(neutralTitle("Allow 12 items, not 10!")).toBe("Allow 12 items, not 10!");
  });
});

describe("laying out a past pull request safely", () => {
  const two = (a: Files, b: Files) => { const h = history(["feat", a], ["change", b]); return pastPr(h.dir, h.git("rev-parse", "HEAD~1"), h.head, "t").then((p) => ({ h, p })); };
  test("archive settings neither drop files nor write in which commit this was", async () => {
    const { p } = await two({ ".gitattributes": "v.py export-subst\ntests/slow export-ignore\n", "v.py": 'V = "$Format:%H %d$"\n', "tests/slow/test_a.py": "a\n" }, { "tests/slow/test_a.py": "b\n" });
    expect(fs.readFileSync(path.join(p.dir, "v.py"), "utf8")).toBe('V = "$Format:%H %d$"\n');
    expect(p.files).toEqual(["tests/slow/test_a.py"]);
    p.close();
  });
  test("two versions of equal size, written in the same second, still differ", async () => {
    const { p } = await two({ "a.py": "x = a + b\n" }, { "a.py": "x = a - b\n" });
    expect(p.diff).toContain("+x = a - b");
    p.close();
  });
  test("the person's own git setup changes neither the diff nor their repository", async () => {
    const h = history(["feat", { "a.py": "x = 1\n" }], ["change", { "a.py": "x = 2\n" }]);
    const log = () => h.git("log", "--all", "--format=%H %D");
    const before = log();
    vi.stubEnv("GIT_CONFIG_COUNT", "3");
    for (const [i, [k, v]] of [["diff.noprefix", "true"], ["diff.external", "true"], ["color.ui", "always"]].entries()) { vi.stubEnv(`GIT_CONFIG_KEY_${i}`, k); vi.stubEnv(`GIT_CONFIG_VALUE_${i}`, v); }
    vi.stubEnv("GIT_DIR", path.join(h.dir, ".git"));
    const p = await pastPr(h.dir, h.git("rev-parse", "HEAD~1"), h.head, "t").finally(() => vi.stubEnv("GIT_DIR", undefined));
    const own = await new RepoReader(h.dir).diff("HEAD~1", "HEAD");
    vi.unstubAllEnvs();
    for (const d of [p.diff, own]) expect(d).toMatch(/^--- a\/a\.py\n\+\+\+ b\/a\.py$/m);
    expect(log()).toBe(before);
    p.close();
  });
  test("a link to a private file is never followed, for reading or writing", async () => {
    const secret = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-host-"));
    fs.writeFileSync(path.join(secret, "notes.txt"), "PRIVATE\n");
    const { h, p } = await two({ "aws/notes.txt": "example\n" }, { "aws/notes.txt": null, aws: { link: secret } });
    let sent = "";
    await modelReviewer({ model: "m" } as ModelConfig, async (m) => { sent = m[1].content; return '{"findings":[]}'; }).review(p);
    expect(sent).toContain("aws/notes.txt");
    expect(sent).not.toContain("PRIVATE");
    p.close();
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-out-")), "w");
    await exportCommit(h.dir, h.head, undefined, out);
    expect(() => placeFile(out, "aws/notes.txt", "overwritten")).toThrow(/outside the repository/);
    expect(fs.readFileSync(path.join(secret, "notes.txt"), "utf8")).toBe("PRIVATE\n");
  });
  test("writing over a link replaces the link, not what it points at", async () => {
    const h = history(["feat", { "shop/cart.py": "REAL = 1\n", "tests/test_x.py": { link: "../shop/cart.py" } }]);
    const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-out-")), "w");
    await exportCommit(h.dir, h.head, undefined, out);
    placeFile(out, "tests/test_x.py", "x\n");
    expect(fs.readFileSync(path.join(out, "shop/cart.py"), "utf8")).toBe("REAL = 1\n");
  });
});

describe("scoring fairly", () => {
  const cart = (right: boolean) => `def total(a, b):\n    return ${right ? "max(0, a - b)" : "a - b"}\n\n\ndef items(n):\n    return [1] * n\n\n\ndef other(n):\n    return n\n`;
  test("a finding counts under the name the file had then, and never without a file", async () => {
    const h = history(["feat", { "old/cart.py": cart(true) }], ["refactor", { "old/cart.py": cart(false) }], ["move", { "old/cart.py": null, "new/cart.py": cart(false) }], ["Fix negative", { "new/cart.py": cart(true) }]);
    const at = (n: number) => h.git("rev-parse", `HEAD~${n}`);
    const fix = { sha: h.head, parent: at(1), date: "", title: "Fix negative", sources: ["new/cart.py"], tests: [], others: [], score: 1 };
    const outcome = async (file: string) => (await runReviewer({ dir: h.dir, repo: new RepoReader(h.dir), lane: { bugs: [{ sha: at(2), parent: at(3), title: "refactor", fix }], good: [], skipped: {} }, reviewer: { label: "r", estimate: () => null, review: async () => [serious(file, "can be negative")] }, ask: askSays(1), parallel: 1, say: () => undefined })).bugs[0].outcome;
    expect(await outcome("old/cart.py")).toBe("caught");
    expect(await outcome("")).toBe("missed");
  });
  test("a change that was taken back is not offered as a good one, nor is its revert", async () => {
    const code = (x: string) => Array.from({ length: 14 }, (_, i) => `def f${i}(a):\n    return a + ${i}${x}\n`).join("\n");
    const h = history(["feat", { "shop/m.py": code("") }], ["feat: faster maths (#4)", { "shop/m.py": code(" + 1") }], ['Revert "feat: faster maths (#4)" (#5)', { "shop/m.py": code("") }], ...Array.from({ length: 6 }, (_, i): [string, Files] => [`chore ${i}`, { N: String(i) }]));
    expect(await goodPrs(new RepoReader(h.dir), h.head, "pytest", [], { count: 3, avoid: new Set() })).toEqual([]);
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
  test("one that exits with an error because it found something is still read", async () => {
    const p = await pr();
    const found = JSON.stringify({ findings: [serious("shop/cart.py", "bad")] });
    expect(await commandReviewer(`echo '${found}'; echo done >&2; exit 1`, never).review(p)).toEqual([serious("shop/cart.py", "bad")]);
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
