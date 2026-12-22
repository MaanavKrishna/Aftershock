import type { RunResult } from "@/lib/domain/verdict";

const unescape = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? unescape(m[1]) : undefined;
}

/**
 * One test file's JUnit report → one run result.
 * <failure> is an assertion that ran and failed. <error>, <skipped>, or no testcase at all
 * means the test never really ran — an environment error, never evidence.
 */
export function parseJUnit(xml: string, durationMs: number): RunResult {
  const cases = xml.match(/<testcase\b[\s\S]*?(?:\/>|<\/testcase>)/g) ?? [];
  if (cases.length === 0) {
    const suiteErr = xml.match(/<testsuite\b[^>]*\serrors="([1-9]\d*)"/);
    return { outcome: "error", durationMs, message: suiteErr ? "The test file failed to load" : "No test ran" };
  }
  for (const c of cases) {
    const err = c.match(/<error\b[^>]*>/);
    if (err) {
      const message = attr(err[0], "message") ?? "Test errored before running";
      // pytest only says "collection failure" here; the reason (a missing import, a syntax error) is in the body.
      const lines = message === "collection failure" ? unescape(c.match(/<error\b[^>]*>([\s\S]*?)<\/error>/)?.[1] ?? "").split("\n").map((l) => l.trim()).filter(Boolean) : [];
      const why = lines.filter((l) => /^E\s/.test(l)).at(-1)?.replace(/^E\s+/, "") ?? lines.at(-1);
      return { outcome: "error", durationMs, message: why ? `${message}: ${why.slice(0, 300)}` : message };
    }
    if (/<skipped\b/.test(c)) return { outcome: "error", durationMs, message: "The test was skipped" };
  }
  for (const c of cases) {
    const f = c.match(/<failure\b[^>]*>/);
    if (f) {
      const body = c.match(/<failure\b[^>]*>([\s\S]*?)<\/failure>/)?.[1];
      return { outcome: "failed", durationMs, message: attr(f[0], "message") ?? unescape(body ?? "").trim().split("\n").at(-1) ?? "failed" };
    }
  }
  return { outcome: "passed", durationMs };
}
