import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, test } from "vitest";
import { brokenTests, steadyTests } from "@/lib/domain/catch";
import { DockerWorkspace } from "@/lib/runner/batch";
import { dockerAvailable } from "../support/fixtureRepo";

/** Real Vitest and Jest: what the Drill reads from a run must match what happened. */
describe.runIf(dockerAvailable())("the Drill reads JavaScript suites", () => {
  test.concurrent.each(["vitest", "jest"] as const)("%s", async (framework) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-js-"));
    const esm = framework === "vitest";
    const use = (names: string, from: string) => (esm ? `import { ${names} } from "${from}";\n` : `const { ${names} } = require("${from}");\n`);
    const give = (name: string, body: string) => (esm ? `export const ${name} = ${body};\n` : `exports.${name} = ${body};\n`);
    const head = esm ? 'import { test, expect } from "vitest";\n' : "";
    const files: Record<string, string> = {
      "package.json": JSON.stringify({ name: "x", private: true, ...(esm ? { type: "module" } : {}), devDependencies: { [framework]: esm ? "3" : "29" } }),
      "src/a.js": give("a", "() => 1"),
      "src/b.js": give("b", "() => 2"),
      "test/a.test.js": `${head}${use("a", "../src/a.js")}test("a works", () => expect(a()).toBe(1));\n`,
      "test/b.test.js": `${head}${use("b", "../src/b.js")}test("b works", () => expect(b()).toBe(2));\n`,
    };
    // A project whose own settings say where the report goes.
    if (esm) files["vitest.config.js"] = 'export default { test: { reporters: ["default", ["junit", { outputFile: "./reports/junit.xml" }]] } };\n';
    for (const [f, c] of Object.entries(files)) {
      fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
      fs.writeFileSync(path.join(dir, f), c);
    }
    const git = (...a: string[]) => execFileSync("git", ["-C", dir, "-c", "user.email=f@example.invalid", "-c", "user.name=F", ...a], { encoding: "utf8" }).trim();
    git("init", "-q", "-b", "main");
    git("add", "-A");
    git("commit", "-qm", "start");
    const opened = await DockerWorkspace.open({ repo: dir, sha: git("rev-parse", "HEAD"), recipe: { framework, install: "npm install --no-audit --no-fund", language: "TypeScript" } });
    if ("error" in opened) throw new Error(`${opened.error}\n${opened.log}`);
    const ws = opened.workspace;
    const cases = async (o: Parameters<typeof ws.suite>[0]) => {
      const r = await ws.suite(o);
      if (!r.ok) throw new Error(`${r.reason}\n${r.log}`);
      return r.cases;
    };
    try {
      const steady = steadyTests([await cases({})]);
      expect([...steady].map((k) => k.split("::")[0]).sort()).toEqual(["test/a.test.js", "test/b.test.js"]);
      const wrong = [{ path: "src/a.js", content: give("a", "() => 9") }];
      const crash = [{ path: "src/a.js", content: 'throw new Error("boom");\n' }];
      for (const changes of [wrong, crash]) {
        const [all, related] = await Promise.all([cases({ changes }), cases({ changes, related: ["src/a.js"] })]);
        expect(related.some((c) => c.file === "test/b.test.js")).toBe(false);
        for (const broken of [brokenTests(steady, all), brokenTests(steady, related)]) {
          expect(broken).toEqual([expect.objectContaining({ file: "test/a.test.js", message: expect.stringMatching(changes === crash ? /boom/ : /9/) })]);
        }
      }
    } finally {
      await ws.close();
    }
  }, 300_000);
});
