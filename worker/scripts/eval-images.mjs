// Draws sheet music with known notes and spoils it the way phone photos are spoiled.
// node scripts/eval-images.mjs <outDir>   (needs `npm ci` and `npx playwright install chromium` in the repository root)
// Every <name>.jpg gets a <name>.json with the right answer; "unreadable" lists the measures nobody could read.
import { mkdirSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { folkSongs } from "../../src/folk-songs.ts";

const root = createRequire(new URL("../../package.json", import.meta.url).pathname);
const { chromium } = root("@playwright/test");
const createVerovioModule = (await import(root.resolve("verovio/wasm"))).default;
const { VerovioToolkit } = await import(root.resolve("verovio/esm"));

const outDir = process.argv[2];
if (!outDir) throw new Error("Usage: node scripts/eval-images.mjs <outDir>");
mkdirSync(outDir, { recursive: true });

const plain = { repeatStart: false, repeatEnd: false, ending: "", sign: "", uncertain: false };

function folk(id) {
  const { xml } = folkSongs.find((s) => s.id === id);
  const tag = (s, name) => new RegExp(`<${name}>([^<]*)</${name}>`).exec(s)?.[1] ?? "";
  const measures = [...xml.matchAll(/<measure .*?<\/measure>/gs)].map(([bar]) => ({
    ...plain,
    notes: [...bar.matchAll(/<note>.*?<\/note>/gs)].map(([n]) => ({
      pitch: n.includes("<rest/>") ? "rest" : tag(n, "step") + tag(n, "octave"),
      duration: Number(tag(n, "duration")) / 2,
      lyric: tag(n, "text") + (/begin|middle/.test(tag(n, "syllabic")) ? "-" : ""),
    })),
  }));
  return { xml, measures };
}

const TYPES = { 0.5: "eighth", 1: "quarter", 1.5: "quarter", 2: "half", 3: "half", 4: "whole" };

/** Bars like "G4 1 la, A4 1.5 la" with marks "|:" ":|" "[1" "[2" in front. */
function sheet(beats, bars) {
  const measures = bars.map((bar) => ({
    ...plain,
    repeatStart: bar.includes("|:"),
    repeatEnd: bar.includes(":|"),
    ending: /\[(\d)/.exec(bar)?.[1] ?? "",
    notes: bar.replace(/\|:|:\||\[\d/g, "").split(",").map((n) => {
      const [pitch, duration, lyric = ""] = n.trim().split(" ");
      return { pitch, duration: Number(duration), lyric };
    }),
  }));
  const xml = measures.map((m, i) => {
    const notes = m.notes.map((n) => {
      const pitch = n.pitch === "rest" ? "<rest/>" : `<pitch><step>${n.pitch[0]}</step><octave>${n.pitch[1]}</octave></pitch>`;
      const dot = [1.5, 3].includes(n.duration) ? "<dot/>" : "";
      return `<note>${pitch}<duration>${n.duration * 2}</duration><type>${TYPES[n.duration]}</type>${dot}` +
        (n.lyric ? `<lyric number="1"><syllabic>single</syllabic><text>${n.lyric}</text></lyric>` : "") + "</note>";
    }).join("");
    const attributes = i ? "" : `<attributes><divisions>2</divisions><key><fifths>0</fifths></key><time><beats>${beats}</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes>`;
    const ending = (type) => (m.ending ? `<ending number="${m.ending}" type="${type}"/>` : "");
    const left = m.repeatStart || m.ending ? `<barline location="left">${m.repeatStart ? "<bar-style>heavy-light</bar-style>" : ""}${ending("start")}${m.repeatStart ? '<repeat direction="forward"/>' : ""}</barline>` : "";
    const right = m.repeatEnd || m.ending ? `<barline location="right">${m.repeatEnd ? "<bar-style>light-heavy</bar-style>" : ""}${ending("stop")}${m.repeatEnd ? '<repeat direction="backward"/>' : ""}</barline>` : "";
    return `<measure number="${i + 1}">${left}${attributes}${notes}${right}</measure>`;
  }).join("");
  return {
    measures,
    xml: `<score-partwise version="4.0"><part-list><score-part id="P1"><part-name> </part-name></score-part></part-list><part id="P1">${xml}</part></score-partwise>`,
  };
}

/** A tune nobody knows, so that a hidden measure cannot be filled in from memory. */
function invented(seed, bars) {
  let state = seed;
  const pick = (list) => list[(state = (state * 48271) % 2147483647) % list.length];
  const steps = ["C4", "D4", "E4", "F4", "G4", "A4", "B4", "C5", "D5", "E5"];
  const words = ["má", "ten", "les", "kde", "sen", "tam", "dům", "pak", "zas", "noc", "byl", "jen"];
  let at = 4;
  return sheet(4, Array.from({ length: bars }, () =>
    pick([[1, 1, 1, 1], [2, 1, 1], [1, 0.5, 0.5, 2], [1.5, 0.5, 1, 1], [1, 1, 2], [0.5, 0.5, 1, 1, 1], [3, 1]])
      .map((d) => {
        at = Math.max(0, Math.min(steps.length - 1, at + pick([-3, -2, -1, -1, 1, 1, 2, 3])));
        return `${steps[at]} ${d} ${pick(words)}`;
      }).join(",")));
}

const withRepeats = () => sheet(3, [
  "|: G4 1 kde, A4 1 je, B4 1 ten", "C5 2 dům, A4 1 náš", "B4 1.5 tam, A4 0.5 u, G4 1 lip", "A4 3 stál",
  "G4 1 jen, E4 1 sám, F4 1 on", "[1 D4 3 ví :|", "[2 C4 3 ví",
  "|: E4 1 a, F4 1 já, G4 1 jdu", "A4 2 dál, F4 1 tam", "G4 1 kde, F4 1 je, D4 1 dům", "C4 3 náš :|",
]);

// covered: measures under a finger, a reflection or a smudge; cut: share of the page width missing on the right.
const TILT = "perspective(1800px) rotateX(16deg) rotateY(-13deg) rotateZ(3deg) scale(0.9)";
const photos = [
  { name: "01-sharp", sheet: folk("skakal-pes") },
  { name: "02-tilted-shadow", sheet: folk("ovcaci"), tilt: TILT, shadow: true },
  { name: "03-soft", sheet: folk("kocka"), blur: 1.6 },
  { name: "04-tiny", sheet: folk("pec"), width: 420 },
  { name: "05-very-blurry", sheet: invented(77, 12), blur: 5.5, noise: true },
  { name: "06-finger-known-song", sheet: folk("travicka"), covered: [5, 6], cover: "finger" },
  { name: "07-tilted-soft", sheet: folk("bezi-liska"), tilt: TILT, blur: 1.4, noise: true },
  { name: "08-repeats", sheet: withRepeats() },
  { name: "09-repeats-tilted-shadow", sheet: withRepeats(), tilt: TILT, shadow: true, blur: 0.8 },
  { name: "10-invented-sharp", sheet: invented(5, 12), noise: true },
  { name: "11-finger", sheet: invented(11, 12), covered: [4, 5], cover: "finger", tilt: TILT },
  { name: "12-glare", sheet: invented(23, 12), covered: [7], cover: "glare", shadow: true },
  { name: "13-smudge", sheet: invented(31, 12), covered: [2, 9], cover: "smudge" },
  { name: "14-cut-edge", sheet: invented(43, 12), cut: 0.13 },
];

const toolkit = new VerovioToolkit(await createVerovioModule());
toolkit.setOptions({ pageWidth: 1500, pageHeight: 3000, scale: 70, adjustPageHeight: true, svgViewBox: true, header: "none", footer: "none", breaks: "auto" });

const browser = await chromium.launch();
for (const p of photos) {
  toolkit.loadData(p.sheet.xml);
  const width = p.width ?? 1500;
  const page = await browser.newPage({ viewport: { width: 1500, height: 900 }, deviceScaleFactor: width / 1500 });
  await page.setContent(`<style>
    body{margin:0;background:#6b5a48}
    #frame{position:relative;overflow:hidden;width:1500px;background:#6b5a48}
    #sheet{position:relative;background:#fbf8f0;padding:60px 50px;width:1400px;${p.tilt ? `transform:${p.tilt}` : ""}}
    #sheet svg{width:1400px;display:block}
    #all{${p.blur ? `filter:blur(${p.blur}px)` : ""}}
    .shadow{position:absolute;inset:0;background:linear-gradient(115deg,rgba(0,0,0,.62),rgba(0,0,0,.35) 45%,transparent 60%)}
    .finger{position:absolute;background:#d9a184;border-radius:45%}
    .glare{position:absolute;background:radial-gradient(#fff 65%,rgba(255,255,255,0));border-radius:40%}
    .smudge{position:absolute;backdrop-filter:blur(16px)}
    canvas{position:absolute;inset:0;opacity:.16}
  </style><div id="frame"><div id="all"><div id="sheet">${toolkit.renderToSVG(1)}</div></div></div>`);
  const unreadable = await page.evaluate(({ covered, cover, cut, shadow, noise }) => {
    const sheet = document.querySelector("#sheet");
    const frame = document.querySelector("#frame");
    const bars = [...document.querySelectorAll("#sheet g.measure")];
    const add = (parent, className, style) => {
      const div = document.createElement("div");
      div.className = className;
      Object.assign(div.style, style);
      parent.append(div);
    };
    const tilt = sheet.style.transform;
    const boxes = (() => {
      const css = getComputedStyle(sheet).transform;
      sheet.style.transform = "none";
      const at = sheet.getBoundingClientRect();
      const all = bars.map((b) => {
        const r = b.getBoundingClientRect();
        return { left: r.left - at.left, top: r.top - at.top, width: r.width, height: r.height, right: r.right };
      });
      sheet.style.transform = css === "none" ? tilt : "";
      return all;
    })();
    for (const n of covered ?? []) {
      const b = boxes[n - 1];
      add(sheet, cover, { left: `${b.left - 6}px`, top: `${b.top - 25}px`, width: `${b.width + 12}px`, height: `${b.height + 50}px` });
    }
    if (shadow) add(frame, "shadow", {});
    if (noise) {
      const canvas = document.createElement("canvas");
      canvas.width = frame.offsetWidth;
      canvas.height = frame.offsetHeight;
      const ctx = canvas.getContext("2d");
      const data = ctx.createImageData(canvas.width, canvas.height);
      for (let i = 0, s = 1; i < data.data.length; i += 4) {
        s = (s * 48271) % 2147483647;
        data.data[i] = data.data[i + 1] = data.data[i + 2] = s & 255;
        data.data[i + 3] = 255;
      }
      ctx.putImageData(data, 0, 0);
      frame.append(canvas);
    }
    if (!cut) return covered ?? [];
    const edge = 1500 * (1 - cut);
    frame.style.width = `${edge}px`;
    return boxes.flatMap((b, i) => (b.right > edge + 15 ? [i + 1] : []));
  }, { ...p, sheet: undefined });
  await page.locator("#frame").screenshot({ path: join(outDir, `${p.name}.jpg`), type: "jpeg", quality: 80 });
  writeFileSync(join(outDir, `${p.name}.json`), JSON.stringify({ measures: p.sheet.measures, unreadable }));
  await page.close();
  console.log(p.name, p.sheet.measures.length, "measures, unreadable:", unreadable.join(",") || "none");
}
await browser.close();
