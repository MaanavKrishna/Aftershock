import * as nodeModule from "node:module";

/** Python without comments, docstrings and blank lines. Strings are kept, so changed text still counts. */
function plainPython(code: string): string {
  const tokens = /("""|''')[\s\S]*?\1|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|#.*/g;
  const kept = code.replace(tokens, (t, _q, at: number) => {
    if (t.startsWith("#")) return "";
    const alone = /(^|\n)[ \t]*[rRuU]?$/.test(code.slice(0, at)) && /^[ \t]*(\r?\n|$)/.test(code.slice(at + t.length)) && !/[([{,=\\][ \t]*\n[ \t]*$/.test(code.slice(0, at));
    return alone ? "" : t;
  });
  return kept.split("\n").map((l) => l.trimEnd()).filter(Boolean).join("\n");
}

/** JavaScript without comments and layout. Strings, templates and likely regular expressions are kept as they are. */
function plainJs(code: string): string {
  const tokens = /\/\*[\s\S]*?\*\/|\/\/.*|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*'|`(?:\\.|[^`\\])*`|(?<=[=(,:[!&|?{};\n]\s*)\/(?![/*])(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n])+\/|\s+|;/g;
  return code.replace(tokens, (t) => (/^(\/\*|\/\/)/.test(t) || /^[\s;]+$/.test(t) ? " " : t)).replace(/ +/g, " ").trim();
}

type Strip = (code: string, o?: { mode?: "strip" }) => string;

/**
 * Whether two versions of a file do the same at run time: they differ only in types, comments or layout.
 * No test can notice such a change, so it is not a bug to bring back. When unsure, says false.
 */
export function sameBehaviour(path: string, a: string, b: string): boolean {
  if (/\.pyi?$/.test(path)) return plainPython(a) === plainPython(b);
  if (/\.[cm]?ts$/.test(path)) {
    const strip = (nodeModule as unknown as { stripTypeScriptTypes?: Strip }).stripTypeScriptTypes;
    if (!strip) return plainJs(a) === plainJs(b);
    try {
      return plainJs(quietly(() => strip(a))) === plainJs(quietly(() => strip(b)));
    } catch {
      return plainJs(a) === plainJs(b); // syntax that needs more than removing types, such as enums
    }
  }
  return /\.[cm]?[jt]sx?$/.test(path) && plainJs(a) === plainJs(b);
}

/** Node prints a one-time "experimental" notice for this; it would only confuse a report. */
function quietly<T>(fn: () => T): T {
  const emit = process.emitWarning;
  process.emitWarning = (() => undefined) as typeof emit;
  try {
    return fn();
  } finally {
    process.emitWarning = emit;
  }
}
