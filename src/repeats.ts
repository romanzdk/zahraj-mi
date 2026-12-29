/** Repeat signs written in one measure. */
export interface BarMarks {
  start: boolean;
  /** How many times the section ending here is played; 0 without a repeat sign. */
  end: number;
  /** Passes the measure belongs to: [1] under the first ending, [] outside endings. */
  endings: number[];
  segno: boolean;
  coda: boolean;
  toCoda: boolean;
  fine: boolean;
  jump: "" | "dc" | "ds";
}

const MAX_PASSES = 9;

export const noMarks = (): BarMarks =>
  ({ start: false, end: 0, endings: [], segno: false, coda: false, toCoda: false, fine: false, jump: "" });

/** "1", "1, 2", "1.2." and "1-3" all occur in exported files. */
export function endingNumbers(text: string): number[] {
  const numbers = new Set<number>();
  for (const [, a, b] of text.matchAll(/(\d+)(?:\s*[-–]\s*(\d+))?/g)) {
    for (let n = Number(a); n <= Math.min(Number(b ?? a), MAX_PASSES); n++) if (n > 0) numbers.add(n);
  }
  return [...numbers].sort((a, b) => a - b);
}

export function readMarks(measures: Element[]): BarMarks[] {
  const marks = measures.map(noMarks);
  const codaSigns: number[] = [];
  let active: number[] = [];
  measures.forEach((measure, i) => {
    let closes = false;
    let endings = active;
    for (const el of Array.from(measure.children)) {
      if (el.localName === "barline") {
        const location = el.getAttribute("location");
        const ending = el.getElementsByTagName("ending")[0];
        const type = ending?.getAttribute("type");
        if (type === "start") endings = active = endingNumbers(ending.getAttribute("number") || ending.textContent || "");
        else if (type) closes = true;
        const repeat = el.getElementsByTagName("repeat")[0];
        const direction = repeat?.getAttribute("direction");
        // Some programs write the sign on the neighbouring side of the same bar line.
        if (direction === "forward") {
          const bar = marks[location === "right" ? i + 1 : i];
          if (bar) bar.start = true;
        }
        if (direction === "backward") {
          const bar = location === "left" ? i - 1 : i;
          const times = Math.round(Number(repeat.getAttribute("times")));
          if (marks[bar]) marks[bar].end = times >= 2 ? Math.min(times, MAX_PASSES) : 2;
          if (bar === i) closes = true;
        }
      } else if (el.localName === "direction" || el.localName === "sound") {
        const m = marks[i];
        const sound = el.localName === "sound" ? el : el.getElementsByTagName("sound")[0];
        const words = Array.from(el.getElementsByTagName("words"), w => w.textContent ?? "").join(" ").trim();
        if (sound?.getAttribute("dacapo") === "yes" || /\bD\.\s?C\b|\bda capo\b/i.test(words)) m.jump = "dc";
        if (sound?.hasAttribute("dalsegno") || /\bD\.\s?S\b|\bdal segno\b/i.test(words)) m.jump = "ds";
        if (sound?.hasAttribute("fine") || /^fine\.?$/i.test(words)) m.fine = true;
        if (sound?.hasAttribute("tocoda") || /^to coda\b/i.test(words)) m.toCoda = true;
        else if (sound?.hasAttribute("coda")) m.coda = true;
        else if (el.getElementsByTagName("coda").length) codaSigns.push(i);
        if (sound?.hasAttribute("segno") || el.getElementsByTagName("segno").length) m.segno = true;
      }
    }
    marks[i].endings = endings;
    if (closes) active = [];
  });
  // The same sign stands where the player leaves and where the coda begins.
  if (codaSigns.length > 1 && !marks.some(m => m.toCoda)) marks[codaSigns.shift()!].toCoda = true;
  if (codaSigns.length && !marks.some(m => m.coda)) marks[codaSigns.at(-1)!].coda = true;
  return marks;
}

interface Section {
  from: number;
  /** Last measure, later endings included. */
  to: number;
  passes: number;
  /** Measures after which the player goes back. */
  backs: Set<number>;
}

/** A later ending proves the repeat even when the sign itself is missing. */
const goesBack = (m: BarMarks, next?: BarMarks) =>
  m.end > 0 || (m.endings.length > 0 && !!next?.endings.length && next.endings[0] > m.endings.at(-1)!);

function findSections(marks: BarMarks[]): Section[] {
  const sections: Section[] = [];
  let from = 0;
  for (let i = 0; i < marks.length; i++) {
    if (marks[i].start) from = i;
    if (!goesBack(marks[i], marks[i + 1])) continue;
    const backs = new Set([i]);
    let passes = marks[i].endings.length ? Math.max(2, marks[i].endings.at(-1)!) : Math.max(2, marks[i].end);
    let to = i;
    for (let next = marks[to + 1]; next?.endings.length && !next.start; next = marks[to + 1]) {
      const previous = marks[to].endings;
      const same = !backs.has(to) && next.endings.join() === previous.join();
      if (!same && !(previous.length && next.endings[0] > previous.at(-1)!)) break;
      to++;
      passes = Math.max(passes, next.endings.at(-1)!);
      if (goesBack(next, marks[to + 1])) backs.add(to);
    }
    sections.push({ from, to, passes, backs });
    from = to + 1;
    i = to;
  }
  return sections;
}

function run(marks: BarMarks[], sections: Section[], from: number, to: number, repeats: boolean): number[] {
  const order: number[] = [];
  let i = from;
  while (i <= to) {
    const section = sections.find(s => s.from <= i && i <= s.to);
    if (!section) {
      order.push(i++);
      continue;
    }
    const first = i;
    const last = Math.min(section.to, to);
    const written = marks.slice(first, last + 1).flatMap(m => m.endings);
    const playPass = (pass: number, final: boolean) => {
      for (let bar = first; bar <= last; bar++) {
        const { endings } = marks[bar];
        if (endings.length && !endings.includes(pass)) continue;
        order.push(bar);
        if (!final && section.backs.has(bar)) return bar;
      }
      return -1;
    };
    // Without repeats the music goes straight to its last ending, which may have no bracket.
    if (!repeats) playPass(last < to ? section.passes : Math.max(...written, 0), true);
    else {
      let pass = marks[first].endings[0] ?? 1;
      for (;;) {
        const back = playPass(pass, pass >= section.passes);
        if (back < 0) break;
        pass++;
        // The selected part stops before the ending this pass leads to.
        if (marks[back].endings.length && !written.includes(pass) && last === to && to < marks.length - 1) break;
      }
    }
    i = last + 1;
  }
  return order;
}

/** Written measure indexes in the order they are played. */
export function playOrder(marks: BarMarks[], from: number, to: number, repeats: boolean): number[] {
  const sections = findSections(marks);
  const order = run(marks, sections, from, to, repeats);
  if (!repeats) return order;

  const jump = marks.findIndex((m, i) => i >= from && i <= to && m.jump);
  if (jump < 0) return order;
  const target = marks[jump].jump === "dc" ? 0 : marks.slice(0, jump + 1).map(m => m.segno).lastIndexOf(true);
  const left = order.lastIndexOf(jump);
  if (target < from || left < 0) return order;

  // Repeats are not taken again after D.C. and D.S.
  const again = run(marks, sections, target, jump, false);
  const until = (test: (m: BarMarks) => boolean) => again.findIndex(i => test(marks[i]));
  const start = order.slice(0, left + 1);
  const toCoda = until(m => m.toCoda);
  const coda = marks.findIndex((m, i) => i > jump && m.coda);
  if (toCoda >= 0 && coda >= 0) return [...start, ...again.slice(0, toCoda + 1), ...run(marks, sections, coda, to, true)];
  const fine = until(m => m.fine);
  if (fine >= 0) return [...start, ...again.slice(0, fine + 1)];
  return [...start, ...again, ...order.slice(left + 1)];
}

/** Whether the bracket over the measure's ending opens or closes there. */
export function bracket(bars: { endings: string; end: boolean }[], i: number) {
  const { endings, end } = bars[i];
  if (!endings) return { opens: false, closes: false };
  return {
    opens: bars[i - 1]?.endings !== endings || bars[i - 1].end,
    closes: end || bars[i + 1]?.endings !== endings,
  };
}
