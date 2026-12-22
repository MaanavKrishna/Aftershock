import { describe, expect, test } from "vitest";
import { sameBehaviour } from "@/lib/history/sameBehaviour";

describe("changes no test could notice", () => {
  test.each([
    ["a.ts", "export const p = (k: string): string => get(k);\n", "export const p = (k: string): string | undefined => get(k);\n"],
    ["a.ts", "type O = { origin: string };\nexport const x = 1;\n", "type O = { origin?: string };\n// note\nexport const x = 1\n"],
    ["a.ts", "import type { A } from './a';\nconst x = y as A;\n", "const x = y;\n"],
    ["a.js", "f(a); /* x */\nconst s = `a\n  b`;\n", "f(a)\nconst s = `a\n  b`;\n"],
    ["a.js", "const r = /[/'\"]/.test(x) // y\nf()", "const r = /[/'\"]/.test(x) // z\nf()"],
    ["a.js", "const a = 1; // one\n", "/* uno */\nconst a = 1;\n"],
    ["a.py", 'def f():\n    """Old."""\n    return 1  # x\n', 'def f():\n    """New\n    text."""\n\n    return 1\n'],
  ])("%s: %#", (path, a, b) => expect(sameBehaviour(path, a, b)).toBe(true));
});
describe("changes a test could notice", () => {
  test.each([
    ["a.ts", "export const p = (k: string) => get(k);\n", "export const p = (k: string) => get(k) ?? '';\n"],
    ["a.ts", "const u = 'http://a';\n", "const u = 'http://b';\n"],
    ["a.ts", "const r = x.replace(/\\/\\/a/g, '');\n", "const r = x.replace(/\\/\\/b/g, '');\n"],
    ["a.ts", "enum A { x = 1 }\n", "enum A { x = 2 }\n"],
    ["a.js", "const s = `a // ${b}`;\n", "const s = `a // ${c}`;\n"],
    ["a.py", "def f():\n    return 1\n", "def f():\n        return 1\n"],
    ["a.py", 'x = """a"""\n', 'x = """b"""\n'],
    ["a.py", 'log(\n    "a"\n)\n', 'log(\n    "b"\n)\n'],
    ["a.py", 'u = "a#b"\n', 'u = "a#c"\n'],
    ["a.py", 'Q = (\n    "SELECT 1 "\n    "WHERE a"\n)\n', 'Q = (\n    "SELECT 1 "\n    "WHERE b"\n)\n'],
    ["a.py", 'q = "a" \\\n    "b"\n', 'q = "a" \\\n    "c"\n'],
    ["a.js", "function f() {\n return\n  g()\n}", "function f() {\n return g()\n}"],
    ["a.js", "const u = f`x` + '//one';", "const u = f`x` + '//two';"],
    ["a.js", "const s = `a\n  b`;\n", "const s = `a\n b`;\n"],
    ["a.js", "const s = `a\n  // b\n`;\n", "const s = `a\n  // c\n`;\n"],
    ["a.js", "const s = 'a  b';\n", "const s = 'a b';\n"],
    ["a.js", "while (next());\nf()", "while (next())\nf()"],
    ["a.js", "const a = b;\n(c)()", "const a = b\n(c)()"],
    ["a.js", "const a = <p>See http://old.example/x</p>;\n", "const a = <p>See http://new.example/x</p>;\n"],
    ["a.js", "const u = `${a ? `x` : ''}//one`;", "const u = `${a ? `x` : ''}//two`;"],
    ["a.jsx", "const a = <p>See http://old.example/x</p>;\n", "const a = <p>See http://new.example/x</p>;\n"],
    ["a.json", "{}", "{ }"],
  ])("%s: %#", (path, a, b) => expect(sameBehaviour(path, a, b)).toBe(false));
});
