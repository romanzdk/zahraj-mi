// @vitest-environment jsdom
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { SAMPLES } from "./player";
import { buildCsp } from "./csp";
import { applyTranslations, setLang, t, type Key } from "./i18n";

const SITE = "https://zahrajnoty.cz/";
const doc = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html");
const meta = (key: string) =>
  doc.querySelector(`meta[property="${key}"], meta[name="${key}"]`)?.getAttribute("content");

describe("index.html", () => {
  it("renders the Czech hero and accessible labels in the build document", () => {
    const built = doc.cloneNode(true) as Document;
    applyTranslations(built, "cs");
    expect(built.querySelector("#hero-title")?.textContent).toBe("Vyfoť noty, pusť si melodii a zpívej.");
    expect(built.querySelector(".hero-lead")?.textContent).toContain("3 písničky zdarma, bez registrace");
    for (const el of built.querySelectorAll("[data-i18n-label]")) expect(el.getAttribute("aria-label")).toBeTruthy();
  });

  it("loads GoatCounter pinned by its hash, which only works in CORS mode", () => {
    const gc = doc.querySelector("script[data-goatcounter]");
    expect(gc?.getAttribute("data-goatcounter")).toBe("https://zahrajmi.goatcounter.com/count");
    expect(gc?.getAttribute("crossorigin")).toBe("anonymous");
    expect(gc?.getAttribute("src")).toBe("https://gc.zgo.at/count.v4.js");
    expect(gc?.getAttribute("integrity")).toMatch(/^sha384-/);
  });

  it("has absolute canonical and share-preview URLs pointing at existing files", () => {
    expect(doc.querySelector('link[rel="canonical"]')?.getAttribute("href")).toBe(SITE);
    expect(meta("og:url")).toBe(SITE);
    const image = meta("og:image")!;
    expect(image.startsWith(SITE)).toBe(true);
    expect(existsSync(`public/${image.slice(SITE.length)}`)).toBe(true);
    expect(meta("twitter:card")).toBe("summary_large_image");
    expect(meta("og:locale:alternate")).toBeUndefined();
  });

  it("offers every sampled instrument, and every sample file exists", () => {
    const options = [...doc.querySelectorAll("#instrument option")].map((o) => o.getAttribute("value"));
    expect(options).toEqual(Object.keys(SAMPLES));
    for (const [id, notes] of Object.entries(SAMPLES)) {
      for (const note of notes) expect(existsSync(`public/samples/${id}/${note}.mp3`), `${id}/${note}`).toBe(true);
    }
  });

  it("links the third-party notices from the page, which the sample licenses require", () => {
    const href = doc.querySelector('footer a[data-i18n="footer.credits"]')?.getAttribute("href");
    expect(href).toBe("https://github.com/romanzdk/zahraj-mi/blob/main/THIRD_PARTY_NOTICES.md");
    expect(existsSync("THIRD_PARTY_NOTICES.md")).toBe(true);
  });

  it("links the privacy page from the footer and the upload notice, and the page exists", () => {
    for (const key of ["footer.privacyLink", "ai.privacy"]) {
      expect(doc.querySelector(`a[data-i18n="${key}"]`)?.getAttribute("href")).toBe("privacy.html");
    }
    expect(existsSync("public/privacy.html")).toBe(true);
  });

  it("no longer promises that photos stay on the device", () => {
    const text = readFileSync("index.html", "utf8") + readFileSync("src/i18n.ts", "utf8") + readFileSync("public/privacy.html", "utf8");
    expect(text.match(/homr|nikam neodchází|bez serveru|never leaves|never uploaded/i)?.[0]).toBeUndefined();
  });

  it("has valid JSON-LD", () => {
    const ld = JSON.parse(doc.querySelector('script[type="application/ld+json"]')!.textContent!);
    expect(ld["@type"]).toBe("WebApplication");
    expect(ld.url).toBe(SITE);
  });

  it("translates every aria-label instead of hardcoding one language", () => {
    expect(doc.querySelectorAll("[aria-label]:not(svg *):not([aria-label^='+']):not([aria-label^='-'])")).toHaveLength(0);
    for (const el of doc.querySelectorAll<HTMLElement>("[data-i18n-label]")) {
      expect(t(el.dataset.i18nLabel as Key)).not.toBe("");
    }
  });

  it("has a non-empty CS and EN translation for every data-i18n element", () => {
    for (const lang of ["cs", "en"] as const) {
      setLang(lang);
      for (const el of doc.querySelectorAll<HTMLElement>("[data-i18n]")) {
        expect(t(el.dataset.i18n as Key), `${lang}:${el.dataset.i18n}`).not.toBe("");
      }
    }
  });

  it("has a strict Content-Security-Policy and no inline executable scripts", () => {
    const csp = doc.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content");
    expect(csp).toBe(buildCsp());
    const inlineScripts = [...doc.querySelectorAll("script:not([src])")].filter(
      (s) => s.getAttribute("type") !== "application/ld+json",
    );
    expect(inlineScripts).toHaveLength(0);
    expect(existsSync("public/init.js")).toBe(true);

    const privacy = new DOMParser().parseFromString(readFileSync("public/privacy.html", "utf8"), "text/html");
    const privacyCsp = privacy.querySelector('meta[http-equiv="Content-Security-Policy"]')?.getAttribute("content");
    expect(privacyCsp).toContain("default-src 'none'");
  });

  it("mentions AI in the feedback CTA in both languages", () => {
    for (const lang of ["cs", "en"] as const) {
      setLang(lang);
      expect(t("footer.ctaTitle")).toContain("AI");
      expect(t("footer.ctaText")).toContain("AI");
    }
  });
});

describe("localized landing pages", () => {
  for (const language of ["cs", "en"] as const) {
    it(`matches visible FAQ and search metadata in ${language}`, () => {
      const page = doc.cloneNode(true) as Document;
      applyTranslations(page, language);
      const url = SITE + (language === "en" ? "en/" : "");
      expect(page.querySelector("link[rel=canonical]")?.getAttribute("href")).toBe(url);
      for (const code of ["cs", "en", "x-default"]) {
        expect(page.querySelector(`link[hreflang="${code}"]`)?.getAttribute("href")).toBe(SITE + (code === "en" ? "en/" : ""));
      }
      expect(page.querySelectorAll("#faq details")).toHaveLength(4);
      expect(page.querySelector('meta[property="og:url"]')?.getAttribute("content")).toBe(url);
      const faq = JSON.parse(page.querySelector("#faq-data")!.textContent!);
      expect(faq["@type"]).toBe("FAQPage");
      expect(faq.mainEntity).toHaveLength(4);
      page.querySelectorAll("#faq details").forEach((item, index) => {
        expect(faq.mainEntity[index].name).toBe(item.querySelector("summary")!.textContent);
        expect(faq.mainEntity[index].acceptedAnswer.text).toBe(item.querySelector("p")!.textContent);
      });
    });
  }
});
