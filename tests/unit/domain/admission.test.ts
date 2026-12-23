import { describe, test, expect } from "vitest";
import { decideAdmission } from "@/lib/domain/admission";
import type { RunResult } from "@/lib/domain/verdict";

const runs = (...o: RunResult["outcome"][]): RunResult[] => o.map((outcome) => ({ outcome, durationMs: 5 }));

describe("decideAdmission", () => {
  test("fails before the fix and passes on it: proven", () => {
    expect(decideAdmission(runs("failed", "failed", "failed"), runs("passed", "passed", "passed")).status).toBe("proven");
  });
  test("passing before the fix is rejected with feedback for the next draft", () => {
    const d = decideAdmission(runs("passed", "passed", "passed"), runs("passed", "passed", "passed"));
    expect(d.status).toBe("rejected");
    expect(d.feedback).toMatch(/passed before the fix/);
  });
  test("an environment error before the fix is unproven, not a reproduction", () => {
    const d = decideAdmission(runs("failed", "error", "failed"), runs("passed", "passed", "passed"));
    expect(d.status).toBe("unproven");
    expect(d.reason).toMatch(/environment/i);
  });
  test("a failure on the fix is unproven", () => {
    expect(decideAdmission(runs("failed", "failed", "failed"), runs("passed", "failed", "passed")).status).toBe("unproven");
  });
  test("too few runs is unproven", () => {
    expect(decideAdmission(runs("failed", "failed"), runs("passed", "passed", "passed")).status).toBe("unproven");
  });
  describe("code the fix added", () => {
    const ctx = { framework: "pytest" as const, testCode: "from cart import refund\n\ndef test_a():\n    assert Cart().refund() == 1\n", diff: "--- a/cart.py\n+++ b/cart.py\n@@ -1,1 +1,2 @@\n class Cart:\n+    def refund(self): return 1", changedFiles: ["cart.py"] };
    const failing = (message: string, outcome: "failed" | "error" = "failed"): RunResult[] => Array.from({ length: 3 }, () => ({ outcome, durationMs: 5, message }));
    const passed = runs("passed", "passed", "passed");
    test("failing only because the fix's new method is missing is rejected, with feedback", () => {
      const d = decideAdmission(failing("AttributeError: 'Cart' object has no attribute 'refund'"), passed, 3, ctx);
      expect(d.status).toBe("rejected");
      expect(d.reason).toContain("refund");
      expect(d.feedback).toMatch(/already existed/);
    });
    test("so is importing it", () => {
      expect(decideAdmission(failing("collection failure: ImportError: cannot import name 'refund' from 'cart'", "error"), passed, 3, ctx).status).toBe("rejected");
    });
    test("the application itself missing it is the incident", () => {
      expect(decideAdmission(failing("AttributeError: 'Cart' object has no attribute 'refund'"), passed, 3, { ...ctx, testCode: "def test_a():\n    assert checkout() == 1\n" }).status).toBe("proven");
    });
    test("an incident that reports the missing name is proven by it", () => {
      expect(decideAdmission(failing("AttributeError: 'Cart' object has no attribute 'refund'"), passed, 3, { ...ctx, incident: "Checkout crashed: AttributeError: 'Cart' object has no attribute 'refund'" }).status).toBe("proven");
    });
    test("a draft that can't load for another reason gets another try", () => {
      const d = decideAdmission(failing("collection failure: ModuleNotFoundError: No module named 'carts'", "error"), passed, 3, ctx);
      expect(d.status).toBe("unproven");
      expect(d.feedback).toMatch(/load/);
    });
  });
  test("flaky before the fix is unproven", () => {
    expect(decideAdmission(runs("failed", "passed", "failed"), runs("passed", "passed", "passed")).status).toBe("unproven");
  });
});
