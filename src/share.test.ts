// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { deflateSync, strToU8 } from "fflate";
import { expect, it } from "vitest";
import { decodeShare, shareUrl } from "./share";

const song = {
  title: "Óda", xml: readFileSync("public/demo/oda-na-radost.musicxml", "utf8"),
  tempo: 91, transpose: -2, accompaniment: true, chords: { 0: "G", 1: null }, lyrics: "Žluťoučký\n🎵",
};
const hash = (patch: object) => "#s=" + Buffer.from(deflateSync(strToU8(JSON.stringify({ v: 1, ...song, ...patch })))).toString("base64url");

it("round trips Czech text and silent bars without forwarding query parameters", () => {
  const url = new URL(shareUrl(song, "https://example.org/app/?kod=private#abc"));
  expect(url.search).toBe("");
  expect(url.hash).toMatch(/^#s=[\w-]+$/);
  expect(decodeShare(url.hash)).toEqual({ ...song, v: 1 });
});
it("rejects bad data before loading the player", () => {
  for (const patch of [{ v: 2 }, { title: [] }, { tempo: 0 }, { transpose: 25 }, { chords: { 99: "Am" } },
    { chords: { 1: "script" } }, { xml: "<x/>" }, { lyrics: "A".repeat(300000) }, { surprise: true },
    { xml: '<!DOCTYPE x [<!ENTITY z "bad">]>' + song.xml }]) {
    expect(() => decodeShare(hash(patch))).toThrow();
  }
  for (const bad of ["#s=@", "#s=abcd", "#s=" + "a".repeat(40000)]) expect(() => decodeShare(bad)).toThrow();
});
it("limits the entire link length", () => {
  expect(() => shareUrl(song, "https://example.org/" + "a".repeat(40000))).toThrow();
});

it("rejects active XML, unrealistic meters and empty scores", () => {
  for (const xml of [
    song.xml.replace("<work>", "<script>alert(1)</script><work>"),
    song.xml.replace("<work>", '<work onclick="bad()">'),
    song.xml.replace(/<beats>.*?<\/beats>/, "<beats>999999</beats>"),
    "<score-partwise><part><measure/></part></score-partwise>",
  ]) expect(() => decodeShare(hash({ xml }))).toThrow();
});

it("keeps a longer song copyable even if a QR code cannot fit it", async () => {
  const { drawQr } = await import("./share");
  const lyrics = Array.from({ length: 3000 }, (_, i) => String(i)).join(" ");
  const url = shareUrl({ ...song, lyrics }, "https://example.org/");
  expect(decodeShare(new URL(url).hash).lyrics).toBe(lyrics);
  await expect(drawQr(document.createElement("canvas"), url)).rejects.toThrow(RangeError);
});
