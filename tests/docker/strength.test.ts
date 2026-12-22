import { describe, test, expect } from "vitest";
import { dockerAvailable } from "../support/fixtureRepo";
import { provenWorld } from "../support/strengthWorld";

describe.runIf(dockerAvailable())("test strength in Docker", () => {
  test("the real ledger test catches the mutants of its fix", async () => {
    const w = await provenWorld();
    const { strength } = await import("@/lib/workflows/strength");
    const r = await strength(w.mem.id);
    expect(r?.total).toBeGreaterThan(0);
    expect(r?.score).toBeGreaterThanOrEqual(50);
  }, 300_000);
});
