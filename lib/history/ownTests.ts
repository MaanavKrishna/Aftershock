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
    while (start > 0 && /^\s*(@|[)\]}]|["'(\[{\d].*,\s*$)/.test(lines[start - 1])) start--;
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

/** Index just past the bracket that closes the one at `open`, skipping strings, templates and comments. */
function closing(code: string, open: number): number {
  let depth = 0;
  const token = /\/\*[\s\S]*?\*\/|\/\/.*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|(?<=[=(,:[!&|?{};\n]\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/|[([{]|[)\]}]/g;
  token.lastIndex = open;
  for (let m = token.exec(code); m; m = token.exec(code)) {
    if (/^[([{]$/.test(m[0])) depth++;
    else if (/^[)\]}]$/.test(m[0]) && --depth === 0) return token.lastIndex;
  }
  return code.length;
}

function jsBlocks(code: string): TestBlock[] {
  const calls = [...code.matchAll(/(?:^|[^\w.$])((test|it|describe|suite|context)(?:\.\w+)*)/g)].flatMap((m) => {
    const from = m.index! + m[0].length - m[1].length;
    let at = from + m[1].length;
    // `test.each(table)(name, …)` and test.each`table`(name, …)
    if (/\.(each|for)$/.test(m[1])) at = code[at] === "`" ? code.indexOf("`", at + 1) + 1 : code[at] === "(" ? closing(code, at) : at;
    const title = code.slice(at).match(/^\s*\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/);
    return title ? [{ from, to: closing(code, code.indexOf("(", at)), name: title[2], test: /^(test|it)$/.test(m[2]) }] : [];
  });
  return calls.filter((c) => c.test).map((c) => ({ group: calls.filter((g) => !g.test && g.from < c.from && g.to >= c.to).map((g) => g.name), name: c.name, body: code.slice(c.from, c.to).trim() }));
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

/** Titles may hold placeholders that a report fills in, so only the part before the first one is compared. */
const fixedPart = (title: string) => title.split(/\$\{|%[sdifjo#%]|\$\w/)[0].trim();

/** Whether a reported test (`file`, `name`) is one that arrived with the fix. */
export function isOwn(own: OwnTests, t: { file: string; name: string }): boolean {
  return own.some((o) => {
    if (o.file !== t.file && !o.file.endsWith(`/${t.file}`)) return false;
    if (o.wholeFile) return true;
    // Reported names carry groups ("Cart > total") and parameters ("test_total[0]").
    return o.tests.some(({ group, name }) => {
      if (!group.every((g) => t.name.includes(fixedPart(g)))) return false;
      const fixed = fixedPart(name);
      const last = t.name.split(" > ").at(-1)!;
      return last === name || last.startsWith(`${name}[`) || (fixed !== name && fixed.length > 3 && t.name.includes(fixed)) || t.name.endsWith(` ${name}`);
    });
  });
}
