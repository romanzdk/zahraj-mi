import type { Page } from "@playwright/test";

/** Only the other language has a button, so there is nothing to click when the page already uses this one. */
export async function setLanguage(page: Page, lang: "cs" | "en"): Promise<void> {
  const button = page.locator(`[data-lang=${lang}]`);
  if (await button.isVisible()) await button.click();
}

export async function openMoreSettings(page: Page): Promise<void> {
  await page.locator("#more-settings > summary").click();
}
