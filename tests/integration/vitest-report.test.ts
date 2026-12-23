import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, describe, expect, test } from "vitest";
import { frameworkDef } from "@/lib/runner/frameworks";
import { parseCases } from "@/lib/runner/junit";

/** Runs the real commands. A project's own report settings once made every result unreadable. */
const dirs: string[] = [];
afterAll(() => dirs.forEach((d) => fs.rmSync(d, { recursive: true, force: true })));

function project(config: string, assertion: string) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-report-"));
  dirs.push(dir);
  fs.symlinkSync(path.resolve("node_modules"), path.join(dir, "node_modules"));
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  fs.writeFileSync(path.join(dir, "vitest.config.js"), `export default { test: { ${config} } }`);
  fs.writeFileSync(path.join(dir, "a.test.js"), `import { expect, test } from "vitest";\ntest("adds", () => expect(${assertion}).toBe(2));\n`);
  return dir;
}

describe("the Vitest report is found", () => {
  const def = frameworkDef("vitest");
  test.each([
    ["by default", ""],
    ["when the reporter has its own file", 'reporters: [["junit", { outputFile: "own/report file.xml" }]]'],
    ["when the project names one file", 'reporters: ["junit"], outputFile: "own/r.xml"'],
  ])("%s", (_n, config) => {
    const [good, bad] = [project(config, "1 + 1"), project(config, "1 + 2")];
    const run = (dir: string, cmd: string) => {
      const r = spawnSync("sh", ["-c", cmd], { cwd: dir, encoding: "utf8" });
      return { code: r.status, outcomes: parseCases(fs.readFileSync(path.join(dir, "out/j.xml"), "utf8")).map((c) => c.outcome) };
    };
    expect(run(good, def.command("a.test.js", "out/j.xml"))).toEqual({ code: 0, outcomes: ["passed"] });
    expect(run(bad, def.suite!("out/j.xml", {}))).toEqual({ code: 1, outcomes: ["failed"] });
  });
});

const python = spawnSync("python3", ["-c", "import pytest"]).status === 0;
test.runIf(python)("tests named *_tests.py are found when a project has no others", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aftershock-names-"));
  dirs.push(dir);
  fs.mkdirSync(path.join(dir, ".venv/bin"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".venv/bin/activate"), "");
  fs.symlinkSync(execFileSync("sh", ["-c", "command -v python3"], { encoding: "utf8" }).trim(), path.join(dir, ".venv/bin/python"));
  fs.writeFileSync(path.join(dir, "cart_tests.py"), "import unittest\n\n\nclass Cart(unittest.TestCase):\n    def test_total(self):\n        self.assertEqual(1 + 1, 2)\n");
  const r = spawnSync("sh", ["-c", frameworkDef("pytest").suite!("j.xml", {})], { cwd: dir, encoding: "utf8", env: { ...process.env, PATH: `${path.join(dir, ".venv/bin")}:${process.env.PATH}` } });
  expect(r.status).toBe(0);
  expect(parseCases(fs.readFileSync(path.join(dir, "j.xml"), "utf8"))).toMatchObject([{ outcome: "passed", name: expect.stringContaining("test_total") }]);
});
