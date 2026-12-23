import { describe, test, expect } from "vitest";
import { parseArgs, exitCodeForCheck, exitCodeForProve } from "@/cli/args";

test("prove needs a fix commit and a test file", () => {
  expect(parseArgs(["prove", "--fix", "aa86f56", "--test", "tests/aftershock/test_x.py"])).toMatchObject({ command: "prove", fix: "aa86f56", test: "tests/aftershock/test_x.py", repo: ".", runs: 3 });
  expect(() => parseArgs(["prove", "--test", "t.py"])).toThrow(/--fix/);
});

test("check defaults to the memory test folder and HEAD", () => {
  expect(parseArgs(["check"])).toMatchObject({ command: "check", head: "HEAD", tests: "tests/aftershock", inPlace: false });
  expect(parseArgs(["check", "--in-place", "--pr", "214", "--report"])).toMatchObject({ inPlace: true, pr: 214, report: true });
});

test("verify takes an incident key", () => {
  expect(parseArgs(["verify", "INC-12"])).toMatchObject({ command: "verify", incident: 12 });
  expect(() => parseArgs(["verify", "twelve"])).toThrow(/incident/i);
});

test("unknown commands and flags are errors", () => {
  expect(() => parseArgs(["deploy"])).toThrow(/Unknown command/);
  expect(() => parseArgs(["check", "--nope"])).toThrow(/Unknown option/);
});

test("runs must be between 1 and 10", () => {
  expect(() => parseArgs(["prove", "--fix", "a1b2c3d", "--test", "t.py", "--runs", "0"])).toThrow(/runs/);
});

test("check exit codes: recur 1, inconclusive 2, otherwise 0", () => {
  expect(exitCodeForCheck(["safe", "recur"])).toBe(1);
  expect(exitCodeForCheck(["safe", "inconclusive"])).toBe(2);
  expect(exitCodeForCheck(["safe", "skipped"])).toBe(0);
  expect(exitCodeForCheck([])).toBe(0);
});

test("prove exit codes: proven 0, anything else 2", () => {
  expect(exitCodeForProve("proven")).toBe(0);
  expect(exitCodeForProve("rejected")).toBe(2);
  expect(exitCodeForProve("unproven")).toBe(2);
});

describe("close", () => {
  test("takes a drill's report or one fix", () => {
    expect(parseArgs(["close", "--from", "drill.json"])).toMatchObject({ command: "close", from: "drill.json", limit: 10, runs: 3, yes: false });
    expect(parseArgs(["close", "--fix", "abc", "--limit", "3", "--yes"])).toMatchObject({ fix: "abc", limit: 3, yes: true });
  });
  test("but not neither, or both", () => {
    expect(() => parseArgs(["close"])).toThrow(/--from .* or --fix/);
    expect(() => parseArgs(["close", "--from", "a", "--fix", "b"])).toThrow(/--from .* or --fix/);
  });
});

describe("--upload", () => {
  test("is off unless asked for", () => {
    expect(parseArgs(["drill"])).toMatchObject({ upload: false });
    expect(parseArgs(["drill", "--upload"])).toMatchObject({ upload: true });
    expect(parseArgs(["close", "--fix", "abc", "--upload"])).toMatchObject({ upload: true });
  });
  test("a saved drill can only be uploaded", () => {
    expect(parseArgs(["drill", "--upload", "--from", "drill.json"])).toMatchObject({ from: "drill.json", upload: true });
    expect(() => parseArgs(["drill", "--from", "drill.json"])).toThrow(/--upload/);
  });
});
