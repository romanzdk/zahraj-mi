import { expect, test } from "@playwright/test";
import { folkSongs } from "../src/folk-songs";

test("English landing page, FAQ and language switch preserve the open song", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("lang", "cs"));
  await page.goto("./en/");
  await expect(page.locator("html")).toHaveAttribute("lang", "en");
  await expect(page.locator("#faq")).toContainText("How much does it cost?");
  await expect(page.locator("link[hreflang=cs]")).toHaveAttribute("href", "https://zahrajnoty.cz/");
  await expect(page.locator("link[rel=canonical]")).toHaveAttribute("href", "https://zahrajnoty.cz/en/");
  await page.locator('[data-song="pec"]').click();
  await page.locator("[data-lang=cs]").click();
  await expect(page).toHaveURL(new URL("./", test.info().project.use.baseURL!).href);
  await expect(page.locator("#lyrics")).toHaveValue(/Pec nám spadla/);
  await expect(page.locator("#play-button")).toHaveText("Přehrát");
});

test("static song page links to a playable score", async ({ page }) => {
  await page.goto("./pisnicky/skakal-pes/");
  await expect(page.locator("h1")).toHaveText(folkSongs[0].title);
  await expect(page.locator(".verses")).toHaveText(folkSongs[0].lyrics);
  await expect(page.locator("nav a")).toHaveCount(folkSongs.length - 1);
  await expect.poll(() => page.locator("main img").evaluate(img => (img as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  await page.getByRole("link", { name: "Přehrát v aplikaci" }).click();
  await expect(page.locator("#score svg").first()).toBeVisible();
  await expect(page.locator("#lyrics")).toHaveValue(folkSongs[0].lyrics);
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveClass(/playing/);
});
