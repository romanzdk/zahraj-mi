import type { Page } from "@playwright/test";

/** Only the other language has a button, so there is nothing to click when the page already uses this one. */
export async function setLanguage(page: Page, lang: "cs" | "en"): Promise<void> {
  const button = page.locator(`[data-lang=${lang}]`);
  if (await button.isVisible()) await button.click();
}

export async function openMoreSettings(page: Page): Promise<void> {
  await page.locator("#more-settings > summary").click();
}

/** Records GoatCounter events; the no-op setter keeps the real count.js from replacing the stub. */
export async function recordEvents(page: Page): Promise<() => Promise<string[]>> {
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
