import { expect, it } from "vitest";
import { encodeMp3 } from "./mp3";

it("encodes PCM into MPEG-1 Layer III frames", async () => {
  const blob = await encodeMp3(Float32Array.from({ length: 44100 }, (_, i) => Math.sin(i / 16) / 2));
  expect(blob.type).toBe("audio/mpeg");
  expect(blob.size).toBeGreaterThan(10000);
  expect([...new Uint8Array(await blob.slice(0, 2).arrayBuffer())]).toEqual([255, 251]);
});
