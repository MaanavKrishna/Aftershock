import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test, expect } from "@playwright/test";
import AxeBuilder from "@axe-core/playwright";

const PAGES = ["/", "/product", "/agents", "/bench", "/bench/marshmallow", "/evidence", "/connect", "/connect/incidentio", "/pricing", "/security", "/compare", "/changelog", "/docs", "/docs/drill", "/docs/quickstart", "/docs/api", "/privacy", "/terms", "/signin", "/styleguide"];

for (const scheme of ["light", "dark"] as const) {
  test.describe(`${scheme} theme`, () => {
    test.use({ colorScheme: scheme });
    for (const path of PAGES) {
      test(`${path} has one h1 and no serious accessibility violations`, async ({ page }) => {
        await page.goto(path);
        await expect(page.locator("h1")).toHaveCount(1);
        const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
        const bad = r.violations.filter((v) => v.impact === "serious" || v.impact === "critical");
        expect(bad.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
      });
    }
  });
}

test("public pages fit a 390px phone without horizontal scroll", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  for (const path of PAGES) {
    await page.goto(path);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

test("the home page tells one real bug, with a command that works today", async ({ page }) => {
  const marshmallow = (JSON.parse(readFileSync("bench/results.json", "utf8")) as { name: string; tests: number }[]).find((r) => r.name === "marshmallow")!;
  await page.goto("/");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("If an old bug came back, would your tests notice?");
  await expect(page.getByRole("figure", { name: /An old bug in marshmallow comes back/ })).toContainText(`${marshmallow.tests.toLocaleString("en-US")} tests run. None of them notice.`);
  expect(await page.content()).not.toContain("npx aftershock"); // the name isn't ours on npm yet
  await expect(page.getByLabel("Commands to run a drill").first()).toContainText("node ~/aftershock.mjs drill");
});

test("the results page counts from the raw files and shows what failed", async ({ page }) => {
  type Repo = { name: string; ran: boolean; results: unknown[] };
  const repos = JSON.parse(readFileSync("bench/results.json", "utf8")) as Repo[];
  const undone = repos.reduce((n, r) => n + r.results.length, 0);
  await page.goto("/bench");
  await expect(page.getByRole("heading", { level: 1 })).toContainText(`${undone}`);
  const marks = page.getByRole("list", { name: "Questions, pass marks and results" });
  await expect(marks.getByRole("listitem").filter({ hasText: "Does it run?" })).toContainText(`${repos.filter((r) => r.ran).length} of ${repos.length}`);
  await expect(marks.getByRole("listitem").filter({ hasText: "in applications" })).toContainText("Fail");
  const table = page.getByRole("region", { name: "Results for each project" });
  for (const r of repos) await expect(table.getByRole("rowheader", { name: r.name })).toBeVisible();
  await expect(table.getByText("Didn’t run.")).toHaveCount(repos.filter((r) => !r.ran).length);
  await page.getByText(/it skipped, and why/).click();
  await expect(page.getByText("wording").first()).toBeVisible();
});

test("no public page makes a promise it can't keep", async ({ page }) => {
  for (const path of ["/", "/product", "/agents", "/bench", "/compare", "/pricing", "/security", "/connect"]) {
    await page.goto(path);
    const text = await page.locator("main").innerText();
    expect(text, path).not.toMatch(/safe to merge|100%|the first tool|\$20|per active committer/i);
    expect(text, path).not.toContain("—");
  }
});

test("with reduced motion the proof replay shows its finished state at once", async ({ browser }) => {
  const ctx = await browser.newContext({ reducedMotion: "reduce" });
  const page = await ctx.newPage();
  await page.goto("/product");
  await expect(page.getByText("Recur: INC-12 would ship again")).toBeVisible();
  await expect(page.getByRole("button", { name: "Replay" })).toBeVisible();
  await ctx.close();
});

test("the theme toggle switches to dark and the choice survives a reload", async ({ page }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto("/pricing");
  await page.getByRole("button", { name: /Theme: system/ }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});

test("the mobile menu opens and lists the main pages", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await page.getByLabel("Menu").click();
  await expect(page.getByRole("navigation", { name: "Mobile" }).getByRole("link", { name: "Pricing" })).toBeVisible();
});

test("security headers are set", async ({ request }) => {
  const res = await request.get("/");
  expect(res.headers()["x-frame-options"]).toBe("DENY");
  expect(res.headers()["content-security-policy"]).toContain("frame-ancestors 'none'");
  expect(res.headers()["strict-transport-security"]).toContain("max-age=");
});

test("sitemap, robots, changelog feed and social image respond", async ({ request }) => {
  expect((await request.get("/sitemap.xml")).status()).toBe(200);
  expect(await (await request.get("/robots.txt")).text()).toContain("Sitemap:");
  expect(await (await request.get("/changelog.xml")).text()).toContain("<rss");
  expect((await request.get("/opengraph-image")).headers()["content-type"]).toContain("image/png");
});

test("a project's page shows every fix of its drill, and what became of the ones nothing noticed", async ({ page }) => {
  const project = (JSON.parse(readFileSync("bench/results.json", "utf8")) as { name: string; results: { fix: string; outcome: string }[] }[]).find((r) => r.name === "rich")!;
  await page.goto("/bench");
  await page.getByRole("link", { name: "rich", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "rich" })).toBeVisible();
  for (const r of project.results) await expect(page.locator(`#${r.outcome === "lead" ? "gap" : "fix"}-${r.fix}`)).toBeVisible();
  await expect(page.getByText(/^Got a proven test/)).toHaveCount(5);
  expect((await page.request.get("/bench/zod")).status()).toBe(404); // it never ran
});

test("the command line can be downloaded, with a checksum that fits, and says the version on the page", async ({ page }) => {
  test.skip(process.env.E2E_PROD !== "1", "The file is made by the production build");
  const file = await (await page.request.get("/aftershock.mjs")).body();
  const sum = await (await page.request.get("/aftershock.mjs.sha256")).text();
  expect(sum.split(" ")[0]).toBe(createHash("sha256").update(file).digest("hex"));
  const at = path.join(mkdtempSync(path.join(tmpdir(), "aftershock-download-")), "aftershock.mjs");
  writeFileSync(at, file);
  const version = execFileSync("node", [at, "--version"], { encoding: "utf8" }).trim();
  await page.goto("/");
  await expect(page.getByText(`One file, version ${version}`).first()).toBeVisible();
});

test("commands in the docs can be copied", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.goto("/docs");
  await page.locator(".prose [data-copy]").first().click();
  await expect(page.getByRole("status").filter({ hasText: "Copied" })).toBeAttached();
  expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/^curl -fsSL https:\/\/aftershock-mk\.vercel\.app\/aftershock\.mjs/);
});
