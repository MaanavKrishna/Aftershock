import type { Change, Workspace } from "@/lib/runner/batch";
import { BIN } from "@/lib/runner/frameworks";

/** The repository's own type checker, when it has one that runs clean enough to compare. */
export type TypeChecker = { name: string; command: string };

export async function findTypeChecker(read: (path: string) => Promise<string | null>): Promise<TypeChecker | null> {
  if ((await read("tsconfig.json")) !== null && /"typescript"/.test((await read("package.json")) ?? "")) return { name: "TypeScript", command: `${BIN} && tsc ${onlyReferences(await read("tsconfig.json"))} --pretty false` };
  if ((await read("mypy.ini")) !== null || /^\s*\[tool\.mypy\]/m.test((await read("pyproject.toml")) ?? "") || /^\[mypy\]/m.test((await read("setup.cfg")) ?? "")) return { name: "mypy", command: ". .venv/bin/activate && python -m mypy --no-error-summary --hide-error-context --no-pretty" };
  return null;
}

/** A config that lists no files and only points at others checks nothing unless it is built. Output lands in a throwaway copy. */
const onlyReferences = (config: string | null) => (/"references"\s*:/.test(config ?? "") && /"files"\s*:\s*\[\s*\]/.test(config ?? "") ? "-b" : "--noEmit");

/** Whether the checker reports a plain mistake in any of these files. If not, its silence means nothing. */
export async function noticesMistakes(ws: Workspace, checker: TypeChecker, before: string[], files: { path: string; content: string }[]): Promise<boolean> {
  if (!files.length) return false;
  const mistake = (path: string) => (path.endsWith(".py") ? '\naftershock_control: int = "x"\n' : '\nexport const aftershockControl: number = "x";\n');
  const after = await checkTypes(ws, checker, files.map((f) => ({ path: f.path, content: f.content + mistake(f.path) })));
  return after !== null && newErrors(before, after).length > 0;
}

/** Error lines without line numbers, so code that merely moved is not a new error. */
export function typeErrors(output: string): string[] {
  return output.split("\n").flatMap((l) => {
    const ts = l.match(/^(\S.*?)\(\d+,\d+\): error (TS\d+: .*)$/);
    if (ts) return [`${ts[1]}: ${ts[2]}`];
    const py = l.match(/^(\S+?\.pyi?):\d+(?::\d+)?: error: (.*)$/);
    return py ? [`${py[1]}: ${py[2]}`] : [];
  });
}

export function newErrors(before: string[], after: string[]): string[] {
  const left = new Map<string, number>();
  for (const e of before) left.set(e, (left.get(e) ?? 0) + 1);
  return after.filter((e) => {
    const n = left.get(e) ?? 0;
    if (n) left.set(e, n - 1);
    return !n;
  });
}

export async function checkTypes(ws: Workspace, checker: TypeChecker, changes: Change[] = []): Promise<string[] | null> {
  const r = await ws.command(checker.command, changes);
  const errors = typeErrors(r.out);
  // A non-zero exit with nothing we can read means the checker itself did not work.
  return r.timedOut || (r.code !== 0 && !errors.length) ? null : errors;
}
