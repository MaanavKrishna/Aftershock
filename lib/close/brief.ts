import path from "node:path";
import { createTwoFilesPatch } from "diff";
import type { RepoReader } from "@/lib/drill/repo";
import type { Change } from "@/lib/runner/batch";
import { frameworkDef, type Framework } from "@/lib/runner/frameworks";

/** Everything a model needs to write a test for one past fix, read from today's code. */
export type Brief = {
  framework: Framework;
  fix: { sha: string; title: string; message: string };
  /** From today's code with the fix undone to today's code. */
  diff: string;
  /** Today's source files, or the parts around the change when they are long. */
  sources: { path: string; content: string }[];
  /** Existing tests nearest the change, for style, and the setup file they use. */
  examples: { path: string; content: string }[];
  /** Where the new test goes. Chosen here, so a model can't write anywhere else. */
  path: string;
  /** The setup built the code once, so a test that loads the built copy sees no difference. */
  built?: boolean;
};

const SOURCE_LIMIT = 24_000;
const EXAMPLE_LIMIT = 12_000;

/**
 * `ran`: the test files the project's own test run includes, once known. A new test beside any other would never run.
 * `taken`: whether a file is already there, in the working copy or from an earlier gap.
 */
type Place = { within?: string; ran?: Set<string>; taken?: (path: string) => boolean };

export async function readBrief(repo: RepoReader, head: string, framework: Framework, fix: { sha: string; title: string }, undone: Change[], { within = "", ran, taken = () => false }: Place = {}): Promise<Brief> {
  const files = await repo.files(head);
  // Python test files in folders that aren't packages must not share a name, wherever they are.
  const names = new Set([...files].map((f) => path.posix.basename(f)));
  const inside = [...files].filter((f) => !within || f.startsWith(`${within}/`));
  const diffs: string[] = [];
  const sources: Brief["sources"] = [];
  for (const c of undone) {
    const now = (await repo.file(head, c.path)) ?? "";
    diffs.push(createTwoFilesPatch(`a/${c.path}`, `b/${c.path}`, c.content?.toString() ?? "", now, undefined, undefined, { context: 8 }));
    if (now) sources.push({ path: c.path, content: around(now, diffs.at(-1)!) });
  }
  const tests = await nearestTests(repo, head, framework, undone.map((c) => c.path), ran?.size ? inside.filter((f) => ran.has(f)) : inside);
  const def = frameworkDef(framework);
  const setup = inside.filter((f) => def.isSetupFile(f) && tests[0] && `${path.posix.dirname(tests[0])}/`.startsWith(path.posix.dirname(f) === "." ? "" : `${path.posix.dirname(f)}/`)).sort((a, b) => b.length - a.length).slice(0, 1);
  const examples = await Promise.all([...tests, ...setup].map(async (p) => ({ path: p, content: shorten((await repo.file(head, p)) ?? "", EXAMPLE_LIMIT) })));
  return { framework, fix: { ...fix, message: await repo.message(fix.sha) }, diff: diffs.join("\n").slice(0, 40_000), sources, examples, path: newTestPath(framework, fix, tests[0] ?? null, (p) => files.has(p) || taken(p) || (framework === "pytest" && names.has(path.posix.basename(p))), within) };
}

/** The test files most likely to show how this code is tested: named like it, or mentioning it. */
async function nearestTests(repo: RepoReader, head: string, framework: Framework, sources: string[], inside: string[]): Promise<string[]> {
  const isTest = frameworkDef(framework).isTestFile;
  const words = (f: string) => path.posix.basename(f).replace(/\.[^.]+$/, "").toLowerCase().split(/[_\-.]/).filter((w) => w.length > 2 && !/^(tests?|spec|index|init)$/.test(w));
  const stems = sources.map((s) => (/^(index|__init__)\./.test(path.posix.basename(s)) ? path.posix.basename(path.posix.dirname(s)) : path.posix.basename(s).replace(/\.[^.]+$/, "")));
  const mention = new Set(await repo.holding(head, stems.filter((s) => s.length > 2)));
  const wanted = new Set([...sources.flatMap(words), ...stems.map((s) => s.toLowerCase())]);
  const near = (f: string) => Math.max(...sources.map((s) => sharedFolders(s, f)));
  return inside
    .filter((f) => isTest(f) && !/-d\.[cm]?tsx?$/.test(f) && !/(^|\/)(e2e|cypress|integration|browser)\//.test(f))
    .map((f) => ({ f, score: 3 * words(f).filter((w) => wanted.has(w)).length + (mention.has(f) ? 2 : 0) + Math.min(2, near(f)) / 2 }))
    .sort((a, b) => b.score - a.score || a.f.length - b.f.length || a.f.localeCompare(b.f))
    .slice(0, 2)
    .map((x) => x.f);
}

function sharedFolders(a: string, b: string): number {
  const [x, y] = [a.split("/").slice(0, -1), b.split("/").slice(0, -1)];
  let n = 0;
  while (n < x.length && x[n] === y[n]) n++;
  return n;
}

/** Beside the nearest test and named the way it is, so the project's own settings pick it up. */
export function newTestPath(framework: Framework, fix: { sha: string; title: string }, example: string | null, taken: (path: string) => boolean, within = ""): string {
  const id = fix.sha.slice(0, 7);
  const slug = fix.title.toLowerCase().replace(/^\w+(\([^)]*\))?!?:\s*/, "").replace(/[^a-z0-9]+/g, " ").trim().split(" ").slice(0, 6).join("-") || `past-bug-${id}`;
  const folder = example ? path.posix.dirname(example) : [within, "tests"].filter(Boolean).join("/");
  const at = (name: string) => (folder === "." ? name : `${folder}/${name}`);
  // Some projects give each test a folder and call every file test.ts, which their settings then look for.
  const plain = example && /^(tests?|spec)\.[cm]?[jt]sx?$/.test(path.posix.basename(example)) ? path.posix.basename(example) : null;
  const ending = example?.match(/([._-](?:test|spec))?\.[cm]?[jt]sx?$/)?.[0] ?? ".test.ts";
  const named = (s: string) => at(plain ? `${s}/${plain}` : framework === "pytest" ? (/_tests?\.py$/.test(example ?? "") ? `${s.replaceAll("-", "_")}${example!.match(/_tests?\.py$/)![0]}` : `test_${s.replaceAll("-", "_")}.py`) : `${s}${ending}`);
  return taken(named(slug)) ? named(`${slug}-${id}`) : named(slug);
}

/** Cut at the end of a line, or anywhere when one line is longer than the limit. */
const shorten = (code: string, limit: number) => (code.length <= limit ? code : `${code.slice(0, Math.max(code.lastIndexOf("\n", limit), code.lastIndexOf("\n", limit) < limit / 2 ? limit : 0))}\n… (${code.split("\n").length} lines in all)`);

/** A long file is cut to the parts near the change, and its first lines, where the imports are. */
function around(code: string, patch: string): string {
  if (code.length <= SOURCE_LIMIT) return code;
  const lines = code.split("\n");
  const keep = new Set<number>();
  for (let i = 0; i < 40; i++) keep.add(i);
  const starts = [...patch.matchAll(/^@@ -\S+ \+(\d+)(?:,(\d+))?/gm)].map((m) => [Number(m[1]), Number(m[1]) + Number(m[2] ?? 1)]);
  const reach = Math.max(20, Math.floor(260 / Math.max(1, starts.length)));
  for (const [from, to] of starts) for (let i = Math.max(0, from - reach); i < Math.min(lines.length, to + reach); i++) keep.add(i);
  const out: string[] = [];
  let gap = false;
  lines.forEach((l, i) => {
    if (keep.has(i)) out.push(l);
    else if (!gap) out.push("…");
    gap = !keep.has(i);
  });
  return shorten(out.join("\n"), SOURCE_LIMIT * 2);
}
