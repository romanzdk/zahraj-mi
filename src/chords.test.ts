import { expect, it } from "vitest";
import { chordMidiNotes, detectKey, suggestChords, transposeChord, pulses } from "./chords";

const notes = (pitches: number[]) => pitches.map((midi, start) => ({ midi, measure: Math.floor(start / 3), duration: 1, start }));

it.each([[0, "C", "F", "G"], [7, "G", "C", "D"], [5, "F", "Bb", "C"], [2, "D", "G", "A"]] as const)(
  "finds a major cadence transposed by %i", (offset, tonic, subdominant, dominant) => {
    const line = notes([60,64,67,65,69,72,67,71,74,67,64,60].map(n => n + offset));
    expect(detectKey(line)).toBe(tonic);
    expect(suggestChords({ notes: line, measureCount: 4 })).toEqual([tonic, subdominant, dominant, tonic]);
  });
it("recognizes natural minor and keeps voicings low", () => {
  expect(detectKey(notes([69,72,76,77,74,71,69]))).toBe("Am");
  expect(transposeChord("Am", -2)).toBe("Gm");
  expect(chordMidiNotes("C", 0)).toEqual([48,52,55]);
  expect(chordMidiNotes("Am", 3)).toEqual([48,51,55]);
  expect(chordMidiNotes("G", -24)).toEqual([43,47,50]);
});
it("plays repeated bars and skips silent ones", () => {
  const bars = [0,1,0].map((measure,i) => ({ measure, start: i*3, duration: 3 }));
  const events = pulses(bars, ["C", null], 2, 4);
  expect(events.map(e => e.start)).toEqual([0,1,2,6,7,8]);
  expect(events[0].pitches).toEqual([50,54,57]);
});
