/** The melody format the model must return. The web app turns it into MusicXML. */
export interface AiNote {
  /** "C4", "F#4", "Bb3" (sounding pitch, key signature already applied) or "rest". */
  pitch: string;
  /** Length in quarter notes: 1 = quarter, 0.5 = eighth, 1.5 = dotted quarter. */
  duration: number;
  /** Syllable of the first verse under this note, "" if none. */
  lyric: string;
}

export const SIGNS = ["", "segno", "coda", "toCoda", "fine", "dc", "ds"] as const;

export interface AiMeasure {
  notes: AiNote[];
  repeatStart: boolean;
  repeatEnd: boolean;
  /** Numbers under the ending bracket, "1" or "1,2"; "" when there is none. */
  ending: string;
  sign: (typeof SIGNS)[number];
  /** Part of the measure is a guess: the model said so, or its lengths do not add up. */
  uncertain: boolean;
}

export interface AiMelody {
  title: string;
  /** Sharps (positive) or flats (negative) in the key signature. */
  keyFifths: number;
  beats: number;
  beatType: number;
  /** Quarter notes per minute, 0 when the page does not say. */
  tempo: number;
  measures: AiMeasure[];
}

export const MELODY_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["title", "keyFifths", "beats", "beatType", "tempo", "measures"],
  properties: {
    title: { type: "string" },
    keyFifths: { type: "integer" },
    beats: { type: "integer" },
    beatType: { type: "integer" },
    tempo: { type: "number" },
    measures: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["repeatStart", "ending", "sign", "notes", "repeatEnd", "uncertain"],
        properties: {
          repeatStart: { type: "boolean" },
          ending: { type: "string" },
          sign: { type: "string", enum: SIGNS },
          notes: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["pitch", "duration", "lyric"],
              properties: {
                pitch: { type: "string" },
                duration: { type: "number" },
                lyric: { type: "string" },
              },
            },
          },
          repeatEnd: { type: "boolean" },
          uncertain: { type: "boolean" },
        },
      },
    },
  },
} as const;

const PITCH = /^([A-G])(##|#|bb|b)?(-?\d)$/;

/** The picture has no notes in it (or none the model could read). */
export class NoNotesError extends Error {}

/** Measures whose lengths do not add up to the time signature, which is how most reading mistakes show. */
export function wrongLengths({ measures, beats, beatType }: AiMelody): boolean[] {
  const full = (beats * 4) / beatType;
  const lengths = measures.map((m) => Math.round(m.notes.reduce((sum, n) => sum + n.duration, 0) * 96) / 96);
  return measures.map((m, i) => {
    const length = lengths[i];
    if (Math.abs(length - full) < 0.02) return false;
    // A length this common is a change of time in the song, not a mistake.
    const same = lengths.filter((l) => l === length).length;
    if (length > 0 && same >= 3 && same >= measures.length / 4) return false;
    const split = m.repeatStart || m.repeatEnd || m.ending || measures[i - 1]?.repeatEnd || measures[i + 1]?.repeatStart;
    return !(length > 0 && length < full && (i === 0 || i === measures.length - 1 || split));
  });
}

/** Checks the model's answer and throws a readable error when it is not a usable melody. */
export function validateMelody(value: unknown): AiMelody {
  const m = value as AiMelody;
  if (!m || typeof m !== "object" || !Array.isArray(m.measures)) throw new Error("answer has no measures");
  if (!Number.isInteger(m.keyFifths) || Math.abs(m.keyFifths) > 7) throw new Error(`bad key signature ${m.keyFifths}`);
  if (!Number.isInteger(m.beats) || m.beats < 1 || m.beats > 16) throw new Error(`bad time signature ${m.beats}`);
  if (![1, 2, 4, 8, 16].includes(m.beatType)) throw new Error(`bad time signature /${m.beatType}`);
  let notes = 0;
  for (const [i, measure] of m.measures.entries()) {
    if (!Array.isArray(measure?.notes)) throw new Error(`measure ${i + 1} has no notes`);
    for (const n of measure.notes) {
      // A note the model could not name must not cost the visitor the whole song.
      if (n.pitch !== "rest" && !PITCH.test(n.pitch)) {
        n.pitch = "rest";
        n.lyric = "";
        measure.uncertain = true;
      }
      if (!(typeof n.duration === "number" && n.duration > 0 && n.duration <= 8)) {
        throw new Error(`measure ${i + 1}: bad duration ${n.duration}`);
      }
      if (n.pitch !== "rest") notes++;
    }
  }
  if (notes === 0) throw new NoNotesError("no notes found");
  // A misread sign must not cost the visitor the whole song.
  const measures = m.measures.map((bar) => ({
    ...bar,
    repeatStart: bar.repeatStart === true,
    repeatEnd: bar.repeatEnd === true,
    ending: [...new Set(String(bar.ending ?? "").match(/[1-9]/g) ?? [])].sort().join(","),
    sign: SIGNS.includes(bar.sign) ? bar.sign : ("" as const),
    uncertain: bar.uncertain === true,
  }));
  const wrong = wrongLengths({ ...m, measures });
  measures.forEach((bar, i) => (bar.uncertain ||= wrong[i]));
  return { ...m, measures, title: String(m.title ?? ""), tempo: m.tempo > 0 && m.tempo < 400 ? m.tempo : 0 };
}
