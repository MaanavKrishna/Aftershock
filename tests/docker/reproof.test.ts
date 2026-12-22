import { describe, test, expect } from "vitest";
import { dockerAvailable } from "../support/fixtureRepo";
import { provenWorld } from "../support/reproofWorld";

describe.runIf(dockerAvailable())("re-proof in Docker", () => {
  test("a real proven test still guards; a test that asserts nothing is weak", async () => {
    const w = await provenWorld();
    const { runReproof } = await import("@/lib/workflows/reproof");
    expect(await runReproof(w.mem.id)).toBe("guarding");
    const weak = await provenWorld("def test_nothing():\n    assert True\n");
    expect(await runReproof(weak.mem.id)).toBe("weak");
  }, 240_000);
});
