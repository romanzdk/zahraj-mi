import { pulses, suggestChords } from "./chords";
import { timeline, type Melody } from "./melody";
import { SAMPLES, type PlayOptions } from "./player";

const rate = 44100;

export async function encodeMp3(pcm: Float32Array): Promise<Blob> {
  const { Mp3Encoder } = await import("@breezystack/lamejs");
  const encoder = new Mp3Encoder(1, rate, 128);
  const frames: BlobPart[] = [];
  for (let i = 0; i < pcm.length; i += 1152) {
    const samples = Int16Array.from(pcm.subarray(i, i + 1152), v => 32767 * Math.max(-1, Math.min(1, v)));
    frames.push(new Uint8Array(encoder.encodeBuffer(samples)));
    if (frames.length % 128 === 0) await new Promise(resolve => setTimeout(resolve, 0));
  }
  frames.push(new Uint8Array(encoder.flush()));
  return new Blob(frames, { type: "audio/mpeg" });
}

function samplePitch(name: string) {
  return 12 * (Number(name.at(-1)) + 1) + "C D EF G A B".indexOf(name[0]) + Number(name.includes("s"));
}

export async function renderMp3(m: Melody, options: PlayOptions) {
  const { instrument, tempo, transpose, fromMeasure, toMeasure, repeats } = options;
  const { notes, bars, length } = timeline(m, fromMeasure, toMeasure, repeats);
  const quarter = 60 / tempo;
  const seconds = length * quarter;
  // Ten minutes of mono float PCM alone takes about 106 MB before encoding.
  if (!Number.isFinite(seconds) || seconds > 600) throw new RangeError();
  const ctx = new OfflineAudioContext(1, Math.ceil((seconds + 0.3) * rate), rate);
  const backing = options.accompaniment ? pulses(bars, options.chords ?? suggestChords(m), transpose, m.beatType) : [];
  const events = [
    ...notes.map(note => ({ ...note, pitch: note.midi + transpose, voice: instrument, velocity: 1 })),
    ...backing.flatMap(event => event.pitches.map(pitch => ({ ...event, pitch, voice: "piano" as const }))),
  ].map(event => {
    const { pitch, voice } = event;
    const name = SAMPLES[voice].reduce((a, b) => Math.abs(samplePitch(a) - pitch) <= Math.abs(samplePitch(b) - pitch) ? a : b);
    return { ...event, path: `${voice}/${name}.mp3`, midi: samplePitch(name) };
  });
  const buffers = new Map<string, AudioBuffer>();
  await Promise.all([...new Set(events.map(e => e.path))].map(async name => {
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}samples/${name}`);
      if (response.ok) buffers.set(name, await ctx.decodeAudioData(await response.arrayBuffer()));
    } catch {
      // A missing recording falls back to a sine tone for this pitch.
    }
  }));
  for (const { start: at, duration, pitch, velocity, path, midi } of events) {
    const start = at * quarter;
    const end = start + duration * quarter * 0.95;
    const gain = ctx.createGain();
    gain.connect(ctx.destination);
    const buffer = buffers.get(path);
    const source = buffer
      ? new AudioBufferSourceNode(ctx, { buffer, playbackRate: 2 ** ((pitch - midi) / 12) })
      : new OscillatorNode(ctx, { frequency: 440 * 2 ** ((pitch - 69) / 12) });
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(velocity * (buffer ? 0.8 : 0.2), Math.min(start + 0.005, end));
    gain.gain.setTargetAtTime(0, end, 0.025);
    source.connect(gain);
    source.start(start);
    source.stop(end + 0.15);
  }
  return encodeMp3((await ctx.startRendering()).getChannelData(0));
}
