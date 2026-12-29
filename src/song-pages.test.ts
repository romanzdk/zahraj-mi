// @vitest-environment jsdom
import { expect, it } from "vitest";
import { songPage } from "../scripts/pages";
import { buildCsp } from "./csp";
import { folkSongs } from "./folk-songs";

it.each(folkSongs)("publishes the full lyrics, score and player link for $title", song => {
  const page = new DOMParser().parseFromString(songPage(song, "/app/", "/app/main.css"), "text/html");
  const url = `https://zahrajnoty.cz/pisnicky/${song.id}/`;
  expect(page.querySelector("link[rel=canonical]")?.getAttribute("href")).toBe(url);
  expect(page.querySelector('meta[property="og:url"]')?.getAttribute("content")).toBe(url);
  expect(page.querySelector("meta[http-equiv]")?.getAttribute("content")).toBe(buildCsp());
  expect(page.querySelector("script:not([src]):not([type='application/ld+json'])")).toBeNull();
  expect(page.querySelector(".verses")?.textContent).toBe(song.lyrics);
  expect(page.querySelector("img")?.getAttribute("src")).toBe("noty.svg");
  expect(page.querySelector(".primary")?.getAttribute("href")).toBe(`/app/#pisen=${song.id}`);
  const [music, crumbs] = JSON.parse(page.querySelector("script[type='application/ld+json']")!.textContent!);
  expect(music).toMatchObject({ "@type": "MusicComposition", name: song.title, lyrics: { text: song.lyrics } });
  expect(crumbs.itemListElement[1].item).toBe(url);
});
