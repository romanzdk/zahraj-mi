import { playOrder, readMarks, type BarMarks } from "./repeats";

export interface MelodyNote {
  midi: number;
  /** Start in quarter notes from the beginning of the piece. */
  start: number;
  /** Length in quarter notes. */
  duration: number;
  /** 0-based measure index. */
  measure: number;
}

export interface Melody {
  title: string;
  majorFifths?: number;
  notes: MelodyNote[];
  /** Quarter notes per minute. */
  tempo: number;
  beatsPerMeasure: number;
  beatType: number;
  measureCount: number;
  /** Start of every measure in quarter notes. */
  measureStarts: number[];
  /** Repeat signs of every measure. */
  marks: BarMarks[];
  /** End of the last measure (rests included), in quarter notes. */
  length: number;
  /** True when the score had no time signature and it was guessed from the measure lengths. */
  timeGuessed: boolean;
}

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const NOTE_NAMES = ["C", "C♯", "D", "E♭", "E", "F", "F♯", "G", "A♭", "A", "B♭", "B"];

/** Orange that stays readable on white; marks notes the AI only guessed, also in saved songs. */
export const GUESS_COLOR = "#C2410C";

export const DEFAULT_TEMPO = 90;

export function midiToName(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function child(el: Element, name: string): Element | null {
  for (const c of Array.from(el.children)) if (c.localName === name) return c;
  return null;
}

function children(el: Element, name: string): Element[] {
  return Array.from(el.children).filter((c) => c.localName === name);
}

function num(el: Element | null, fallback: number): number {
  const v = el?.textContent ? Number(el.textContent.trim()) : NaN;
  return Number.isFinite(v) ? v : fallback;
}

export function pitchToMidi(pitch: Element): number | null {
  const step = child(pitch, "step")?.textContent?.trim().toUpperCase() ?? "";
  if (!(step in STEPS)) return null;
  const octave = num(child(pitch, "octave"), 4);
  const alter = num(child(pitch, "alter"), 0);
  return (octave + 1) * 12 + STEPS[step] + Math.round(alter);
}

interface RawNote {
  midi: number;
  start: number;
  duration: number;
  measure: number;
  tieStart: boolean;
  tieStop: boolean;
}

/**
 * Turns a MusicXML (score-partwise) document into a single melody line:
 * the first part, the first voice found in it, and the highest note of every chord.
 */
export function parseMusicXml(xml: string): Melody {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) {
    throw new Error("Soubor není platný MusicXML.");
  }
  const root = doc.documentElement;
  if (root.localName === "score-timewise") {
    throw new Error("MusicXML ve formátu score-timewise zatím nepodporujeme.");
  }
  const part = root.getElementsByTagName("part")[0];
  if (!part) throw new Error("V souboru nejsou žádné noty.");

  const title =
    root.getElementsByTagName("work-title")[0]?.textContent?.trim() ||
    root.getElementsByTagName("movement-title")[0]?.textContent?.trim() ||
    "";

  let divisions = 1;
  let tempo: number | null = null;
  let beatsPerMeasure = 4;
  let beatType = 4;
  let timeSeen = false;
  let majorFifths: number | undefined;
  let melodyVoice: string | null = null;
  let measureStart = 0;
  const measureStarts: number[] = [];
  const measureLengths: number[] = [];
  const raw: RawNote[] = [];

  const measures = children(part, "measure");
  measures.forEach((measure, mIndex) => {
    measureStarts.push(measureStart);
    let pos = 0;
    let measureLength = 0;
    let lastNoteStart = 0;

    for (const el of Array.from(measure.children)) {
      switch (el.localName) {
        case "attributes": {
          divisions = num(child(el, "divisions"), divisions) || 1;
          const key = child(el, "key");
          if (mIndex === 0 && key && child(key, "mode")?.textContent?.trim() === "major") {
            const fifths = num(child(key, "fifths"), NaN);
            if (Number.isInteger(fifths) && Math.abs(fifths) <= 7) majorFifths = fifths;
          }
          const time = child(el, "time");
          if (time && !timeSeen) {
            beatsPerMeasure = num(child(time, "beats"), 4);
            beatType = num(child(time, "beat-type"), 4);
            timeSeen = true;
          }
          break;
        }
        case "direction":
        case "sound": {
          const sound = el.localName === "sound" ? el : el.getElementsByTagName("sound")[0];
          const t = sound?.getAttribute("tempo");
          if (tempo === null && t && Number(t) > 0) tempo = Number(t);
          const perMinute = el.getElementsByTagName("per-minute")[0];
          if (tempo === null && perMinute) {
            const bpm = num(perMinute, NaN);
            const unit = el.getElementsByTagName("beat-unit")[0]?.textContent?.trim();
            const factor = unit === "half" ? 2 : unit === "eighth" ? 0.5 : 1;
            if (bpm > 0) tempo = bpm * factor;
          }
          break;
        }
        case "backup":
          pos -= num(child(el, "duration"), 0) / divisions;
          break;
        case "forward":
          pos += num(child(el, "duration"), 0) / divisions;
          measureLength = Math.max(measureLength, pos);
          break;
        case "note": {
          if (child(el, "grace") || child(el, "cue")) break;
          const isChord = child(el, "chord") !== null;
          const duration = num(child(el, "duration"), 0) / divisions;
          const start = isChord ? lastNoteStart : pos;
          if (!isChord) {
            lastNoteStart = pos;
            pos += duration;
            measureLength = Math.max(measureLength, pos);
          }
          const voice = child(el, "voice")?.textContent?.trim() ?? "1";
          const pitch = child(el, "pitch");
          if (!pitch || child(el, "rest")) break;
          if (melodyVoice === null) melodyVoice = voice;
          if (voice !== melodyVoice) break;
          const midi = pitchToMidi(pitch);
          if (midi === null || duration <= 0) break;
          const ties = children(el, "tie").map((t) => t.getAttribute("type"));
          raw.push({
            midi,
            start: measureStart + start,
            duration,
            measure: mIndex,
            tieStart: ties.includes("start"),
            tieStop: ties.includes("stop"),
          });
          break;
        }
      }
    }
    const expected = (beatsPerMeasure * 4) / beatType;
    if (measureLength > 0) measureLengths.push(measureLength);
    measureStart += measureLength > 0 ? measureLength : expected;
  });

  const guessed = timeSeen ? null : guessTime(measureLengths);
  if (guessed) [beatsPerMeasure, beatType] = guessed;

  return {
    title,
    majorFifths,
    notes: toMelodyLine(raw),
    tempo: tempo ?? DEFAULT_TEMPO,
    beatsPerMeasure,
    beatType,
    measureCount: measures.length,
    measureStarts,
    marks: readMarks(measures),
    length: measureStart,
    timeGuessed: guessed !== null,
  };
}

/** The most common measure length, as a time signature: 3 quarters → 3/4, 2.5 quarters → 5/8. */
export function guessTime(lengths: number[]): [number, number] | null {
  const counts = new Map<number, number>();
  for (const l of lengths) {
    const key = Math.round(l * 2) / 2;
    if (key > 0) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  let best = 0;
  let bestCount = 0;
  for (const [length, count] of counts) {
    if (count > bestCount || (count === bestCount && length > best)) {
      best = length;
      bestCount = count;
    }
  }
  if (best === 0) return null;
  return Number.isInteger(best) ? [best, 4] : [best * 2, 8];
}

function toMelodyLine(raw: RawNote[]): MelodyNote[] {
  const byStart = new Map<number, RawNote>();
  for (const n of raw) {
    const key = Math.round(n.start * 1000);
    const prev = byStart.get(key);
    if (!prev || n.midi > prev.midi) byStart.set(key, n);
  }
  const sorted = [...byStart.values()].sort((a, b) => a.start - b.start);

  const out: MelodyNote[] = [];
  let open: (MelodyNote & { tieStart: boolean }) | null = null;
  for (const n of sorted) {
    const continuesTie =
      open !== null && open.tieStart && n.tieStop && n.midi === open.midi &&
      Math.abs(open.start + open.duration - n.start) < 1e-6;
    if (continuesTie && open) {
      open.duration += n.duration;
      open.tieStart = n.tieStart;
      continue;
    }
    if (open) out.push(strip(open));
    open = { midi: n.midi, start: n.start, duration: n.duration, measure: n.measure, tieStart: n.tieStart };
  }
  if (open) out.push(strip(open));

  for (let i = 0; i < out.length - 1; i++) {
    const gap = out[i + 1].start - out[i].start;
    if (out[i].duration > gap) out[i].duration = gap;
  }
  return out;
}

function strip(n: MelodyNote & { tieStart: boolean }): MelodyNote {
  return { midi: n.midi, start: n.start, duration: n.duration, measure: n.measure };
}

/** Where a looped section ends: its written rests, but at least one beat of breath after the last note. */
export function loopEnd(notes: MelodyNote[], sectionStart: number, sectionEnd: number, beat: number): number {
  let lastNoteEnd = sectionStart;
  for (const n of notes) {
    if (n.start < sectionStart - 1e-6 || n.start >= sectionEnd - 1e-6) continue;
    lastNoteEnd = Math.max(lastNoteEnd, Math.min(n.start + n.duration, sectionEnd));
  }
  return Math.max(sectionEnd, lastNoteEnd + beat);
}

export function melodyRange(notes: MelodyNote[]): { low: number; high: number } | null {
  if (notes.length === 0) return null;
  let low = Infinity;
  let high = -Infinity;
  for (const n of notes) {
    low = Math.min(low, n.midi);
    high = Math.max(high, n.midi);
  }
  return { low, high };
}

export function hasRepeats(m: Melody): boolean {
  return playOrder(m.marks, 0, m.measureCount - 1, true).some((bar, i) => bar !== i);
}

/** The selected measures in playing order. Every note keeps its index in the written score for the cursor. */
export function timeline(m: Melody, from: number, to: number, repeats: boolean) {
  from = Math.max(0, Math.min(from, m.measureCount - 1));
  to = Math.max(from, Math.min(to, m.measureCount - 1));
  const notes: (MelodyNote & { index: number })[] = [];
  const bars: Pick<MelodyNote, "measure" | "start" | "duration">[] = [];
  const byMeasure = m.measureStarts.map(() => [] as number[]);
  m.notes.forEach((n, i) => byMeasure[n.measure].push(i));
  const order = playOrder(m.marks, from, to, repeats);
  const barEnd = (bar: number) => m.measureStarts[bar + 1] ?? m.length;
  let length = 0;
  order.forEach((bar, i) => {
    const barStart = m.measureStarts[bar];
    bars.push({ measure: bar, start: length, duration: barEnd(bar) - barStart });
    // A tied note may ring into the following measures, but not over a jump.
    let last = i;
    while (order[last + 1] === order[last] + 1) last++;
    const stop = barEnd(order[last]);
    for (const index of byMeasure[bar]) {
      const n = m.notes[index];
      notes.push({ ...n, index, start: length + n.start - barStart, duration: Math.min(n.duration, stop - n.start) });
    }
    length += barEnd(bar) - barStart;
  });
  return { notes, bars, length };
}
