// @vitest-environment jsdom
import { expect, it } from "vitest";
import { Editor } from "./editor";
import { GUESS_COLOR, parseMusicXml } from "./melody";

const xml = '<score-partwise><part><measure><note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note></measure></part></score-partwise>';
it("edits pitch, duration and meter and undoes changes exactly", () => {
  const e = new Editor(xml);
  e.shift(1);
  expect(e.xml).toContain("<alter>1</alter>");
  e.shift(-12);
  e.insert();
  e.duration(1.5);
  e.meter("6/8");
  const m = parseMusicXml(e.xml);
  expect(m.notes.map(n => [n.midi,n.duration])).toEqual([[49,1],[49,1.5]]);
  expect([m.beatsPerMeasure,m.beatType]).toEqual([6,8]);
  expect(e.xml).toContain("<type>quarter</type><dot");
  e.remove();
  expect(parseMusicXml(e.xml).notes).toHaveLength(1);
  while (e.canUndo) e.undo();
  expect(e.xml).toBe(xml);
});

it("clears the guess colour of the corrected measure only, undo brings it back", () => {
  const note = `<note color="${GUESS_COLOR}"><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration></note>`;
  const guessed = `<score-partwise><part><measure>${note}${note}</measure><measure>${note}</measure></part></score-partwise>`;
  const coloured = (s: string) => s.split(GUESS_COLOR).length - 1;
  for (const edit of [(e: Editor) => e.shift(1), (e: Editor) => e.duration(2), (e: Editor) => e.insert(), (e: Editor) => e.remove()]) {
    const e = new Editor(guessed);
    edit(e);
    expect(coloured(e.xml)).toBe(1);
    e.undo();
    expect(coloured(e.xml)).toBe(3);
  }
});

it("preserves other note lengths when adding a sixteenth, then deletes to a rest", () => {
  const e = new Editor(xml);
  e.insert();
  e.duration(0.25);
  expect(parseMusicXml(e.xml).notes.map(n => n.duration)).toEqual([1, 0.25]);
  e.selected = 0;
  e.remove();
  expect(parseMusicXml(e.xml).notes[0].start).toBe(1);
  expect(e.xml).toContain("<rest");
});

it("replaces an existing signature without adding a duplicate", () => {
  const e = new Editor(xml);
  e.meter("2/4");
  e.meter("4/4");
  expect(e.xml.match(/<time>/g)).toHaveLength(1);
  expect(parseMusicXml(e.xml).beatsPerMeasure).toBe(4);
});

it("keeps selection inside the song without adding undo steps", () => {
  const editor = new Editor(xml);
  editor.insert();
  editor.select(-1);
  expect(editor.selected).toBe(0);
  editor.select(2);
  expect(editor.selected).toBe(1);
  editor.undo();
  expect(editor.notes).toHaveLength(1);
  expect(editor.selected).toBe(0);
});
