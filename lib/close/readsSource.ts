import path from "node:path";

const READS = /(?<![\w.])open\s*\(|\b(?:read_text|read_bytes|readFile|readFileSync|createReadStream)\s*\(|\bast\.parse\s*\(/;

/**
 * Whether a test looks at source code as text. It would fail on any rewrite and proves nothing about behaviour.
 * Only the obvious ways, so the model hears why; running the test against a decoy (lib/drill/controls.ts) finds the rest.
 */
export function readsSource(code: string, sources: string[]): boolean {
  if (/\bgetsource(?:lines|file)?\b|\b__code__\b|\blinecache\b|\?raw\b|Function\.prototype\.toString/.test(code)) return true;
  // What a file imports is not something it reads.
  const imports = /^\s*(?:import|export)\b.*|^\s*from\s+\S+\s+import\b.*|\b(?:import|require)\s*\(\s*["'`][^"'`]*["'`]\s*\)|\bfrom\s+["'][^"']*["']/gm;
  const body = code.replace(imports, "");
  if (READS.test(body) && (/\w\.__file__\b/.test(body) || sources.some((s) => body.includes(path.posix.basename(s))))) return true;
  const imported = [...code.matchAll(/^\s*import\s+(?:type\s+)?([^"'`]+?)\s+from\b/gm), ...code.matchAll(/\b(?:const|let|var)\s+([^=]+?)\s*=\s*(?:await\s+)?(?:import|require)\s*\(/g)].flatMap((m) => m[1].match(/[\w$]+/g) ?? []).filter((n) => n !== "as");
  // A function's own text: `total.toString()`, not `total(1).toString()`.
  return imported.some((n) => new RegExp(`(?<![\\w$.])${n.replaceAll("$", "\\$")}(?:\\.[\\w$]+)*\\.toString\\(\\)`).test(body));
}
