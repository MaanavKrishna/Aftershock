import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type Exec = { code: number | null; out: string; timedOut: boolean; ms: number };

const TAIL = 16_000;

/** Runs a program, keeping the end of its output. Never throws: a failure is a non-zero code. */
export function exec(cmd: string, args: string[], opts: { timeoutMs: number; input?: Buffer; cwd?: string; onTimeout?: () => void; tail?: number }): Promise<Exec> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    const take = (b: Buffer) => {
      out = (out + b.toString("utf8")).slice(-(opts.tail ?? TAIL));
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      opts.onTimeout?.();
      child.kill("SIGKILL");
    }, opts.timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out, timedOut, ms: Date.now() - started });
    });
    child.on("error", (err) => {
      clearTimeout(timer);
      resolve({ code: -1, out: String(err), timedOut, ms: Date.now() - started });
    });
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
        try {
          fs.chmodSync(p, 0o700);
        } catch {
          // already gone
        }
        if (e.isDirectory() && !e.isSymbolicLink()) walk(p);
      }
    };
    fs.chmodSync(dir, 0o700);
    walk(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}
