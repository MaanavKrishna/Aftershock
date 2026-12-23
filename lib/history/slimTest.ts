/** Splits Python into its top-level statements, each with its decorators and body. */
export function topLevel(code: string): string[] {
  const out: string[] = [];
  let current: string[] = [];
  let depth = 0;
  let quote: string | null = null; // inside a triple-quoted string
  // A trailing backslash, or decorators still waiting for their function, continue on the next line.
  const unfinished = () => /\\$/.test(current.at(-1) ?? "") || (current.some((l) => /^@/.test(l)) && !current.some((l) => /^(async\s+)?(def|class)\b/.test(l)));
  for (const line of code.split("\n")) {
    const inside = depth > 0 || quote !== null || unfinished();
    const starts = !inside && /^\S/.test(line) && !/^(#|\)|\]|\}|else\b|elif\b|except\b|finally\b)/.test(line);
    if (starts && current.length) {
      out.push(current.join("\n"));
      current = [];
    }
    current.push(line);
    for (const m of line.matchAll(/"""|'''|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|#.*|[([{]|[)\]}]/g)) {
      const t = m[0];
      if (quote) {
        if (t.includes(quote)) quote = null;
      } else if (t === '"""' || t === "'''") quote = t;
      else if (/^[([{]$/.test(t)) depth++;
      else if (/^[)\]}]$/.test(t)) depth = Math.max(0, depth - 1);
    }
  }
  if (current.length) out.push(current.join("\n"));
  return out;
}

const words = (s: string) => new Set(s.match(/[A-Za-z_]\w*/g) ?? []);

type Import = { head: string; names: { text: string; binds: string }[] };
/** `import a, b as c` or `from m import (a, b as c)`, split so unused names can be left out. */
function readImport(chunk: string): Import | null {
  const flat = chunk.replace(/#.*$/gm, "").replace(/\\\n/g, " ").replace(/\s+/g, " ").trim();
  const from = flat.match(/^(from \S+ import )\(?\s*(.+?),?\s*\)?$/);
  const plain = flat.match(/^(import )(.+)$/);
  const m = from ?? plain;
  if (!m) return null;
  return { head: m[1], names: m[2].split(",").map((n) => n.trim()).filter(Boolean).map((text) => ({ text, binds: (text.match(/ as (\w+)$/)?.[1] ?? text).split(".")[0] })) };
}

function binds(chunk: string): string[] {
  const names = [...chunk.matchAll(/^\s*(?:async\s+)?(?:def|class)\s+(\w+)/gm)].map((m) => m[1]);
  if (/^(@|async\b|def\b|class\b)/.test(chunk)) return names.slice(0, 1);
  for (const m of chunk.matchAll(/^\s*([A-Za-z_][\w, ]*?)\s*(?::[^=\n]+)?=(?!=)/gm)) names.push(...m[1].split(",").map((n) => n.trim()));
  for (const l of chunk.split("\n")) for (const n of readImport(l.trim())?.names ?? []) names.push(n.binds);
  return names;
}

/**
 * A pytest file reduced to the named tests and what they use, so it can also load on code from before
 * unrelated helpers in the same file existed. Null when a test can't be found.
 */
export function slimPytest(code: string, tests: string[]): string | null {
  const chunks = topLevel(code).map((text) => ({ text, imp: /^(import|from)\b/.test(text) ? readImport(text) : null, binds: binds(text) }));
  const keep = new Set<number>();
  const used = new Set<string>();
  const add = (i: number) => {
    if (keep.has(i)) return;
    keep.add(i);
    const c = chunks[i];
    if (c.imp) return;
    for (const w of words(c.text)) {
      used.add(w);
      chunks.forEach((d, j) => {
        if (j !== i && (d.binds.includes(w) || d.imp?.names.some((n) => n.binds === w))) add(j);
      });
    }
  };
  for (const t of tests) {
    const at = chunks.findIndex((c) => new RegExp(`^\\s*(async\\s+)?def ${t}\\b`, "m").test(c.text));
    if (at < 0) return null;
    add(at);
  }
  chunks.forEach((c, i) => {
    if (/^from __future__|^from \S+ import \*|^pytestmark\b|importorskip|autouse\s*=\s*True/m.test(c.text)) add(i);
  });
  return `${chunks
    .flatMap((c, i) => {
      if (!keep.has(i)) return [];
      if (!c.imp || /__future__|\*/.test(c.text)) return [c.text.trimEnd()];
      const names = c.imp.names.filter((n) => used.has(n.binds));
      return names.length ? [`${c.imp.head}${names.map((n) => n.text).join(", ")}`] : [];
    })
    .join("\n\n")}\n`;
}
