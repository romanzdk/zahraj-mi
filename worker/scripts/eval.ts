// Measures AI note reading on a folder of photos, sending the same page + enlarged parts the app sends.
// OPENROUTER_API_KEY=... [EFFORT=low] node scripts/eval.ts <dir> [model,model,...] [outDir]
// <dir> holds images and optional right answers: <name>.txt with the MIDI pitches, or <name>.json from eval-images.mjs.
// Needs `npm ci` in the repository root too (for the image cropping).
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, extname, join } from "node:path";
import { cropBoxes, cropScale } from "../../src/crops.ts";
import { validateMelody, type AiMeasure } from "../src/melody.ts";
import { recognizeWithModel, type RecognizeResult } from "../src/openrouter.ts";
import { align, similarity } from "./similarity.ts";

const { Resvg } = createRequire(new URL("../../package.json", import.meta.url).pathname)("@resvg/resvg-js");

const [dir, modelList = "openai/gpt-6.2-sol", outDir = "eval-results"] = process.argv.slice(2);
const key = process.env.OPENROUTER_API_KEY;
if (!dir || !(key || process.env.RESCORE)) {
  console.error("Usage: OPENROUTER_API_KEY=... node scripts/eval.ts <dir> [models] [outDir]");
  process.exit(1);
}
mkdirSync(outDir, { recursive: true });

function size(bytes: Buffer): { width: number; height: number } {
  if (bytes.readUInt32BE(0) === 0x89504e47) return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
  for (let i = 2; i < bytes.length; ) {
    const marker = bytes[i + 1];
    const length = bytes.readUInt16BE(i + 2);
    if (marker >= 0xc0 && marker <= 0xc3) return { width: bytes.readUInt16BE(i + 7), height: bytes.readUInt16BE(i + 5) };
    i += 2 + length;
  }
  throw new Error("unknown image size");
}

function crops(bytes: Buffer, mime: string): string[] {
  const { width, height } = size(bytes);
  const href = `data:${mime};base64,${bytes.toString("base64")}`;
  return cropBoxes().map((b) => {
    const [x, y, w, h] = [b.x * width, b.y * height, b.w * width, b.h * height];
    const scale = cropScale(w);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${x} ${y} ${w} ${h}" width="${w * scale}" height="${h * scale}"><image href="${href}" width="${width}" height="${height}"/></svg>`;
    const png = new Resvg(svg, { background: "white", fitTo: { mode: "width", value: Math.round(w * scale) } }).render().asPng();
    return `data:image/png;base64,${Buffer.from(png).toString("base64")}`;
  });
}

const STEPS: Record<string, number> = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const ALTER: Record<string, number> = { "##": 2, "#": 1, bb: -2, b: -1, "": 0 };
const toMidi = (p: string) => {
  const m = /^([A-G])(##|#|bb|b)?(-?\d)$/.exec(p)!;
  return (Number(m[3]) + 1) * 12 + STEPS[m[1]] + ALTER[m[2] ?? ""];
};

/** The right answer for a picture from eval-images.mjs. */
export interface Truth {
  measures: AiMeasure[];
  /** Numbers of the measures that are hidden or cut off. */
  unreadable: number[];
}

const midis = (measures: AiMeasure[]) => measures.flatMap((m) => m.notes).filter((n) => n.pitch !== "rest").map((n) => toMidi(n.pitch));
const words = (measures: AiMeasure[]) => measures.flatMap((m) => m.notes).map((n) => n.lyric.replace(/[^\p{L}]/gu, "").toLowerCase()).filter(Boolean);
const tokens = (m: AiMeasure) => m.notes.map((n) => `${n.pitch === "rest" ? "rest" : toMidi(n.pitch)}:${n.duration}`);
const repeats = (measures: AiMeasure[]) => measures.map((m, i) => `${m.repeatStart ? i + "|:" : ""}${m.ending && `${i}[${m.ending}`}${m.repeatEnd ? i + ":|" : ""}`).join("");
const percent = (x: number) => `${Math.round(x * 100)} %`;

interface Score {
  pitches?: number;
  notes?: number;
  lyrics?: number;
  repeats?: boolean;
  /** Measures of the page: wrong or hidden ones, those of them marked as a guess, and right ones marked for nothing. */
  bad?: number;
  warned?: number;
  falseAlarms?: number;
  marked: number;
  measures: number;
}

function score(got: AiMeasure[], name: string): Score {
  const base = { marked: got.filter((m) => m.uncertain).length, measures: got.length };
  if (existsSync(join(dir, `${name}.txt`))) {
    return { ...base, pitches: similarity(midis(got), readFileSync(join(dir, `${name}.txt`), "utf8").trim().split(/\s+/).map(Number)) };
  }
  if (!existsSync(join(dir, `${name}.json`))) return base;
  const { measures, unreadable }: Truth = JSON.parse(readFileSync(join(dir, `${name}.json`), "utf8"));
  // What nobody can read must not count as a mistake; it only has to be marked.
  const match = align(got.map(tokens), measures.map(tokens));
  const readable = measures.filter((_, i) => !unreadable.includes(i + 1));
  const read = got.filter((_, i) => !unreadable.some((n) => match[n - 1] === i));
  let [bad, warned, falseAlarms] = [0, 0, 0];
  measures.forEach((m, i) => {
    const mine = got[match[i]];
    const wrong = !mine || tokens(mine).join() !== tokens(m).join();
    const marked = mine ? mine.uncertain : !!(got[match[i - 1]]?.uncertain || got[match[i + 1]]?.uncertain);
    if (wrong || unreadable.includes(i + 1)) {
      bad++;
      if (marked) warned++;
    } else if (marked) falseAlarms++;
  });
  return {
    ...base,
    pitches: similarity(midis(read), midis(readable)),
    notes: similarity(read.flatMap(tokens), readable.flatMap(tokens)),
    lyrics: similarity(words(read), words(readable)),
    repeats: repeats(got) === repeats(measures),
    bad, warned, falseAlarms,
  };
}

const images = readdirSync(dir).filter((f) => /\.(jpe?g|png|webp)$/i.test(f)).sort();
const table = [
  "| model | image | pitches | with lengths | lyrics | repeats | wrong or hidden measures marked | right ones marked | marked / all | cost $ | seconds | error |",
  "|---|---|---|---|---|---|---|---|---|---|---|---|",
];
for (const model of modelList.split(",")) {
  let totalCost = 0;
  const scores: Score[] = [];
  const waiting = [...images];
  const next = async (): Promise<void> => {
    const file = waiting.shift();
    if (!file) return;
    const name = basename(file, extname(file));
    const mime = extname(file).toLowerCase() === ".png" ? "image/png" : "image/jpeg";
    const bytes = readFileSync(join(dir, file));
    const saved = join(outDir, `${model.replace(/\W+/g, "_")}--${name}.json`);
    let row: string;
    try {
      // RESCORE=1 counts the answers saved by an earlier run again, for free.
      const r: RecognizeResult = process.env.RESCORE
        ? JSON.parse(readFileSync(saved, "utf8"))
        : await recognizeWithModel(key ?? "", model, `data:${mime};base64,${bytes.toString("base64")}`, crops(bytes, mime), "https://github.com/romanzdk/zahraj-mi", process.env.EFFORT);
      totalCost += r.costUsd ?? 0;
      writeFileSync(saved, JSON.stringify(r, null, 2));
      const s = score(validateMelody(r.melody).measures, name);
      scores.push(s);
      const cell = (x?: number) => (x === undefined ? "" : percent(x));
      row = `| ${model} | ${file} | ${cell(s.pitches)} | ${cell(s.notes)} | ${cell(s.lyrics)} | ${s.repeats === undefined ? "" : s.repeats ? "yes" : "NO"} | ` +
        `${s.bad === undefined ? "" : `${s.warned} of ${s.bad}`} | ${s.falseAlarms ?? ""} | ${s.marked} / ${s.measures} | ${r.costUsd?.toFixed(4) ?? "?"} | ${r.seconds} | |`;
    } catch (err) {
      row = `| ${model} | ${file} | | | | | | | | | | ${String(err).slice(0, 120)} |`;
    }
    table.push(row);
    console.log(row);
    await next();
  };
  await Promise.all(Array.from({ length: 6 }, next));
  const mean = (pick: (s: Score) => number | undefined) => {
    const all = scores.map(pick).filter((x) => x !== undefined);
    return all.length ? percent(all.reduce((a, b) => a + b, 0) / all.length) : "";
  };
  const sum = (pick: (s: Score) => number | undefined) => scores.reduce((a, s) => a + (pick(s) ?? 0), 0);
  const total = `| ${model} | **all ${scores.length}** | ${mean((s) => s.pitches)} | ${mean((s) => s.notes)} | ${mean((s) => s.lyrics)} | ` +
    `${scores.filter((s) => s.repeats).length} of ${scores.filter((s) => s.repeats !== undefined).length} | ${sum((s) => s.warned)} of ${sum((s) => s.bad)} | ${sum((s) => s.falseAlarms)} | | ${totalCost.toFixed(4)} | | |`;
  table.push(total);
  console.log(total);
}
writeFileSync(join(outDir, "summary.md"), table.join("\n") + "\n");
