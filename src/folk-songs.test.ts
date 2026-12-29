// @vitest-environment jsdom
import { expect, it } from "vitest";
import { melodyKey, suggestChords, validChord } from "./chords";
import { folkSongs } from "./folk-songs";
import { parseMusicXml } from "./melody";
import { shareUrl } from "./share";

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

it.each(folkSongs)("puts every syllable of $title under its own note", song => {
  const doc = new DOMParser().parseFromString(song.xml, "application/xml");
  const sung = [...doc.querySelectorAll("note")].filter(note => !note.querySelector("rest"));
  expect(song.syllables).toEqual(song.lyrics.split("\n\n").map(() => sung.length));
  expect(song.lyrics).not.toContain("|");
});

it.each(folkSongs)("shares $title in a link short enough for a QR code", song => {
  const link = shareUrl({ title: song.title, xml: song.xml, tempo: song.tempo, transpose: 0, accompaniment: false, lyrics: song.lyrics }, "https://zahrajnoty.cz/");
  expect(link.length).toBeLessThanOrEqual(2953);
});
