import { failsOnNewCode } from "@/lib/domain/admission";
import { describe, test, expect } from "vitest";
import { addedByFix, absentCode, missingName, sameFailure } from "@/lib/domain/missing";

describe("missingName", () => {
  test.each([
    ["pytest", "AttributeError: 'Cart' object has no attribute 'item_count'", "item_count"],
    ["pytest", "AttributeError: module 'shop.cart' has no attribute 'refund'", "refund"],
    ["pytest", "AttributeError: type object 'Cart' has no attribute 'empty'", "empty"],
    ["pytest", "ImportError: cannot import name 'refund' from 'shop.cart' (/w/shop/cart.py)", "refund"],
    ["pytest", "ModuleNotFoundError: No module named 'shop.receipt'", "shop.receipt"],
    ["pytest", "NameError: name 'refund' is not defined", "refund"],
    ["vitest", "TypeError: cart.refund is not a function", "refund"],
    ["vitest", "TypeError: (0 , refund) is not a function", "refund"],
    ["jest", "TypeError: (0 , _cart.refund) is not a function", "refund"],
    ["vitest", "Error: Cannot find module './receipt' imported from /w/tests/a.test.ts", "./receipt"],
    ["vitest", "SyntaxError: The requested module './cart.js' does not provide an export named 'refund'", "refund"],
    ["go", "undefined: Refund", "Refund"],
    ["rspec", "undefined method 'refund' for an instance of Cart", "refund"],
    ["rspec", "uninitialized constant Shop::Receipt", "Shop::Receipt"],
  ] as const)("%s: %s", (fw, message, name) => {
    expect(missingName(fw, message)).toBe(name);
  });

  test.each([
    ["pytest", "AttributeError: 'NoneType' object has no attribute 'total'"],
    ["pytest", "assert 1 == 3"],
    ["pytest", "TypeError: 'int' object is not callable"],
    ["vitest", "TypeError: Cannot read properties of undefined (reading 'total')"],
    ["rspec", "undefined method 'total' for nil"],
    ["rspec", "undefined method `total' for nil:NilClass"],
    ["playwright", "net::ERR_CONNECTION_REFUSED"],
    // Another framework's wording never applies.
    ["pytest", "x is not a function"],
  ] as const)("%s: %s is an ordinary failure", (fw, message) => {
    expect(missingName(fw, message)).toBeNull();
  });
});

describe("absentCode", () => {
  const failed = (message: string) => ({ outcome: "failed" as const, durationMs: 1, message });
  test("a name the test itself uses means the code is not there", () => {
    expect(absentCode(failed("AttributeError: 'Cart' object has no attribute 'item_count'"), { framework: "pytest", testCode: "def test_a():\n    assert Cart().item_count() == 1\n" })).toBe(true);
  });
  test("a name only the application uses is the application's bug", () => {
    const testCode = "def test_a():\n    # total is checked\n    assert checkout('total') == 1\n";
    expect(absentCode(failed("AttributeError: 'dict' object has no attribute 'total'"), { framework: "pytest", testCode })).toBe(false);
    expect(absentCode(failed("TypeError: callback is not a function"), { framework: "vitest", testCode: "test('a', () => { checkout() })" })).toBe(false);
  });
  test("a file that cannot load is absent code; a broken install is not", () => {
    const ctx = { framework: "pytest" as const, testCode: "from shop.receipt import x" };
    expect(absentCode({ outcome: "error", durationMs: 0, message: "The test file failed to load" }, ctx)).toBe(true);
    expect(absentCode({ outcome: "error", durationMs: 0, message: "ModuleNotFoundError: No module named 'shop.receipt'" }, ctx)).toBe(true);
    expect(absentCode({ outcome: "error", durationMs: 0, message: "Dependency install failed (exit 1)" }, ctx)).toBe(false);
    expect(absentCode({ outcome: "passed", durationMs: 0 }, ctx)).toBe(false);
  });
});

describe("addedByFix", () => {
  const diff = ["--- shop/cart.py", "+++ shop/cart.py", "@@ -1,3 +1,6 @@", " class Cart:", "-    def total(self):", "+    def total(self):", "+        return max(0, self.x)", "+    def refund(self):", "+        return 1"].join("\n");
  test("a name that appears only in added lines was added by the fix", () => {
    expect(addedByFix("refund", diff, ["shop/cart.py"])).toBe(true);
  });
  test("a name the old code already had was not", () => {
    expect(addedByFix("total", diff, ["shop/cart.py"])).toBe(false);
    expect(addedByFix("checkout", diff, ["shop/cart.py"])).toBe(false);
  });
  test("a module is matched to the files the fix changed", () => {
    const added = "--- /dev/null\n+++ b/shop/receipt.py\n@@ -0,0 +1,1 @@\n+x = 1";
    expect(addedByFix("shop.receipt", added, ["shop/receipt.py"])).toBe(true);
    expect(addedByFix("./receipt", added.replace("receipt.py", "receipt.ts"), ["shop/receipt.ts"])).toBe(true);
    expect(addedByFix("requests", added, ["shop/receipt.py"])).toBe(false);
  });
});

test("sameFailure ignores addresses, numbers in paths and durations but not the message itself", () => {
  expect(sameFailure("<Cart object at 0x7f1a> has no attribute 'total'", "<Cart object at 0x99ff> has no attribute 'total'")).toBe(true);
  expect(sameFailure("'dict' object has no attribute 'total'", "'dict' object has no attribute 'items2'")).toBe(false);
  expect(sameFailure(undefined, undefined)).toBe(false);
});

describe("a changed interface is not the incident", () => {
  const ctx = (framework: "pytest" | "rspec" | "go" | "vitest", testCode: string, diff: string, changedFiles = ["shop/cart.py"]) => ({ framework, testCode, diff, changedFiles });
  const before = (message: string) => [1, 2, 3].map(() => ({ outcome: "failed" as const, durationMs: 1, message }));
  const py = "--- a/shop/cart.py\n+++ b/shop/cart.py\n@@ -1,2 +1,3 @@\n-def total(items):\n+def total(items, currency=None):\n     return 1\n";
  test.each([
    ["a new keyword", ctx("pytest", "total([], currency='usd')", py), "TypeError: total() got an unexpected keyword argument 'currency'", /total\(currency\)/],
    ["more arguments", ctx("pytest", "total([], 'usd')", py), "TypeError: Cart.total() takes 1 positional argument but 2 were given", /^total\(\)/],
    ["Ruby arity, which names no method", ctx("rspec", "expect(Cart.total(1, 2)).to eq 0", "-  def self.total(a)\n+  def self.total(a, b)\n", ["cart.rb"]), "wrong number of arguments (given 2, expected 1)", /^total\(\)/],
    ["a default export", ctx("vitest", 'import refund from "./refund";\nrefund();', "+export default function refund() {}\n", ["refund.ts"]), "default is not a function", /^default$/],
    ["a name only mentioned in a comment before", ctx("pytest", "cart.refund()", " # TODO: refund\n+def refund(): pass\n"), "AttributeError: module 'cart' has no attribute 'refund'", /^refund$/],
  ])("%s", (_n, c, message, expected) => {
    expect(failsOnNewCode(before(message), c)).toMatch(expected);
  });
  test("arguments the fix didn't change are a real failure", () => {
    expect(failsOnNewCode(before("TypeError: charge() takes 1 positional argument but 2 were given"), ctx("pytest", "total([])", py))).toBeNull();
  });
  test.each([
    ["vitest", "const orders = listOrders(); orders.map((o) => o.id);", "orders.map is not a function", "-  return res.data;\n+  return res.data.items.map(toOrder);\n"],
    ["pytest", "order.total", "AttributeError: 'dict' object has no attribute 'total'", "-    return raw\n+    return Order(total=raw['total'])\n"],
    ["rspec", "order.total", "undefined method 'total' for an instance of Hash", "-    raw\n+    Order.new(total: raw[:total])\n"],
  ] as const)("%s: the wrong kind of value is a bug, before the fix and when it comes back", (framework, testCode, message, diff) => {
    expect(failsOnNewCode(before(message), ctx(framework as "pytest", testCode, diff))).toBeNull();
    expect(absentCode({ outcome: "failed", durationMs: 1, message }, { framework, testCode })).toBe(false);
  });
  test("an application error that starts like a loader error is a real failure", () => {
    expect(absentCode({ outcome: "failed", durationMs: 1, message: "Failed to load orders" }, { framework: "vitest", testCode: "orders" })).toBe(false);
  });
  test("a new module is recognised in git's own diff format, with other files around it", () => {
    const diff = "diff --git a/shop/cart.py b/shop/cart.py\nindex 1..2 100644\n--- a/shop/cart.py\n+++ b/shop/cart.py\n@@ -1 +1,2 @@\n x = 1\n+import shop.receipt\ndiff --git a/shop/receipt.py b/shop/receipt.py\nnew file mode 100644\nindex 0..1\n--- /dev/null\n+++ b/shop/receipt.py\n@@ -0,0 +1 @@\n+y = 1\n";
    expect(addedByFix("shop.receipt", diff, ["shop/cart.py", "shop/receipt.py"])).toBe(true);
    expect(addedByFix("receipt", diff, ["shop/cart.py", "shop/receipt.py"])).toBe(true);
    expect(addedByFix("shop.cart", diff, ["shop/cart.py", "shop/receipt.py"])).toBe(false);
  });
});
