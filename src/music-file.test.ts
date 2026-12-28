import { expect, it } from "vitest";
import { zipSync, strToU8 } from "fflate";
import { MusicFileLimit, readMusicXmlFile } from "./music-file";
import { PdfSizeLimit, pdfPages } from "./pdf";

const mxl = (entries: Record<string, Uint8Array>) => new File([Uint8Array.from(zipSync(entries))], "song.mxl");

it("reads plain and compressed scores", async () => {
  const xml = "<score-partwise/>";
  await expect(readMusicXmlFile(new File([xml], "song.xml"))).resolves.toBe(xml);
  await expect(readMusicXmlFile(mxl({ "song.xml": strToU8(xml) }))).resolves.toBe(xml);
});

it("rejects oversized inputs before reading them", async () => {
  for (const [name, size] of [["song.xml", 5], ["song.mxl", 2]] as const) {
    await expect(readMusicXmlFile({ name, size: size * 1024 ** 2 + 1 } as File)).rejects.toThrow(MusicFileLimit);
  }
  await expect(pdfPages({ size: 20 * 1024 ** 2 + 1 } as File)).rejects.toThrow(PdfSizeLimit);
});

it("limits total expanded bytes and entry count, including non-score files", async () => {
  const chunk = new Uint8Array(3 * 1024 ** 2);
  await expect(readMusicXmlFile(mxl({ "song.xml": chunk, other: chunk }))).rejects.toThrow(MusicFileLimit);
  const many = Object.fromEntries(Array.from({ length: 51 }, (_, i) => [i, new Uint8Array()]));
  await expect(readMusicXmlFile(mxl(many))).rejects.toThrow(MusicFileLimit);
});

it("rejects archives without a score", async () => {
  await expect(readMusicXmlFile(mxl({ "META-INF/container.xml": new Uint8Array() }))).rejects.toThrow();
});
