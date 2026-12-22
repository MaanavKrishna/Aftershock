import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportCommit } from "./checkout";
import { exec, removeTree, type Exec } from "./exec";
import { frameworkDef } from "./frameworks";
import { parseCases, type TestCase } from "./junit";
import { safeTestPath } from "./paths";
import { imageForRecipe, type Recipe } from "./recipe";

export type Change = { path: string; content: string | null };
export type SuiteRun = { ok: true; cases: TestCase[]; ms: number; log: string } | { ok: false; reason: string; ms: number; log: string };
export type CommandRun = Exec;

/** One installed commit, ready to run many times. Every run starts from the same untouched copy. */
export interface Workspace {
  suite(opts?: { changes?: Change[]; files?: string[] }): Promise<SuiteRun>;
  command(cmd: string, changes?: Change[]): Promise<CommandRun>;
  close(): Promise<void>;
}

const LIMITS = ["--memory", "4g", "--cpus", "2", "-e", "HOME=/tmp", "-e", "CI=1"];
const OUT = ".aftershock-out";

/**
 * Installs one commit in a container with the network on, then saves the result as a local image.
 * Each run gets its own container from that image with no network, so runs can't affect each other.
 * Used by the Drill only: pull request checks keep a separate install per run.
 */
export class DockerWorkspace implements Workspace {
  private constructor(
    private tag: string,
    private recipe: Recipe,
    private workdir: string,
    private timeoutMs: number,
  ) {}

  static async open(o: { repo: string; sha: string; recipe: Recipe; workdir?: string; timeoutMs?: number; installTimeoutMs?: number }): Promise<{ workspace: DockerWorkspace; log: string } | { error: string; log: string }> {
    const def = frameworkDef(o.recipe.framework);
    if (!def.suite) return { error: `${def.label} is not supported by the Drill yet (pytest, Vitest and Jest are).`, log: "" };
    const id = randomUUID().slice(0, 12);
    const name = `aftershock-install-${id}`;
    const tag = `aftershock-drill:${id}`;
    const base = tempDir("install");
    try {
      const work = path.join(base, "w");
      await exportCommit(o.repo, o.sha, undefined, work);
      const dir = o.workdir ? `/w/${safeTestPath(o.workdir)}` : "/w";
      const made = await exec("docker", ["create", "--name", name, ...LIMITS, "-w", dir, imageForRecipe(o.recipe, def.dockerImage), "sh", "-c", `${def.setup(o.recipe.install)} && mkdir -p ${OUT}`], { timeoutMs: 10 * 60_000 });
      if (made.code !== 0) return { error: `Docker could not start: ${lastLine(made.out)}`, log: made.out };
      const copied = await exec("docker", ["cp", `${work}/.`, `${name}:/w`], { timeoutMs: 5 * 60_000 });
      if (copied.code !== 0) return { error: `The code could not be copied into Docker: ${lastLine(copied.out)}`, log: copied.out };
      const install = await exec("docker", ["start", "-a", name], { timeoutMs: o.installTimeoutMs ?? 10 * 60_000 });
      if (install.code !== 0) return { error: install.timedOut ? "Installing dependencies took too long" : `Installing dependencies failed (exit ${install.code})`, log: install.out };
      const saved = await exec("docker", ["commit", name, tag], { timeoutMs: 5 * 60_000 });
      if (saved.code !== 0) return { error: `The installed copy could not be saved: ${lastLine(saved.out)}`, log: saved.out };
      return { workspace: new DockerWorkspace(tag, o.recipe, dir, o.timeoutMs ?? 10 * 60_000), log: install.out };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err), log: "" };
    } finally {
      await exec("docker", ["rm", "-f", name], { timeoutMs: 60_000 });
      removeTree(base);
    }
  }

  async suite({ changes = [], files = [] }: { changes?: Change[]; files?: string[] } = {}): Promise<SuiteRun> {
    const junit = `${this.workdir}/${OUT}/suite.xml`;
    const rel = files.map((f) => path.posix.relative(this.workdir, `/w/${safeTestPath(f)}`));
    const { run, output } = await this.inContainer(frameworkDef(this.recipe.framework).suite!(junit, { files: rel, args: this.recipe.testArgs }), changes, junit);
    if (run.timedOut) return { ok: false, reason: `The tests took longer than ${Math.round(this.timeoutMs / 60_000)} minutes`, ms: run.ms, log: run.out };
    const cases = parseCases(output ?? "");
    if (!cases.length) return { ok: false, reason: `The tests did not run: ${lastLine(run.out)}`, ms: run.ms, log: run.out };
    return { ok: true, cases, ms: run.ms, log: run.out };
  }

  async command(cmd: string, changes: Change[] = []): Promise<CommandRun> {
    return (await this.inContainer(cmd, changes)).run;
  }

  private async inContainer(cmd: string, changes: Change[], collect?: string): Promise<{ run: Exec; output: string | null }> {
    const name = `aftershock-drill-${randomUUID().slice(0, 12)}`;
    const base = tempDir("case");
    const failed = (r: Exec) => ({ run: { ...r, code: r.code || -1 }, output: null });
    try {
      const gone = changes.filter((c) => c.content === null).map((c) => `'/w/${safeTestPath(c.path).replace(/'/g, `'\\''`)}'`);
      const made = await exec("docker", ["create", "--name", name, "--network", "none", ...LIMITS, "-w", this.workdir, this.tag, "sh", "-c", `${gone.length ? `rm -f ${gone.join(" ")}; ` : ""}${cmd}`], { timeoutMs: 60_000 });
      if (made.code !== 0) return failed(made);
      const files = changes.filter((c): c is { path: string; content: string } => c.content !== null);
      if (files.length) {
        for (const f of files) {
          const at = path.join(base, "w", safeTestPath(f.path));
          fs.mkdirSync(path.dirname(at), { recursive: true });
          fs.writeFileSync(at, f.content);
        }
        const copied = await exec("docker", ["cp", `${path.join(base, "w")}/.`, `${name}:/w`], { timeoutMs: 60_000 });
        if (copied.code !== 0) return failed(copied);
      }
      const run = await exec("docker", ["start", "-a", name], { timeoutMs: this.timeoutMs, tail: 60_000, onTimeout: () => void exec("docker", ["kill", name], { timeoutMs: 30_000 }) });
      let output: string | null = null;
      if (collect) {
        const at = path.join(base, "out");
        if ((await exec("docker", ["cp", `${name}:${collect}`, at], { timeoutMs: 60_000 })).code === 0) output = fs.readFileSync(at, "utf8");
      }
      return { run, output };
    } finally {
      await exec("docker", ["rm", "-f", name], { timeoutMs: 60_000 });
      removeTree(base);
    }
  }

  async close(): Promise<void> {
    await exec("docker", ["rmi", "-f", this.tag], { timeoutMs: 120_000 });
  }
}

const lastLine = (s: string) => s.trim().split("\n").at(-1)?.slice(0, 300) ?? "";
function tempDir(kind: string): string {
  const root = process.env.AFTERSHOCK_WORK_DIR ?? path.join(os.homedir(), ".cache", "aftershock", "runs");
  fs.mkdirSync(root, { recursive: true });
  return fs.realpathSync(fs.mkdtempSync(path.join(root, `${kind}-`)));
}
