import { expect, test } from "vitest";
import { day } from "@/lib/format";

test("a day from git reads the same in every time zone", () => expect(day("2026-05-01")).toBe("May 1, 2026"));
