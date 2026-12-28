import { deflateSync, inflateSync, strToU8 } from "fflate";
import { validChord, type ChordMap } from "./chords";
import { parseMusicXml } from "./melody";

export interface SharedSong {
  title: string;
  xml: string;
  tempo: number;
  transpose: number;
  accompaniment: boolean;
  lyrics?: string;
  chords?: ChordMap;
}

const maxSize = 256 * 1024;
const maxUrl = 32000;
const fields = new Set(["v", "title", "xml", "tempo", "transpose", "accompaniment", "lyrics", "chords"]);
const integer = (n: number, min: number, max: number) => Number.isInteger(n) && n >= min && n <= max;

function validate(song: SharedSong & { v: number }) {
  if (!song || song.v !== 1 || Object.keys(song).some(key => !fields.has(key)) ||
      typeof song.title !== "string" || song.title.length > 256 ||
      typeof song.xml !== "string" || song.xml.length > maxSize ||
      (song.lyrics !== undefined && (typeof song.lyrics !== "string" || song.lyrics.length > 32000)) ||
      !integer(song.tempo, 30, 220) || !integer(song.transpose, -24, 24) ||
      typeof song.accompaniment !== "boolean") throw new TypeError();

  // Allow the standard MusicXML doctype, but never expand custom entities or render linked content.
  if (/<!ENTITY|<!DOCTYPE[^>]*\[|<\?xml-stylesheet/i.test(song.xml)) throw new TypeError();
  const doc = new DOMParser().parseFromString(song.xml, "application/xml");
  if (doc.documentElement.localName !== "score-partwise" || doc.querySelector("parsererror")) throw new TypeError();
  for (const el of doc.getElementsByTagName("*")) {
    if (/^(script|style|image|credit-image|link|svg|iframe|object|embed)$/i.test(el.localName) ||
        [...el.attributes].some(a => /^(on|href$|src$|style$)/i.test(a.localName))) throw new TypeError();
    if (/^(beats|beat-type|staves|staff|octave|alter|fifths|divisions|duration)$/.test(el.localName)) {
      const n = Number(el.textContent);
      const limit = el.localName === "duration" || el.localName === "divisions" ? 1000000 : 32;
      if (!integer(n, ["alter","fifths","octave"].includes(el.localName) ? -12 : 1, limit)) throw new TypeError();
    }
  }
  const m = parseMusicXml(song.xml);
  if (!m.notes.length || m.measureCount > 512 || !(m.length > 0 && m.length <= 8192) ||
      !integer(m.beatsPerMeasure, 1, 32) || !integer(m.beatType, 1, 32) ||
      m.notes.some(n => !integer(n.midi, 0, 127) || !(n.start >= 0 && n.duration > 0 && n.duration <= 128))) throw new TypeError();
  if (song.chords !== undefined) {
    if (!song.chords || typeof song.chords !== "object" || Array.isArray(song.chords)) throw new TypeError();
    for (const [index, symbol] of Object.entries(song.chords)) {
      if (String(Number(index)) !== index || !integer(Number(index), 0, m.measureCount - 1) ||
          (symbol !== null && !validChord(symbol))) throw new TypeError();
    }
  }
  return song;
}

export function shareUrl(song: SharedSong, base: string) {
  const raw = strToU8(JSON.stringify(validate({ ...song, v: 1 })));
  if (raw.length > maxSize) throw new RangeError();
  const compressed = deflateSync(raw, { level: 9 });
  if (compressed.length > maxUrl) throw new RangeError();
  const url = new URL(base);
  url.search = "";
  url.hash = "s=" + btoa(String.fromCharCode(...compressed)).replaceAll("+","-").replaceAll("/","_").replace(/=+$/, "");
  if (url.href.length > maxUrl) throw new RangeError();
  return url.href;
}

export function decodeShare(hash: string) {
  if (hash.length > maxUrl || !/^#s=[\w-]+$/.test(hash)) throw new TypeError();
  const data = atob(hash.slice(3).replaceAll("-","+").replaceAll("_","/"));
  // fflate truncates at the output capacity. One extra byte distinguishes overflow from an exact fit.
  const raw = inflateSync(Uint8Array.from(data, c => c.charCodeAt(0)), { out: new Uint8Array(maxSize + 1) });
  if (raw.length > maxSize) throw new RangeError();
  return validate(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
}

export async function drawQr(canvas: HTMLCanvasElement, link: string) {
  if (link.length > 2953) throw new RangeError();
  const { toCanvas } = await import("qrcode");
  await toCanvas(canvas, link, { errorCorrectionLevel: "L", scale: 5, margin: 4 });
  canvas.style.removeProperty("width");
  canvas.style.removeProperty("height");
}
