import { pulses, suggestChords } from "./chords";
import * as Tone from "tone";
import { timeline, loopEnd, type Melody, type MelodyNote } from "./melody";

const octaves = (notes: string[], from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => notes.map((n) => `${n}${from + i}`)).flat();

/** Sample files in public/samples/<instrument>/; Tone.Sampler pitch-shifts the notes in between. */
// Violin notes below G3 are cello recordings: a violin cannot go lower, but bass voices do.
export const SAMPLES = {
  piano: octaves(["C", "Ds", "Fs", "A"], 1, 7),
  flute: ["C4", "E4", "A4", "C5", "E5", "A5", "C6", "E6", "A6", "C7"],
  guitar: ["E2", "Gs2", "C3", "E3", "Gs3", "C4", "E4", "Gs4", "C5"],
  violin: ["E2", "G2", "C3", "E3", "G3", "C4", "E4", "A4", "C5", "E5", "A5", "C6", "E6"],
  organ: octaves(["C", "Fs"], 2, 5).concat("C6"),
};

export type InstrumentId = keyof typeof SAMPLES;

// Volume measured on the first second of a middle note against the piano. Held instruments get a
// short release, or fast notes ring into each other and the pitch change is hard to hear.
const SOUND: Partial<Record<InstrumentId, { volume: number; release: number }>> = {
  flute: { volume: -10, release: 0.2 },
  guitar: { volume: -3, release: 1 },
  violin: { volume: -8, release: 0.2 },
  organ: { volume: -9, release: 0.15 },
};

export interface PlayOptions {
  tempo: number;
  transpose: number;
  instrument: InstrumentId;
  countIn: boolean;
  loop: boolean;
  accompaniment: boolean;
  chords?: (string | null)[];
  repeats: boolean;
  fromMeasure: number;
  toMeasure: number;
}

export interface PlayerEvents {
  onNote?: (note: MelodyNote, index: number) => void;
  onCountIn?: (beat: number) => void;
  onEnd?: () => void;
}

type AudioSessionNavigator = Navigator & { audioSession?: { type: string } };

/** iPhone silent mode mutes Web Audio unless the page says it plays media. */
function startAudio(): Promise<void> {
  const session = (navigator as AudioSessionNavigator).audioSession;
  if (session && session.type !== "playback") session.type = "playback";
  return Tone.start();
}

export class Player {
  private voices = new Map<InstrumentId | "backing", Promise<Tone.Sampler>>();
  private click: Tone.MembraneSynth | null = null;
  private events: PlayerEvents = {};
  private playing = false;
  /** Bumped by every stop(), so a play() still waiting for samples knows it was cancelled. */
  private run = 0;

  setEvents(events: PlayerEvents): void {
    this.events = events;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  private voice(id: InstrumentId, slot: InstrumentId | "backing" = id): Promise<Tone.Sampler> {
    const cached = this.voices.get(slot);
    if (cached) return cached;
    const v = new Promise<Tone.Sampler>((resolve, reject) => {
      const sampler = new Tone.Sampler({
        urls: Object.fromEntries(SAMPLES[id].map((n) => [n.replace("s", "#"), `${n}.mp3`])),
        baseUrl: `${import.meta.env.BASE_URL}samples/${id}/`,
        ...(SOUND[id] ?? { volume: 0, release: 1 }),
        onload: () => resolve(sampler),
        onerror: (err) => {
          sampler.dispose();
          reject(err);
        },
      }).toDestination();
    });
    // After reset() a newer load may hold this id; a late failure must not evict it.
    v.catch(() => this.voices.get(slot) === v && this.voices.delete(slot));
    this.voices.set(slot, v);
    return v;
  }

  async preload(id: InstrumentId): Promise<void> {
    await this.voice(id);
  }

  /** Plays one pitch, e.g. the starting note to sing from. */
  async playPitch(midi: number, instrument: InstrumentId, seconds = 1.2): Promise<void> {
    await startAudio();
    const v = await this.voice(instrument);
    v.triggerAttackRelease(Tone.Frequency(midi, "midi").toFrequency(), seconds);
  }

  async play(melody: Melody, opts: PlayOptions): Promise<void> {
    this.stop();
    const run = this.run;
    this.playing = true;
    let v: Tone.Sampler;
    let backing: Tone.Sampler | undefined;
    try {
      await startAudio();
      [v, backing] = await Promise.all([
        this.voice(opts.instrument),
        opts.accompaniment ? this.voice("piano", "backing") : undefined,
      ]);
    } catch (err) {
      if (run === this.run) this.playing = false;
      throw err;
    }
    if (run !== this.run) return;
    if (!this.click) {
      this.click = new Tone.MembraneSynth({ octaves: 2, pitchDecay: 0.01 }).toDestination();
      this.click.volume.value = -8;
    }
    const click = this.click;

    const transport = Tone.getTransport();
    transport.cancel();
    transport.bpm.value = opts.tempo;
    const quarter = 60 / opts.tempo;

    const { notes, bars, length: sectionEnd } = timeline(melody, opts.fromMeasure, opts.toMeasure, opts.repeats);
    const beatLength = 4 / melody.beatType;
    const countInLength = opts.countIn ? melody.beatsPerMeasure * beatLength : 0;
    const end = opts.loop ? loopEnd(notes, 0, sectionEnd, beatLength) : sectionEnd;

    if (opts.countIn) {
      for (let b = 0; b < melody.beatsPerMeasure; b++) {
        transport.schedule((time) => {
          click.triggerAttackRelease(b === 0 ? "C3" : "G2", "32n", time);
          Tone.getDraw().schedule(() => this.events.onCountIn?.(b + 1), time);
        }, b * beatLength * quarter);
      }
    }

    if (backing) {
      for (const event of pulses(bars, opts.chords ?? suggestChords(melody), opts.transpose, melody.beatType)) {
        if (event.start >= end) continue;
        const frequencies = event.pitches.map(pitch => Tone.Frequency(pitch, "midi").toFrequency());
        transport.schedule(time => {
          backing.triggerAttackRelease(frequencies, Math.min(event.duration, end - event.start) * quarter, time, event.velocity);
        }, (countInLength + event.start) * quarter);
      }
    }

    notes.forEach((note) => {
      const at = (countInLength + note.start) * quarter;
      const length = Math.max(0.05, Math.min(note.duration, sectionEnd - note.start) * quarter * 0.95);
      const freq = Tone.Frequency(note.midi + opts.transpose, "midi").toFrequency();
      transport.schedule((time) => {
        v.triggerAttackRelease(freq, length, time);
        Tone.getDraw().schedule(() => this.events.onNote?.(melody.notes[note.index], note.index), time);
      }, at);
    });

    const total = (countInLength + end) * quarter;
    if (opts.loop) {
      transport.loop = true;
      transport.loopStart = countInLength * quarter;
      transport.loopEnd = total;
    } else {
      transport.loop = false;
      transport.schedule((time) => {
        Tone.getDraw().schedule(() => {
          this.stop();
          this.events.onEnd?.();
        }, time);
      }, total + 0.3);
    }
    this.playing = true;
    transport.start("+0.05");
  }

  /**
   * iPhone Safari can leave the old audio context silent after the photo picker or a heavy
   * recognition run, even though it reports "running". A fresh context is what a reload gives.
   */
  reset(): void {
    this.stop();
    for (const v of this.voices.values()) void v.then((s) => s.dispose(), () => undefined);
    this.voices.clear();
    this.click?.dispose();
    this.click = null;
    Tone.setContext(new Tone.Context(), true);
  }

  stop(): void {
    this.run++;
    const transport = Tone.getTransport();
    transport.stop();
    transport.cancel();
    // Screen updates already queued would otherwise show up after the stop, or stop the next playback.
    Tone.getDraw().cancel(0);
    transport.loop = false;
    for (const v of this.voices.values()) void v.then((s) => s.releaseAll(), () => undefined);
    this.playing = false;
  }
}
