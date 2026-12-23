import type { Framework } from "./frameworks";
import type { RunOutcome, RunResult } from "@/lib/domain/verdict";

const unescape = (s: string) =>
  s
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Where this tag first opens. Attribute values may contain `>`, but never `<`, so only the first few places can matter. */
function find(xml: string, name: string): { tag: string; end: number } | undefined {
  const rest = /(?:"[^"]*"|[^">])*>/y;
  for (let at = xml.indexOf(`<${name}`), tries = 0; at >= 0 && tries < 5; at = xml.indexOf(`<${name}`, at + 1), tries++) {
    rest.lastIndex = at + name.length + 1;
    const tag = /[\w-]/.test(xml[rest.lastIndex] ?? "") ? null : rest.exec(xml);
    if (tag) return { tag: `<${name}${tag[0]}`, end: rest.lastIndex };
  }
}
const opening = (xml: string, name: string) => find(xml, name)?.tag;
/** What a tag holds. */
function inside(xml: string, name: string): string | undefined {
  const start = find(xml, name)?.end;
  const end = start === undefined ? -1 : xml.indexOf(`</${name}>`, start);
  return end < 0 ? undefined : xml.slice(start, end);
}

function attr(tag: string, name: string): string | undefined {
  const m = tag.match(new RegExp(`\\s${name}="([^"]*)"`));
  return m ? unescape(m[1]) : undefined;
}

/**
 * The line of a failure that says what went wrong. Jest puts everything in the body and Go's reports only
 * say "Failed" up front, so the body is read when the short message is missing or empty of meaning.
 */
const LONGEST = 1_500; // pytest doesn't shorten a comparison in CI, and one of long texts runs to many thousands of characters
function reason(short: string | undefined, body: string | undefined): string {
  if (short && short !== "Failed") return short.length <= LONGEST ? short : `${short.slice(0, LONGEST)}…`;
  const lines = unescape(body ?? "").replace(/\u001b\[[\d;]*m/g, "").split("\n").map((l) => l.trim()).filter((l) => l && !/^(===|---|at\s|FAIL\b|PASS\b|exit status)/.test(l));
  const first = lines.find((l) => /^panic:/.test(l)) ?? lines[0];
  if (!first) return "failed";
  const compared = lines.filter((l) => /^(Expected|Received)( \w+)*:/.test(l) && l !== first).slice(0, 2);
  return [first, ...compared].join(" · ").slice(0, 600);
}

/** The report's test cases. What tests printed, and properties they recorded, are left out: they may contain anything. */
function testcases(xml: string): string[] {
  let plain = xml.length > MAX_REPORT ? "" : xml;
  for (const name of ["system-out", "system-err", "properties"]) {
    let kept = "";
    let from = 0;
    for (const e of elements(plain, name, /(?:\s[^>]{0,200}[^/>])?>/y)) {
      kept += plain.slice(from, e.at);
      from = e.at + e.text.length;
    }
    plain = kept + plain.slice(from);
  }
  return elements(plain, "testcase", /(?:\s+[\w:.-]+="[^"]*")*\s*\/?>/y).map((e) => e.text);
}
const MAX_REPORT = 100_000_000;

/**
 * Every whole element of this name, in one pass. A test can write anything into its report, and a pattern that
 * looks for the end again from each opening tag takes minutes on a report of openings alone.
 */
function elements(xml: string, name: string, rest: RegExp): { at: number; text: string }[] {
  const [open, close] = [`<${name}`, `</${name}>`];
  const out: { at: number; text: string }[] = [];
  let end = xml.indexOf(close);
  for (let at = xml.indexOf(open); at >= 0; ) {
    rest.lastIndex = at + open.length;
    const tag = rest.exec(xml)?.[0];
    let to = at + open.length;
    if (tag?.endsWith("/>")) out.push({ at, text: xml.slice(at, (to += tag.length)) });
    else if (tag) {
      while (end >= 0 && end < at) end = xml.indexOf(close, at);
      if (end >= 0) out.push({ at, text: xml.slice(at, (to = end + close.length)) });
    }
    at = xml.indexOf(open, to);
  }
  return out;
}

/**
 * One test file's JUnit report → one run result.
 * <failure> is an assertion that ran and failed. <error>, <skipped>, or no testcase at all
 * means the test never really ran — an environment error, never evidence.
 */
export function parseJUnit(xml: string, durationMs: number, framework?: Framework): RunResult {
  const cases = testcases(xml);
  if (cases.length === 0) {
    const suiteErr = xml.match(/<testsuite\b[^>]*\serrors="([1-9]\d*)"/);
    return { outcome: "error", durationMs, message: suiteErr ? "The test file failed to load" : "No test ran" };
  }
  for (const c of cases) {
    const err = opening(c, "error");
    if (err) {
      const message = attr(err, "message") ?? "Test errored before running";
      // Playwright reports a test that threw as an error. Only a browser or app that never started is one.
      if (framework === "playwright" && !/browserType\.launch|Executable doesn't exist|webServer|ERR_CONNECTION_REFUSED|Cannot find (module|package)/.test(message)) return { outcome: "failed", durationMs, message: message.slice(0, 600) };
      // pytest only says "collection failure" here; the reason (a missing import, a syntax error) is in the body.
      const lines = message === "collection failure" ? unescape(inside(c, "error") ?? "").split("\n").map((l) => l.trim()).filter(Boolean) : [];
      const why = lines.filter((l) => /^E\s/.test(l)).at(-1)?.replace(/^E\s+/, "") ?? lines.at(-1);
      return { outcome: "error", durationMs, message: why ? `${message}: ${why.slice(0, 300)}` : message };
    }
    if (/<skipped\b/.test(c)) return { outcome: "error", durationMs, message: "The test was skipped" };
  }
  for (const c of cases) {
    const f = opening(c, "failure");
    if (f) {
      return { outcome: "failed", durationMs, message: reason(attr(f, "message"), inside(c, "failure")) };
    }
  }
  return { outcome: "passed", durationMs };
}

export type TestCase = { file: string; name: string; outcome: RunOutcome | "skipped"; message?: string };

/** Every test in a suite's report, each with its own result: one skipped or broken test says nothing about the others. */
export function parseCases(xml: string): TestCase[] {
  return testcases(xml).flatMap((c): TestCase[] => {
    const tag = opening(c, "testcase")!;
    // Jest reports a file that doesn't load twice: the reason as an error, then an empty failure.
    if (attr(tag, "classname") === "Test suite failed to run") {
      const file = (attr(tag, "file") ?? attr(tag, "name") ?? "").replace(/^\/w\//, "");
      return /<error\b/.test(c) ? [{ file, name: file, outcome: "error", message: reason(undefined, inside(c, "error")?.replace(/●\s*Test suite failed to run/, "")) }] : [];
    }
    // pytest and jest-junit name the file; Vitest uses it as the class name.
    const file = (attr(tag, "file") ?? attr(tag, "classname") ?? "").replace(/^\/w\//, "");
    const group = (attr(tag, "classname") ?? "").trim();
    const own = (attr(tag, "name") ?? "").trim();
    const name = attr(tag, "file") && group && !own.startsWith(group) ? `${group} > ${own}` : own;
    if (/<skipped\b/.test(c)) return [{ file, name, outcome: "skipped" }];
    const r = parseJUnit(c, 0);
    return [{ file, name, outcome: r.outcome, ...(r.message ? { message: r.message } : {}) }];
  });
}
