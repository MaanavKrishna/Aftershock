import * as nodeModule from "node:module";

/** Python without comments, docstrings and blank lines. All other strings are kept, so changed text still counts. */
function plainPython(code: string): string {
  const token = /("""|''')(?:\\[\s\S]|(?!\1)[\s\S])*\1|"(?:\\[\s\S]|[^"\\\n])*"|'(?:\\[\s\S]|[^'\\\n])*'|#.*|[([{]|[)\]}]/g;
  let depth = 0;
  let out = "";
  let from = 0;
  for (let m = token.exec(code); m; m = token.exec(code)) {
    const t = m[0];
    const at = m.index;
    if (/^[([{]$/.test(t)) depth++;
    else if (/^[)\]}]$/.test(t)) depth = Math.max(0, depth - 1);
    else {
      const before = code.slice(code.lastIndexOf("\n", at - 1) + 1, at);
      const previous = code.slice(0, Math.max(0, code.lastIndexOf("\n", at - 1)));
      // A string that is a whole statement: nothing else on its line, not inside brackets, not continuing the line above.
      const statement = depth === 0 && /^[ \t]*[rRuU]?$/.test(before) && !/\\[ \t]*$/.test(previous) && /^[ \t]*(#.*)?(\r?\n|$)/.test(code.slice(at + t.length));
      if (t.startsWith("#") || statement) {
        out += code.slice(from, at);
        from = at + t.length;
      }
    }
  }
  return (out + code.slice(from)).split("\n").map((l) => l.trimEnd()).filter((l) => l.trim()).join("\n");
}

/**
 * JavaScript without comments, blank lines, indentation and optional semicolons, one statement line per line.
 * Strings, templates and regular expressions are kept exactly. Null when the code can't be read with certainty.
 */
function plainJs(code: string): string | null {
  let out = "";
  const braces: ("block" | "template")[] = [];
  let i = 0;
  /** Copies a template's text up to its end or its next `${`. Line breaks are escaped, so later steps leave them alone. */
  const template = (): boolean => {
    for (; i < code.length; i++) {
      if (code[i] === "\\") out += code[i++];
      else if (code[i] === "`") return (out += code[i++]) !== "";
      else if (code.startsWith("${", i)) {
        braces.push("template");
        out += "${";
        i += 2;
        return true;
      }
      out += code[i] === "\n" ? "\\n\u0000" : code[i] === " " ? "\u0001" : code[i];
    }
    return false;
  };
  while (i < code.length) {
    const c = code[i];
    const rest = code.slice(i, i + 2);
    if (rest === "/*") {
      const end = code.indexOf("*/", i + 2);
      if (end < 0) return null;
      out += code.slice(i, end).includes("\n") ? "\n" : " "; // a comment over lines separates like a line break
      i = end + 2;
    } else if (rest === "//" && code[i - 1] !== ":") {
      while (i < code.length && code[i] !== "\n") i++; // after a colon it is more likely a link in page text
    } else if (c === '"' || c === "'" || (c === "/" && /(^|[=(,:[!&|?{};+\n]|\breturn|=>)\s*$/.test(out.slice(-40)))) {
      const m = (c === "/" ? /\/(?:\\.|\[(?:\\.|[^\]\\\n])*\]|[^/\\\n[])+\/|/y : c === '"' ? /"(?:\\[\s\S]|[^"\\\n])*"|/y : /'(?:\\[\s\S]|[^'\\\n])*'|/y);
      m.lastIndex = i;
      const literal = m.exec(code)![0];
      if (!literal) return null; // text on a page, or something this can't read
      out += literal.replaceAll(" ", "\u0001");
      i += literal.length;
    } else if (c === "`") {
      out += c;
      i++;
      if (!template()) return null;
    } else {
      if (c === "{") braces.push("block");
      out += c;
      i++;
      if (c === "}" && braces.pop() === "template" && !template()) return null;
    }
  }
  const lines = out.split("\n").map((l) => l.replace(/[ \t\r]+/g, " ").trim().replace(/ ;$/, ";")).filter((l) => l && l !== ";");
  // A semicolon at the end of a line is optional, unless it is a loop's whole body or the next line would continue this one.
  const loop = (l: string) => /\);$/.test(l) && (/\b(while|for|if|with)\b/.test(l) || l.split("(").length !== l.split(")").length);
  return lines.map((l, n) => (/[^;];$/.test(l) && !loop(l) && !/^[([`+\-/*.,?]/.test(lines[n + 1] ?? "") ? l.slice(0, -1).trimEnd() : l)).join("\n");
}
const sameJs = (a: string, b: string) => {
  const plain = plainJs(a);
  return plain !== null && plain === plainJs(b);
};

type Strip = (code: string, o?: { mode?: "strip" }) => string;

/**
 * Whether two versions of a file do the same at run time: they differ only in types, comments or layout.
 * No test can notice such a change, so it is not a bug to bring back. When unsure, says false.
 */
export function sameBehaviour(path: string, a: string, b: string): boolean {
  if (a === b) return true;
  if (/\.pyi?$/.test(path)) return plainPython(a) === plainPython(b);
  if (/\.[cm]?js$/.test(path)) return sameJs(a, b);
  if (!/\.[cm]?ts$/.test(path)) return false; // in JSX, spaces and slashes can be text on the page
  const strip = (nodeModule as unknown as { stripTypeScriptTypes?: Strip }).stripTypeScriptTypes;
  if (!strip) return sameJs(a, b);
  try {
    return sameJs(quietly(() => strip(a)), quietly(() => strip(b)));
  } catch {
    return sameJs(a, b); // syntax that needs more than removing types, such as enums
  }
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
