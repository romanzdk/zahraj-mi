import type { Melody, MelodyNote } from "./melody";

export type ChordMap = Record<number, string | null>;
const roots = ["C","C#","D","Eb","E","F","F#","G","Ab","A","Bb","B"];
const pc = (n: number) => ((n % 12) + 12) % 12;
const root = (symbol: string) => roots.indexOf(symbol.replace(/m$/, ""));
export const validChord = (value: unknown): value is string => typeof value === "string" && root(value) >= 0;

export function transposeChord(symbol: string, shift: number) {
  return roots[pc(root(symbol) + shift)] + (symbol.endsWith("m") ? "m" : "");
}

export function chordMidiNotes(symbol: string, transpose: number) {
  if (!validChord(symbol)) return [];
  const bass = 43 + pc(root(symbol) + transpose - 7);
  return [bass, bass + (symbol.endsWith("m") ? 3 : 4), bass + 7];
}

export function detectKey(notes: MelodyNote[]) {
  const profile = Array<number>(12).fill(0);
  for (const n of notes) profile[pc(n.midi)] += n.duration;
  const total = profile.reduce((a,b) => a+b, 0);
  let best = -Infinity;
  let key = "C";
  for (const minor of [false, true]) {
    const scale = minor ? [0,2,3,5,7,8,10] : [0,2,4,5,7,9,11];
    roots.forEach((name, tonic) => {
      let score = scale.reduce((sum, step) => sum + profile[pc(tonic + step)], 0);
      score += profile[tonic] * 0.3 + profile[pc(tonic + 7)] * 0.15;
      if (notes.length && pc(notes[0].midi) === tonic) score += total * 0.06;
      if (notes.length && pc(notes.at(-1)!.midi) === tonic) score += total * 0.18;
      if (score > best) {
        best = score;
        key = name + (minor ? "m" : "");
      }
    });
  }
  return key;
}

export function commonChords(key: string) {
  const pattern = key.endsWith("m") ? ["Cm","Fm","Gm","Ab","Eb","Bb"] : ["C","F","G","Am","Dm","Em"];
  return pattern.map(symbol => transposeChord(symbol, root(key)));
}

export function melodyKey(m: Pick<Melody, "notes" | "majorFifths">) {
  return m.majorFifths === undefined ? detectKey(m.notes) : roots[pc(7 * m.majorFifths)];
}

export function suggestChords(m: Pick<Melody, "notes" | "measureCount" | "majorFifths">, key = melodyKey(m)) {
  const candidates = commonChords(key).map(symbol => ({ symbol, tones: chordMidiNotes(symbol, 0).map(pc) }));
  const bars = Array.from({ length: m.measureCount }, () => [] as MelodyNote[]);
  for (const n of m.notes) bars[n.measure].push(n);
  return bars.map(notes => {
    let best = 0;
    let chord: string | null = null;
    for (const { symbol, tones } of candidates) {
      const score = notes.reduce((sum, n, i) => sum + (tones.includes(pc(n.midi)) ? n.duration * (i ? 1 : 1.25) : 0), 0);
      if (score > best) {
        chord = symbol;
        best = score;
      }
    }
    return chord;
  });
}

export function pulses(bars: Pick<MelodyNote, "measure" | "start" | "duration">[], chords: (string | null)[], transpose: number, beatType: number) {
  const beat = 4 / beatType;
  return bars.flatMap(bar => {
    const chord = chords[bar.measure];
    if (!chord) return [];
    const pitches = chordMidiNotes(chord, transpose);
    const events = [];
    for (let i = 0; i < 4 && i * beat < bar.duration; i++) {
      events.push({
        start: bar.start + i * beat,
        duration: Math.min(beat * (i ? 0.45 : 0.85), bar.duration - i * beat),
        pitches: i ? pitches.slice(1) : pitches,
        velocity: i ? 0.16 : 0.28,
      });
    }
    return events;
  });
}
