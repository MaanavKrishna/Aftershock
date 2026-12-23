import { afterEach, expect, test, vi } from "vitest";
import { parseArgs } from "@/cli/args";
import { reviewerFor } from "@/cli/drill";
import { setModelClient } from "@/lib/model/provider";

afterEach(() => { vi.unstubAllEnvs(); setModelClient(null); });

test("the reviewer options", () => {
  expect(parseArgs(["drill"])).toMatchObject({ limit: 30, trace: false, reviews: 10, yes: false });
  expect(parseArgs(["drill", "--reviewer", "my-tool --fast", "--reviews", "4", "--yes"])).toMatchObject({ reviewer: "my-tool --fast", reviews: 4, yes: true });
  expect(() => parseArgs(["drill", "--reviews", "0"])).toThrow(/1 to 50/);
});
test("--dir . is the whole repository", () => {
  expect(parseArgs(["drill", "--dir", "."])).toMatchObject({ dir: undefined });
  expect(parseArgs(["drill", "--dir", "./packages/a/"])).toMatchObject({ dir: "packages/a" });
});
test("needs a key to check answers, and says so before anything runs", () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "");
  vi.stubEnv("MODEL_API_KEY", "");
  expect(() => reviewerFor("claude", { reviews: 1, yes: false }, () => undefined)).toThrow(/ANTHROPIC_API_KEY/);
});
test("no code leaves without a yes", async () => {
  vi.stubEnv("ANTHROPIC_API_KEY", "k");
  const said: string[] = [];
  const size = { bugs: 2, good: 2, tokens: 12_345 };
  expect(await reviewerFor("claude", { reviews: 1, yes: false }, (s) => said.push(s))!.confirm(size)).toBe(false); // tests have no terminal
  expect(said.join("\n")).toMatch(/about 13k tokens[\s\S]*Nothing was sent/);
  // A person's own reviewer still needs the fixes sent to a model, to check its answers.
  await reviewerFor("my-tool", { reviews: 1, yes: false }, (s) => said.push(s))!.confirm({ ...size, tokens: null });
  expect(said.at(-2)).toMatch(/fix for each bug, go to claude-/);
  expect(await reviewerFor("claude", { reviews: 1, yes: true }, () => undefined)!.confirm(size)).toBe(true);
});
