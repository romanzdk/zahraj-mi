// Note reading against a mocked Worker and robot check. Needs a build with VITE_AI_API_URL=https://ai.invalid.
import { rmSync, writeFileSync } from "node:fs";
import { expect, test, type Page, type Request, type Route } from "@playwright/test";
import { setLanguage } from "./helpers";

let cspViolations: string[] = [];

test.beforeEach(async ({ page }) => {
  cspViolations = [];
  await page.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (e) => {
      console.error(`CSP violation: ${e.effectiveDirective} blocked ${e.blockedURI || "inline"}`);
    });
  });
  page.on("console", (msg) => {
    if (msg.type() === "error" && /content[- ]security[- ]policy|csp violation/i.test(msg.text())) {
      cspViolations.push(msg.text());
    }
  });
});

test.afterEach(() => {
  expect(cspViolations, "unexpected Content-Security-Policy violations").toEqual([]);
});

const melody = {
  title: "Test",
  keyFifths: 0,
  beats: 3,
  beatType: 4,
  tempo: 100,
  measures: [
    { notes: [{ pitch: "E4", duration: 1, lyric: "Vdál-" }, { pitch: "E4", duration: 0.5, lyric: "ce" }, { pitch: "E4", duration: 0.5, lyric: "stro-" }, { pitch: "F4", duration: 0.5, lyric: "me-" }, { pitch: "G4", duration: 0.5, lyric: "ček" }] },
    { notes: [{ pitch: "B4", duration: 1.5, lyric: "zá-" }, { pitch: "A4", duration: 1.5, lyric: "ří" }] },
  ],
};

const cors = {
  "Access-Control-Allow-Origin": "http://localhost:4173",
  "Access-Control-Allow-Credentials": "true",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Visitor, X-Turnstile",
};
type Reply = { status?: number; json: unknown };
const read = (remaining: number): Reply => ({ json: { melody, model: "test", costUsd: 0.03, seconds: 1, remaining } });
const fail = (status: number, error: string): Reply => ({ status, json: { error } });

/** Answers for the Worker; the last reply repeats. Returns the requests it got. */
async function mockWorker(page: Page, me: Reply, replies: Reply[] = []): Promise<{ me: Request[]; reads: Request[] }> {
  const seen = { me: [] as Request[], reads: [] as Request[] };
  await page.route("https://ai.invalid/api/me", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    seen.me.push(route.request());
    return route.fulfill({ ...me, headers: cors });
  });
  await page.route("https://ai.invalid/api/recognize", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const reply = replies[Math.min(seen.reads.length, replies.length - 1)];
    seen.reads.push(route.request());
    return route.fulfill({ ...reply, headers: cors });
  });
  return seen;
}

/** `outcome` is what the fake Turnstile does once rendered. */
async function mockTurnstile(page: Page, outcome = `o.callback("token-" + ++n)`): Promise<void> {
  await page.route("https://challenges.cloudflare.com/**", (route) =>
    route.fulfill({
      contentType: "text/javascript",
      body: `let n = 0; window.turnstile = { render(el, o) { el.dataset.sitekey = o.sitekey; setTimeout(() => { ${outcome} }); return "w"; }, remove() {} };`,
    }),
  );
}

async function pickPhoto(page: Page): Promise<void> {
  await page.locator("#file-input").setInputFiles("public/demo/oda-na-radost.png");
}

async function pickAnotherPhoto(page: Page): Promise<void> {
  await page.locator("#reset-button").click();
  await pickPhoto(page);
}

async function openCzech(page: Page, path = "./"): Promise<void> {
  await page.goto(path);
  await setLanguage(page, "cs");
}

async function leaveInvite(page: Page): Promise<void> {
  await page.locator("#account-open").click();
  await page.locator("#ai-logout").click();
}

const free = (remaining: number): Reply => ({ json: { remaining, siteKey: "site-key" } });

test("a newcomer reads a photo without signing up", async ({ page }) => {
  await mockTurnstile(page);
  const seen = await mockWorker(page, free(3), [read(2), read(1)]);
  await openCzech(page);
  expect(seen.me).toHaveLength(0);

  await pickPhoto(page);
  await expect(page.locator("#ai-remaining")).toHaveText("Zdarma ti zbývá 3 z 3 písniček.");
  await expect(page.locator("[data-i18n='ai.notice']")).toContainText("Každá přečtená strana ubere 1 písničku");
  expect(seen.reads).toHaveLength(0);
  expect(await page.evaluate(() => localStorage.getItem("visitorId"))).toBeNull();

  await page.locator("#recognize-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await expect(page.locator("#status-text")).toContainText("Zkontroluj noty");
  await expect(page.locator("#ai-remaining")).toHaveText("Zdarma ti zbývá 2 z 3 písniček.");
  expect(await page.locator("#player-card").getAttribute("data-pitches")).toBe("64,64,64,65,67,71,69");
  await expect(page.locator("#melody-info")).toContainText("3/4");
  await expect(page.locator("#library-list li img.song-thumb")).toHaveAttribute("src", /^data:image\/jpeg/);
  await expect(page.locator("#turnstile")).toHaveAttribute("data-sitekey", "site-key");
  await page.screenshot({ path: "test-results/screenshots/ai.png", fullPage: true });

  await expect(page.locator("#recognize-button"), "one more tap must not cost another song").toBeHidden();
  await expect(page.locator("#ai-remaining")).toBeFocused();
  await pickAnotherPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#ai-remaining")).toHaveText("Zdarma ti zbývá 1 z 3 písniček.");
  const visitor = await page.evaluate(() => localStorage.getItem("visitorId"));
  expect(visitor).toMatch(/^[0-9a-f-]{36}$/);
  expect(seen.reads.map((r) => r.headers()["x-visitor"])).toEqual([visitor, visitor]);
  expect(seen.reads.map((r) => r.headers()["x-turnstile"])).toEqual(["token-1", "token-2"]);
});

test("after three songs it offers signing in", async ({ page }) => {
  await mockTurnstile(page);
  await mockWorker(page, free(1), [read(0)]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#more-text")).toContainText("dostaneš zdarma další 3");
  await expect(page.locator("#more-button")).toBeHidden();
  await page.locator("#more-sign-in").click();
  await expect(page.locator("#account-email")).toBeVisible();
});

test("after the songs of an account it offers the pack and counts the interest once", async ({ page }) => {
  await page.addInitScript(() => {
    const seen: string[] = [];
    const goatcounter = {};
    Object.defineProperty(goatcounter, "count", {
      get: () => (vars?: { path: string; event?: boolean }) => vars?.event && seen.push(vars.path),
      set: () => {},
    });
    Object.assign(window, { goatcounter, seenEvents: seen });
  });
  await mockTurnstile(page);
  const seen = await mockWorker(page, { json: { remaining: 1, siteKey: "site-key", account: true } }, [read(0)]);
  await openCzech(page);
  await pickPhoto(page);
  await expect(page.locator("#ai-remaining")).toHaveText("Z účtu ti zbývá písniček: 1.");
  await page.locator("#recognize-button").click();
  await expect(page.locator("#more")).toBeVisible();
  await expect(page.locator("#more-text")).toContainText("20 písniček za 89 Kč");
  await expect(page.locator("#recognize-button")).toBeHidden();
  await expect(page.locator("#player-card")).toBeVisible();
  expect(seen.reads).toHaveLength(1);

  await page.locator("#more-button").click();
  await expect(page.locator("#more-thanks")).toContainText("Koupit balíček zatím nejde");
  await expect(page.locator("#more-button")).toBeHidden();
  await expect(page.locator("#more-thanks")).toBeFocused();
  expect(await page.evaluate(() => (window as unknown as { seenEvents: string[] }).seenEvents)).toEqual(["rozpoznano", "chci-dalsi"]);
  await page.screenshot({ path: "test-results/screenshots/more.png", fullPage: true });
});

test("the demo and MusicXML work with no free songs left", async ({ page }) => {
  await mockWorker(page, free(0));
  await openCzech(page);
  await pickPhoto(page);
  await expect(page.locator("#more")).toBeVisible();
  await page.locator("#xml-input").setInputFiles("public/demo/oda-na-radost.musicxml");
  await expect(page.locator("#melody-info")).toContainText("30 not");
});

for (const [reply, text] of [
  [fail(422, "no_notes"), "žádné noty"],
  [fail(422, "too_long"), "moc not"],
  [fail(502, "model_failed"), "Čtení se nepovedlo"],
  [fail(503, "busy"), "Na čtení not je teď plno"],
  [fail(429, "ip_limit"), "Z tvého připojení"],
  [fail(403, "robot_check"), "nejsi robot"],
] as const) {
  test(`explains ${(reply.json as { error: string }).error} and lets the visitor try again`, async ({ page }) => {
    await mockTurnstile(page);
    await mockWorker(page, free(3), [reply, read(2)]);
    await openCzech(page);
    await pickPhoto(page);
    await page.locator("#recognize-button").click();
    await expect(page.locator("#status.error")).toContainText(text);
    await expect(page.locator("#ai-remaining")).toHaveText("Zdarma ti zbývá 3 z 3 písniček.");
    await expect(page.locator("#recognize-button")).toBeFocused();
    await page.locator("#recognize-button").click();
    await expect(page.locator("#player-card")).toBeVisible();
  });
}

test("a lost connection on the last free song does not claim that all are used", async ({ page }) => {
  await mockTurnstile(page);
  await mockWorker(page, free(1));
  await page.route("https://ai.invalid/api/recognize", (route) => (route.request().method() === "OPTIONS" ? route.fulfill({ status: 204, headers: cors }) : route.abort()));
  await openCzech(page);
  await pickPhoto(page);
  await expect(page.locator("#ai-remaining")).toContainText("1 z 3");
  // The Worker has not noticed the lost connection yet, so the song still counts there.
  const seen = await mockWorker(page, free(0));
  await page.route("https://ai.invalid/api/recognize", (route) => (route.request().method() === "OPTIONS" ? route.fulfill({ status: 204, headers: cors }) : route.abort()));
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status.error")).toContainText("neodpovídá");
  await expect(page.locator("#recognize-button")).toBeVisible();
  await expect(page.locator("#more")).toBeHidden();
  expect(seen.me).toHaveLength(0);
});

test("with no songs left, another photo asks the server again", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("visitorId", "11111111-2222-4333-8444-555555555555"));
  await mockWorker(page, free(0));
  await openCzech(page);
  await expect(page.locator("#more")).toBeVisible();
  await mockWorker(page, free(1));
  await pickPhoto(page);
  await expect(page.locator("#recognize-button")).toBeVisible();
  await expect(page.locator("#more")).toBeHidden();
});

test("a slow upload does not end the reading", async ({ page }) => {
  await mockTurnstile(page);
  await mockWorker(page, free(3));
  let answer = (): void => undefined;
  await page.route("https://ai.invalid/api/recognize", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    await new Promise<void>((resolve) => (answer = resolve));
    return route.fulfill({ ...read(2), headers: cors }).catch(() => undefined);
  });
  await page.clock.install();
  await openCzech(page);
  await pickPhoto(page);
  const sent = page.waitForRequest((r) => r.url().endsWith("/api/recognize") && r.method() === "POST");
  await page.locator("#recognize-button").click();
  await page.clock.runFor(100);
  await sent;
  await page.clock.runFor(200_000);
  answer();
  await expect(page.locator("#status-text")).toContainText("Zkontroluj noty");
});

test("a blocked or failed robot check sends nothing to the Worker", async ({ page }) => {
  await page.route("https://challenges.cloudflare.com/**", (route) => route.abort());
  const seen = await mockWorker(page, free(3), [read(2)]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status.error")).toContainText("nejsi robot");

  await page.unroute("https://challenges.cloudflare.com/**");
  await mockTurnstile(page, `o["error-callback"]("300030")`);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status-log")).toContainText("300030");
  expect(seen.reads).toHaveLength(0);
});

test("without a signal it says so instead of blaming the ad blocker", async ({ page, context }) => {
  await page.route("https://challenges.cloudflare.com/**", (route) => route.abort());
  await mockWorker(page, free(3), [read(2)]);
  await openCzech(page);
  await pickPhoto(page);
  await expect(page.locator("#ai-remaining")).toContainText("3 z 3");
  await context.setOffline(true);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status.error")).toContainText("Zkontroluj připojení");
});

test("the demo is never sent and never costs a song", async ({ page }) => {
  await mockTurnstile(page);
  const seen = await mockWorker(page, free(3), [read(2)]);
  await openCzech(page);
  await page.locator("#demo-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await expect(page.locator("#preview-img")).toBeVisible();
  await expect(page.locator("#recognize-button")).toBeHidden();
  await page.locator("#reset-button").click();
  await pickPhoto(page);
  await expect(page.locator("#recognize-button")).toBeVisible();
  expect(seen.reads).toHaveLength(0);
});

test("on a phone the progress, the songs left and the offer are on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await mockTurnstile(page, `setTimeout(() => o.callback("token"), 1500)`);
  await mockWorker(page, free(2), [read(1), read(0)]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status.working")).toBeInViewport({ ratio: 0.95, timeout: 1400 });
  await expect(page.locator("#status-text")).toContainText("Zkontroluj noty");
  await expect(page.locator("#ai-remaining")).toBeInViewport({ ratio: 0.95 });
  await expect(page.locator("#play-button")).toBeInViewport({ ratio: 0.95 });
  await pickAnotherPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#more")).toBeInViewport({ ratio: 0.95 });
  await expect(page.locator("#status-text")).toBeInViewport({ ratio: 0.95 });
});

test("on a phone with saved songs the photo's read button comes to the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 600 });
  await page.addInitScript(() => {
    const song = (i: number) => ({ id: `s${i}`, name: `Song ${i}`, createdAt: i, xml: `<x${i}/>`, thumb: null });
    for (let i = 0; i < 12; i++) localStorage.setItem(`zahraj-mi.song.s${i}`, JSON.stringify(song(i)));
  });
  await mockWorker(page, free(3));
  await openCzech(page);
  await expect(page.locator("#library-list li")).toHaveCount(12);
  await pickPhoto(page);
  await expect(page.locator("#recognize-button")).toBeInViewport({ ratio: 0.95 });
  await expect(page.locator("#ai-notice")).toBeInViewport({ ratio: 0.95 });
});

test("on a phone a photo picked with no songs left brings the offer to the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await page.addInitScript(() => localStorage.setItem("visitorId", "11111111-2222-4333-8444-555555555555"));
  await mockWorker(page, free(0));
  await openCzech(page);
  await expect(page.locator("#more")).toBeVisible();
  await pickPhoto(page);
  await expect(page.locator("#more")).toBeInViewport({ ratio: 0.95 });
});

test("on a phone a bad invite link says so on the screen", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 664 });
  await mockWorker(page, fail(401, "invalid_code"));
  // Switching to Czech scrolls up to the language button, so the link is opened after it.
  await openCzech(page);
  await page.goto("./?kod=bad-code-22");
  await expect(page.locator("#status.error")).toContainText("Tenhle kód pozvánky neplatí");
  await expect(page.locator("#status.error")).toBeInViewport({ ratio: 0.95 });
});

test("signing out of an invite clears its error", async ({ page }) => {
  await mockWorker(page, { json: { name: "Jana", remaining: 1 } }, [fail(429, "daily_limit")]);
  await openCzech(page, "./?kod=test-code-123");
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status.error")).toBeVisible();
  await leaveInvite(page);
  await expect(page.locator("#status")).toBeHidden();
});

test("a returning visitor with no songs left sees the offer right away", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("visitorId", "11111111-2222-4333-8444-555555555555"));
  await mockWorker(page, free(0));
  await openCzech(page);
  await expect(page.locator("#more")).toBeVisible();
});

test("signing out of an invite shows the free songs again", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("visitorId", "11111111-2222-4333-8444-555555555555"));
  await mockWorker(page, { json: { name: "Jana", remaining: 5 } });
  await openCzech(page, "./?kod=test-code-123");
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
  await mockWorker(page, free(0));
  await leaveInvite(page);
  await expect(page.locator("#more")).toBeVisible();
});

test("says so when the robot check needs a tap, and gives up when it hangs", async ({ page }) => {
  await page.clock.install();
  await mockTurnstile(page, `o["before-interactive-callback"]()`);
  await mockWorker(page, free(3), [read(2)]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await page.clock.runFor(100);
  await expect(page.locator("#status-text")).toContainText("Potvrď");
  await page.clock.runFor(180_000);
  await expect(page.locator("#status.error")).toContainText("nejsi robot");
});

test("a robot check script that never arrives ends with an error", async ({ page }) => {
  await page.clock.install();
  const asked = page.waitForRequest("https://challenges.cloudflare.com/**");
  await page.route("https://challenges.cloudflare.com/**", () => undefined);
  await mockWorker(page, free(3), [read(2)]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await asked;
  await page.clock.runFor(31_000);
  await expect(page.locator("#status.error")).toContainText("nejsi robot");
});

test("a file that is not a picture is refused before anything is sent", async ({ page }) => {
  const seen = await mockWorker(page, free(3), [read(2)]);
  await openCzech(page);
  await page.locator("#file-input").setInputFiles({ name: "x.png", mimeType: "image/png", buffer: Buffer.from("nope") });
  await expect(page.locator("#status.error")).toContainText("neumím otevřít");
  await expect(page.locator("#recognize-button")).toBeHidden();
  expect(seen.reads).toHaveLength(0);
});

test("reading works when the browser blocks storage", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get: () => {
        throw new DOMException("denied", "SecurityError");
      },
    });
  });
  await mockTurnstile(page);
  const seen = await mockWorker(page, free(3), [read(2), read(1)]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#ai-remaining")).toHaveText("Zdarma ti zbývá 2 z 3 písniček.");
  await expect(page.locator("#recognize-button"), "one more tap must not cost another song").toBeHidden();
  await expect(page.locator("#ai-remaining")).toBeFocused();
  await pickAnotherPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#ai-remaining")).toHaveText("Zdarma ti zbývá 1 z 3 písniček.");
  expect(new Set(seen.reads.map((r) => r.headers()["x-visitor"])).size).toBe(1);
});

test("an invite link reads without the robot check and the 3-song limit", async ({ page }) => {
  const outside: string[] = [];
  page.on("request", (r) => r.url().includes("challenges.cloudflare.com") && outside.push(r.url()));
  const seen = await mockWorker(page, { json: { name: "Jana", remaining: 5 } }, [read(4)]);
  await openCzech(page, "./?kod=test-code-123");
  await expect(page.locator("#ai-remaining")).toHaveText("Pozvánka: Jana, dnes zbývá 5.");
  expect(page.url()).not.toContain("kod=");
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await expect(page.locator("#ai-remaining")).toHaveText("Pozvánka: Jana, dnes zbývá 4.");
  expect(seen.me[0].headers()["authorization"]).toBe("Bearer test-code-123");
  expect(seen.reads[0].headers()["authorization"]).toBe("Bearer test-code-123");
  expect(seen.reads[0].headers()["x-visitor"]).toBeUndefined();
  expect(outside).toEqual([]);

  await page.reload();
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
  await leaveInvite(page);
  await expect(page.locator("#ai-remaining")).toBeHidden();
  await expect(page.locator("#ai-invite")).toBeVisible();
});

test("an invite with nothing left today is told so, not offered the pack", async ({ page }) => {
  await mockWorker(page, { json: { name: "Jana", remaining: 0 } }, [fail(429, "daily_limit")]);
  await openCzech(page, "./?kod=test-code-123");
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status.error")).toContainText("Zkus to zítra");
  await expect(page.locator("#more")).toBeHidden();
});

test("an invite link survives a server that is down", async ({ page }) => {
  await page.route("https://ai.invalid/api/me", (route) => route.abort());
  await openCzech(page, "./?kod=test-code-123");
  await expect(page.locator("#status.error")).toContainText("neodpovídá");
  await page.unroute("https://ai.invalid/api/me");
  await mockWorker(page, { json: { name: "Jana", remaining: 5 } });
  await page.goto("./");
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
});

test("a bad invite link opened while the server is down does not lose the invite that works", async ({ page }) => {
  const server = (route: Route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const good = route.request().headers()["authorization"] === "Bearer good-code-1";
    return route.fulfill({ ...(good ? { json: { name: "Jana", remaining: 5 } } : fail(401, "invalid_code")), headers: cors });
  };
  await page.route("https://ai.invalid/api/me", server);
  await openCzech(page, "./?kod=good-code-1");
  await expect(page.locator("#ai-remaining")).toContainText("Jana");

  await page.unroute("https://ai.invalid/api/me");
  await page.route("https://ai.invalid/api/me", (route) => route.abort());
  await page.goto("./?kod=bad-code-22");
  await expect(page.locator("#status.error")).toContainText("neodpovídá");

  await page.unroute("https://ai.invalid/api/me");
  await page.route("https://ai.invalid/api/me", server);
  await page.goto("./");
  await expect(page.locator("#status.error")).toContainText("Tenhle kód pozvánky neplatí");
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
});

test("a bad invite link does not replace the invite that works", async ({ page }) => {
  await page.route("https://ai.invalid/api/me", (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const good = route.request().headers()["authorization"] === "Bearer good-code-1";
    return route.fulfill({ ...(good ? { json: { name: "Jana", remaining: 5 } } : fail(401, "invalid_code")), headers: cors });
  });
  await openCzech(page, "./?kod=good-code-1");
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
  await page.goto("./?kod=bad-code-22");
  await expect(page.locator("#status.error")).toContainText("Tenhle kód pozvánky neplatí");
  await expect(page.locator("#status.error")).toBeInViewport({ ratio: 0.95 });
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
  expect(await page.evaluate(() => localStorage.getItem("aiCode"))).toBe("good-code-1");
});

test("reading while a bad invite link is still being checked keeps the invite that works", async ({ page }) => {
  await page.route("https://ai.invalid/api/me", async (route) => {
    if (route.request().method() === "OPTIONS") return route.fulfill({ status: 204, headers: cors });
    const good = route.request().headers()["authorization"] === "Bearer good-code-1";
    if (!good) await new Promise((resolve) => setTimeout(resolve, 2000));
    return route.fulfill({ ...(good ? { json: { name: "Jana", remaining: 5 } } : fail(401, "invalid_code")), headers: cors });
  });
  await openCzech(page, "./?kod=good-code-1");
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
  let refused = 0;
  page.on("response", (response) => (refused += Number(response.status() === 401)));
  await page.goto("./?kod=bad-code-22");
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect.poll(() => refused).toBeGreaterThan(1);
  await expect(page.locator("#status.error")).toContainText("Tenhle kód pozvánky neplatí");
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
  expect(await page.evaluate(() => localStorage.getItem("aiCode"))).toBe("good-code-1");
});

/** The app parses the melody first, the score drawing second. The demo has another title, so it is drawn. */
const breakDrawing = () => {
  const original = DOMParser.prototype.parseFromString;
  let parsed = 0;
  DOMParser.prototype.parseFromString = function (text, type) {
    if (text.includes("<work-title>Test</work-title>") && ++parsed > 1) throw new Error("cannot draw");
    return original.call(this, text, type);
  };
};

test("a song that can be neither saved nor drawn is not called saved, and the old score goes away", async ({ page }) => {
  await page.addInitScript(breakDrawing);
  await page.addInitScript(() => {
    const original = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key, value) {
      if (value.includes("<score-partwise")) throw new DOMException("full", "QuotaExceededError");
      original.call(this, key, value);
    };
  });
  await mockTurnstile(page);
  await mockWorker(page, free(3), [read(2)]);
  await openCzech(page);
  await page.locator("#demo-button").click();
  await expect(page.locator("#score svg").first()).toBeVisible();
  await pickAnotherPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#ai-remaining")).toBeFocused();
  await expect(page.locator("#status.error")).toContainText("nepodařilo uložit");
  await expect(page.locator("#score svg")).toHaveCount(0);

  await page.locator("#reset-button").click();
  await page.locator("#demo-button").click();
  await expect(page.locator("#score svg").first()).toBeVisible();
});

test("a paid reading is saved even when the notes cannot be drawn", async ({ page }) => {
  await page.addInitScript(breakDrawing);
  await mockTurnstile(page);
  await mockWorker(page, free(3), [read(2)]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status.error")).toContainText("nakreslit");
  await expect(page.locator("#library-list li")).toHaveCount(1);
  await expect(page.locator("#play-button")).toBeVisible();
});

test("a right code closes the dialog and shows the songs left", async ({ page }) => {
  await mockWorker(page, { json: { name: "Jana", remaining: 5 } });
  await openCzech(page);
  await page.locator("#account-open").click();
  await page.locator("#ai-invite summary").click();
  await page.locator("#ai-code").fill("test-code-123");
  await page.locator("#ai-form button").click();
  await expect(page.locator("#account")).toBeHidden();
  await expect(page.locator("#ai-remaining")).toContainText("Jana");
  await expect(page.locator("#ai-remaining")).toBeFocused();
});

test("the robot check fits a narrow phone", async ({ page }) => {
  await mockTurnstile(page, `el.dataset.size = o.size; o.callback("token")`);
  await mockWorker(page, free(3), [read(2)]);
  await page.setViewportSize({ width: 340, height: 700 });
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#turnstile")).toHaveAttribute("data-size", "compact");
});

test("a wrong code is refused", async ({ page }) => {
  await mockWorker(page, fail(401, "invalid_code"));
  await openCzech(page);
  await page.locator("#account-open").click();
  await page.locator("#ai-invite summary").click();
  await page.locator("#ai-code").fill("wrong-code");
  await page.locator("#ai-form button").click();
  await expect(page.locator("#ai-form-error")).toHaveText("Tenhle kód pozvánky neplatí.");
  await page.locator("#account-close").click();
  await setLanguage(page, "en");
  await expect(page.locator("#ai-form-error")).toHaveText("This invite code is not valid.");
  await expect(page.locator("#ai-remaining")).toBeHidden();
});

test("the service worker of the old version goes away", async ({ page }) => {
  const file = "dist/coi-serviceworker.js";
  writeFileSync(file, 'self.addEventListener("install", () => self.skipWaiting()); self.addEventListener("activate", (e) => e.waitUntil(self.clients.claim())); self.addEventListener("fetch", () => {});');
  try {
    // A page without a Content-Security-Policy, which would block the registration.
    await page.goto("./google63d07f5be656bfba.html");
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("coi-serviceworker.js");
      await navigator.serviceWorker.ready;
      await caches.open("homr-web-models");
      await caches.open("another-project");
    });
    await page.goto("./");
    await expect.poll(() => page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length).catch(() => -1)).toBe(0);
    await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller === null).catch(() => false)).toBe(true);
    expect(await page.evaluate(() => caches.keys())).toEqual(["another-project"]);
  } finally {
    rmSync(file);
  }
});

test("joins two photos and retries only the failed page", async ({ page }) => {
  const seen = await mockWorker(page, free(3), [read(2), fail(503, "busy"), read(1)]);
  await mockTurnstile(page);
  await openCzech(page);
  const photo = "public/demo/oda-na-radost.png";
  await page.locator("#file-input").setInputFiles([photo, photo]);
  await expect(page.locator("#pages img")).toHaveCount(2);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#page-count")).toContainText("Hotové strany: 1");
  await page.locator("#recognize-button").click();
  await expect(page.locator("#melody-info")).toContainText("14 not, 4 taktů");
  await expect(page.locator("#library-list li")).toHaveCount(1);
  expect(seen.reads).toHaveLength(3);
});

/** A reading of six measures with the given ones guessed. */
const guessed = (remaining: number, measures: number[], retake = false): Reply => ({
  json: {
    melody: { ...melody, measures: [1, 2, 3, 4, 5, 6].map((n) => ({ ...melody.measures[n % 2], uncertain: measures.includes(n) })) },
    ...{ remaining, retake },
  },
});

test("guessed measures are named and orange", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 700 });
  await mockTurnstile(page);
  await mockWorker(page, free(3), [guessed(2, [1])]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status-text")).toContainText("Takt 1 byl na fotce špatně vidět");
  await expect(page.locator("#status")).toBeInViewport();
  await expect(page.locator("#ai-remaining")).toHaveText("Zdarma ti zbývá 2 z 3 písniček.");
  const orange = page.locator("#score svg [fill='#C2410C' i]");
  await expect(orange.first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("guessed.png"), fullPage: true });
});

test("a badly readable photo asks for another one and does not count", async ({ page }) => {
  await mockTurnstile(page);
  await mockWorker(page, free(3), [guessed(3, [1, 3, 4, 5], true)]);
  await openCzech(page);
  await pickPhoto(page);
  await page.locator("#recognize-button").click();
  await expect(page.locator("#status-text")).toContainText("(takty 1, 3–5)");
  await expect(page.locator("#status-text")).toContainText("Špatná fotka se ti nepočítá");
  await expect(page.locator("#ai-remaining")).toHaveText("Zdarma ti zbývá 3 z 3 písniček.");
  await expect(page.locator("#player-card")).toBeVisible();
});
