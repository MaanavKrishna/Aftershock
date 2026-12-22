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
    /Failed to (?:load|resolve import)\s+(?:url\s+)?['"]?([^\s'"]+)/i,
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
  go: { names: [/undefined: ([\w.]+)/, /no required module provides package (\S+?);?(?:\s|$)/, /cannot find package "([^"]+)"/], load: /build failed|setup failed|failed to load/i },
  junit: { names: [/symbol:\s+\w+\s+(\w+)/, /package (\S+) does not exist/, /Unresolved reference:?\s+'?(\w+)/, /NoClassDefFoundError:\s+(\S+)/], load: /cannot find symbol|NoSuchMethodError|failed to load/i },
  rspec: { names: [/uninitialized constant ([\w:]+)/, /cannot load such file -- (\S+)/, /undefined (?:local variable or )?method [`'](\w+[?!]?)'(?! for nil)/], load: /failed to load/i },
};

/** The name an error says does not exist, or null when the error is an ordinary failure. */
export function missingName(framework: Framework, message: string | undefined): string | null {
  if (!message) return null;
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

/** Did the fix introduce this name? True when the diff adds it and none of the diff's old lines had it. */
export function addedByFix(name: string, diff: string, changedFiles: string[]): boolean {
  if (isModule(name)) {
    const target = lastPart(name);
    const file = changedFiles.find((f) => lastPart(f.split("/").pop()!.replace(/\.[^.]+$/, "")) === target || f.split("/").at(-2) === target);
    if (!file) return false;
    // The file itself is new: its section of the diff has no old side.
    const section = diff.split(/^(?=--- )/m).find((s) => s.includes(file)) ?? "";
    return /^--- \/dev\/null/m.test(section) || /^@@ -0,0 /m.test(section);
  }
  const re = word(name);
  let added = false;
  for (const line of diff.split("\n")) {
    if (/^(\+\+\+|---|@@|diff |index )/.test(line) || !re.test(line)) continue;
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
