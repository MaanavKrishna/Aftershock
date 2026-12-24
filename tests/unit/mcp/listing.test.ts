import fs from "node:fs";
import { expect, test } from "vitest";
import { VERSION } from "@/lib/version";

const json = (f: string) => JSON.parse(fs.readFileSync(f, "utf8"));

test("every listing names the version that is released", () => {
  expect(json("server.json").version).toBe(VERSION);
  expect(json("plugins/aftershock/.claude-plugin/plugin.json").version).toBe(VERSION);
});

test("the registry's limits are kept", () => {
  expect(json("server.json").description.length).toBeLessThanOrEqual(100);
});
