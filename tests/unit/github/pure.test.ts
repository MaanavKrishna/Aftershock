import { test, expect } from "vitest";
import { createHmac } from "node:crypto";
import { verifyGithubSignature } from "@/lib/github/signature";
import { renderComment, COMMENT_MARKER } from "@/lib/github/comment";

const sign = (body: string, secret: string) => "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

test("a correctly signed delivery verifies", () => {
  expect(verifyGithubSignature('{"a":1}', sign('{"a":1}', "s3cret"), "s3cret")).toBe(true);
});
test("a wrong, missing or malformed signature is rejected", () => {
  expect(verifyGithubSignature('{"a":1}', sign('{"a":2}', "s3cret"), "s3cret")).toBe(false);
  expect(verifyGithubSignature('{"a":1}', null, "s3cret")).toBe(false);
  expect(verifyGithubSignature('{"a":1}', "sha1=abc", "s3cret")).toBe(false);
  expect(verifyGithubSignature('{"a":1}', sign('{"a":1}', "s3cret"), "")).toBe(false);
});

const res = (key: string, verdict: "recur" | "safe" | "inconclusive", passed: number) => ({ key, title: `${key} title`, testPath: `tests/aftershock/${key}.py`, verdict, passed, runs: 3, failure: verdict === "recur" ? "assert 201 == 400" : undefined });

test("a recur comment leads with the incident that would come back", () => {
  const md = renderComment({ verdict: "recur", results: [res("INC-12", "recur", 0), res("INC-7", "safe", 3)], skipped: 9, url: "https://x/pulls/214" });
  expect(md.startsWith(COMMENT_MARKER)).toBe(true);
  expect(md).toContain("1 incident would recur");
  expect(md).toContain("This change reopens **INC-12**");
  expect(md).toContain("| INC-12 | `tests/aftershock/INC-12.py` | 0/3 pass |");
  expect(md).toContain("assert 201 == 400");
  expect(md).toContain("9 skipped");
});
test("a safe comment says every lesson held", () => {
  expect(renderComment({ verdict: "safe", results: [res("INC-7", "safe", 3)], skipped: 0, url: "u" })).toContain("Every relevant incident stayed fixed");
});
test("an inconclusive comment never reads as green", () => {
  const md = renderComment({ verdict: "inconclusive", results: [res("INC-9", "inconclusive", 2)], skipped: 0, url: "u" });
  expect(md).toContain("Inconclusive");
  expect(md).not.toMatch(/stayed fixed/);
});

test("an inconclusive comment says why, once per distinct reason", () => {
  const r = (key: string) => ({ key, title: key, testPath: `t/${key}.py`, verdict: "inconclusive" as const, passed: 0, runs: 3, failure: "Dependency install failed (exit 1)" });
  const md = renderComment({ verdict: "inconclusive", results: [r("INC-1"), r("INC-3")], skipped: 0, url: "u" });
  expect(md).toContain("Why: `Dependency install failed (exit 1)`");
  expect(md.match(/Dependency install failed/g)).toHaveLength(1);
});

test("the comment states the recurrence risk with its reasons, and stays quiet when it is low", async () => {
  const { renderComment } = await import("@/lib/github/comment");
  const base = { verdict: "safe" as const, results: [], skipped: 0, url: "https://x" };
  const high = renderComment({ ...base, risk: { level: "high", score: 6, incidents: ["INC-3", "INC-7"], reasons: ["Touches app/cart.py, the code behind INC-3 and INC-7"] } });
  expect(high).toContain("**Risk: high**");
  expect(high).toContain("Touches app/cart.py, the code behind INC-3 and INC-7");
  expect(renderComment({ ...base, risk: { level: "low", score: 0, incidents: [], reasons: [] } })).not.toContain("Risk:");
});

const past = (title: string, files = ["shop/cart.py"]) => ({ sha: "abcdef0123456789abcdef0123456789abcdef01", date: "2026-05-01", title, files });
const withPast = (pastFixes: ReturnType<typeof past>[], verdict: "safe" | "recur" = "safe") => renderComment({ verdict, results: [], skipped: 0, url: "https://x", ...(verdict === "recur" ? { results: [res("INC-1", "recur", 0)] } : {}), repository: "acme/shop", pastFixes });

test("the comment says which past fixes put the changed lines there, folded away, and that the result stands", () => {
  const md = withPast([past("Fix negative total"), past("Fix tax", ["a.py", "b.py", "c.py", "d.py"])]);
  expect(md).toContain("<details><summary>Why these lines are here: 2 past bug fixes</summary>");
  expect(md).toContain("- `Fix negative total` · [abcdef0](https://github.com/acme/shop/commit/abcdef0123456789abcdef0123456789abcdef01) · 2026-05-01 · `shop/cart.py`");
  expect(md).toContain("`a.py`, `b.py`, `c.py` and 1 more");
  expect(md).toContain("doesn't change the result above");
  expect(md.indexOf("Safe")).toBeLessThan(md.indexOf("<details>"));
  expect(withPast([])).not.toContain("<details>");
});

test("a commit title can't add markdown, mentions, links, references or HTML to the comment", () => {
  const nasty = ["`@team` **x**", "[a](https://evil.example)", "</details><img src=x> <!-- aftershock:check -->", "closes #12\n\n# Heading\n- item", "``` fence", "x\u202ey"];
  for (const title of nasty) {
    const line = withPast([past(title)]).split("\n").filter((l) => l.startsWith("- "));
    expect(line).toHaveLength(1);
    // Everything from the title sits inside one code span, which GitHub shows as it is.
    const m = line[0].match(/^- `([^`]*)` · \[abcdef0\]/);
    expect(m, line[0]).not.toBeNull();
    expect(m![1]).not.toMatch(/[\u0000-\u001f\u202a-\u202e]/);
  }
  expect(withPast([past("```")])).toContain("- `'''` ·");
  expect(withPast([past(" \n ")])).toContain("- `(no title)` ·");
  expect(withPast([past("x", ["a`b @team.py"])])).toContain("`a'b @team.py`");
});
