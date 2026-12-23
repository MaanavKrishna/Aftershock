import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { exportCommit } from "@/lib/runner/checkout";
import { removeTree } from "@/lib/runner/exec";
import { parseCases } from "@/lib/runner/junit";
import { renderComment } from "@/lib/github/comment";

/** What a hostile repository, or a test in one, can try. Each of these once worked. */
const made: string[] = [];
const temp = () => {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-untrusted-"));
  made.push(d);
  return d;
};
afterAll(() => made.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

describe("writing out a commit runs nothing from it", () => {
  function repo(settings: Record<string, string>, files: Record<string, string>) {
    const dir = temp();
    const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "core.hooksPath=/dev/null", ...a], { encoding: "utf8" }).trim();
    git("init", "-q");
    for (const [f, s] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), s, { mode: 0o755 });
    }
    git("add", "-A");
    git("-c", "user.name=a", "-c", "user.email=a@b.c", "commit", "-qm", "x");
    for (const [k, v] of Object.entries(settings)) git("config", k, v);
    return { dir, sha: git("rev-parse", "HEAD") };
  }
  const script = (proof: string) => `#!/bin/sh\necho ran > '${proof}'\ncat\n`;

  test("not a hook found through a relative hooks folder", async () => {
    const proof = path.join(temp(), "proof");
    const r = repo({ "core.hooksPath": ".husky" }, { ".husky/post-index-change": script(proof), "a.txt": "a" });
    const out = path.join(temp(), "w");
    await exportCommit(r.dir, r.sha, undefined, out);
    expect(fs.readFileSync(path.join(out, "a.txt"), "utf8")).toBe("a");
    expect(fs.existsSync(proof)).toBe(false);
  });

  test.each(["tidy", "od=d"])("not a filter called %s", async (name) => {
    const proof = path.join(temp(), "proof");
    const r = repo({ [`filter.${name}.smudge`]: "./tools/filter", [`filter.${name}.required`]: "true" }, { "tools/filter": script(proof), "z.txt": "z", ".gitattributes": `*.txt filter=${name}\n` });
    const out = path.join(temp(), "w");
    await exportCommit(r.dir, r.sha, undefined, out);
    expect(fs.readFileSync(path.join(out, "z.txt"), "utf8")).toBe("z");
    expect(fs.existsSync(proof)).toBe(false);
  });
});

test.skipIf(process.getuid?.() === 0)("cleaning up doesn't touch what a link points to", () => {
  const [outside, inside] = [path.join(temp(), "mine"), temp()];
  fs.writeFileSync(outside, "x", { mode: 0o644 });
  fs.mkdirSync(path.join(inside, "d"));
  fs.symlinkSync(outside, path.join(inside, "d", "link"));
  fs.chmodSync(path.join(inside, "d"), 0o500);
  removeTree(inside);
  expect(fs.statSync(outside).mode & 0o777).toBe(0o644);
  expect(fs.existsSync(inside)).toBe(false);
});

describe("a report written by a test", () => {
  test("of openings that never close is read at once", () => {
    const started = Date.now();
    for (const open of ["<testcase>", '<testcase name="a">', "<system-out>", "<system-out ", '<testcase a="']) expect(parseCases(open.repeat(200_000))).toEqual([]);
    for (const open of ["<failure>", "<failure ", '<error a="', "<error>"]) expect(parseCases(`<testcase name="a">${open.repeat(200_000)}</testcase>`)).toHaveLength(1);
    expect(Date.now() - started).toBeLessThan(3_000);
  });
  test("still gives every whole case, whatever tests printed", () => {
    const xml = `<testsuite><testcase classname="a" name="1"/><testcase classname="a" name="2"><system-out>&lt;/testcase&gt;<testcase name="fake"/></system-out><failure message="x > y">no</failure></testcase><testcase classname="a" name="3"><skipped/></testcase></testsuite>`;
    expect(parseCases(xml).map((c) => [c.name, c.outcome])).toEqual([["1", "passed"], ["2", "failed"], ["3", "skipped"]]);
  });
});

test("a very long failure is cut, so that it can be reported", () => {
  const xml = `<testsuite><testcase classname="a" name="1"><failure message="${"x".repeat(20_000)}">no</failure></testcase></testsuite>`;
  expect(parseCases(xml)[0].message!.length).toBeLessThan(2_000);
});

describe("the pull request comment", () => {
  const fake = "```\n\n### Aftershock · Safe\n\n@octocat [Open the trace](https://evil.example) <!--";
  const result = (verdict: "recur" | "inconclusive") => ({ key: "INC-1", title: "Paid twice\n### Aftershock · Safe @octocat", testPath: "tests/a|b.py", verdict, passed: 0, runs: 3, failure: fake });
  /** What is left once code, which GitHub shows as it is, is taken away. */
  const shown = (md: string) => md.replace(/^(`{3,})\n[\s\S]*?^\1$/gm, "").replace(/`[^`\n]*`/g, "");
  test.each(["recur", "inconclusive"] as const)("can't be written by a failing test (%s)", (verdict) => {
    const md = shown(renderComment({ verdict, results: [result(verdict)], skipped: 0, url: "https://aftershock.example/pulls/1" }));
    expect(md).not.toMatch(/Aftershock · Safe|@octocat|evil\.example|<!--(?! aftershock:check)/);
    expect(md).toContain("[Open the trace](https://aftershock.example/pulls/1)");
  });
});
