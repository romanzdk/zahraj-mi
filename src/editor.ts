import { GUESS_COLOR, pitchToMidi } from "./melody";
import { bracket, readMarks } from "./repeats";

export const durations = new Map([
  [4, "whole"], [3, "half"], [2, "half"], [1.5, "quarter"], [1, "quarter"], [0.5, "eighth"], [0.25, "16th"],
]);

function element(parent: Element, name: string, value?: string | number) {
  const node = parent.ownerDocument.createElementNS(parent.namespaceURI, name);
  if (value !== undefined) node.textContent = String(value);
  return node;
}

function attributes(part: Element) {
  const first = part.querySelector("measure")!;
  const existing = first.querySelector("attributes");
  if (existing) return existing;
  const attrs = element(first, "attributes");
  first.prepend(attrs);
  return attrs;
}

function pitches(part: Element) {
  let divisions = 1;
  return Array.from(part.querySelectorAll("measure")).flatMap((bar, measure) =>
    Array.from(bar.children).flatMap(node => {
      if (node.localName === "attributes") divisions = Number(node.querySelector("divisions")?.textContent) || divisions;
      if (node.localName !== "note" || node.querySelector("grace, cue")) return [];
      const pitch = node.querySelector("pitch");
      const midi = pitch && pitchToMidi(pitch);
      if (midi === null) return [];
      return [{ node, midi, measure, divisions, duration: Number(node.querySelector("duration")?.textContent) / divisions }];
    })
  );
}

export class Editor {
  private history: { xml: string; selected: number }[] = [];
  selected = 0;
  private part: Element;
  notes: ReturnType<typeof pitches>;

  constructor(public xml: string) {
    this.part = this.parse();
    this.notes = pitches(this.part);
  }

  private parse() {
    return new DOMParser().parseFromString(this.xml, "application/xml").querySelector("part")!;
  }

  select(index: number) {
    this.selected = Math.max(0, Math.min(index, this.notes.length - 1));
  }

  get canUndo() { return this.history.length > 0; }

  undo() {
    const last = this.history.pop();
    if (!last) return;
    this.xml = last.xml;
    this.selected = last.selected;
    this.part = this.parse();
    this.notes = pitches(this.part);
  }

  private save(selected = this.selected) {
    this.history.push({ xml: this.xml, selected: this.selected });
    if (this.history.length > 50) this.history.shift();
    this.xml = new XMLSerializer().serializeToString(this.part.ownerDocument);
    this.notes = pitches(this.part);
    this.select(selected);
  }

  /** A measure somebody corrected is no longer a guess. */
  private corrected(node: Element) {
    node.parentElement?.querySelectorAll(`note[color="${GUESS_COLOR}"]`).forEach(n => n.removeAttribute("color"));
  }

  shift(delta: number) {
    const { midi, node } = this.notes[this.selected];
    const value = Math.max(12, Math.min(127, midi + delta));
    const pitch = node.querySelector("pitch")!;
    const name = ["C","C#","D","D#","E","F","F#","G","G#","A","A#","B"][value % 12];
    pitch.replaceChildren(element(node, "step", name[0]));
    if (name.length > 1) pitch.append(element(node, "alter", 1));
    pitch.append(element(node, "octave", Math.floor(value / 12) - 1));
    node.querySelector("accidental")?.remove();
    this.corrected(node);
    this.save();
    return value;
  }

  meter(signature: string) {
    const [beats, unit] = signature.split("/");
    const attrs = attributes(this.part);
    const time = element(attrs, "time");
    time.append(element(attrs, "beats", beats), element(attrs, "beat-type", unit));
    const old = attrs.querySelector("time");
    if (old) old.replaceWith(time);
    else attrs.insertBefore(time, attrs.querySelector("staves, part-symbol, instruments, clef, staff-details, transpose"));
    this.save();
  }

  private get bars() { return Array.from(this.part.querySelectorAll("measure")); }

  /** Repeat signs of the selected note's measure. */
  get marks() { return readMarks(this.bars)[this.notes[this.selected].measure]; }

  repeat(change: { start?: boolean; end?: boolean; ending?: string }) {
    const { bars } = this;
    const all = readMarks(bars).map(m => ({ start: m.start, end: m.end > 0, times: m.end, endings: m.endings.join(",") }));
    const mark = all[this.notes[this.selected].measure];
    mark.start = change.start ?? mark.start;
    mark.end = change.end ?? mark.end;
    mark.endings = change.ending ?? mark.endings;
    bars.forEach((bar, i) => {
      const { start, end, times, endings } = all[i];
      const { opens, closes } = bracket(all, i);
      for (const old of Array.from(bar.children)) {
        if (old.localName === "barline" && old.querySelector("repeat, ending")) old.remove();
      }
      const line = (location: string, style: string, type: string, repeat: Element | null) => {
        const node = element(bar, "barline");
        node.setAttribute("location", location);
        if (repeat) node.append(element(node, "bar-style", style));
        if (type) {
          const ending = element(node, "ending");
          ending.setAttribute("number", endings);
          ending.setAttribute("type", type);
          node.append(ending);
        }
        if (repeat) node.append(repeat);
        return node;
      };
      const sign = (direction: string) => {
        const node = element(bar, "repeat");
        node.setAttribute("direction", direction);
        if (direction === "backward" && times > 2) node.setAttribute("times", String(times));
        return node;
      };
      if (start || opens) bar.prepend(line("left", "heavy-light", opens ? "start" : "", start ? sign("forward") : null));
      if (end || closes) {
        // A measure has one right bar line.
        bar.querySelector('barline[location="right"], barline:not([location])')?.remove();
        bar.append(line("right", "light-heavy", closes ? "stop" : "", end ? sign("backward") : null));
      }
    });
    this.save();
  }

  duration(quarters: number) {
    const { node, divisions } = this.notes[this.selected];
    // Low-resolution scores need more ticks to represent sixteenths without rounding other voices.
    const factor = Number.isInteger(divisions * quarters) ? 1 : 4;
    if (factor > 1) {
      const attrs = attributes(this.part);
      if (!attrs.querySelector("divisions")) attrs.prepend(element(attrs, "divisions", 1));
      for (const n of this.part.querySelectorAll("divisions, duration, offset")) {
        n.textContent = String(Number(n.textContent) * factor);
      }
    }
    const duration = node.querySelector("duration")!;
    duration.textContent = String(divisions * factor * quarters);
    node.querySelectorAll("type, dot, time-modification, beam").forEach(n => n.remove());
    const type = element(node, "type", durations.get(quarters));
    const before = Array.from(node.children).find(n => !["chord","pitch","duration","tie","instrument","footnote","level","voice"].includes(n.localName));
    node.insertBefore(type, before ?? null);
    if (quarters === 3 || quarters === 1.5) type.after(element(node, "dot"));
    this.corrected(node);
    this.save();
  }

  insert() {
    const { node } = this.notes[this.selected];
    const copy = element(node, "note");
    for (const n of node.children) {
      if (["pitch","duration","voice","type","dot","staff"].includes(n.localName)) copy.append(n.cloneNode(true));
    }
    let end = node;
    while (end.nextElementSibling?.querySelector("chord")) end = end.nextElementSibling;
    end.after(copy);
    this.corrected(node);
    this.save(pitches(this.part).findIndex(n => n.node === copy));
  }

  remove() {
    if (this.notes.length <= 1) return;
    const { node } = this.notes[this.selected];
    this.corrected(node);
    if (node.querySelector("chord")) node.remove();
    else if (node.nextElementSibling?.querySelector("chord")) {
      node.nextElementSibling.querySelector("chord")!.remove();
      node.remove();
    } else {
      node.querySelector("pitch")!.replaceWith(element(node, "rest"));
      node.querySelectorAll("accidental, lyric, tie, notations, stem, beam").forEach(n => n.remove());
    }
    this.save();
  }
}
