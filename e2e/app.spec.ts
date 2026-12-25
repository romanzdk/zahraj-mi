import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { similarity } from "./similarity";

// Ode to Joy as written in public/demo/oda-na-radost.musicxml.
const EXPECTED = [
  71, 71, 72, 74, 74, 72, 71, 69, 67, 67, 69, 71, 71, 69, 69,
  71, 71, 72, 74, 74, 72, 71, 69, 67, 67, 69, 71, 69, 67, 67,
];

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

/** Opens the app and, where coi-serviceworker has to reload the page first, waits for that reload. */
async function open(page: Page): Promise<void> {
  await page.goto("./");
  const coiActive = await page.evaluate(() => "chrome" in window || "netscape" in window);
  if (coiActive) {
    await page.waitForFunction(() => crossOriginIsolated || navigator.serviceWorker?.controller != null, null, { timeout: 20_000 }).catch(() => undefined);
  }
  await page.waitForLoadState("load");
  console.log(`crossOriginIsolated ${await page.evaluate(() => crossOriginIsolated)}`);
}

async function pitches(page: Page): Promise<number[]> {
  const raw = await page.locator("#player-card").getAttribute("data-pitches");
  return (raw ?? "").split(",").filter(Boolean).map(Number);
}

test("demo song loads and plays", async ({ page }) => {
  await open(page);
  await page.locator("[data-lang=cs]").click();
  await expect(page.locator("h1")).toHaveText("Zahraj mi");
  await page.locator("#demo-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await expect(page.locator("#melody-info")).toContainText("30 not");
  await expect(page.locator("#score svg").first()).toBeVisible();
  expect(await pitches(page)).toEqual(EXPECTED);

  await page.screenshot({ path: "test-results/screenshots/desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/screenshots/mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.locator("#voice").selectOption("bass");
  await expect(page.locator("#transpose-value")).not.toHaveText("0");

  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveText("Zastavit");
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveText("Přehrát");
});

test("recognizes notes from the demo image in the browser", async ({ page }) => {
  test.setTimeout(10 * 60_000);
  page.on("console", (msg) => {
    if (msg.type() === "error") console.log(`[browser] ${msg.text()}`);
  });
  const events = await recordEvents(page);
  await open(page);
  await page.locator("#file-input").setInputFiles("public/demo/oda-na-radost.png");
  await expect(page.locator("#player-card:not([hidden]), #status.error").first()).toBeVisible({ timeout: 9 * 60_000 });
  if (await page.locator("#status.error").isVisible()) {
    throw new Error(`${await page.locator("#status-text").textContent()}\n${await page.locator("#status-log").textContent()}`);
  }
  await page.screenshot({ path: "test-results/screenshots/recognized.png", fullPage: true });
  const got = await pitches(page);
  const score = similarity(got, EXPECTED);
  console.log(`recognized ${got.length} notes, similarity ${score.toFixed(3)}: ${got.join(" ")}`);
  expect(score).toBeGreaterThanOrEqual(0.9);
  expect(await events()).toEqual(["rozpoznano"]);
  await expect(page.locator("#library-list li img.song-thumb")).toHaveAttribute("src", /^data:image\/jpeg/);
});

test("tells the user when the page reloaded during recognition", async ({ page }) => {
  await open(page);
  await page.evaluate(() => sessionStorage.setItem("zahraj-mi.recognition", "last step models\ntest"));
  await page.reload();
  await expect(page.locator("#status.error")).toBeVisible();
  await expect(page.locator("#status-log")).toHaveText(/last step models/);
  await page.reload();
  await expect(page.locator("#status")).toBeHidden();
});

test("theme and language switches stick after reload", async ({ page }) => {
  await open(page);
  await page.locator("[data-theme-choice=dark]").click();
  await page.locator("[data-lang=en]").click();
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("[data-theme-choice=dark]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cta .btn")).toHaveText("Contact me");
  await expect(page.locator(".cta .btn")).toHaveAttribute("href", /^mailto:romanzdk@gmail\.com/);

  await page.locator("[data-theme-choice=light]").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator("[data-theme-choice=system]").click();
  await expect(page.locator("[data-theme-choice=system]")).toHaveAttribute("aria-pressed", "true");
});

test("stop stays on screen while the score scrolls with the music", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await open(page);
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await page.locator("#tempo").fill("220");
  await page.locator("#play-button").click();
  await page.waitForFunction(() => scrollY > 300);
  await expect(page.locator("#play-button")).toBeInViewport();
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).not.toHaveClass(/playing/);
});

test("remembers an opened song with its settings after reload", async ({ page }) => {
  await open(page);
  await page.locator("[data-lang=en]").click();
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await expect(page.locator("#library")).toBeHidden();

  await page.locator("#xml-input").setInputFiles("public/demo/oda-na-radost.musicxml");
  await page.locator("#tempo").fill("77");
  await page.locator("#tempo").dispatchEvent("change");
  await page.locator("#transpose-up").click();
  await page.locator("#loop").check();
  await page.reload();

  const songs = page.locator("#library-list li");
  await expect(songs).toHaveCount(1);
  await songs.first().locator(".song-open").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await expect(page.locator("#tempo")).toHaveValue("77");
  await expect(page.locator("#transpose-value")).toHaveText("+1");
  await expect(page.locator("#loop")).toBeChecked();

  await page.locator("#xml-input").setInputFiles("public/demo/oda-na-radost.musicxml");
  await expect(songs).toHaveCount(1);
  await expect(page.locator("#tempo")).toHaveValue("77");
  await expect(page.locator("#status-text")).toContainText("saved settings");

  page.once("dialog", (d) => void d.accept("Ode"));
  await songs.first().locator(".song-rename").click();
  await expect(songs.first().locator(".song-name")).toHaveText("Ode");
  await expect(songs.first().locator(".song-rename")).toBeFocused();
  page.once("dialog", (d) => void d.dismiss());
  await songs.first().locator(".song-delete").click();
  await expect(songs).toHaveCount(1);
  page.once("dialog", (d) => void d.accept());
  await songs.first().locator(".song-delete").click();
  await expect(page.locator("#library")).toBeHidden();
});

test("names an untitled MusicXML song after its file", async ({ page }) => {
  await open(page);
  const xml = readFileSync("public/demo/oda-na-radost.musicxml", "utf8").replace(/<work>.*<\/work>/, "");
  await page.locator("#xml-input").setInputFiles({ name: "Tichá noc.musicxml", mimeType: "text/xml", buffer: Buffer.from(xml) });
  await expect(page.locator("#library-list .song-name")).toHaveText("Tichá noc");
});

test("says so when the browser will not store the song", async ({ page }) => {
  await open(page);
  await page.locator("[data-lang=en]").click();
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("denied", "SecurityError");
    };
  });
  await page.locator("#xml-input").setInputFiles("public/demo/oda-na-radost.musicxml");
  await expect(page.locator("#player-card")).toBeVisible();
  await expect(page.locator("#status.error")).toContainText("could not be saved");
  await expect(page.locator("#library")).toBeHidden();
});

test("a song saved with a removed instrument opens with the piano", async ({ page }) => {
  await open(page);
  const xml = readFileSync("public/demo/oda-na-radost.musicxml", "utf8");
  const settings = { tempo: 90, transpose: 0, voice: "", instrument: "soft", from: 0, to: 0, countIn: false, loop: false };
  await page.evaluate(
    (song) => localStorage.setItem(`zahraj-mi.song.${song.id}`, JSON.stringify(song)),
    { id: "old", name: "Old", createdAt: 1, xml, thumb: null, settings },
  );
  await page.reload();
  await page.locator("#library-list li .song-open").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await expect(page.locator("#instrument")).toHaveValue("piano");
});

test("a tap on play survives a re-render while the finger is down", async ({ page }) => {
  await open(page);
  await page.locator("[data-lang=en]").click();
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await page.locator("#play-button").hover();
  await page.mouse.down();
  await page.locator("#tempo").dispatchEvent("input");
  await page.mouse.up();
  await expect(page.locator("#play-button")).toHaveText("Stop");
});

/** Records GoatCounter events; the no-op setter keeps the real count.js from replacing the stub. */
async function recordEvents(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = [];
    const goatcounter = {};
    Object.defineProperty(goatcounter, "count", {
      get: () => (vars?: { path: string; event?: boolean }) => vars?.event && seen.push(vars.path),
      set: () => {},
    });
    Object.assign(window, { goatcounter, seenEvents: seen });
  });
  return () => page.evaluate(() => (window as unknown as { seenEvents: string[] }).seenEvents);
}

test("counts one playback event per loaded song, the demo separately", async ({ page }) => {
  const events = await recordEvents(page);
  await open(page);
  await page.locator("[data-lang=en]").click();
  const playAndStop = async () => {
    await page.locator("#play-button").click();
    // The count-in shows only once the sound is loaded and playback really runs.
    await expect(page.locator("#countin")).not.toHaveText("");
    await page.locator("#play-button").click();
    await expect(page.locator("#play-button")).toHaveText("Play");
  };

  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await playAndStop();
  await expect.poll(events).toEqual(["prehrano-ukazka"]);
  await playAndStop();
  expect(await events()).toEqual(["prehrano-ukazka"]);

  await page.locator("#xml-input").setInputFiles("public/demo/oda-na-radost.musicxml");
  await expect(page.locator("#library")).not.toHaveAttribute("hidden");
  await playAndStop();
  await expect.poll(events).toEqual(["prehrano-ukazka", "prehrano"]);
});

test("every instrument loads its samples and plays", async ({ page }) => {
  const bad: string[] = [];
  const loaded = new Set<string>();
  page.on("response", (r) => {
    const m = r.url().match(/samples\/(\w+)\//);
    if (!m) return;
    if (r.ok()) loaded.add(m[1]);
    else bad.push(`${r.status()} ${r.url()}`);
  });
  page.on("requestfailed", (r) => bad.push(r.url()));
  await open(page);
  await page.locator("[data-lang=en]").click();
  await page.locator("#demo-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  const ids = await page.locator("#instrument option").evaluateAll((os) => os.map((o) => (o as HTMLOptionElement).value));
  for (const id of ids) {
    await page.locator("#instrument").selectOption(id);
    await page.locator("#play-button").click();
    await expect(page.locator("#play-button")).toHaveText("Stop");
    await page.locator("#play-button").click();
    await expect(page.locator("#play-button")).toHaveText("Play");
  }
  expect(bad).toEqual([]);
  expect([...loaded].sort()).toEqual([...ids].sort());
});

test("stop works while an instrument is still loading", async ({ page }) => {
  let release = () => {};
  const gate = new Promise<void>((r) => (release = r));
  await page.route("**/samples/violin/**", async (route) => {
    await gate;
    await route.continue();
  });
  await open(page);
  await page.locator("[data-lang=en]").click();
  await page.locator("#demo-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await page.locator("#instrument").selectOption("violin");
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveText("Stop");
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveText("Play");
  release();
  await page.waitForTimeout(1000);
  await expect(page.locator("#play-button")).toHaveText("Play");
});

test("says so when an instrument cannot be loaded", async ({ page }) => {
  await page.route("**/samples/organ/**", (route) => route.fulfill({ status: 404 }));
  await open(page);
  await page.locator("[data-lang=en]").click();
  await page.locator("#demo-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await page.locator("#instrument").selectOption("organ");
  await page.locator("#play-button").click();
  await expect(page.locator("#status-text")).toContainText("could not be loaded");
  await expect(page.locator("#play-button")).toHaveText("Play");
  await page.locator("#instrument").selectOption("piano");
  await expect(page.locator("#status")).toBeHidden();
});

test("privacy page loads without CSP violations", async ({ page }) => {
  await page.goto("./privacy.html");
  await expect(page.locator("h1").first()).toHaveText("Ochrana osobních údajů");
});
