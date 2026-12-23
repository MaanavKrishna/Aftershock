import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { exportCommit, placeFile, readPlaced } from "./checkout";
import { exec, removeTree, type Exec } from "./exec";
import { frameworkDef } from "./frameworks";
import { parseCases, type TestCase } from "./junit";
import { safeTestPath } from "./paths";
import { imageForRecipe, type Recipe } from "./recipe";

export type Change = { path: string; content: string | Buffer | null; executable?: boolean };
export type SuiteRun = { ok: true; cases: TestCase[]; ms: number; log: string } | { ok: false; reason: string; ms: number; log: string; timedOut?: boolean };
export type CommandRun = Exec;

/** One installed commit, ready to run many times. Every run starts from the same untouched copy. */
export interface Workspace {
  /** `related`: only tests that import these files. `tree` runs another commit's code in this commit's installation; `changes` go on top. `ownSetup` keeps this commit's test configuration. */
  suite(opts?: { changes?: Change[]; files?: string[]; related?: string[]; tree?: string; ownSetup?: boolean }): Promise<SuiteRun>;
  command(cmd: string, changes?: Change[]): Promise<CommandRun>;
  close(): Promise<void>;
  /** Its runs need so much memory that few fit on the machine. */
  readonly heavy?: boolean;
}

/** Containers, images and folders this process made, reviewer folders included. An interrupted run removes them, so they never pile up on disk. */
export const made = { containers: new Set<string>(), images: new Set<string>(), folders: new Set<string>() };
let watching = false;
export function cleanUpWhenInterrupted() {
  if (watching) return;
  watching = true;
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
    process.once(signal, () => {
      cleanUp();
      process.exit(code);
    });
  }
}

/** Removes whatever runs that haven't ended have left. */
export function cleanUp() {
  if (made.containers.size) spawnSync("docker", ["rm", "-f", ...made.containers], { stdio: "ignore", timeout: 60_000 });
  if (made.images.size) spawnSync("docker", ["rmi", "-f", ...made.images], { stdio: "ignore", timeout: 120_000 });
  made.folders.forEach(removeTree);
  for (const s of Object.values(made)) s.clear();
}

const limits = (gb: number) => ["--memory", `${Math.round(gb * 1024)}m`, "--cpus", "2", "-e", "HOME=/tmp", "-e", "CI=1"];
const MEMORY = 4;
type Ran = { run: Exec & { outOfMemory?: boolean }; output: string | null };

/** The most one run may have, in GB. Two can go on side by side, so half of the machine's. */
const mostMemory = () => Math.floor(os.totalmem() / 2 ** 31);
const OUT = ".aftershock-out";
const CONFIG = /^([^/]+\/){0,2}(package\.json|(vitest|vite|jest|babel)\.(config|workspace)\.[cm]?[jt]s|\.babelrc|tsconfig[^/]*\.json|pytest\.ini|pyproject\.toml|setup\.cfg|tox\.ini)$/;
const GONE = ".aftershock-gone";

/**
 * Installs one commit in a container with the network on, then saves the result as a local image.
 * Each run gets its own container from that image with no network, so runs can't affect each other.
 * Used by the Drill only: pull request checks keep a separate install per run.
 */
export class DockerWorkspace implements Workspace {
  private constructor(
    private tag: string,
    private repo: string,
    private sha: string,
    private recipe: Recipe,
    private workdir: string,
    private timeoutMs: number,
    private memory: number,
    private most: number,
  ) {}

  /** Set once a run needed more than the usual memory. */
  heavy = false;

  static async open(o: { repo: string; sha: string; recipe: Recipe; workdir?: string; timeoutMs?: number; installTimeoutMs?: number; /** In GB: what a run gets, and the most it can get. */ memory?: [number, number] }): Promise<{ workspace: DockerWorkspace; log: string } | { error: string; log: string }> {
    const def = frameworkDef(o.recipe.framework);
    if (!def.suite) return { error: `${def.label} is not supported by the Drill yet (pytest, Vitest and Jest are).`, log: "" };
    const command = o.recipe.installPlain && !o.recipe.custom ? `{ ${o.recipe.install} || ${o.recipe.installPlain}; }` : o.recipe.install;
    const id = randomUUID().slice(0, 12);
    const name = `aftershock-install-${id}`;
    const tag = `aftershock-drill:${id}`;
    const base = tempDir("install");
    cleanUpWhenInterrupted();
    made.containers.add(name);
    try {
      const work = path.join(base, "w");
      await exportCommit(o.repo, o.sha, undefined, work);
      const dir = o.workdir ? `/w/${safeTestPath(o.workdir)}` : "/w";
      const created = await exec("docker", ["create", "--name", name, ...limits(MEMORY), "-w", dir, imageForRecipe(o.recipe, def.fullImage ?? def.dockerImage), "sh", "-c", `${def.setup(command)} && mkdir -p ${OUT}`], { timeoutMs: 10 * 60_000 });
      if (created.code !== 0) return { error: `Docker could not start: ${lastLine(created.out)}`, log: created.out };
      const copied = await exec("docker", ["cp", `${work}/.`, `${name}:/w`], { timeoutMs: 5 * 60_000 });
      if (copied.code !== 0) return { error: `The code could not be copied into Docker: ${lastLine(copied.out)}`, log: copied.out };
      const install = await exec("docker", ["start", "-a", name], { timeoutMs: o.installTimeoutMs ?? 10 * 60_000 });
      if (install.code !== 0) return { error: install.timedOut ? "Installing dependencies took too long" : `Installing dependencies failed (exit ${install.code}): ${lastLine(install.out)}`, log: install.out };
      made.images.add(tag);
      const saved = await exec("docker", ["commit", name, tag], { timeoutMs: 5 * 60_000 });
      if (saved.code !== 0) return { error: `The installed copy could not be saved: ${lastLine(saved.out)}`, log: saved.out };
      return { workspace: new DockerWorkspace(tag, o.repo, o.sha, o.recipe, dir, o.timeoutMs ?? 10 * 60_000, ...(o.memory ?? [MEMORY, mostMemory()] as const)), log: install.out };
    } catch (err) {
      return { error: err instanceof Error ? err.message : String(err), log: "" };
    } finally {
      await exec("docker", ["rm", "-f", name], { timeoutMs: 60_000 });
      made.containers.delete(name);
      removeTree(base);
      made.folders.delete(base);
    }
  }

  async suite({ changes = [], files = [], related = [], tree, ownSetup }: Parameters<Workspace["suite"]>[0] = {}): Promise<SuiteRun> {
    const junit = `${this.workdir}/${OUT}/suite.xml`;
    const here = (l: string[]) => l.map((f) => path.posix.relative(this.workdir, `/w/${safeTestPath(f)}`));
    const command = frameworkDef(this.recipe.framework).suite!(junit, { files: here(files), related: here(related), args: this.recipe.testArgs });
    const { run, output } = await this.inContainer(this.recipe.esm ? `export NODE_OPTIONS=--experimental-vm-modules && ${command}` : command, changes, junit, tree, ownSetup);
    if (run.timedOut) return { ok: false, reason: `The tests took longer than ${Math.round(this.timeoutMs / 60_000)} minutes`, ms: run.ms, log: run.out, timedOut: true };
    const cases = parseCases(output ?? "");
    if (!cases.length && run.outOfMemory) return { ok: false, reason: `The tests ran out of memory (${this.memory} GB)`, ms: run.ms, log: run.out };
    if (!cases.length) return { ok: false, reason: `The tests did not run: ${lastLine(run.out)}`, ms: run.ms, log: run.out };
    return { ok: true, cases, ms: run.ms, log: run.out };
  }

  async command(cmd: string, changes: Change[] = []): Promise<CommandRun> {
    return (await this.inContainer(cmd, changes)).run;
  }

  /** A run that is killed for its memory is repeated with more, when the machine has it, and so are the ones after it. */
  private async inContainer(...a: [cmd: string, changes: Change[], collect?: string, tree?: string, ownSetup?: boolean]): Promise<Ran> {
    const memory = this.memory;
    const first = await this.once(memory, ...a);
    if (!first.run.outOfMemory) return first;
    this.heavy = true;
    this.memory = Math.max(this.memory, this.most);
    return this.memory > memory ? this.once(this.memory, ...a) : first;
  }

  private async once(memory: number, cmd: string, changes: Change[], collect?: string, tree?: string, ownSetup = false): Promise<Ran> {
    const name = `aftershock-drill-${randomUUID().slice(0, 12)}`;
    const base = tempDir("case");
    made.containers.add(name);
    const failed = (r: Exec) => ({ run: { ...r, code: r.code || -1 }, output: null });
    try {
      const code = path.join(base, "w");
      fs.mkdirSync(code);
      // Removals go in a list, because swapping in another commit can remove thousands of files.
      const gone = changes.filter((c) => c.content === null).map((c) => safeTestPath(c.path));
      if (tree) {
        await exportCommit(this.repo, tree, undefined, code);
        const placed = new Set(changes.map((c) => c.path));
        const keep = ownSetup ? await this.setupFiles() : new Set<string>();
        for (const f of keep) if (readPlaced(code, f)) fs.rmSync(path.join(code, f));
        gone.push(...(await this.onlyHere(tree)).filter((f) => !placed.has(f) && !keep.has(f)));
      }
      const created = await exec("docker", ["create", "--name", name, "--network", "none", ...limits(memory), "-w", this.workdir, this.tag, "sh", "-c", `${gone.length ? `xargs -0 rm -f < /w/${GONE} && rm -f /w/${GONE}; ` : ""}${cmd}`], { timeoutMs: 60_000 });
      if (created.code !== 0) return failed(created);
      const files = changes.filter((c): c is Change & { content: string | Buffer } => c.content !== null);
      if (gone.length) fs.writeFileSync(path.join(code, GONE), gone.map((f) => `/w/${f}\0`).join(""));
      for (const f of files) placeFile(code, safeTestPath(f.path), f.content, f.executable);
      if (tree || files.length || gone.length) {
        const copied = await exec("docker", ["cp", `${code}/.`, `${name}:/w`], { timeoutMs: 60_000 });
        if (copied.code !== 0) return failed(copied);
      }
      const run = await exec("docker", ["start", "-a", name], { timeoutMs: this.timeoutMs, tail: 60_000, onTimeout: () => void exec("docker", ["kill", name], { timeoutMs: 30_000 }) });
      const killed = run.code !== 0 && (await exec("docker", ["inspect", "--format", "{{.State.OOMKilled}}", name], { timeoutMs: 30_000 })).out.trim() === "true";
      let output: string | null = null;
      if (collect) {
        if ((await exec("docker", ["cp", `${name}:${collect}`, path.join(base, "out")], { timeoutMs: 60_000 })).code === 0) output = readPlaced(base, "out")?.toString("utf8") ?? null;
      }
      return { run: { ...run, outOfMemory: killed }, output };
    } finally {
      await exec("docker", ["rm", "-f", name], { timeoutMs: 60_000 });
      made.containers.delete(name);
      removeTree(base);
      made.folders.delete(base);
    }
  }

  private setup?: Promise<Set<string>>;
  /** Test configuration of the installed commit, and the files it names (such as a setup script). */
  private setupFiles(): Promise<Set<string>> {
    const git = async (...a: string[]) => (await exec("git", ["-C", this.repo, "-c", "core.quotePath=false", ...a], { timeoutMs: 60_000, tail: 16_000_000, stdoutOnly: true })).out;
    return (this.setup ??= (async () => {
      const files = (await git("ls-tree", "-r", "--name-only", this.sha)).split("\n").filter(Boolean);
      const configs = files.filter((f) => CONFIG.test(f) && !f.includes("node_modules/"));
      const text = (await Promise.all(configs.slice(0, 40).map((f) => git("show", `${this.sha}:${f}`)))).join("\n");
      return new Set([...configs, ...files.filter((f) => f.includes("/") && /\.([cm]?[jt]sx?|json)$/.test(f) && text.includes(f))]);
    })());
  }

  /** Files of the installed commit that `tree` doesn't have. */
  private async onlyHere(tree: string): Promise<string[]> {
    const r = await exec("git", ["-C", this.repo, "diff", "--no-renames", "--diff-filter=D", "--name-only", "-z", this.sha, tree, "--"], { timeoutMs: 60_000, tail: 16_000_000, stdoutOnly: true });
    if (r.code !== 0) throw new Error(`Commit ${tree.slice(0, 7)} could not be compared with ${this.sha.slice(0, 7)}`);
    return r.out.split("\0").filter(Boolean);
  }

  async close(): Promise<void> {
    await exec("docker", ["rmi", "-f", this.tag], { timeoutMs: 120_000 });
    made.images.delete(this.tag);
  }
}

/** The last line that says something: npm ends every error with where its log is. */
const lastLine = (s: string) => s.split("\n").map((l) => l.trim()).filter((l) => l && !/A complete log of this run|_logs\/|^Node\.js v\d/.test(l)).at(-1)?.slice(0, 300) ?? "";
function tempDir(kind: string): string {
  const root = process.env.AFTERSHOCK_WORK_DIR ?? path.join(os.homedir(), ".cache", "aftershock", "runs");
  fs.mkdirSync(root, { recursive: true });
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(root, `${kind}-`)));
  made.folders.add(dir);
  return dir;
}
