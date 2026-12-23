import type { Framework } from "@/lib/runner/frameworks";

/** `group`: the classes or describe blocks around a test, outermost first. */
export type TestBlock = { group: string[]; name: string; body: string };

/** Splits a test file into its named tests. Good enough to tell which tests a commit added or changed. */
export function testBlocks(code: string, framework: Framework): TestBlock[] {
  return framework === "pytest" ? pythonBlocks(code) : jsBlocks(code);
}

function pythonBlocks(code: string): TestBlock[] {
  const lines = code.split("\n");
  const out: TestBlock[] = [];
  for (let i = 0; i < lines.length; i++) {
    const m = lines[i].match(/^(\s*)(?:async\s+)?def (test\w*)\s*\(/);
    if (!m) continue;
    const indent = m[1].length;
    let start = i;
    // Up through its decorators, whose arguments (rows of a parametrised test) are indented deeper or close a bracket.
    for (let k = i - 1; k >= 0; k--) {
      const at = lines[k].search(/\S/);
      if (at === indent && lines[k][at] === "@") start = k;
      else if (at >= 0 && at <= indent && !(at === indent && /[)\]}#]/.test(lines[k][at]))) break;
    }
    let end = i + 1;
    while (end < lines.length && (lines[end].trim() === "" || lines[end].search(/\S/) > indent || /^\s*\)/.test(lines[end]))) end++;
    const group: string[] = [];
    for (let k = i - 1, left = indent; k >= 0 && left > 0; k--) {
      const at = lines[k].search(/\S/);
      if (at < 0 || at >= left) continue;
      const cls = lines[k].match(/^\s*class (\w+)/)?.[1];
      if (cls) group.unshift(cls);
      if (cls || /^\s*(async\s+)?def\b/.test(lines[k])) left = at;
    }
    out.push({ group, name: m[2], body: lines.slice(start, end).join("\n").trim() });
  }
  return out;
}

const TOKEN = /\/\*[\s\S]*?\*\/|\/\/.*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|(?<=[=(,:[!&|?{};\n]\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/|[([{]|[)\]}]/g;

/** The same code with comments blanked out, so that commented-out tests aren't read as real ones. Positions stay the same. */
const withoutComments = (code: string) => code.replace(TOKEN, (t) => (/^\/[/*]/.test(t) ? t.replace(/[^\n]/g, " ") : t));

/** Index just past the bracket that closes the one at `open`, skipping strings, templates and comments. */
function closing(code: string, open: number): number {
  let depth = 0;
  const token = new RegExp(TOKEN);
  token.lastIndex = open;
  for (let m = token.exec(code); m; m = token.exec(code)) {
    if (/^[([{]$/.test(m[0])) depth++;
    else if (/^[)\]}]$/.test(m[0]) && --depth === 0) return token.lastIndex;
  }
  return code.length;
}

function jsBlocks(source: string): TestBlock[] {
  const code = withoutComments(source);
  const calls = [...code.matchAll(/(?:^|[^\w.$])((test|it|describe|suite|context)(?:\.\w+)*)/g)].flatMap((m) => {
    const from = m.index! + m[0].length - m[1].length;
    let at = from + m[1].length;
    // `test.each(table)(name, …)` and test.each`table`(name, …)
    if (/\.(each|for)$/.test(m[1])) at = code[at] === "`" ? code.indexOf("`", at + 1) + 1 : code[at] === "(" ? closing(code, at) : at;
    const title = code.slice(at).match(/^\s*\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/);
    return title ? [{ from, to: closing(code, code.indexOf("(", at)), name: title[2], test: /^(test|it)$/.test(m[2]) }] : [];
  });
  return calls.filter((c) => c.test).map((c) => ({ group: calls.filter((g) => !g.test && g.from < c.from && g.to >= c.to).map((g) => g.name), name: c.name, body: source.slice(c.from, c.to).trim() }));
}

export type OwnTests = { file: string; tests: Pick<TestBlock, "group" | "name">[]; wholeFile: boolean }[];

/** The tests that arrived with a fix: added or changed by it. A file changed in ways we can't name counts whole. */
export function ownTests(files: { path: string; parent: string | null; fix: string | null }[], framework: Framework): OwnTests {
  const key = (b: TestBlock) => JSON.stringify([b.group, b.name]);
  return files.flatMap((f) => {
    if (f.fix === null || f.fix === f.parent) return [];
    const before = new Map<string, Set<string>>();
    for (const b of testBlocks(f.parent ?? "", framework)) before.set(key(b), (before.get(key(b)) ?? new Set()).add(b.body));
    const found = new Map(testBlocks(f.fix, framework).filter((b) => !before.get(key(b))?.has(b.body)).map((b) => [key(b), { group: b.group, name: b.name }]));
    return [{ file: f.path, tests: [...found.values()], wholeFile: found.size === 0 || f.parent === null }];
  });
}

/**
 * Tests of a fix that have since moved to another file: same name, mostly the same body, and not in that file at the
 * time of the fix. `today` holds files of today's code, with `then` as they were when the fix landed.
 */
export function movedTests(own: OwnTests, atFix: { path: string; fix: string | null }[], today: { path: string; now: string; then: string | null }[], framework: Framework): OwnTests {
  const mine = own.flatMap((o) => {
    const blocks = testBlocks(atFix.find((f) => f.path === o.file)?.fix ?? "", framework);
    return blocks.filter((b) => o.tests.some((t) => t.name === b.name && t.group.join() === b.group.join())).map((b) => ({ ...b, file: o.file }));
  });
  return today.flatMap((f) => {
    const then = new Set(testBlocks(f.then ?? "", framework).map((b) => b.name));
    const tests = testBlocks(f.now, framework).filter((b) => !then.has(b.name) && mine.some((m) => m.file !== f.path && m.name === b.name && mostlyIn(m.body, b.body)));
    return tests.length ? [{ file: f.path, tests: tests.map(({ group, name }) => ({ group, name })), wholeFile: false }] : [];
  });
}

/** Whether at least half of the lines of `a` are still in `b`. */
function mostlyIn(a: string, b: string): boolean {
  const lines = (code: string) => code.split("\n").map((l) => l.trim()).filter((l) => /\w/.test(l));
  const [was, is] = [lines(a), new Set(lines(b))];
  return was.filter((l) => is.has(l)).length * 2 >= was.length;
}

/** Titles may hold placeholders that a report fills in. Null when there are none, or too little else to go by. */
function filledIn(title: string): RegExp | null {
  const parts = title.split(/\$\{[^}]*\}|%[sdifjo#%]|\$[\w.]+/);
  if (parts.length < 2 || parts.join("").replace(/\W/g, "").length < 4) return null;
  return new RegExp(parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("[\\s\\S]*?"));
}

/** Whether a reported test (`file`, `name`) is one that arrived with the fix. */
export function isOwn(own: OwnTests, t: { file: string; name: string }): boolean {
  return own.some((o) => {
    if (o.file !== t.file && !o.file.endsWith(`/${t.file}`)) return false;
    if (o.wholeFile) return true;
    // Reported names carry groups ("Cart > total"), parameters ("test_total[0]") and what a project's own helper adds ("total (node)").
    return o.tests.some(({ group, name }) => {
      const says = (title: string) => t.name.includes(title) || (filledIn(title)?.test(t.name) ?? false);
      // A group that is all placeholder can't be compared.
      if (!group.every((g) => says(g) || /^\W*(\$\{[^}]*\}|%[sdifjo#%]|\$[\w.]+)\W*$/.test(g))) return false;
      const last = t.name.split(" > ").at(-1)!;
      return last === name || last.startsWith(`${name}[`) || last.startsWith(`${name} (`) || (filledIn(name)?.test(t.name) ?? false) || t.name.endsWith(` ${name}`);
    });
  });
}
