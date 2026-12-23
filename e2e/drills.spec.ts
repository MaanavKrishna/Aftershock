import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { signInDemo } from "./helpers";

const gaps = (page: Page) => page.getByRole("region", { name: "Nothing noticed these" }).getByRole("listitem");
const row = (page: Page, title: string) => page.getByRole("row").filter({ hasText: title });

test("the newest drill shows its gaps first, each with the command to close it", async ({ page }) => {
  await signInDemo(page);
  await page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: "Drills" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("What notices when an old bug comes back?");
  await expect(page.getByRole("heading", { name: "3 past fixes were undone and nothing noticed." })).toBeVisible();
  await expect(page.getByText("It only covers bugs that were fixed before")).toBeVisible();
  await expect(gaps(page)).toHaveCount(3);
  await expect(gaps(page).first()).toContainText("two coupons made the cart total negative");
  await expect(gaps(page).first().locator("code")).toHaveText(/^aftershock close --fix [0-9a-f]{10}$/);
  // Never a grade, and never a promise.
  await expect(page.getByRole("main")).not.toContainText(/\d%|score|\bsafe\b/i);
});

test("the table has every old bug and what noticed it", async ({ page }) => {
  await signInDemo(page);
  await page.goto("/drills");
  await page.getByRole("link", { name: "Read it as a table" }).click();
  await expect(page).toHaveURL(/#all$/);
  await expect(page.getByRole("table").getByRole("row")).toHaveCount(16);
  await expect(row(page, "reject duplicate pending payment")).toContainText("Its own test");
  await expect(row(page, "answered 500 instead of 404")).toContainText(/Other tests.*test_product_routes.*and 1 more/);
  await expect(row(page, "order export timed out")).toContainText("Can’t tell");
});

test("a gap can be dismissed with a reason, in every drill, and opened again", async ({ page }) => {
  await signInDemo(page);
  await page.goto("/drills");
  const title = "coupon codes with a trailing space were refused";
  const gap = gaps(page).filter({ hasText: title });
  await gap.getByLabel(/^Dismiss:/).click();
  await gap.getByRole("button", { name: "Dismiss gap" }).click();
  await expect(page.getByRole("main").getByRole("alert")).toContainText("Pick a reason or write one");
  await gap.getByLabel("Why it needs no test").selectOption("It can't happen any more");
  await gap.getByLabel("Anything to add").fill("The form trims it now");
  await gap.getByRole("button", { name: "Dismiss gap" }).click();
  await expect(gaps(page)).toHaveCount(2);
  await expect(row(page, title)).toContainText("You (demo): “It can't happen any more. The form trims it now”");
  // The older drill of the same repository agrees.
  await page.getByRole("complementary", { name: "About this drill" }).getByRole("link", { name: /ecommerce-api/ }).last().click();
  await page.waitForURL(/\/drills\/[\w-]+$/);
  await expect(page.getByText("There is a newer drill of this repository.")).toBeVisible();
  await row(page, title).getByRole("button", { name: /Open again/ }).click();
  await expect(gaps(page).filter({ hasText: title })).toHaveCount(1);
});

test("one repository can be picked, and an unknown drill says so", async ({ page }) => {
  await signInDemo(page);
  await page.goto("/drills?repo=storefront-web");
  await expect(page.getByRole("heading", { name: "Something noticed every old bug this drill could judge." })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Nothing noticed these" })).toHaveCount(0);
  await page.goto("/drills/nope");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Nothing here, or nothing you can see.");
});

test("⌘K opens Drills", async ({ page }) => {
  await signInDemo(page);
  await page.waitForLoadState("networkidle");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("combobox", { name: /Search pages/ }).fill("drills");
  await expect(page.getByRole("option", { name: /Drills/ }).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await page.waitForURL("**/drills");
});

test("setup ends with an optional first drill", async ({ page }) => {
  await signInDemo(page);
  await page.goto("/onboarding");
  await page.getByRole("button", { name: /First drill/ }).click();
  await expect(page.getByRole("heading", { name: "Run your first drill" })).toBeVisible();
  await expect(page.getByText("aftershock drill --upload")).toBeVisible();
  await expect(page.getByRole("button", { name: "Finish and import" })).toBeVisible();
});

test("nothing moves for people who ask for less motion, and tremors rise once for everyone else", async ({ browser, baseURL }) => {
  for (const reducedMotion of ["reduce", "no-preference"] as const) {
    const context = await browser.newContext({ baseURL, reducedMotion });
    const page = await context.newPage();
    await signInDemo(page);
    await page.goto("/drills");
    const style = await page.locator("svg.tremor-rise").first().evaluate((el) => ({ name: getComputedStyle(el).animationName, times: getComputedStyle(el).animationIterationCount }));
    expect(style).toEqual({ name: reducedMotion === "reduce" ? "none" : "fl-rise", times: "1" });
    await context.close();
  }
});

for (const scheme of ["light", "dark"] as const) {
  test.describe(`drills in ${scheme} theme`, () => {
    test.use({ colorScheme: scheme });
    for (const width of [1280, 390]) {
      test(`at ${width}px: fits, and has no serious accessibility violations`, async ({ page }) => {
        await page.setViewportSize({ width, height: 844 });
        await signInDemo(page);
        for (const path of ["/drills", "/onboarding"]) {
          await page.goto(path);
          if (path === "/onboarding") await page.getByRole("button", { name: /First drill/ }).click();
          else await gaps(page).first().getByLabel(/^Dismiss:/).click();
          await page.waitForTimeout(1500); // the entrance is over
          expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), path).toBe(true);
          const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
          const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
          expect(bad.map((v) => `${path} ${v.id}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
        }
      });
    }
  });
}
