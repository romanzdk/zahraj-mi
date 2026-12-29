// Note reading by an AI model behind our Worker (see worker/).
import { bracket } from "./repeats";
import { GUESS_COLOR } from "./melody";
import { cropBoxes, cropScale, type Box } from "./crops";

export interface AiNote {
  pitch: string;
  duration: number;
  lyric: string;
}

/** Repeat signs are missing in answers of an older Worker. */
export interface AiMeasure {
  notes: AiNote[];
  repeatStart?: boolean;
  repeatEnd?: boolean;
  /** "1", "2" or "1,2" under an ending bracket. */
  ending?: string;
  sign?: "" | "segno" | "coda" | "toCoda" | "fine" | "dc" | "ds";
  /** Part of the measure is a guess. */
  uncertain?: boolean;
}

export interface AiMelody {
  title: string;
  keyFifths: number;
  beats: number;
  beatType: number;
  tempo: number;
  measures: AiMeasure[];
}

export interface AiAccess {
  /** Person the invite code belongs to; missing without a code. */
  name?: string;
  remaining: number;
  /** The songs are counted for a signed-in person. */
  account?: boolean;
  /** `remaining` is for today, from a subscription. */
  subscribed?: boolean;
  /** Turnstile key; only visitors without a code need it. */
  siteKey?: string;
}

export const API = (import.meta.env.VITE_AI_API_URL as string | undefined)?.replace(/\/$/, "") ?? "";
const STORAGE_KEY = "aiCode";
/** A code from an invite link that the server has not confirmed yet. */
const NEW_CODE_KEY = "aiCodeNew";
const VISITOR_KEY = "visitorId";
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const TIMEOUT_MS = 30_000;
/** Covers a slow upload of several MB plus the longest the Worker waits for the robot check and the model. */
const READING_TIMEOUT_MS = 300_000;

export function storedCode(): string | null {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
}

/** Keeps the only code that is to be used from now on, or none. */
export function storeCode(code: string | null): void {
  try {
    localStorage.removeItem(NEW_CODE_KEY);
    if (code) localStorage.setItem(STORAGE_KEY, code);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    // storage may be blocked; the code then lasts for this page only
  }
}

export function newCode(): string | null {
  try {
    return localStorage.getItem(NEW_CODE_KEY);
  } catch {
    return null;
  }
}

/** Kept beside the working code, which must not be lost to a mistyped link. */
export function storeNewCode(code: string): void {
  try {
    localStorage.setItem(NEW_CODE_KEY, code);
  } catch {
    // as above
  }
}

let visitor: string | null = null;

/** This browser's random id, by which the Worker counts the free songs. */
function visitorId(create: boolean): string | null {
  try {
    const saved = localStorage.getItem(VISITOR_KEY);
    if (!visitor && saved && UUID.test(saved)) visitor = saved;
  } catch {
    // storage may be blocked; the id then lasts for this page only
  }
  if (!visitor && create) {
    visitor = crypto.randomUUID();
    try {
      localStorage.setItem(VISITOR_KEY, visitor);
    } catch {
      // as above
    }
  }
  return visitor;
}

/** Whether this browser has read a photo without an invite before. */
export const isKnownVisitor = (): boolean => visitorId(false) !== null;

/** Takes #kod=… (also legacy ?kod=… and ?code=…) from an invite link and removes it from the address bar. */
export function codeFromUrl(): string | null {
  const url = new URL(location.href);
  const invite = url.hash.startsWith("#kod=");
  const code = (invite ? new URLSearchParams(url.hash.slice(1)).get("kod") : null)
    ?? url.searchParams.get("kod") ?? url.searchParams.get("code");
  if (code === null) return null;
  if (invite) url.hash = "";
  url.searchParams.delete("kod");
  url.searchParams.delete("code");
  history.replaceState(null, "", url);
  return code.trim() || null;
}

export class AiError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

/** Calls the Worker, with the session cookie where accounts are on. */
export async function call<T>(path: string, headers: Record<string, string>, init: RequestInit = {}, timeoutMs = TIMEOUT_MS): Promise<T> {
  if (!API) throw new AiError("offline", "VITE_AI_API_URL is not set");
  let res: Response;
  // AbortSignal.timeout is missing on iOS 15, where older iPhones end.
  const timeout = new AbortController();
  window.setTimeout(() => timeout.abort(), timeoutMs);
  try {
    res = await fetch(`${API}${path}`, {
      ...init,
      ...(import.meta.env.VITE_AUTH_ENABLED === "true" ? { credentials: "include" as const } : {}),
      headers,
      signal: timeout.signal,
    });
  } catch (err) {
    throw new AiError("offline", String(err));
  }
  const body = (await res.json().catch(() => ({}))) as T & { error?: string; message?: string };
  if (!res.ok) throw new AiError(body.error ?? `http_${res.status}`, body.message ?? body.error ?? `HTTP ${res.status}`);
  return body;
}

function identity(code: string | null, createVisitor: boolean): Record<string, string> {
  if (code) return { Authorization: `Bearer ${code}` };
  const id = visitorId(createVisitor);
  return id ? { "X-Visitor": id } : {};
}

export function checkAccess(code: string | null): Promise<AiAccess> {
  return call<AiAccess>("/api/me", identity(code, false));
}

function toJpeg(bitmap: ImageBitmap, box: Box, scale: number): string {
  const sx = box.x * bitmap.width;
  const sy = box.y * bitmap.height;
  const sw = box.w * bitmap.width;
  const sh = box.h * bitmap.height;
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(sw * scale));
  canvas.height = Math.max(1, Math.round(sh * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new AiError("bad_input", "canvas unavailable");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(bitmap, sx, sy, sw, sh, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.88);
}

/** The whole page (at most 2400 px) plus enlarged strips, which the model reads far better (see crops.ts). */
async function pageAndCrops(image: Blob): Promise<{ image: string; crops: string[] }> {
  const bitmap = await createImageBitmap(image, { imageOrientation: "from-image" }).catch((err: unknown) => {
    throw new AiError("bad_image", String(err));
  });
  try {
    const whole = { x: 0, y: 0, w: 1, h: 1 };
    const page = toJpeg(bitmap, whole, Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height)));
    const crops = cropBoxes().map((box) => toJpeg(bitmap, box, cropScale(box.w * bitmap.width)));
    return { image: page, crops };
  } finally {
    bitmap.close();
  }
}

/** `robotCheck` gives the Turnstile token of a visitor without an invite code. */
export async function recognizeWithAi(
  image: Blob,
  code: string | null,
  robotCheck: () => Promise<string>,
): Promise<{ melody: AiMelody; remaining: number; retake?: boolean }> {
  const images = await pageAndCrops(image);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (!code) {
    try {
      headers["X-Turnstile"] = await robotCheck();
    } catch (err) {
      throw new AiError(navigator.onLine ? "robot_check" : "offline", String(err));
    }
  }
  const result = await call<{ melody: AiMelody; remaining: number; retake?: boolean }>(
    "/api/recognize",
    { ...identity(code, true), ...headers },
    { method: "POST", body: JSON.stringify(images) },
    READING_TIMEOUT_MS,
  );
  return result;
}

const DIVISIONS = 24;
const TYPES: [number, string, boolean][] = [
  [4, "whole", false],
  [3, "half", true],
  [2, "half", false],
  [1.5, "quarter", true],
  [1, "quarter", false],
  [0.75, "eighth", true],
  [0.5, "eighth", false],
  [0.375, "16th", true],
  [0.25, "16th", false],
  [0.125, "32nd", false],
];

const escapeXml = (s: string) => s.replace(/[<>&"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;" })[c]!);

function pitchXml(pitch: string): string {
  const m = /^([A-G])(##|#|bb|b)?(-?\d)$/.exec(pitch);
  if (!m) return "";
  const alter = { "##": 2, "#": 1, bb: -2, b: -1 }[m[2] ?? ""] ?? 0;
  return `<pitch><step>${m[1]}</step>${alter ? `<alter>${alter}</alter>` : ""}<octave>${m[3]}</octave></pitch>`;
}

function direction(content: string, sound: string): string {
  return `<direction placement="above"><direction-type>${content}</direction-type><sound ${sound}/></direction>`;
}

/** Signs before the notes and after them. */
function signXml(sign: AiMeasure["sign"], measures: AiMeasure[]): [string, string] {
  const has = (s: string) => measures.some((m) => m.sign === s);
  const until = has("toCoda") && has("coda") ? " al Coda" : has("fine") ? " al Fine" : "";
  switch (sign) {
    case "segno": return [direction("<segno/>", 'segno="segno"'), ""];
    case "coda": return [direction("<coda/>", 'coda="coda"'), ""];
    case "toCoda": return ["", direction("<words>To Coda</words>", 'tocoda="coda"')];
    case "fine": return ["", direction("<words>Fine</words>", 'fine="yes"')];
    case "dc": return ["", direction(`<words>D.C.${until}</words>`, 'dacapo="yes"')];
    case "ds": return ["", direction(`<words>D.S.${until}</words>`, 'dalsegno="segno"')];
    default: return ["", ""];
  }
}

/** Turns the model's melody into MusicXML, so the score view and player treat it like any other score. */
export function aiMelodyToMusicXml(m: AiMelody): string {
  let continuing = false;
  const bars = m.measures.map(({ ending, repeatEnd }) => ({ endings: ending ?? "", end: !!repeatEnd }));
  const measures = m.measures.map((measure, i) => {
    const open = measure.uncertain ? `<note color="${GUESS_COLOR}">` : "<note>";
    const notes = measure.notes.map((n) => {
      const duration = Math.max(1, Math.round(n.duration * DIVISIONS));
      const type = TYPES.find(([q]) => Math.abs(q - n.duration) < 1e-6);
      const typeXml = type ? `<type>${type[1]}</type>${type[2] ? "<dot/>" : ""}` : "";
      if (n.pitch === "rest") return `${open}<rest/><duration>${duration}</duration><voice>1</voice>${typeXml}</note>`;
      let lyricXml = "";
      const text = n.lyric.trim();
      if (text) {
        const cont = text.endsWith("-");
        const clean = cont ? text.slice(0, -1) : text;
        const syllabic = continuing ? (cont ? "middle" : "end") : cont ? "begin" : "single";
        continuing = cont;
        lyricXml = `<lyric number="1"><syllabic>${syllabic}</syllabic><text>${escapeXml(clean)}</text></lyric>`;
      }
      return `${open}${pitchXml(n.pitch)}<duration>${duration}</duration><voice>1</voice>${typeXml}${lyricXml}</note>`;
    });
    const attrs =
      i === 0
        ? `<attributes><divisions>${DIVISIONS}</divisions><key><fifths>${m.keyFifths}</fifths></key>` +
          `<time><beats>${m.beats}</beats><beat-type>${m.beatType}</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>` +
          (m.tempo > 0 ? `<sound tempo="${m.tempo}"/>` : "")
        : "";
    const { opens, closes } = bracket(bars, i);
    const ending = (type: string) => `<ending number="${escapeXml(bars[i].endings)}" type="${type}"/>`;
    const left = opens || measure.repeatStart
      ? `<barline location="left">${measure.repeatStart ? "<bar-style>heavy-light</bar-style>" : ""}${opens ? ending("start") : ""}` +
        `${measure.repeatStart ? '<repeat direction="forward"/>' : ""}</barline>`
      : "";
    const right = closes || measure.repeatEnd
      ? `<barline location="right">${measure.repeatEnd ? "<bar-style>light-heavy</bar-style>" : ""}${closes ? ending("stop") : ""}` +
        `${measure.repeatEnd ? '<repeat direction="backward"/>' : ""}</barline>`
      : "";
    const [before, after] = signXml(measure.sign, m.measures);
    return `<measure number="${i + 1}">${left}${attrs}${before}${notes.join("")}${after}${right}</measure>`;
  });
  return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="4.0">${m.title ? `<work><work-title>${escapeXml(m.title)}</work-title></work>` : ""}
<part-list><score-part id="P1"><part-name print-object="no">Melodie</part-name></score-part></part-list>
<part id="P1">${measures.join("\n")}</part></score-partwise>`;
}

/** Numbers of the guessed measures, "3, 5–7". */
export function guessedMeasures(measures: AiMeasure[]): string {
  const ranges: [number, number][] = [];
  measures.forEach((m, i) => {
    if (!m.uncertain) return;
    const last = ranges.at(-1);
    if (last?.[1] === i) last[1] = i + 1;
    else ranges.push([i + 1, i + 1]);
  });
  return ranges.map(([from, to]) => (from === to ? `${from}` : `${from}–${to}`)).join(", ");
}

export function mergeAiMelodies(pages: AiMelody[]): AiMelody {
  if (!pages.length) throw new Error("Missing pages");
  return { ...pages[0], measures: pages.flatMap(page => page.measures) };
}
