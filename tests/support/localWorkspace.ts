import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect } from "vitest";
import { RepoReader } from "@/lib/drill/repo";
import { drill, type DrillOptions, type OpenWorkspace } from "@/lib/drill/run";
import type { Change, Workspace } from "@/lib/runner/batch";
import { exportCommit, placeFile } from "@/lib/runner/checkout";
import { frameworkDef, type Framework } from "@/lib/runner/frameworks";
import { parseCases } from "@/lib/runner/junit";

export const pytestAvailable = () => spawnSync("python3", ["-m", "pytest", "--version"], { stdio: "ignore" }).status === 0;

/**
 * Runs a fixture's real tests in a temporary folder, with the same commands Docker gets but none of its
 * isolation or time limits. For fixtures written in this repository only.
 */
export function localOpen(dir: string, framework: Framework, workdir = ""): OpenWorkspace {
  return async (sha) => {
    const inCopy = async <T>(changes: Change[], tree: string, use: (root: string, cwd: string) => T): Promise<T> => {
      const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-local-")));
      const root = path.join(base, "w");
      try {
        await exportCommit(dir, tree, undefined, root);
        for (const c of changes) {
          if (c.content === null) fs.rmSync(path.join(root, c.path), { force: true });
          else placeFile(root, c.path, c.content, c.executable);
        }
        const cwd = path.join(root, workdir);
        fs.mkdirSync(path.join(cwd, ".aftershock-out"), { recursive: true });
        if (framework !== "pytest") fs.symlinkSync(fs.realpathSync(path.resolve("node_modules")), path.join(root, "node_modules"));
        return use(root, cwd);
      } finally {
        fs.rmSync(base, { recursive: true, force: true });
      }
    };
    const env = { ...process.env, CI: "1", PYTHONDONTWRITEBYTECODE: "1" } as NodeJS.ProcessEnv;
    // Set by the Vitest running this, and would confuse the one it starts.
    for (const k of Object.keys(env)) if (/^(VITEST|TEST$|NODE_ENV$)/.test(k)) delete env[k];
    const sh = (cmd: string, cwd: string) => {
      const r = spawnSync("sh", ["-c", cmd.replace(". .venv/bin/activate && ", "").replace(/\bpython -m\b/g, "python3 -m")], { cwd, encoding: "utf8", env });
      return { code: r.status, out: r.stdout + r.stderr, timedOut: false, ms: 1 };
    };
    const workspace: Workspace = {
      suite: ({ changes = [], files = [], related = [], tree = sha } = {}) =>
        inCopy(changes, tree, (root, cwd) => {
          const here = (l: string[]) => l.map((f) => path.relative(cwd, path.join(root, f)));
          const report = path.join(cwd, ".aftershock-out", "suite.xml");
          const r = sh(frameworkDef(framework).suite!(report, { files: here(files), related: here(related) }), cwd);
          const cases = parseCases(fs.existsSync(report) ? fs.readFileSync(report, "utf8").replaceAll(`${root}/`, "/w/") : "");
          return cases.length ? { ok: true, cases, ms: 1, log: r.out } : { ok: false, reason: `The tests did not run: ${r.out.trim().split("\n").at(-1)}`, ms: 1, log: r.out };
        }),
      command: (cmd, changes = []) => inCopy(changes, sha, (_root, cwd) => sh(cmd, cwd)),
      close: async () => undefined,
    };
    return { workspace };
  };
}

type Repo = { dir: string; head: string };
type Options = Partial<DrillOptions> & { framework?: Framework };
export const runLocally = (h: Repo, { framework = "pytest", ...o }: Options = {}) =>
  drill({ dir: h.dir, name: "shop", repo: new RepoReader(h.dir), head: h.head, recipe: { framework, install: "true", language: "" }, limit: 20, parallel: 1, say: () => undefined, open: localOpen(h.dir, framework, o.workdir), ...o });

/** The result for a repository with exactly one past fix. */
export async function only(h: Repo, o: Options = {}) {
  const r = await runLocally(h, o);
  expect(r.invalid).toBeUndefined();
  expect(r.results).toHaveLength(1);
  return r.results[0];
}
