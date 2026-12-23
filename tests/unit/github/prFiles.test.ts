import { test, expect } from "vitest";
import { allPrFiles, changedFiles } from "@/lib/github/api";

const files = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ filename: `f${from + i}.py`, patch: "+x" }));

test("every page of a large pull request is read", async () => {
  const pages: number[] = [];
  const r = await allPrFiles(async (n) => (pages.push(n), n < 3 ? files(100, n * 100) : files(7, 300)));
  expect(pages).toEqual([1, 2, 3]);
  expect(r).toMatchObject({ count: 207, truncated: false });
  expect(r.files).toContain("f306.py");
});

test("at GitHub's own limit the list is marked as cut off", async () => {
  const r = await allPrFiles(async (n) => files(100, n * 100));
  expect(r).toMatchObject({ count: 3000, truncated: true });
});

test("a rename counts under its old and new path", () => {
  expect(changedFiles([{ filename: "pay/new.py", previous_filename: "pay/old.py" }], false).files).toEqual(["pay/new.py", "pay/old.py"]);
});
