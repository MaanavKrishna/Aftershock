import { describe, expect, test } from "vitest";
import { sameBehaviour } from "@/lib/history/sameBehaviour";

describe("changes no test could notice", () => {
  test.each([
    ["a.ts", "export const p = (k: string): string => get(k);\n", "export const p = (k: string): string | undefined => get(k);\n"],
    ["a.ts", "type O = { origin: string };\nexport const x = 1;\n", "type O = { origin?: string };\n// note\nexport const x = 1\n"],
    ["a.ts", "import type { A } from './a';\nconst x = y as A;\n", "const x = y;\n"],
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
    ["a.json", "{}", "{ }"],
  ])("%s: %#", (path, a, b) => expect(sameBehaviour(path, a, b)).toBe(false));
});
