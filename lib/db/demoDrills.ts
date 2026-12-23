import { createHash } from "node:crypto";
import * as s from "./schema";

type New = typeof s.drillResults.$inferInsert;
type Result = Pick<New, "title" | "fixedOn" | "outcome"> & Partial<New>;

/** A full commit id that is the same on every run, starting with the short one other demo rows use. */
const sha = (title: string, short = "") => (short + createHash("sha1").update(title).digest("hex")).slice(0, 40);
const own = (title: string, fixedOn: string, file: string, test: string, more: Partial<New> = {}): Result => ({ title, fixedOn, outcome: "own-test", files: [file], by: [test], ...more });

const API: Result[] = [
  { title: "fix: two coupons made the cart total negative", fixedOn: "2026-06-18", outcome: "through", proven: true, pr: 31, files: ["app/services/cart_service.py"] },
  { title: "fix: retried checkout kept the old delivery address", fixedOn: "2026-10-02", outcome: "lead", pr: 58, files: ["app/services/order_service.py", "app/schemas.py"] },
  { title: "fix: coupon codes with a trailing space were refused", fixedOn: "2026-08-21", outcome: "lead", pr: 52, files: ["app/services/cart_service.py"] },
  { title: "fix: wrong wording in the refund email", fixedOn: "2026-07-09", outcome: "lead", pr: 40, files: ["app/services/invoice_service.py"], state: "dismissed", stateFrom: "close", stateReason: "Only the wording of an email changed. No test would be worth its upkeep." },
  { title: "fix: free delivery applied below the limit", fixedOn: "2026-05-27", outcome: "lead", pr: 27, files: ["app/services/order_service.py"], state: "closed", stateFrom: "close", testPath: "tests/test_free_delivery_applied_below_the_limit.py" },
  own("fix: reject duplicate pending payment", "2026-09-03", "app/services/payment_service.py", "tests/aftershock/test_inc_12_payment_retry.py::test_retry_after_lost_ack_does_not_double_charge", { pr: 44, fixSha: sha("44", "aa86f56") }),
  own("fix: mark orders paid only after capture", "2026-08-11", "app/api/webhooks.py", "tests/aftershock/test_inc_07_capture.py::test_order_paid_only_after_capture", { pr: 38, fixSha: sha("38", "91c0de2") }),
  own("fix: reserve stock when an order is created", "2026-07-02", "app/services/order_service.py", "tests/aftershock/test_inc_04_stock.py::test_order_reserves_stock", { fixSha: sha("24", "4f4f4f1"), pr: 24 }),
  own("fix: send the invoice once per order", "2026-05-06", "app/services/invoice_service.py", "tests/aftershock/test_inc_02_invoice.py::test_invoice_sent_once_per_order", { fixSha: sha("13", "2c2c2c1"), pr: 13 }),
  own("fix: a page size of zero crashed the order list", "2026-09-19", "app/api/orders.py", "tests/test_orders.py::test_page_size_is_at_least_one", { pr: 55 }),
  own("fix: expired sessions could still check out", "2026-04-15", "app/api/auth.py", "tests/test_auth.py::test_expired_session_is_refused", { pr: 9 }),
  own("fix: tax was rounded per line instead of per order", "2026-06-30", "app/services/order_service.py", "tests/test_tax.py::test_tax_is_rounded_once", { pr: 34 }),
  { title: "fix: an unknown product answered 500 instead of 404", fixedOn: "2026-03-24", outcome: "tests", pr: 5, files: ["app/api/products.py"], by: ["tests/test_products.py::test_product_routes", "tests/test_search.py::test_missing_product_is_left_out"] },
  { title: "fix: the webhook handler never waited for the capture", fixedOn: "2026-08-12", outcome: "types", pr: 39, files: ["app/api/webhooks.py"], by: ["app/api/webhooks.py: unused-coroutine"] },
  { title: "fix: order export timed out on large shops", fixedOn: "2026-09-28", outcome: "unclear", pr: 57, files: ["app/services/export_service.py"], reason: "The tests took longer than 10 minutes" },
];
const WEB: Result[] = [
  own("fix: apply a discount once per cart", "2026-10-20", "src/cart/applyDiscount.ts", "src/cart/applyDiscount.test.ts::applies one coupon once", { pr: 190 }),
  own("fix: reject quantities below one", "2026-07-14", "src/cart/updateItem.ts", "tests/aftershock/inc-03-quantity.test.ts::rejects negative cart quantities", { pr: 170 }),
  own("fix: the checkout button stayed disabled after an error", "2026-11-05", "src/ui/Checkout.tsx", "src/ui/Checkout.test.tsx::can be tried again after an error", { pr: 196 }),
  { title: "fix: gift card balance was read as text", fixedOn: "2026-09-30", outcome: "types", pr: 184, files: ["src/cart/giftCard.ts"], by: ["src/cart/giftCard.ts: TS2322"] },
  { title: "fix: search crashed on an empty query", fixedOn: "2026-06-03", outcome: "tests", pr: 150, files: ["src/search/index.ts"], by: ["src/search/index.test.ts::shows every product at first"] },
  { title: "fix: stale totals after going back", fixedOn: "2026-08-08", outcome: "unclear", pr: 176, files: ["src/cart/total.ts"], reason: "Its own test still passes with the fix undone, so undoing it didn't bring the bug back" },
];

/** Three sample drills: the newest of one repository with gaps, an older one of the same, and one of another without. */
export function demoDrills(workspaceId: string, repos: { api: string; web: string }, ago: (minutes: number) => Date): { drills: (typeof s.drills.$inferInsert)[]; results: New[] } {
  const facts = (more: Partial<s.DrillFacts>): s.DrillFacts => ({ commits: 214, fixes: 31, movedOn: 6, shallow: false, tests: 148, steady: 146, types: "mypy", ...more });
  const list = [
    { id: crypto.randomUUID(), repoId: repos.api, headSha: sha("now", "aa86f56"), framework: "pytest", startedAt: ago(2_900), durationMs: 11 * 60_000, facts: facts({}), rows: API },
    { id: crypto.randomUUID(), repoId: repos.web, headSha: sha("web", "c71e02d"), framework: "vitest", startedAt: ago(8_700), durationMs: 6 * 60_000, facts: facts({ commits: 390, fixes: 22, movedOn: 9, tests: 212, steady: 212, types: "TypeScript" }), rows: WEB },
    { id: crypto.randomUUID(), repoId: repos.api, headSha: sha("then", "5d0b7f3"), framework: "pytest", startedAt: ago(43_000), durationMs: 8 * 60_000, facts: facts({ commits: 181, fixes: 25, movedOn: 4, tests: 121, steady: 121 }), rows: API.filter((r) => r.fixedOn < "2026-09") },
  ];
  return {
    drills: list.map(({ rows: _, ...d }) => ({ ...d, workspaceId })),
    results: list.flatMap((d) => d.rows.map((r) => ({ proven: r.outcome === "own-test" || r.outcome === "tests", noticed: r.by?.length ?? 0, ...r, fixSha: r.fixSha ?? sha(r.title), ...(r.state ? { stateAt: ago(1_400) } : {}), drillId: d.id, workspaceId, repoId: d.repoId }))),
  };
}
