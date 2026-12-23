import { execFileSync } from "node:child_process";
import { expect, test } from "vitest";
import { helpFor } from "@/cli/help";
import { FLAGS } from "@/cli/args";
import { VERSION } from "@/lib/version";

test("every command and every option is explained", () => {
  for (const [command, flags] of Object.entries(FLAGS)) {
    expect(helpFor()).toContain(`  ${command} `);
    for (const f of flags) expect(helpFor(command), `${command} ${f}`).toContain(f);
  }
});

test("--help and --version answer without a repository", () => {
  const run = (...a: string[]) => execFileSync("npx", ["tsx", "--tsconfig", "tsconfig.json", "cli/aftershock.ts", ...a], { encoding: "utf8" });
  expect(run("--version").trim()).toBe(VERSION);
  expect(run("drill", "--help")).toContain("--limit");
}, 30_000);
