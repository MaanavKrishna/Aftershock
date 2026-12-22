import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { RunResult } from "@/lib/domain/verdict";
import { exportCommit } from "./checkout";
import { exec, removeTree } from "./exec";
import { commandFor, imageFor, setupFor } from "./adapters";
import { parseJUnit } from "./junit";
import type { RunReport, RunSpec, Runner } from "./types";
import { safeTestPath } from "./paths";
import { redactToken } from "./secrets";
import { frameworkDef } from "./frameworks";

/**
 * Local runner: each commit is exported to a temporary folder, dependencies are installed in a
 * throwaway container with network, then the test runs in fresh containers with --network none.
 */
export class DockerRunner implements Runner {
  kind = "docker" as const;

  async run(spec: RunSpec): Promise<RunReport> {
    const testPath = safeTestPath(spec.testPath);
    const started = Date.now();
    const root = process.env.AFTERSHOCK_WORK_DIR ?? path.join(os.homedir(), ".cache", "aftershock", "runs");
    fs.mkdirSync(root, { recursive: true });
    // Under the home folder: Docker Desktop and Colima both share it with containers; the OS temp dir is not always shared.
    const base = fs.realpathSync(fs.mkdtempSync(path.join(root, "run-")));
    const work = path.join(base, "w");
    const logs: string[] = [];
    try {
      await exportCommit(spec.repoUrl, spec.sha, spec.token, work);
      fs.mkdirSync(path.join(work, ".aftershock-out"), { recursive: true });

      const image = imageFor(spec.framework);
      const user = process.platform === "linux" && typeof process.getuid === "function" ? ["--user", `${process.getuid()}:${process.getgid!()}`] : [];
      const workdir = spec.workdir ? safeTestPath(spec.workdir) : "";
      const pkg = workdir ? path.join(work, workdir) : work;
      const relTest = workdir ? path.posix.relative(workdir, testPath) : testPath;
      fs.mkdirSync(path.join(pkg, ".aftershock-out"), { recursive: true });
      const common = ["run", "--rm", ...user, "-e", "HOME=/tmp", "-e", "CI=1", "-v", `${work}:/w`, "-w", workdir ? `/w/${workdir}` : "/w", "--memory", "2g", "--cpus", "2"];

      const install = await exec("docker", [...common, image, "sh", "-c", setupFor(spec.framework, spec.install)], { timeoutMs: 15 * 60_000 });
      logs.push(`$ ${spec.install}\n${install.out.slice(-4000)}`);
      if (install.code !== 0) {
        const message = install.timedOut ? "Dependency install timed out" : `Dependency install failed (exit ${install.code})`;
        return { installOk: false, results: Array.from({ length: spec.runs }, () => ({ outcome: "error", durationMs: 0, message })), log: redactToken(logs.join("\n\n"), spec.token), cpuMs: 0, wallMs: Date.now() - started };
      }

      // The draft and any overlay arrive after the install, exactly as in the sandbox: install never compiles them.
      const target = path.join(work, testPath);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, spec.testCode);
      const files = [...(spec.overlay ?? []).map((o) => ({ ...o, base: work })), ...(frameworkDef(spec.framework).supportFiles ?? []).map((o) => ({ ...o, base: pkg }))];
      for (const o of files) {
        const file = path.join(o.base, safeTestPath(o.path));
        fs.mkdirSync(path.dirname(file), { recursive: true });
        fs.writeFileSync(file, o.content);
      }
      const results: RunResult[] = [];
      let testMs = 0;
      for (let i = 0; i < spec.runs; i++) {
        const junit = `.aftershock-out/junit-${i}.xml`;
        const name = `aftershock-${randomUUID().slice(0, 12)}`;
        const r = await exec("docker", [...common, "--name", name, "--network", "none", image, "sh", "-c", commandFor(spec.framework, relTest, workdir ? `/w/${workdir}/${junit}` : `/w/${junit}`)], {
          timeoutMs: spec.timeoutMs,
          onTimeout: () => void exec("docker", ["rm", "-f", name], { timeoutMs: 30_000 }),
        });
        testMs += r.ms;
        if (i === 0 || r.code !== 0) logs.push(`$ run ${i + 1}\n${r.out.slice(-3000)}`);
        if (r.timedOut) {
          results.push({ outcome: "error", durationMs: r.ms, message: `Test exceeded the ${Math.round(spec.timeoutMs / 1000)}s time limit` });
          continue;
        }
        const file = path.join(pkg, junit);
        results.push(parseJUnit(fs.existsSync(file) ? fs.readFileSync(file, "utf8") : "", r.ms, spec.framework));
      }
      return { installOk: true, results, log: redactToken(logs.join("\n\n"), spec.token), cpuMs: testMs, wallMs: Date.now() - started };
    } finally {
      removeTree(base);
    }
  }
}
