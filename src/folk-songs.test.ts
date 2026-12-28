// @vitest-environment jsdom
import { expect, it } from "vitest";
import { melodyKey, suggestChords, validChord } from "./chords";
import { folkSongs } from "./folk-songs";
import { parseMusicXml } from "./melody";

it("offers eight distinct songs", () => {
  expect(folkSongs).toHaveLength(8);
  expect(new Set(folkSongs.map(song => song.id)).size).toBe(8);
});

it.each(folkSongs)("plays $title in complete bars with lyrics and chords", song => {
  const melody = parseMusicXml(song.xml);
  expect(melody.title).toBe(song.title);
  expect(melody.notes.length).toBeGreaterThan(0);
  expect(melodyKey(melody) + " dur").toBe(song.key);
  expect(melody.tempo).toBe(song.tempo);
  expect(`${melody.beatsPerMeasure}/${melody.beatType}`).toBe(song.meter);
  expect(song.lyrics.trim()).toBeTruthy();
  const chords = suggestChords(melody);
  expect(chords).toHaveLength(melody.measureCount);
  expect(chords.every(validChord)).toBe(true);
  const doc = new DOMParser().parseFromString(song.xml, "application/xml");
  for (const bar of doc.querySelectorAll("measure")) {
    const durations = [...bar.querySelectorAll("duration")].map(node => Number(node.textContent));
    expect(durations.reduce((a, b) => a + b, 0)).toBe(melody.beatsPerMeasure * 2);
  }
});
