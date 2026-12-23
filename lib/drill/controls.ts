import type { Change } from "@/lib/runner/batch";
import type { RepoReader } from "./repo";

/** Edits that change no behaviour. A test whose result they change is looking at the code's text, not at what it does. */

const mark = (path: string) => (path.endsWith(".py") ? "# " : /\.[cm]?[jt]sx?$/.test(path) ? "// " : null);

/** Lines moved down by one, without going before a line that must come first. Files without a known comment stay as they are: in data, even an empty line can matter. */
function moved(path: string, code: string): string {
  const m = mark(path);
  if (!m) return code;
  if (code.startsWith("\ufeff")) return `\ufeff${moved(path, code.slice(1))}`;
  const lines = code.split("\n");
  const first = lines.findIndex((l) => !/^#!|^#.*coding[:=]/.test(l));
  return [...lines.slice(0, Math.max(0, first)), `${m}aftershock`, ...lines.slice(Math.max(0, first)), `${m}aftershock`, ""].join("\n");
}

/** Today's version of these files with a comment at both ends. */
export async function harmlessEdit(repo: RepoReader, head: string, paths: string[]): Promise<Change[]> {
  const edited = await Promise.all(paths.map(async (path) => {
    const today = await repo.file(head, path);
    return today === null ? [] : [{ path, content: moved(path, today) }];
  }));
  return edited.flat();
}

/** The code without the fix, with every line of today's version in a comment. Only a test that reads the text is fooled. */
export async function decoy(repo: RepoReader, head: string, undone: Change[]): Promise<Change[]> {
  return Promise.all(undone.map(async (c) => {
    const [m, today] = [mark(c.path), await repo.file(head, c.path)];
    if (!m || c.content === null || today === null) return c;
    return { ...c, content: `${c.content.toString()}\n${today.split("\n").map((l) => m + l).join("\n")}\n` };
  }));
}
