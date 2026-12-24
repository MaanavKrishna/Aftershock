import { expect, test } from "@playwright/test";
import { signInDemo } from "./helpers";

test("the Overview shows everything it counts, open gaps included", async ({ page }) => {
  await signInDemo(page);
  const waiting = page.getByRole("region", { name: "Waiting on you" });
  // Other tests change the same workspace, so the number is read, not assumed: what isn't shown must be linked to.
  const words = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
  const said = (await page.getByRole("heading", { level: 1 }).textContent())!.split(" ")[0];
  const more = (await waiting.getByRole("link").allTextContents()).flatMap((t) => t.match(/^(\d+) (?:proven|repositor|unproven|incident)/)?.[1] ?? []);
  expect((await waiting.getByRole("article").count()) + more.reduce((n, x) => n + Number(x), 0)).toBe(words.includes(said) ? words.indexOf(said) : Number(said));
  await expect(page.getByRole("region", { name: "Key figures" }).getByRole("link", { name: /Open gaps/ })).toContainText("3");
  const gaps = waiting.getByRole("article").filter({ hasText: "Three old bugs could come back unnoticed." });
  await expect(gaps).toContainText("1 is a proven bug, the rest may never have been bugs.");
  await gaps.getByRole("link", { name: "See the gaps" }).click();
  await expect(page.getByRole("heading", { name: "Nothing noticed these" })).toBeVisible();
});

test("the Overview, the incidents and the drills fit a 320px screen", async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 800 });
  await signInDemo(page);
  for (const path of ["/overview", "/incidents", "/drills", "/insights", "/onboarding"]) {
    await page.goto(path);
    await expect(page.getByRole("heading", { level: 1 }).first()).toBeVisible();
    const wide = await page.evaluate(() => (document.documentElement.scrollWidth <= window.innerWidth ? [] : [...document.querySelectorAll("main *")].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 1).slice(0, 5).map((e) => `${e.tagName}.${e.className}`.slice(0, 140))));
    expect(wide, path).toEqual([]);
  }
});

test("on a phone every incident shows its whole status", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signInDemo(page);
  await page.goto("/incidents");
  const box = (await page.getByRole("region", { name: "Incidents" }).boundingBox())!;
  const pills = await page.getByTestId("incident-status-phone").all();
  expect(pills.length).toBeGreaterThan(8);
  for (const p of pills) {
    const b = (await p.boundingBox())!;
    expect(b.x + b.width).toBeLessThanOrEqual(box.x + box.width);
  }
  expect(await page.getByRole("region", { name: "Incidents" }).evaluate((e) => e.scrollWidth <= e.clientWidth)).toBe(true);
});

test("proven incidents show the runs that proved them, and when they last changed", async ({ page }) => {
  await signInDemo(page);
  await page.goto("/incidents?status=proven&source=form&limit=200");
  for (const title of ["Cart total ignored removed coupon", "Negative quantity accepted in cart"]) {
    const r = page.getByRole("table").getByRole("row").filter({ hasText: title });
    await expect(r.getByLabel(/^Before the fix: failed, failed, failed/)).toHaveCount(1);
    await expect(r).not.toContainText("just now");
  }
});

test("Ask points to Drills for old bugs", async ({ page }) => {
  await signInDemo(page);
  await page.goto("/insights");
  await page.getByLabel("Question").fill("Which old bugs would come back unnoticed?");
  await page.getByRole("button", { name: "Ask" }).click();
  await page.getByRole("link", { name: "Open Drills" }).click();
  await page.waitForURL("**/drills");
});
