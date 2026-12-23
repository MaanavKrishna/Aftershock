import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

/** `out` mixes both streams on failure; `stdout` never holds warnings when `stdoutOnly` is set. */
export type Exec = { code: number | null; out: string; stdout?: string; timedOut: boolean; ms: number };

const TAIL = 16_000;

/** Git sets these for hooks and aliases. Left in place, they point every git command at that repository, whatever folder it is given. */
const GIT_POINTERS = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_NAMESPACE", "GIT_PREFIX", "GIT_EXTERNAL_DIFF", "GIT_DIFF_OPTS"];
export function cleanEnv(extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const k of GIT_POINTERS) delete env[k];
  return { ...env, ...extra };
}

/**
 * Runs a program, keeping the end of its output. Never throws: a failure is a non-zero code.
 * `stdoutOnly` leaves warnings out of a successful run's output, for output that is used as data.
 * `group` also stops whatever the program started when time runs out or this process ends.
 */
export function exec(cmd: string, args: string[], opts: { timeoutMs: number; input?: Buffer; cwd?: string; onTimeout?: () => void; tail?: number; stdoutOnly?: boolean; env?: Record<string, string>; group?: boolean }): Promise<Exec> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"], env: cleanEnv(opts.env), detached: opts.group });
    const kill = () => {
      try {
        if (opts.group && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        // already gone
      }
    };
    if (opts.group) process.once("exit", kill);
    let out = "";
    let warnings = "";
    // Decoded as a stream, so a character split between two chunks stays whole.
    child.stdout.setEncoding("utf8").on("data", (s: string) => {
      out = (out + s).slice(-(opts.tail ?? TAIL));
    });
    child.stderr.setEncoding("utf8").on("data", (s: string) => {
      if (opts.stdoutOnly) warnings = (warnings + s).slice(-TAIL);
      else out = (out + s).slice(-(opts.tail ?? TAIL));
    });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      opts.onTimeout?.();
      kill();
    }, opts.timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      process.off("exit", kill);
      resolve({ code, out: code === 0 ? out : out + warnings, ...(opts.stdoutOnly ? { stdout: out } : {}), timedOut, ms: Date.now() - started });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, out: String(err), timedOut, ms: Date.now() - started });
    });
    child.stdin.on("error", () => undefined); // a program may finish without reading its input
    if (opts.input) child.stdin.end(opts.input);
    else child.stdin.end();
  });
}

/** Toolchains (Go's module cache, for one) leave read-only files behind; make them writable before removing. */
export function removeTree(dir: string) {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    const walk = (d: string) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        const p = path.join(d, e.name);
        if (e.isSymbolicLink()) continue; // changing a link changes what it points to, which may be anywhere
        try {
          fs.chmodSync(p, 0o700);
        } catch {
          // already gone
        }
        if (e.isDirectory()) walk(p);
      }
    };
    fs.chmodSync(dir, 0o700);
    walk(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
