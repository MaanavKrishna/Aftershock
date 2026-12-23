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

test("dismissing moves the focus on and says what happened", async ({ page }) => {
  await signInDemo(page);
  await page.goto("/drills");
  const said = page.getByRole("main").getByRole("status").first();
  const dismiss = async () => {
    const first = gaps(page).first();
    const left = await gaps(page).count();
    await first.getByLabel(/^Dismiss:/).click();
    await first.getByLabel("Why it needs no test").selectOption("It was never a bug");
    await first.getByRole("button", { name: "Dismiss gap" }).press("Enter");
    await expect(gaps(page)).toHaveCount(left - 1);
  };
  const nav = page.getByRole("navigation", { name: "Workspace navigation" }).getByRole("link", { name: /Drills/ });
  await expect(nav).toContainText("3 open gaps");
  await dismiss();
  await expect(said).toHaveText("Dismissed: fix: two coupons made the cart total negative. 2 gaps left.");
  await expect(gaps(page).first().getByRole("heading")).toBeFocused();
  await expect(nav).toContainText("2 open gaps");
  await dismiss();
  await dismiss();
  await expect(said).toContainText("No gaps left.");
  await expect(page.getByRole("heading", { name: "Every old bug in this drill" })).toBeFocused();
  // Back again, for the tests after this one.
  for (let left = 0; left < 3; left++) {
    await page.getByRole("table").getByRole("button", { name: /Open again/ }).filter({ hasText: /two coupons|old delivery address|trailing space/ }).first().press("Enter");
    await expect(gaps(page)).toHaveCount(left + 1);
  }
  await expect(said).toContainText("Opened again:");
});

test("every link on the page is at least 24px high", async ({ page }) => {
  await signInDemo(page);
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/drills");
    const small = await page.getByRole("main").getByRole("link").evaluateAll((l) => l.filter((a) => a.getBoundingClientRect().height > 0 && a.getBoundingClientRect().height < 24).map((a) => a.textContent));
    expect(small).toEqual([]);
  }
});

for (const how of ["the mouse", "Enter"] as const) {
  test(`setup goes through every step with ${how}, the first drill included, and only then finishes`, async ({ page }) => {
    await signInDemo(page);
    await page.goto("/onboarding");
    for (const title of ["Choose repositories", "Run your first drill", "Where should checks run?", "Pick the model that drafts tests"]) {
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
      const next = page.getByRole("button", { name: "Continue" });
      if (how === "Enter") await next.press("Enter");
      else await next.click();
    }
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Import your first incident");
    await expect(page.getByRole("heading", { level: 1 })).toBeFocused();
    await expect(page).toHaveURL(/\/onboarding$/);
    await page.getByRole("button", { name: "Finish and import" }).click();
    await page.waitForURL("**/incidents/new**");
  });
}

test("Enter in a field of the setup goes to the next step instead of finishing", async ({ page }) => {
  await signInDemo(page);
  await page.goto("/onboarding");
  await page.getByRole("button", { name: /Model/ }).first().click();
  await page.getByRole("radio", { name: /Claude/ }).click();
  await page.getByLabel("API key").press("Enter");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Import your first incident");
  await expect(page).toHaveURL(/\/onboarding$/);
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
