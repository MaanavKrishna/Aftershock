import { readFileSync } from "node:fs";
import { describe, expect, test } from "vitest";
import { missingName } from "@/lib/domain/missing";
import { parseCases, parseJUnit } from "@/lib/runner/junit";

/** Reports written by the real tools (Jest 30, Vitest, gotestsum 1.13), so the wording is theirs, not ours. */
const report = (name: string) => readFileSync(`tests/fixtures/reports/${name}.xml`, "utf8");
const by = (name: string) => Object.fromEntries(parseCases(report(name)).map((c) => [c.name, c]));

test("Jest: the reason is read from the body, without the stack", () => {
  const c = by("jest");
  expect(c.assertion.message).toBe("Error: expect(received).toBe(expected) // Object.is equality · Expected: 2 · Received: 1");
  expect(c.throws.message).toBe("Error: db is down");
  expect(missingName("jest", c["missing fn"].message)).toBe("refund");
  expect(missingName("jest", c["wrong type"].message)).toBeNull();
  expect(c.ok.outcome).toBe("passed");
});

test("Vitest: missing exports are named; a method on the wrong kind of value is a bug", () => {
  const c = by("vitest");
  expect(missingName("vitest", c.default.message)).toBe("default");
  expect(missingName("vitest", c.named.message)).toBe("gone");
  expect(missingName("vitest", c["wrong type"].message)).toBeNull();
  expect(missingName("vitest", c["b.test.js"].message)).toBe("./nope");
  expect(c.assertion.file).toBe("a.test.js");
});

test("Go: the real message replaces “Failed”", () => {
  const c = by("go");
  expect(c.TestAftershockA.message).toBe("c_test.go:3: total = 1, want 2");
  expect(c.TestAftershockP.message).toMatch(/^panic: runtime error: invalid memory address/);
  expect(missingName("go", "./c_test.go:3:63: c.Refund undefined (type *Cart has no field or method Refund)")).toBe("Refund");
});

describe("Playwright", () => {
  const xml = (m: string) => `<testsuite><testcase name="a" classname="a.spec.ts"><error message="${m}"></error></testcase></testsuite>`;
  test("a test that threw failed; a browser that never started is an environment error", () => {
    expect(parseJUnit(xml("cart.refund is not a function"), 1, "playwright").outcome).toBe("failed");
    expect(parseJUnit(xml("browserType.launch: Executable doesn&apos;t exist"), 1, "playwright").outcome).toBe("error");
    expect(parseJUnit(xml("fixture 'db' not found"), 1, "pytest").outcome).toBe("error");
  });
});

test("one skipped or broken test says nothing about the others in a suite", () => {
  expect(parseCases('<testsuite><testcase classname="t.T" name="a" file="t.py"/><testcase classname="t.T" name="b" file="t.py"><skipped/></testcase><testcase classname="t" name="c" file="t.py"><failure message="no"/></testcase></testsuite>')).toEqual([
    { file: "t.py", name: "t.T > a", outcome: "passed" }, { file: "t.py", name: "t.T > b", outcome: "skipped" }, { file: "t.py", name: "t > c", outcome: "failed", message: "no" },
  ]);
});

test("Jest: a file that doesn't load is one error with its reason", () => {
  expect(parseCases(report("jest-load"))).toEqual([
    { file: "test/b.test.js", name: "b works", outcome: "passed" },
    { file: "test/a.test.js", name: "test/a.test.js", outcome: "error", message: "boom" },
  ]);
});

test("properties, printed text and `>` in a name never change a result", () => {
  const cases = parseCases(`<testsuite>
    <testcase classname="t" name="a" file="t.py"><properties><property name="req" value="1"/></properties><failure message="x > 1"/></testcase>
    <testcase classname="t" name="b" file="t.py"><system-out><![CDATA[<failure message="no"/> </testcase>]]></system-out></testcase>
    <testcase classname="t.js" name="c > d"/></testsuite>`);
  expect(cases).toEqual([{ file: "t.py", name: "t > a", outcome: "failed", message: "x > 1" }, { file: "t.py", name: "t > b", outcome: "passed" }, { file: "t.js", name: "c > d", outcome: "passed" }]);
});
