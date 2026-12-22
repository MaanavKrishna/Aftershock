import type { Framework } from "@/lib/runner/frameworks";

/** Splits a test file into its named tests. Good enough to tell which tests a commit added or changed. */
export function testBlocks(code: string, framework: Framework): { name: string; body: string }[] {
  const lines = code.split("\n");
  const out: { name: string; body: string }[] = [];
  if (framework === "pytest") {
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/^(\s*)(?:async\s+)?def (test\w*)\s*\(/);
      if (!m) continue;
      const indent = m[1].length;
      let start = i;
      while (start > 0 && /^\s*(@|[)\]}]|["'(\[{\d].*,\s*$)/.test(lines[start - 1])) start--;
      let end = i + 1;
      while (end < lines.length && (lines[end].trim() === "" || lines[end].search(/\S/) > indent || /^\s*\)/.test(lines[end]))) end++;
      out.push({ name: m[2], body: lines.slice(start, end).join("\n").trim() });
    }
    return out;
  }
  const starts = [...code.matchAll(/(?:^|[^\w.])(?:test|it)(?:\.\w+)*(?:\([^)]*\)|`[^`]*`)?\(\s*(["'`])((?:\\.|(?!\1)[\s\S])*)\1/g)];
  starts.forEach((m, i) => out.push({ name: m[2], body: code.slice(m.index!, starts[i + 1]?.index ?? code.length).trim() }));
  return out;
}

export type OwnTests = { file: string; names: string[]; wholeFile: boolean }[];

/** The tests that arrived with a fix: added or changed by it. A file changed in ways we can't name counts whole. */
export function ownTests(files: { path: string; parent: string | null; fix: string | null }[], framework: Framework): OwnTests {
  return files.flatMap((f) => {
    if (f.fix === null || f.fix === f.parent) return [];
    const before = new Map(testBlocks(f.parent ?? "", framework).map((b) => [b.name, b.body]));
    const names = testBlocks(f.fix, framework).filter((b) => before.get(b.name) !== b.body).map((b) => b.name);
    return [{ file: f.path, names: [...new Set(names)], wholeFile: names.length === 0 || f.parent === null }];
  });
}

/** Whether a reported test (`file`, `name`) is one that arrived with the fix. */
export function isOwn(own: OwnTests, t: { file: string; name: string }): boolean {
  return own.some((o) => {
    if (o.file !== t.file && !o.file.endsWith(`/${t.file}`)) return false;
    if (o.wholeFile) return true;
    // Reported names carry groups ("Cart > total") and parameters ("test_total[0]"); templates are matched up to the first placeholder.
    return o.names.some((n) => {
      const fixed = n.split(/\$\{|%[sdifjo#%]|\$\w/)[0].trim();
      const last = t.name.split(" > ").at(-1)!;
      return last === n || last.startsWith(`${n}[`) || (fixed !== n && fixed.length > 3 && t.name.includes(fixed)) || t.name.endsWith(` ${n}`);
    });
  });
}
