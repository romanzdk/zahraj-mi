// Signing in against a mocked Worker. Needs a build with VITE_AI_API_URL=https://ai.invalid and VITE_AUTH_ENABLED=true.
import { expect, test, type Page } from "@playwright/test";
import { recordEvents } from "./helpers";

const cors = {
  "Access-Control-Allow-Origin": "http://localhost:4173",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Visitor, X-Turnstile",
};

/** The Worker's accounts: `signedIn` can be changed by the test, `errors` answer instead. */
async function mockAccounts(page: Page, errors: Record<string, [number, string]> = {}) {
  const worker = { signedIn: false, admin: false, calls: [] as { path: string; body: unknown; human?: string }[] };
  await page.route("https://ai.invalid/api/**", (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const path = new URL(request.url()).pathname.replace("/api/", "");
    worker.calls.push({ path, body: request.postDataJSON(), human: request.headers()["x-turnstile"] });
    const answer = (status: number, json?: object) => route.fulfill({ status, headers: cors, ...(json ? { json } : {}) });
    if (errors[path]) return answer(errors[path][0], { error: errors[path][1] });
    switch (path) {
      case "me":
        return answer(200, { remaining: 3, siteKey: "site-key", ...(worker.signedIn ? { account: true } : {}) });
      case "auth/me":
        return worker.signedIn ? answer(200, { email: "anna@example.org", ...(worker.admin ? { admin: true } : {}) }) : answer(401, { error: "unauthorized" });
      case "auth/verify":
        worker.signedIn = true;
        return answer(204);
      case "auth/logout":
        worker.signedIn = false;
        return answer(204);
      default:
        return answer(200, { sent: true });
    }
  });
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `window.turnstile = { render: (el, o) => { setTimeout(() => o.callback("human")); return "id"; }, remove() {} };`,
    }),
  );
  await page.addInitScript(() => localStorage.setItem("lang", "cs"));
  return worker;
}

const posts = (worker: { calls: { path: string }[] }, path: string) => worker.calls.filter((c) => c.path === path);

for (const width of [320, 360, 390]) {
  test(`the header fits one row at ${width} px in both languages`, async ({ page }) => {
    await mockAccounts(page);
    await page.setViewportSize({ width, height: 700 });
    await page.goto("./");
    for (const other of ["English", "Čeština"]) {
      const language = page.getByRole("button", { name: other, exact: true });
      await expect(language).toBeVisible();
      await expect(page.locator("#account-open")).toBeVisible();
      const tops = await page.locator(".tools .btn:visible").evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top));
      expect(new Set(tops).size).toBe(1);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
      await language.click();
    }
  });
}

test("a visitor who does not sign in is not asked about", async ({ page }) => {
  const worker = await mockAccounts(page);
  await page.goto("./");
  await expect(page.locator("#account-open")).toHaveText("Přihlásit se");
  await expect(page.locator("#account")).toBeHidden();
  expect(worker.calls).toEqual([]);
});

test("sends a link, and the waiting tab notices the sign-in", async ({ page }) => {
  const worker = await mockAccounts(page);
  await page.goto("./");
  await page.locator("#account-open").click();
  await page.locator("#account-email").fill("anna@example.org");
  await page.screenshot({ path: "test-results/screenshots/account.png" });
  await page.getByRole("button", { name: "Poslat přihlašovací odkaz" }).click();
  await expect(page.locator("#account-title")).toHaveText("Mrkni do e-mailu");
  await expect(page.locator("#account-sent-to")).toHaveText("anna@example.org");
  await expect(page.locator("#account-resend")).toBeDisabled();
  expect(posts(worker, "auth/magic-link")).toEqual([{ path: "auth/magic-link", body: { email: "anna@example.org", lang: "cs" }, human: "human" }]);

  worker.signedIn = true;
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator("#account-user")).toHaveText("anna@example.org");
});

test("only the owner's account links to the overview", async ({ page }) => {
  const worker = await mockAccounts(page);
  worker.signedIn = worker.admin = true;
  await page.addInitScript(() => localStorage.setItem("signedIn", "1"));
  await page.goto("./");
  await expect(page.locator("#account-open")).toHaveText("Účet");
  await page.locator("#account-open").click();
  await page.getByRole("link", { name: "Přehled provozu" }).click();
  await expect(page).toHaveURL(/prehled\.html$/);
});

test("a sign-in link needs a click, then signs in and out", async ({ page }) => {
  const worker = await mockAccounts(page);
  const events = await recordEvents(page);
  await page.goto("./#prihlaseni=abc_DEF-1");
  await expect(page.locator("#account-title")).toHaveText("Ještě jedno kliknutí");
  expect(new URL(page.url()).hash).toBe("");
  expect(posts(worker, "auth/verify")).toHaveLength(0);
  await page.locator("#account-finish").click();
  await expect(page.locator("#account-user")).toHaveText("anna@example.org");
  expect(await events()).toEqual(["prihlaseno"]);
  await expect(page.locator("#account-admin")).toBeHidden();
  expect(posts(worker, "auth/verify")[0]).toMatchObject({ body: { token: "abc_DEF-1", lang: "cs" } });
  await expect(page.locator("#ai-remaining")).toHaveText("Z účtu ti zbývá písniček: 3.");

  await page.reload();
  await expect(page.locator("#account-open")).toHaveText("Účet");
  await page.locator("#account-open").click();
  await page.locator("#account-logout").click();
  await expect(page.locator("#account-status")).toHaveText("Účet je odhlášený.");
  await expect(page.locator("#account-open")).toHaveText("Přihlásit se");
});

test("a used link offers a new one", async ({ page }) => {
  await mockAccounts(page, { "auth/verify": [401, "bad_link"] });
  await page.goto("./#prihlaseni=old");
  await page.locator("#account-finish").click();
  await expect(page.locator("#account-status")).toContainText("Nech si poslat nový");
  await expect(page.locator("#account-email")).toBeVisible();
});

test("explains too many attempts", async ({ page }) => {
  await mockAccounts(page, { "auth/magic-link": [429, "rate_limit"] });
  await page.goto("./");
  await page.locator("#account-open").click();
  await page.locator("#account-email").fill("anna@example.org");
  await page.locator("#account-email").press("Enter");
  await expect(page.locator("#account-status")).toContainText("za 15 minut");
});

test("comes back from Google signed in, or with an explanation", async ({ page }) => {
  const worker = await mockAccounts(page);
  await page.goto("./#prihlaseni-zruseno");
  await expect(page.locator("#account-status")).toContainText("nedokončilo");
  await page.locator("#account-google").click();
  await expect.poll(() => posts(worker, "auth/google").length).toBe(1);

  worker.signedIn = true;
  await page.goto("./#ucet");
  await expect(page.locator("#account-user")).toHaveText("anna@example.org");
});

test("speaks English too", async ({ page }) => {
  await mockAccounts(page);
  await page.goto("./");
  await page.locator('[data-lang="en"]').click();
  await expect(page.locator("#account-open")).toHaveText("Sign in");
  await page.locator("#account-open").click();
  await expect(page.locator("#account-login")).toContainText("3 more free songs");
});
