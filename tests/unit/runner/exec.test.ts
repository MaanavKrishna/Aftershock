import { expect, test, vi } from "vitest";
import { cleanEnv, exec } from "@/lib/runner/exec";

test("characters split between chunks stay whole", async () => {
  const r = await exec("node", ["-e", "const b=Buffer.from('é');process.stdout.write(b.subarray(0,1));setTimeout(()=>process.stdout.write(b.subarray(1)),50)"], { timeoutMs: 10_000 });
  expect(r.out).toBe("é");
});
test("warnings never mix with output used as data, but explain a failure", async () => {
  const run = (code: number) => exec("sh", ["-c", `echo warning >&2; echo data; exit ${code}`], { timeoutMs: 10_000, stdoutOnly: true });
  expect((await run(0)).out).toBe("data\n");
  expect((await run(3)).out).toMatch(/warning/);
});
test("a program that ignores its input is not an error", async () => {
  expect((await exec("true", [], { timeoutMs: 10_000, input: Buffer.alloc(5_000_000) })).code).toBe(0);
});
test("out of time, everything the program started stops too", async () => {
  const r = await exec("sh", ["-c", "sleep 20 | cat"], { timeoutMs: 300, group: true });
  expect(r).toMatchObject({ timedOut: true });
  expect(r.ms).toBeLessThan(5_000);
});
test("git is never pointed at another repository by the environment", () => {
  vi.stubEnv("GIT_DIR", "/somewhere/.git");
  vi.stubEnv("GIT_WORK_TREE", "/somewhere");
  expect(cleanEnv({ GIT_INDEX_FILE: "/tmp/i" })).toMatchObject({ GIT_INDEX_FILE: "/tmp/i" });
  expect(cleanEnv().GIT_DIR).toBeUndefined();
  expect(cleanEnv().GIT_WORK_TREE).toBeUndefined();
  vi.unstubAllEnvs();
});
