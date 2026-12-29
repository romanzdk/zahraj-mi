import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { recordEvents, openMoreSettings, setLanguage } from "./helpers";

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

async function pitches(page: Page): Promise<number[]> {
  const raw = await page.locator("#player-card").getAttribute("data-pitches");
  return (raw ?? "").split(",").filter(Boolean).map(Number);
}

test("an unavailable demo shows a localized error and allows retry", async ({ page }) => {
  await page.route("**/demo/*.musicxml", route => route.fulfill({ status: 503 }));
  await page.goto("./");
  await setLanguage(page, "cs");
  await page.locator("#demo-button").click();
  await expect(page.locator("#status.error")).toContainText("Ukázku se nepodařilo načíst");
  await expect(page.locator("#demo-button")).toBeEnabled();
  await expect(page.locator("#player-card")).toBeHidden();
});

test("demo song loads and plays", async ({ page }) => {
  await page.goto("./");
  await setLanguage(page, "cs");
  await expect(page.locator("h1")).toHaveText("Zahraj noty");
  await page.locator("#demo-button").click();
  await expect(page.locator("#play-button")).toBeFocused();
  await expect(page.locator("#player-card")).toBeVisible();
  await expect(page.locator("#song-title")).toHaveText("Óda na radost");
  await expect(page.locator("#how-it-works")).toBeHidden();
  await expect(page.locator("#melody-info")).toContainText("30 not");
  await expect(page.locator("#score svg").first()).toBeVisible();
  expect(await pitches(page)).toEqual(EXPECTED);

  await page.screenshot({ path: "test-results/screenshots/desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: "test-results/screenshots/mobile.png", fullPage: true });
  await page.setViewportSize({ width: 1280, height: 720 });

  await page.locator("#voice").selectOption("bass");
  await expect(page.locator("#transpose-value")).not.toHaveText("původní");

  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveText("Zastavit");
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveText("Přehrát");
});

test("theme and language switches stick after reload", async ({ page }) => {
  await page.goto("./");
  await page.locator("[data-theme-choice=dark]").click();
  await setLanguage(page, "en");
  await page.reload();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("[data-theme-choice=dark]")).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".cta .btn")).toHaveText("Write to me");
  await expect(page.locator(".cta .btn")).toHaveAttribute("href", /^mailto:romanzdk@gmail\.com/);

  await page.locator("[data-theme-choice=light]").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");
  await page.locator("[data-theme-choice=system]").click();
  await expect(page.locator("[data-theme-choice=system]")).toHaveAttribute("aria-pressed", "true");
});

test("stop stays on screen while the score scrolls with the music", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("./");
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  const nearBottom = async () => {
    const box = (await page.locator("#play-button").boundingBox())!;
    expect(box.y).toBeGreaterThan(844 - 100);
    expect(box.y + box.height).toBeLessThanOrEqual(844);
  };
  await nearBottom();
  await page.locator("#tempo").fill("220");
  await page.locator("#play-button").click();
  await page.waitForFunction(() => scrollY > 300);
  await expect(page.locator("#play-button")).toBeInViewport();
  await nearBottom();
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).not.toHaveClass(/playing/);
});

test("remembers an opened song with its settings after reload", async ({ page }) => {
  await page.goto("./");
  await setLanguage(page, "en");
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await expect(page.locator("#library")).toBeHidden();

  await page.locator("#xml-input").setInputFiles("public/demo/oda-na-radost.musicxml");
  await page.locator("#tempo").fill("77");
  await page.locator("#tempo").dispatchEvent("change");
  await page.locator("#transpose-up").click();
  await openMoreSettings(page);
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
  await expect(page.locator("#song-title")).toHaveText("Ode");
  await expect(songs.first().locator(".song-rename")).toBeFocused();
  page.once("dialog", (d) => void d.dismiss());
  await songs.first().locator(".song-delete").click();
  await expect(songs).toHaveCount(1);
  page.once("dialog", (d) => void d.accept());
  await songs.first().locator(".song-delete").click();
  await expect(page.locator("#library")).toBeHidden();
});

test("names an untitled MusicXML song after its file", async ({ page }) => {
  await page.goto("./");
  const xml = readFileSync("public/demo/oda-na-radost.musicxml", "utf8").replace(/<work>.*<\/work>/, "");
  await page.locator("#xml-input").setInputFiles({ name: "Tichá noc.musicxml", mimeType: "text/xml", buffer: Buffer.from(xml) });
  await expect(page.locator("#library-list .song-name")).toHaveText("Tichá noc");
});

test("says so when the browser will not store the song", async ({ page }) => {
  await page.goto("./");
  await setLanguage(page, "en");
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
  await page.goto("./");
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
  await page.goto("./");
  await setLanguage(page, "en");
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await page.locator("#play-button").hover();
  await page.mouse.down();
  await page.locator("#tempo").dispatchEvent("input");
  await page.mouse.up();
  await expect(page.locator("#play-button")).toHaveText("Stop");
});

test("counts one playback event per loaded song, the demo separately", async ({ page }) => {
  const events = await recordEvents(page);
  await page.goto("./");
  await setLanguage(page, "en");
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
  await page.goto("./");
  await setLanguage(page, "en");
  await page.locator("#demo-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await openMoreSettings(page);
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
  await page.goto("./");
  await setLanguage(page, "en");
  await page.locator("#demo-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await openMoreSettings(page);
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
  await page.goto("./");
  await setLanguage(page, "en");
  await page.locator("#demo-button").click();
  await expect(page.locator("#player-card")).toBeVisible();
  await openMoreSettings(page);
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

test("edits a song, undoes an insertion and saves the meter", async ({ page }) => {
  await page.goto("./");
  await setLanguage(page, "en");
  await page.locator("#xml-input").setInputFiles("public/demo/oda-na-radost.musicxml");
  await page.locator("#score svg").first().waitFor();
  await openMoreSettings(page);
  await page.locator("#edit-toggle").click();
  await page.locator('[data-shift="1"]').click();
  await page.locator("#meter").selectOption("3/4");
  await page.locator("#duration").selectOption("0.5");
  await page.locator("#insert-note").click();
  expect(await pitches(page)).toHaveLength(31);
  await page.locator("#undo").click();
  await page.reload();
  await page.locator(".song-open").click();
  await page.locator("#score svg").first().waitFor();
  expect(await pitches(page)).toEqual([72, ...EXPECTED.slice(1)]);
  await openMoreSettings(page);
  await page.locator("#edit-toggle").click();
  await expect(page.locator("#meter")).toHaveValue("3/4");
  await expect(page.locator("#duration")).toHaveValue("0.5");
});

test("downloads a selected measure as MP3 even without samples", async ({ page }) => {
  await page.route("**/samples/**", r => r.abort());
  await page.goto("./");
  await page.locator("#demo-button").click();
  await openMoreSettings(page);
  await page.locator("#to-measure").fill("1");
  const pending = page.waitForEvent("download");
  await page.locator("#download-mp3").click();
  const file = await pending;
  expect(file.suggestedFilename()).toBe("Óda-na-radost.mp3");
  const data = readFileSync(await file.path());
  expect([...data.subarray(0, 2)]).toEqual([255, 251]);
  expect(data.length).toBeGreaterThan(20000);
  expect(data.length).toBeLessThan(80000);
});

function pdfFile(count: number) {
  const pages = Array.from({ length: count }, () =>
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 160] /Resources << >> >>");
  const objects = ["<< /Type /Catalog /Pages 2 0 R >>",
    `<< /Type /Pages /Count ${count} /Kids [${pages.map((_, i) => (i + 3) + " 0 R").join(" ")}] >>`, ...pages];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((obj, i) => {
    const offset = pdf.length;
    pdf += `${i+1} 0 obj\n${obj}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  const start = pdf.length;
  pdf += `xref\n0 ${objects.length+1}\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size ${objects.length+1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF`;
  return { name: "notes.pdf", mimeType: "application/pdf", buffer: Buffer.from(pdf) };
}

test("file inputs are focusable and local PDF preview enforces the page limit", async ({ page }) => {
  await page.goto("./");
  await setLanguage(page, "en");
  for (const id of ["camera-input", "file-input", "xml-input"]) {
    const input = page.locator("#" + id);
    await input.focus();
    await expect(input).toBeFocused();
    await expect(input.locator("..")).toHaveCSS("outline-style", "solid");
  }
  await page.locator("#file-input").setInputFiles(pdfFile(5));
  await expect(page.locator("#status-text")).toContainText("up to 4");
  await page.locator("#file-input").setInputFiles(pdfFile(2));
  await expect(page.locator("#pages img")).toHaveCount(2);
  await expect(page.locator("#page-count")).toContainText("Pages: 2");
});

test("MP3 uses the transposed sample and plays a repeat only when enabled", async ({ page }) => {
  await page.goto("./en/");
  const xml = readFileSync("public/demo/oda-na-radost.musicxml", "utf8")
    .replace("</measure>", '<barline location="right"><repeat direction="backward"/></barline></measure>');
  await page.locator("#xml-input").setInputFiles({ name: "test.musicxml", mimeType: "application/xml", buffer: Buffer.from(xml) });
  await page.locator("#score svg").first().waitFor();
  await openMoreSettings(page);
  await page.locator("#to-measure").fill("1");
  await page.locator("#tempo").fill("120");
  await page.getByRole("button", { name: "A semitone lower" }).click();
  const sample = page.waitForRequest("**/samples/piano/A4.mp3");
  const exportSize = async () => {
    const download = page.waitForEvent("download");
    await page.locator("#download-mp3").click();
    return readFileSync(await (await download).path()).length;
  };
  const full = await exportSize();
  await sample;
  await page.locator("#repeats").uncheck();
  const once = await exportSize();
  // 128 kbit/s, four beats at 120 BPM. The release tail is the same in both files.
  expect(full - once).toBeGreaterThan(31000);
  expect(full - once).toBeLessThan(33000);
});

test("accompaniment, lyrics and rights-gated sharing survive a trip to another library", async ({ page }) => {
  const events = await recordEvents(page);
  await page.goto("./");
  await setLanguage(page, "cs");
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await page.locator("#accompaniment").check();
  const bars = page.locator("#chords select");
  await expect(bars).toHaveCount(8);
  await bars.first().selectOption("G");
  await bars.nth(1).selectOption("-");
  await page.locator("#transpose-up").click();
  await expect(bars.first().locator("option:checked")).toHaveText("Ab");
  await page.locator("#lyrics-panel summary").click();
  const lyrics = "První řádek\n<obrázek> 🎵";
  await page.locator("#lyrics").fill(lyrics);
  await page.locator("#large-text").click();
  await expect(page.locator("#sing-text")).toHaveText(lyrics);
  await page.locator("#larger").click();
  await expect(page.locator("#sing-text")).toHaveCSS("font-size", "56px");
  await page.locator("#sing-play").click();
  await expect(page.locator("#sing-play")).toHaveText("Zastavit");
  await page.locator("#sing-play").click();
  await page.locator("#sing button").last().click();

  await page.locator("#share-button").click();
  await expect(page.locator("#share-link")).toBeHidden();
  await page.locator("#rights").check();
  await expect(page.locator("#qr")).toBeVisible();
  expect(await events()).toContain("sdileno");
  for (const width of [1280, 375]) {
    await page.setViewportSize({ width, height: 812 });
    await expect.poll(() => page.locator("#qr").evaluate(canvas => {
      const dialog = canvas.closest("dialog")!;
      return dialog.scrollWidth <= dialog.clientWidth && canvas.clientWidth <= 260;
    })).toBe(true);
  }
  const link = await page.locator("#share-link").inputValue();
  expect(link).toContain("#s=");
  await page.locator("#rights").uncheck();
  await expect(page.locator("#qr")).toBeHidden();
  await expect(page.locator("#share-link")).toHaveValue("");
  await page.evaluate(() => localStorage.clear());
  await page.goto("about:blank");
  await page.goto(link);
  await expect(page.locator("#shared-banner")).toBeVisible();
  await expect(page.locator(".song-open")).toHaveCount(0);
  await expect(page.locator("#accompaniment")).toBeChecked();
  await expect(page.locator("#transpose-value")).toHaveText("+1");
  await page.locator("#save-shared").click();
  await page.reload();
  await page.locator(".song-open").click();
  await expect(page.locator("#lyrics")).toHaveValue(lyrics);
  await expect(bars.first()).toHaveValue("G");
  await expect(bars.nth(1)).toHaveValue("-");
  await bars.first().selectOption("");
  await expect(bars.first()).toHaveValue("");
});

test("rejects malformed links and exports piano accompaniment behind a flute", async ({ page }) => {
  await page.goto("./#s=not-a-song");
  await setLanguage(page, "en");
  await expect(page.locator("#status-text")).toContainText("invalid");
  await expect(page.locator("#player-card")).toBeHidden();
  await page.locator("#demo-button").click();
  await openMoreSettings(page);
  await page.locator("#instrument").selectOption("flute");
  await page.locator("#to-measure").fill("1");
  await page.locator("#accompaniment").check();
  await page.locator("#chords select").first().selectOption("C");
  const piano = page.waitForRequest("**/samples/piano/C3.mp3");
  const download = page.waitForEvent("download");
  await page.locator("#download-mp3").click();
  await piano;
  expect((await download).suggestedFilename()).toMatch(/\.mp3$/);
});

test("linked manifest installs the app with both icon sizes", async ({ page }) => {
  await page.goto("./");
  const href = await page.locator('link[rel="manifest"]').evaluate(node => (node as HTMLLinkElement).href);
  expect(href).toBe(new URL("manifest.webmanifest", page.url()).href);
  const manifest = await (await page.request.get(href)).json();
  expect(manifest).toMatchObject({ name: "Zahraj noty", start_url: "./", scope: "./", display: "standalone" });
  for (const size of [192, 512]) {
    const src = `./icon-${size}.png`;
    expect(manifest.icons).toContainEqual({ src, sizes: `${size}x${size}`, type: "image/png", purpose: "any maskable" });
    const png = await (await page.request.get(new URL(src, href).href)).body();
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([size, size]);
  }
});

test("folk songs open offline with score, lyrics and piano without AI", async ({ page, context, browserName }) => {
  const calls: string[] = [];
  context.on("request", r => { if (r.url().includes("/api/")) calls.push(r.url()); });
  await page.goto("./");
  await setLanguage(page, "cs");
  await expect(page.locator("#folk-songs button")).toHaveCount(8);
  if (browserName === "chromium") {
    await page.evaluate(async () => {
      await navigator.serviceWorker.register("./sw.js");
      await navigator.serviceWorker.ready;
    });
    await context.setOffline(true);
    await page.reload();
    await expect(page.locator("#offline")).toBeVisible();
    expect(await page.evaluate(async () => {
      const sample = await fetch("./samples/piano/C3.mp3?version=123");
      return sample.ok && !(await caches.match("./samples/piano/C3.mp3?version=123"));
    })).toBe(true);
  }
  await page.locator('[data-song="skakal-pes"]').click();
  await expect(page.locator("#play-button")).toBeFocused();
  await expect(page.locator("#score svg").first()).toBeVisible();
  await expect(page.locator("#lyrics")).toHaveValue(/Skákal pes přes oves/);
  await expect(page.locator("#tempo")).toHaveValue("100");
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveText("Zastavit");
  await page.locator("#play-button").click();
  expect(calls).toEqual([]);
  await context.setOffline(false);
  await expect(page.locator("#offline")).toBeHidden();
});

test("home screen action offers Safari instructions or a single native prompt", async ({ page, browserName }) => {
  await page.goto("./");
  await setLanguage(page, "en");
  const button = page.locator("#install");
  if (browserName === "webkit") {
    await button.click();
    await expect(page.locator("#install-hint")).toContainText("Share");
    await button.click();
    await expect(page.locator("#install-hint")).toBeHidden();
  } else {
    await expect(button).toBeHidden();
    await page.evaluate(() => {
      const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
        prompt: () => { document.body.dataset.prompt = "shown"; },
      });
      window.dispatchEvent(event);
    });
    await button.click();
    await expect(page.locator("body")).toHaveAttribute("data-prompt", "shown");
    await expect(button).toBeHidden();
  }
});

test("upload is primary on desktop and camera on small screens", async ({ page }) => {
  await page.goto("./");
  const primary = page.locator("#dropzone label.primary input");
  await expect(primary).toHaveAttribute("id", await page.evaluate(() => matchMedia("(pointer: coarse)").matches) ? "camera-input" : "file-input");
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(primary).toHaveAttribute("id", "camera-input");
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await expect(page.locator("#score")).toBeInViewport();
  await expect(page.locator("#play-button")).toBeInViewport();
  for (const width of [320, 390, 720]) {
    await page.setViewportSize({ width, height: 640 });
    await expect
      .poll(() =>
        page.evaluate(() => {
          const score = document.getElementById("score")!.getBoundingClientRect();
          const tempo = document.getElementById("tempo")!.getBoundingClientRect();
          return tempo.top - score.bottom;
        }),
      )
      .toBeGreaterThan(0);
  }
});

test("editor arrows select and transpose notes while keeping focus", async ({ page }) => {
  await page.goto("./");
  await page.locator("#demo-button").click();
  await page.locator("#score svg").first().waitFor();
  await openMoreSettings(page);
  await page.locator("#edit-toggle").click();
  const notes = page.locator("#note-list button");
  await notes.first().click();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowRight");
  await expect(notes.nth(1)).toBeFocused();
  await page.keyboard.press("ArrowUp");
  expect((await pitches(page))[1]).toBe(72);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowLeft");
  await expect(notes.first()).toBeFocused();
  await page.locator("#duration").press("ArrowDown");
  expect(await pitches(page)).toEqual(EXPECTED);
});
