import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { openMoreSettings, setLanguage } from "./helpers";

const note = (step: string, duration: number) =>
  `<note><pitch><step>${step}</step><octave>4</octave></pitch><duration>${duration}</duration><voice>1</voice></note>`;
const back = '<repeat direction="backward"/>';
// A repeat with two endings; the first one is a short measure.
const xml = `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name>M</part-name></score-part></part-list><part id="P1">
<measure number="1"><attributes><divisions>1</divisions><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>
${note("C", 1)}${note("D", 1)}</measure>
<measure number="2"><barline location="left"><ending number="1" type="start"/></barline>${note("E", 1)}
<barline location="right"><ending number="1" type="stop"/>${back}</barline></measure>
<measure number="3"><barline location="left"><ending number="2" type="start"/></barline>${note("F", 2)}
<barline location="right"><ending number="2" type="stop"/></barline></measure>
<measure number="4">${note("G", 1)}${note("A", 1)}</measure></part></score-partwise>`;

async function load(page: Page, content: string): Promise<void> {
  await page.goto("./");
  await setLanguage(page, "en");
  await page.locator("#xml-input").setInputFiles({ name: "song.musicxml", mimeType: "application/xml", buffer: Buffer.from(content) });
  await page.locator("#score svg").first().waitFor();
  await openMoreSettings(page);
}

/** Where the highlight stood, one entry per stop, as the order of its places in the score. */
async function cursorStops(page: Page): Promise<number[]> {
  await page.evaluate(() => {
    const seen: number[] = [];
    Object.assign(window, { seen });
    const look = () => {
      const cursor = document.querySelector<HTMLElement>("#score img[id^=cursorImg]");
      // Lines of the score are far more than 1 px apart, so the top counts first.
      const x = cursor && cursor.style.display !== "none"
        ? Math.round(parseFloat(cursor.style.top)) * 10_000 + Math.round(parseFloat(cursor.style.left)) : NaN;
      if (Number.isFinite(x) && x !== seen.at(-1)) seen.push(x);
      requestAnimationFrame(look);
    };
    look();
  });
  await page.locator("#play-button").click();
  await expect(page.locator("#play-button")).toHaveText(/Stop/);
  await expect(page.locator("#play-button")).toHaveText(/Play/, { timeout: 15_000 });
  const seen = await page.evaluate(() => (window as unknown as { seen: number[] }).seen);
  const places = [...new Set(seen)].sort((a, b) => a - b);
  return seen.map((x) => places.indexOf(x) + 1);
}

for (const [repeats, width] of [[true, 1280], [false, 1280], [true, 320]] as const) {
  test(`the highlight follows the endings with repeats ${repeats ? "on" : "off"} at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await load(page, xml);
    await page.locator("#count-in").uncheck();
    await page.locator("#tempo").fill("100");
    await page.locator("#repeats").setChecked(repeats);
    expect(await cursorStops(page)).toEqual(repeats ? [1, 2, 3, 1, 2, 4, 5, 6] : [1, 2, 3, 4, 5]);
  });
}

test("a missing repeat can be added in the editor and lengthens the song", async ({ page }) => {
  await load(page, readFileSync("public/demo/oda-na-radost.musicxml", "utf8"));
  await expect(page.locator("#repeats")).toBeHidden();
  const midiSize = async () => {
    const download = page.waitForEvent("download");
    await page.locator("#download-midi").click();
    return readFileSync(await (await download).path()).length;
  };
  const once = await midiSize();
  await page.locator("#edit-toggle").click();
  await page.locator("#note-list button").last().click();
  await page.locator("#repeat-end").check();
  await expect(page.locator("#repeats")).toBeVisible();
  expect(await midiSize()).toBeGreaterThan(once * 1.8);
  await page.locator("#repeats").uncheck();
  expect(await midiSize()).toBe(once);

  await page.reload();
  await page.locator(".song-open").click();
  await page.locator("#score svg").first().waitFor();
  await openMoreSettings(page);
  await expect(page.locator("#repeats")).toBeVisible();
  await expect(page.locator("#repeats")).not.toBeChecked();
  await page.locator("#edit-toggle").click();
  await page.locator("#note-list button").last().click();
  await expect(page.locator("#repeat-end")).toBeChecked();
  await page.locator("#repeat-end").uncheck();
  await expect(page.locator("#repeats")).toBeHidden();
});
