// Buying against a mocked Worker. Needs a build with VITE_PAYMENTS_ENABLED=true on top of what account.spec.ts needs.
import { expect, test, type Page } from "@playwright/test";

const selling = process.env.VITE_PAYMENTS_ENABLED === "true";
const cors = {
  "Access-Control-Allow-Origin": "http://localhost:4173",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Visitor, X-Turnstile",
};

async function signedIn(page: Page, purchases: object = {}, access: object = {}, lang = "cs") {
  const orders: { path: string; body: unknown }[] = [];
  await page.route("https://ai.invalid/api/**", (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(request.url()).pathname.replace("/api/", "");
    const answer = (json: object) => route.fulfill({ headers: cors, json });
    if (path === "auth/me") return answer({ email: "anna@example.org" });
    if (path === "billing/me") return answer({ plan: null, credits: 0, customer: false, subscribed: false, unpaid: false, ...purchases });
    if (path === "me") return answer({ remaining: 3, siteKey: "site-key", account: true, ...access });
    orders.push({ path, body: request.postDataJSON() });
    return answer({ url: "https://checkout.invalid/" });
  });
  await page.route("https://checkout.invalid/**", (route) => route.fulfill({ contentType: "text/html", body: "Stripe" }));
  await page.addInitScript((l) => {
    localStorage.setItem("lang", l);
    localStorage.setItem("signedIn", "1");
    localStorage.setItem("visitorId", "11111111-1111-4111-8111-111111111111");
  }, lang);
  return orders;
}

test("pricing and terms are readable without signing in", async ({ page }) => {
  await page.goto("./cenik.html");
  await expect(page.locator("section")).toHaveCount(4);
  const schema = JSON.parse(await page.locator('script[type="application/ld+json"]').innerText());
  expect(schema.offers.map((offer: { price: number }) => offer.price)).toEqual([0, 89, 149, 1490]);
  await expect(page.getByText(/Placené tarify připravujeme/)).toHaveCount(selling ? 0 : 1);
  await page.getByRole("link", { name: "Obchodní podmínky" }).click();
  await expect(page.locator("blockquote")).toContainText("odstupuji");
  await expect(page.locator("li")).toHaveCount(4);
});

test("nothing is offered for sale while payments are off", async ({ page }) => {
  test.skip(selling);
  await signedIn(page);
  await page.goto("./");
  await page.locator("#account-open").click();
  await expect(page.locator("#account-user")).toHaveText("anna@example.org");
  await expect(page.locator("#account-orders")).toBeHidden();
  await expect(page.locator("#account-portal")).toBeHidden();
});

test.describe("while selling", () => {
  test.skip(!selling);

  test("buys only after agreeing", async ({ page }) => {
    const orders = await signedIn(page);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("./");
    await page.locator("#account-open").click();
    const offers = page.locator("#account-offers button");
    await expect(offers).toHaveText([/^Balíček 20 písniček · 89\sKč jednorázově$/, /^Učitelka · 149\sKč \/ měsíc$/, /^Celá MŠ · 1\s490\sKč \/ rok$/]);
    await expect(page.locator("#account-portal")).toBeHidden();
    expect(await page.locator("#account").evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/screenshots/buy.png" });
    await offers.first().click();
    expect(orders).toEqual([]);
    await expect(page.locator("#offer-sub_school_yearly")).toContainText("vychází na 124,17");
    await page.locator("#account-terms").check();
    await page.locator("#account-immediate").check();
    await offers.first().click();
    await expect(page).toHaveURL("https://checkout.invalid/");
    expect(orders).toEqual([{ path: "billing/checkout", body: { plan: "pack_20", immediate: true, lang: "cs" } }]);
  });

  test("shows a subscriber what they have and leads to the payments", async ({ page }) => {
    const orders = await signedIn(page, { plan: "sub_monthly", credits: 7, customer: true, subscribed: true }, {}, "en");
    await page.goto("./#zaplaceno");
    await expect(page.locator("#account-plan")).toHaveText("Teacher · songs left in packs: 7");
    await expect(page.locator("#account-status")).toContainText("Thank you");
    await expect(page.locator("#account-offers button")).toHaveText(["Pack of 20 songs · 89 CZK one-off"]);
    await page.locator("#account-portal").click();
    await expect(page).toHaveURL("https://checkout.invalid/");
    expect(orders.map((o) => o.path)).toEqual(["billing/portal"]);
  });

  test("offers more songs when the free ones are used, and tomorrow to a subscriber", async ({ page }) => {
    const access = { remaining: 0, daily: false };
    await signedIn(page, {}, access);
    await page.goto("./");
    await expect(page.locator("#more-text")).toContainText("Další si můžeš koupit");
    await expect(page.locator("#more-button")).toBeHidden();
    await page.locator("#more-sign-in").click();
    await expect(page.locator("#account-offers button")).toHaveCount(3);
    access.daily = true;
    await page.reload();
    await expect(page.locator("#more-text")).toContainText("Zítra budou nové");
    await expect(page.locator("#more-sign-in")).toBeHidden();
    await expect(page.locator("#more-button")).toBeHidden();
  });
});
