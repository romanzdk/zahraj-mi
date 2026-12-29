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
    if (path === "billing/me") return answer({ plan: null, credits: 0, customer: false, subscribed: false, unpaid: false, renews: null, ends: null, orders: [], ...purchases });
    if (path === "me") return answer({ remaining: 3, siteKey: "site-key", account: true, ...access });
    orders.push({ path, body: request.postDataJSON() });
    if (path === "billing/withdraw") return answer({ statement: "Oznamuji, že odstupuji.\nObjednávka: ZN-ABCDEFGH23", automatic: true, mailed: true });
    if (path === "auth/logout-all") return answer({});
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
  await expect(page.locator("section")).toHaveCount(5);
  const schema = JSON.parse(await page.locator('script[type="application/ld+json"]').innerText());
  expect(schema.offers.map((offer: { price: number }) => offer.price)).toEqual([0, 89, 89, 149, 1490]);
  await expect(page.getByText(/Placené tarify připravujeme/)).toHaveCount(selling ? 0 : 1);
  await page.getByRole("link", { name: "Obchodní podmínky" }).click();
  await expect(page.locator("blockquote")).toContainText("odstupuji");
  await expect(page.locator("li")).toHaveCount(5);
});

test("nothing is offered for sale while payments are off", async ({ page }) => {
  test.skip(selling);
  await signedIn(page);
  await page.goto("./");
  await page.locator("#account-open").click();
  await expect(page.locator("#account-user")).toHaveText("anna@example.org");
  await expect(page.locator("#account-orders")).toBeHidden();
  await expect(page.locator("#account-portal")).toBeHidden();
  await expect(page.locator("#account-history")).toBeHidden();
  await expect(page.locator("#footer-withdraw")).toBeHidden();
});

test.describe("while selling", () => {
  test.skip(!selling);

  test("buys only after agreeing", async ({ page }) => {
    const orders = await signedIn(page);
    await page.setViewportSize({ width: 320, height: 700 });
    await page.goto("./");
    await page.locator("#account-open").click();
    const offers = page.locator("#account-offers button");
    await expect(offers).toHaveText([/^Balíček 20 písniček · 89\sKč jednorázově$/, /^Dárkový poukaz — 20 písniček · 89\sKč jednorázově$/, /^Učitelka · 149\sKč \/ měsíc$/, /^Celá MŠ · 1\s490\sKč \/ rok$/]);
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
    expect(orders).toEqual([{ path: "billing/checkout", body: { plan: "pack_20", buyer: { kind: "person" }, immediate: true, lang: "cs" } }]);
  });

  test("orders a printable voucher separately from a pack", async ({ page }) => {
    const orders = await signedIn(page);
    await page.goto("./#ucet");
    await page.locator("#account-terms").check();
    await page.locator("#account-immediate").check();
    await page.getByRole("button", { name: /Dárkový poukaz/ }).click();
    await expect(page).toHaveURL("https://checkout.invalid/");
    expect(orders[0]).toMatchObject({ path: "billing/checkout", body: { plan: "gift_20" } });
  });

  test("asks a kindergarten for its invoice details", async ({ page }) => {
    const orders = await signedIn(page);
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto("./");
    await page.locator("#account-open").click();
    await page.locator("#account-terms").check();
    await page.locator("#account-immediate").check();
    const school = page.locator("#account-offers button").last();
    await expect(page.locator("#account-invoice")).toBeHidden();
    await school.click();
    await expect(page.locator("#account-status")).toContainText("Doplň její údaje");
    await expect(page.locator("#account-organization")).toBeChecked();
    expect(orders).toEqual([]);
    await page.getByLabel("Název organizace").fill("MŠ Sluníčko");
    await page.getByLabel("Sídlo").fill("Školní 1, Praha");
    await page.getByLabel("IČO").fill("25596641");
    expect(await page.locator("#account").evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
    await page.screenshot({ path: "test-results/screenshots/school.png" });
    await school.click();
    await expect(page).toHaveURL("https://checkout.invalid/");
    expect(orders[0].body).toEqual({
      plan: "sub_school_yearly",
      buyer: { kind: "organization", name: "MŠ Sluníčko", address: "Školní 1, Praha", ico: "25596641" },
      immediate: true,
      lang: "cs",
    });
  });

  test("lists the purchases and steps back from one", async ({ page }) => {
    const paid = Date.UTC(2026, 11, 20, 12) / 1000;
    const order = { plan: "pack_20", paid, left: 0, state: "active", withdraw: false };
    const orders = await signedIn(page, {
      plan: "sub_school_yearly", credits: 13, customer: true, subscribed: true, ends: paid + 86400,
      orders: [
        { ...order, id: "ZN-ABCDEFGH23", left: 13, withdraw: true },
        { ...order, id: "ZN-ABCDEFGH24", state: "waiting" },
        { ...order, id: "ZN-ABCDEFGH25", state: "withdrawn" },
      ],
    });
    await page.setViewportSize({ width: 320, height: 900 });
    await page.goto("./");
    await expect(page.locator("#footer-withdraw")).toBeVisible();
    await page.locator("#account-open").click();
    await expect(page.locator("#account-plan")).toContainText("Předplatné skončí 21. prosince 2026");
    const items = page.locator("#account-history li");
    await expect(items).toHaveText([/20\. prosince 2026 · ZN-ABCDEFGH23 · zbývá 13/, /čeká na odeslání smlouvy/, /peníze se vracejí/]);
    await expect(page.locator("#account-logout-all")).toBeVisible();
    await page.locator("#account-history").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "test-results/screenshots/history.png" });
    await expect(items.getByRole("link")).toHaveCount(1);
    await items.getByRole("link").click();

    await expect(page).toHaveURL(/odstoupeni\.html$/);
    await expect(page.getByLabel("Číslo objednávky")).toHaveValue("ZN-ABCDEFGH23");
    await expect(page.getByLabel("E-mail")).toHaveValue("anna@example.org");
    await page.getByRole("button", { name: "Potvrdit odstoupení od smlouvy" }).click();
    expect(orders).toEqual([]);
    await page.getByLabel("Jméno a příjmení").fill("Anna Nováková");
    await page.screenshot({ path: "test-results/screenshots/withdraw.png", fullPage: true });
    await page.getByRole("button", { name: "Potvrdit odstoupení od smlouvy" }).click();
    await expect(page.getByRole("heading", { name: "Odstoupení jsem přijal" })).toBeFocused();
    await expect(page.locator("#withdraw-text")).toContainText("ZN-ABCDEFGH23");
    await page.screenshot({ path: "test-results/screenshots/withdrawn.png", fullPage: true });
    expect(orders).toEqual([
      { path: "billing/withdraw", body: { order: "ZN-ABCDEFGH23", name: "Anna Nováková", email: "anna@example.org", lang: "cs" } },
    ]);
  });

  test("gives another way to step back when sending fails", async ({ page }) => {
    await signedIn(page, {}, {}, "en");
    await page.route("https://ai.invalid/api/billing/withdraw", (route) =>
      route.request().method() === "OPTIONS" ? route.fallback() : route.fulfill({ status: 429, headers: cors, json: { error: "rate_limit" } }),
    );
    await page.goto("./odstoupeni.html");
    await page.getByLabel("Order number").fill("a pack in December");
    await page.getByLabel("Full name").fill("Anna Nováková");
    await page.getByLabel("E-mail for").fill("anna@example.org");
    await page.getByRole("button", { name: "Confirm the withdrawal" }).click();
    await expect(page.getByRole("alert")).toContainText("Sending failed");
    await expect(page.getByLabel("Order number")).toHaveValue("a pack in December");
  });

  test("shows a subscriber what they have and leads to the payments", async ({ page }) => {
    const orders = await signedIn(page, { plan: "sub_monthly", credits: 7, customer: true, subscribed: true }, {}, "en");
    await page.goto("./#zaplaceno");
    await expect(page.locator("#account-plan")).toHaveText("Teacher · songs left in packs: 7");
    await expect(page.locator("#account-status")).toContainText("Thank you");
    await expect(page.locator("#account-offers button")).toHaveText(["Pack of 20 songs · 89 CZK one-off", "Gift voucher — 20 songs · 89 CZK one-off"]);
    await page.locator("#account-portal").click();
    await expect(page).toHaveURL("https://checkout.invalid/");
    expect(orders.map((o) => o.path)).toEqual(["billing/portal"]);
  });

  test("offers more songs when the free ones are used, and next month to a subscriber", async ({ page }) => {
    const access = { remaining: 0, subscribed: false };
    await signedIn(page, {}, access);
    await page.goto("./");
    await expect(page.locator("#more-text")).toContainText("Další si můžeš koupit");
    await expect(page.locator("#more-button")).toBeHidden();
    await page.locator("#more-sign-in").click();
    await expect(page.locator("#account-offers button")).toHaveCount(4);
    access.subscribed = true;
    await page.reload();
    await expect(page.locator("#more-text")).toContainText("Nové přibudou s dalším měsícem");
    await expect(page.locator("#more-sign-in")).toBeHidden();
    await expect(page.locator("#more-button")).toBeHidden();
  });
});
