import { expect, test, type Page } from "@playwright/test";

const cors = { "Access-Control-Allow-Origin": "http://localhost:4173", "Access-Control-Allow-Credentials": "true" };
const overview = {
  limits: [{ id: "all:day", used: 27, limit: 30 }, { id: "all:month", used: 48, limit: 125 }, { id: "mail", used: 3, limit: 40 }],
  openrouter: { month: 2.5, limit: 10, remaining: 7.5 },
  readings: [
    { day: "2026-12-29", who: "visitor", outcome: "read", count: 5, cost: 0.3 },
    { day: "2026-12-29", who: "account", outcome: "retake", count: 1, cost: 0.06 },
    { day: "2026-12-29", who: "visitor", outcome: "busy", count: 2, cost: 0 },
    { day: "2026-12-28", who: "invite", outcome: "no_notes", count: 1, cost: 0.04 },
  ],
  users: {
    active: 4,
    byWho: { account: 2, visitor: 1, invite: 1 },
    active7d: 3,
    active30d: 4,
    returning: 1,
    avgSongs: 2.25,
    medianSongs: 2,
    buckets: { one: 1, twoToThree: 2, fourPlus: 1 },
  },
  accounts: { total: 12, week: 4, songs: 3, latest: [{ email: "anna@example.org", created: 1798500000, songs: 2 }] },
  invites: [{ name: "<b>Jana</b>", used: 1, limit: 20 }],
};

const answer = (page: Page, status: number, json: object) =>
  page.route("https://ai.invalid/api/admin", (route) => route.fulfill({ status, headers: cors, json }));

test("the owner sees limits, readings and accounts on a phone", async ({ page }) => {
  await answer(page, 200, overview);
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto("./prehled.html");
  await expect(page.locator(".limit")).toHaveText([/Čtení dnes\s*27 z 30/, /měsíc\s*48 z 125/, /E-maily dnes\s*3 z 40/, /2,50 z 10,00 USD/]);
  await expect(page.locator(".limit.high")).toHaveCount(1);
  await expect(page.locator("#sums")).toContainText("Přečteno 6 (bez účtu 5, s účtem 1, na pozvánku 0), nepovedlo se 1, odmítnuto kvůli limitu 2, cena 0,40 USD");
  await expect(page.locator("#days tbody tr").first()).toHaveText(/29\. 12\.\s*6\s*1\s*0\s*2\s*0,36/);
  await expect(page.locator("#users")).toContainText("Vracející se uživatelé");
  await expect(page.locator("#users")).toContainText("1 (25 %)");
  await expect(page.locator("#invites")).toContainText("<b>Jana</b>");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(360);
  await page.screenshot({ path: "test-results/screenshots/admin.png", fullPage: true });
});

test("others see only that it is not for them", async ({ page }) => {
  await answer(page, 403, { error: "forbidden" });
  await page.goto("./prehled.html");
  await expect(page.locator("#status")).toContainText("jen správce");
  await expect(page.locator("#overview")).toBeHidden();
});
