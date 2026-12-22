import type { Framework } from "@/lib/runner/frameworks";
import type { RunResult } from "./verdict";

/**
 * "The code under test isn't here" and "the code under test is broken" can produce the same kind of
 * error. Telling them apart needs three things: the framework's own wording, the name that is missing,
 * and whether the test itself uses that name. A null receiver is never missing code: it is a bug.
 */

type Patterns = { names: RegExp[]; load: RegExp };

const js: Patterns = {
  names: [
    /does not provide an export named ['"]([\w$]+)['"]/,
    /['"]([\w$]+)['"] is not exported/,
    /Cannot find (?:module|package) ['"]([^'"]+)['"]/,
    /Failed to (?:load url|resolve import)\s+['"]?([^\s'"]+)/i,
    /(?:^|[\s(.,])([\w$]+)\)? is not a (?:function|constructor)/,
    /(?:^|\s)([\w$]+) is not defined/,
  ],
  load: /failed to load/i,
};

const PATTERNS: Record<Framework, Patterns> = {
  pytest: {
    names: [
      /No module named ['"]([\w.]+)['"]/,
      /cannot import name ['"](\w+)['"]/,
      /name ['"](\w+)['"] is not defined/,
      /^(?![\s\S]*'NoneType' object has no attribute)[\s\S]*has no attribute ['"](\w+)['"]/,
    ],
    load: /collection failure|failed to load/i,
  },
  vitest: js,
  jest: js,
  playwright: js,
  go: { names: [/undefined: ([\w.]+)/, /\.(\w+) undefined \(type/, /unknown field (\w+) in struct literal/, /no required module provides package (\S+?);?(?:\s|$)/, /cannot find package "([^"]+)"/], load: /build failed|setup failed|failed to load/i },
  junit: { names: [/symbol:\s+\w+\s+(\w+)/, /package (\S+) does not exist/, /Unresolved reference:?\s+'?(\w+)/, /NoClassDefFoundError:\s+(\S+)/], load: /cannot find symbol|NoSuchMethodError|failed to load/i },
  rspec: { names: [/uninitialized constant ([\w:]+)/, /cannot load such file -- (\S+)/, /undefined (?:local variable or )?method [`'](\w+[?!]?)'(?! for nil)/], load: /failed to load/i },
};

/**
 * A method missing from a plain value (a list, a dict, a promise) means the code returned the wrong kind of
 * thing, which is a bug in its behaviour, not code that wasn't written yet.
 */
const PLAIN_PYTHON = /'(?:dict|list|tuple|set|frozenset|str|bytes|int|float|complex|bool|function|method|coroutine|generator|range|datetime\.\w+|Decimal)' object has no attribute/;
const PLAIN_RUBY = /for an instance of (?:Hash|Array|String|Symbol|Integer|Float|TrueClass|FalseClass|Proc|Range|Time|Set)\b/;
const PLAIN_JS = new Set([Array, Promise, String, Number, Map, Set, Date, RegExp, Function, Object, Uint8Array].flatMap((c) => Object.getOwnPropertyNames(c.prototype)).concat("json", "text", "ok", "blob", "arrayBuffer", "next", "return"));

/** The name an error says does not exist, or null when the error is an ordinary failure. */
export function missingName(framework: Framework, message: string | undefined): string | null {
  if (!message || PLAIN_PYTHON.test(message) || PLAIN_RUBY.test(message)) return null;
  if (PATTERNS[framework] === js) {
    const method = message.match(/[.\])]([\w$]+) is not a function/)?.[1];
    if (method && PLAIN_JS.has(method)) return null;
  }
  for (const re of PATTERNS[framework].names) {
    const m = message.match(re);
    if (m) return m[1];
  }
  return null;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const word = (name: string) => new RegExp(`(?<![\\w$])${escape(name)}(?![\\w$])`);
const isModule = (name: string) => /[./]/.test(name);
const lastPart = (name: string) => name.replace(/\.[cm]?[jt]sx?$/, "").split(/[./:]+/).filter(Boolean).at(-1) ?? name;

/** Code without comments; strings go too, except in import lines, where they name modules. */
function identifiersOf(code: string): string {
  return code
    .split("\n")
    .map((line) => {
      if (/^\s*(import|from|export)\b|\brequire(_relative)?\b|\bimport\(/.test(line)) return line;
      return line.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""').replace(/(^|\s)(#|\/\/).*$/, "$1");
    })
    .join("\n");
}

/** Does the test itself use this name, rather than the application code it calls? */
export function testUses(testCode: string, name: string): boolean {
  const code = identifiersOf(testCode);
  if (name === "default") return /^\s*import\s+(?:type\s+)?[\w$]+\s*(?:,|from\b)/m.test(code);
  return word(name).test(code) || (isModule(name) && word(lastPart(name)).test(code));
}

export type TestContext = { framework: Framework; testCode: string };

/** True when a result means the code this test covers does not exist at this commit, so it says nothing about the bug. */
export function absentCode(r: RunResult, ctx: TestContext): boolean {
  if (r.outcome === "passed") return false;
  const name = missingName(ctx.framework, r.message);
  if (r.outcome === "error") return name !== null || PATTERNS[ctx.framework].load.test(r.message ?? "");
  return name !== null && testUses(ctx.testCode, name);
}

/** The file has no old side in its own section of the diff. */
function isNewFile(file: string, diff: string): boolean {
  const sections = diff.split(/^diff --git /m).length > 1 ? diff.split(/^(?=diff --git )/m) : diff.split(/^(?=--- )/m);
  const section = sections.find((s) => s.split("\n").some((l) => l === `+++ b/${file}` || l === `+++ ${file}`)) ?? "";
  return /^--- \/dev\/null/m.test(section) || /^@@ -0,0 /m.test(section);
}

const DEFINES = /^[+-]\s*(?:export\s+|public\s+|private\s+|protected\s+|static\s+|async\s+)*(?:def|func|function|fun)\s+(?:\([^)]*\)\s*|self\.)?([\w?!]+)/;

/**
 * The function whose arguments the test gets wrong before the fix, when the fix changed those arguments.
 * Like a missing name, that shows the interface is new, not that the incident happened.
 */
export function changedArguments(message: string | undefined, testCode: string, diff: string, changedFiles: string[]): string | null {
  if (!message) return null;
  const keyword = message.match(/(?:([\w.]+)\(\) got an unexpected keyword argument|unknown keywords?:) ['":]?(\w+)/);
  if (keyword && addedByFix(keyword[2], diff, changedFiles)) return `${keyword[1]?.split(".").at(-1) ?? "a call"}(${keyword[2]})`;
  const named = message.match(/([\w.]+)\(\) (?:got an unexpected keyword|takes .*positional argument|missing \d+ required)/)?.[1] ?? message.match(/(?:too many|not enough) arguments in call to ([\w.]+)/)?.[1];
  if (!named && !/wrong number of arguments|unknown keyword|missing keyword/.test(message)) return null;
  const names = (sign: string) => new Set(diff.split("\n").filter((l) => l.startsWith(sign)).flatMap((l) => l.match(DEFINES)?.[1] ?? []));
  const before = names("-");
  const changed = [...names("+")].filter((n) => before.has(n));
  const fn = named ? changed.find((n) => n === named.split(".").at(-1)) : changed.find((n) => testUses(testCode, n) || n === "initialize");
  return fn ? `${fn}() with its new arguments` : null;
}

/** Did the fix introduce this name? True when the diff adds it and none of the diff's old lines had it. */
export function addedByFix(name: string, diff: string, changedFiles: string[]): boolean {
  if (isModule(name)) {
    const target = lastPart(name);
    const file = changedFiles.find((f) => lastPart(f.split("/").pop()!.replace(/\.[^.]+$/, "")) === target || f.split("/").at(-2) === target);
    if (!file) return false;
    return isNewFile(file, diff);
  }
  // `from shop import receipt` names a module, not something inside one.
  const asFile = changedFiles.find((f) => f.split("/").pop()!.replace(/\.[^.]+$/, "") === name);
  if (asFile && isNewFile(asFile, diff)) return true;
  const re = name === "default" ? /\bexport\s+default\b|\bexports\.default\b|\bas\s+default\b/ : word(name);
  let added = false;
  for (const line of diff.split("\n")) {
    // A mention in a comment or a string doesn't mean the name existed.
    if (/^(\+\+\+|---|@@|diff |index )/.test(line) || !re.test(identifiersOf(line.slice(1)))) continue;
    if (line.startsWith("+")) added = true;
    else return false;
  }
  return added;
}

const normalise = (m: string) =>
  m
    .split("\n")[0]
    .replace(/0x[0-9a-f]+/gi, "0x")
    .replace(/(\/[\w.@-]+)+/g, "<path>")
    .replace(/\b\d+(\.\d+)?\s?ms\b/g, "<ms>")
    .replace(/\s+/g, " ")
    .trim();

/** The same failure, apart from addresses, paths and timings. */
export function sameFailure(a: string | undefined, b: string | undefined): boolean {
  return Boolean(a && b) && normalise(a!) === normalise(b!);
}
