// @vitest-environment jsdom
import { describe, expect, it } from "vitest";
import { aiMelodyToMusicXml, mergeAiMelodies, type AiMeasure, type AiMelody } from "./ai";
import { Editor } from "./editor";
import { hasRepeats, parseMusicXml, timeline } from "./melody";
import { melodyToMidi } from "./midi";
import { endingNumbers } from "./repeats";

const note = "<note><pitch><step>C</step><octave>4</octave></pitch><duration>1</duration><type>quarter</type></note>";
const F = '<barline location="left"><repeat direction="forward"/></barline>';
const B = '<barline location="right"><repeat direction="backward"/></barline>';
const open = (n: string) => `<barline location="left"><ending number="${n}" type="start"/></barline>`;
const close = (n: string, back = false, type = "stop") =>
  `<barline location="right"><ending number="${n}" type="${type}"/>${back ? '<repeat direction="backward"/>' : ""}</barline>`;
const sound = (attr: string) => `<direction><direction-type><words> </words></direction-type><sound ${attr}/></direction>`;
const words = (text: string) => `<direction><direction-type><words>${text}</words></direction-type></direction>`;

const song = (...bars: string[]) => parseMusicXml(
  `<score-partwise><part-list/><part id="P1">${bars.map(b => `<measure>${b.replace("*", note)}</measure>`).join("")}</part></score-partwise>`);
/** Played measures, counted from 1. */
const played = (m: ReturnType<typeof song>, from = 1, to = m.measureCount, repeats = true) =>
  timeline(m, from - 1, to - 1, repeats).bars.map(b => b.measure + 1).join(" ");

describe("playing order", () => {
  it.each<[string, string[], string, string]>([
    ["no signs", ["*", "*"], "1 2", "1 2"],
    ["back to the beginning", ["*", "*" + B, "*"], "1 2 1 2 3", "1 2 3"],
    ["one repeated measure", ["*", F + "*" + B, "*"], "1 2 2 3", "1 2 3"],
    ["two repeats in a row", [F + "*", "*" + B, F + "*", "*" + B], "1 2 1 2 3 4 3 4", "1 2 3 4"],
    ["second repeat without a start sign", ["*" + B, "*" + B], "1 1 2 2", "1 2"],
    ["three times", [F + "*", '*<barline><repeat direction="backward" times="3"/></barline>'], "1 2 1 2 1 2", "1 2"],
    ["signs written on the neighbouring side", ['*<barline location="right"><repeat direction="forward"/></barline>', "*",
      '<barline location="left"><repeat direction="backward"/></barline>*'], "1 2 2 3", "1 2 3"],
    ["two endings", [F + "*", open("1") + "*" + close("1", true), open("2") + "*" + close("2"), "*"], "1 2 1 3 4", "1 3 4"],
    ["long endings", ["*", open("1") + "*", "*" + close("1", true), open("2") + "*", "*" + close("2", false, "discontinue"), "*"],
      "1 2 3 1 4 5 6", "1 4 5 6"],
    ["only the first ending is marked", ["*", open("1") + "*" + close("1", true), "*"], "1 2 1 3", "1 3"],
    ["repeat sign missing at the first ending", ["*", open("1") + "*" + close("1"), open("2") + "*" + close("2")], "1 2 1 3", "1 3"],
    ["both endings close with a repeat sign", ["*", open("1") + "*" + close("1", true), open("2") + "*" + close("2", true), "*"],
      "1 2 1 3 4", "1 3 4"],
    ["three passes, 1. 2. together", ["*", open("1, 2") + "*" + close("1, 2", true), open("3") + "*" + close("3"), "*"],
      "1 2 1 2 1 3 4", "1 3 4"],
    ["three separate endings", ["*", open("1") + "*" + close("1", true), open("2") + "*" + close("2", true), open("3") + "*" + close("3")],
      "1 2 1 3 1 4", "1 4"],
    ["two sections with endings", ["*", open("1") + "*" + close("1", true), open("2") + "*" + close("2"),
      F + "*", open("1") + "*" + close("1", true), open("2") + "*" + close("2")], "1 2 1 3 4 5 4 6", "1 3 4 6"],
    ["D.C.", ["*", "*" + sound('dacapo="yes"')], "1 2 1 2", "1 2"],
    ["D.C. al Fine", ["*", "*" + sound('fine="yes"'), "*", "*" + sound('dacapo="yes"')], "1 2 3 4 1 2", "1 2 3 4"],
    ["D.C. al Fine in words", ["*" + words("Fine"), "*" + words("D.C. al Fine")], "1 2 1", "1 2"],
    ["D.C. does not take repeats again", ["*" + B, "*" + sound('fine="yes"'), "*" + sound('dacapo="yes"')], "1 1 2 3 1 2", "1 2 3"],
    ["D.C. uses the last ending", ["*", open("1") + "*" + close("1", true), open("2") + "*" + sound('fine="yes"') + close("2"),
      "*" + sound('dacapo="yes"')], "1 2 1 3 4 1 3", "1 3 4"],
    ["D.S. al Fine", ["*", sound('segno="s"') + "*", "*" + sound('fine="yes"'), "*" + sound('dalsegno="s"')], "1 2 3 4 2 3", "1 2 3 4"],
    ["D.S. al Coda", [sound('segno="s"') + "*", "*" + sound('tocoda="c"'), "*" + sound('dalsegno="s"'), sound('coda="c"') + "*", "*"],
      "1 2 3 1 2 4 5", "1 2 3 4 5"],
    ["coda signs without playback data", ["*", "*<direction><direction-type><coda/></direction-type></direction>", "*" + words("D.C. al Coda"),
      "<direction><direction-type><coda/></direction-type></direction>*"], "1 2 3 1 2 4", "1 2 3 4"],
    ["D.S. without a segno", ["*", "*" + sound('dalsegno="s"')], "1 2", "1 2"],
  ])("%s", (_, bars, withRepeats, without) => {
    const m = song(...bars);
    expect(played(m)).toBe(withRepeats);
    expect(played(m, 1, m.measureCount, false)).toBe(without);
    expect(hasRepeats(m)).toBe(withRepeats !== m.measureStarts.map((_, i) => i + 1).join(" "));
  });

  it("respects the selected measures", () => {
    const m = song("*", F + "*", "*", open("1") + "*" + close("1", true), open("2") + "*" + close("2"), "*");
    expect(played(m, 1, 3)).toBe("1 2 3");
    expect(played(m, 3, 6)).toBe("3 4 3 5 6");
    expect(played(m, 2, 4)).toBe("2 3 4");
    expect(played(m, 4, 4)).toBe("4");
    expect(played(m, 5, 5)).toBe("5");
    expect(played(m, 4, 4, false)).toBe("4");
    expect(played(m, 1, 4, false)).toBe("1 2 3 4");
    expect(played(m, 5, 6, false)).toBe("5 6");
    expect(played(song("*", "*", "*" + sound('dacapo="yes"')), 2, 3)).toBe("2 3");
  });

  it("keeps the rhythm of a pickup and of a repeat inside a measure", () => {
    const m = parseMusicXml(`<score-partwise><part-list/><part id="P1"><measure><attributes><divisions>1</divisions>
      <time><beats>3</beats><beat-type>4</beat-type></time></attributes>${note}</measure><measure>${note.repeat(3)}</measure>
      <measure>${note.repeat(2)}${B}</measure><measure>${note}</measure></part></score-partwise>`);
    const { notes, length } = timeline(m, 0, 3, true);
    expect(notes.map(n => n.start)).toEqual(Array.from({ length: 13 }, (_, i) => i));
    expect(length).toBe(13);
  });

  it("does not let a tied note ring over a jump", () => {
    const tied = (type: string) => note.replace("<type>", `<tie type="${type}"/><type>`);
    const m = song(tied("start"), open("1") + tied("stop") + close("1", true), open("2") + "*" + close("2"));
    expect(timeline(m, 0, 2, true).notes.map(n => [n.start, n.duration])).toEqual([[0, 2], [2, 1], [3, 1]]);
  });

  it("reads ending numbers", () => {
    expect(["1", "1, 2", "1.2.", "1-3", "", "x", "1-99999999"].map(endingNumbers))
      .toEqual([[1], [1, 2], [1, 2], [1, 2, 3], [], [], [1, 2, 3, 4, 5, 6, 7, 8, 9]]);
  });
});

it("writes the repeats into MIDI only when asked", () => {
  const starts = (b: Uint8Array) => Array.from(b).filter(x => x === 0x90).length;
  const m = song("*", "*" + B);
  expect(starts(melodyToMidi(m))).toBe(4);
  expect(starts(melodyToMidi(m, 0, 90, false))).toBe(2);
});

describe("signs read by the AI", () => {
  const bar = (signs: Partial<AiMeasure> = {}): AiMeasure => ({ notes: [{ pitch: "C4", duration: 4, lyric: "" }], ...signs });
  const melody = (...measures: AiMeasure[]): AiMelody => ({ title: "", keyFifths: 0, beats: 4, beatType: 4, tempo: 0, measures });
  const order = (m: AiMelody) => played(parseMusicXml(aiMelodyToMusicXml(m)));
  it.each<[string, AiMeasure[], string]>([
    ["an answer without signs", [bar(), bar()], "1 2"],
    ["repeat", [bar(), bar({ repeatStart: true }), bar({ repeatEnd: true })], "1 2 3 2 3"],
    ["endings", [bar(), bar({ ending: "1" }), bar({ ending: "1", repeatEnd: true }), bar({ ending: "2" }), bar()], "1 2 3 1 4 5"],
    ["D.C. al Fine", [bar({ sign: "fine" }), bar({ sign: "dc" })], "1 2 1"],
    ["D.S. al Coda", [bar(), bar({ sign: "segno" }), bar({ sign: "toCoda" }), bar({ sign: "ds" }), bar({ sign: "coda" })], "1 2 3 4 2 3 5"],
  ])("%s", (_, measures, expected) => expect(order(melody(...measures))).toBe(expected));

  it("keeps a repeat that goes over two photos", () => {
    expect(order(mergeAiMelodies([melody(bar(), bar({ repeatStart: true })), melody(bar({ repeatEnd: true }))]))).toBe("1 2 3 2 3");
  });
});

describe("editing repeats", () => {
  const xml = `<score-partwise><part-list/><part id="P1">${`<measure>${note}</measure>`.repeat(4)}</part></score-partwise>`;
  const order = (e: Editor) => played(parseMusicXml(e.xml));
  it("adds, reads back, removes and undoes the signs", () => {
    const e = new Editor(xml);
    e.selected = 1;
    e.repeat({ start: true });
    e.selected = 2;
    e.repeat({ end: true });
    expect(order(e)).toBe("1 2 3 2 3 4");
    e.repeat({ ending: "1" });
    e.selected = 3;
    e.repeat({ ending: "2" });
    expect(order(e)).toBe("1 2 3 2 4");
    expect(e.marks.endings).toEqual([2]);
    e.undo();
    expect(e.marks.endings).toEqual([]);
    e.selected = 2;
    e.repeat({ end: false, ending: "" });
    e.selected = 1;
    e.repeat({ start: false });
    expect(order(e)).toBe("1 2 3 4");
    expect(e.xml).not.toContain("barline");
  });

  it("keeps the other signs, the number of passes and the final bar line", () => {
    const e = new Editor(xml.replace("</measure>", '<barline><repeat direction="backward" times="3"/></barline></measure>')
      .replace("</measure></part>", '<barline location="right"><bar-style>light-heavy</bar-style></barline></measure></part>'));
    e.selected = 1;
    e.repeat({ start: true });
    expect(order(e)).toBe("1 1 1 2 3 4");
    expect(e.xml.match(/light-heavy/g)).toHaveLength(2);
  });
});
