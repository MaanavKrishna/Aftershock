import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";

export type Exec = { code: number | null; out: string; timedOut: boolean; ms: number };

const TAIL = 16_000;

/**
 * Runs a program, keeping the end of its output. Never throws: a failure is a non-zero code.
 * `stdoutOnly` leaves warnings out of a successful run's output, for output that is used as data.
 */
export function exec(cmd: string, args: string[], opts: { timeoutMs: number; input?: Buffer; cwd?: string; onTimeout?: () => void; tail?: number; stdoutOnly?: boolean }): Promise<Exec> {
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(cmd, args, { cwd: opts.cwd, stdio: ["pipe", "pipe", "pipe"] });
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
      child.kill("SIGKILL");
    }, opts.timeoutMs);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, out: code === 0 ? out : out + warnings, timedOut, ms: Date.now() - started });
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
