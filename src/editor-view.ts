import { Editor } from "./editor";
import { t, type Key } from "./i18n";
import { midiToName, type Melody } from "./melody";

const lengths = new Map<number, Key>([
  [4, "edit.whole"], [3, "edit.dottedHalf"], [2, "edit.half"], [1.5, "edit.dottedQuarter"],
  [1, "edit.quarter"], [0.5, "edit.eighth"], [0.25, "edit.sixteenth"],
]);

export function setupEditor(onEdit: (xml: string, preview?: number) => Melody) {
  const button = (id: string) => document.getElementById(id) as HTMLButtonElement;
  const panel = document.getElementById("editor")!;
  const toggle = button("edit-toggle");
  const list = document.getElementById("note-list")!;
  const meter = document.getElementById("meter") as HTMLSelectElement;
  const duration = document.getElementById("duration") as HTMLSelectElement;
  const checkbox = (id: string) => document.getElementById(id) as HTMLInputElement;
  const repeatStart = checkbox("repeat-start");
  const repeatEnd = checkbox("repeat-end");
  const ending = document.getElementById("ending") as HTMLSelectElement;
  let editor: Editor;
  let melody: Melody;
  let pendingXml = "";

  function render() {
    if (panel.hidden) return;
    const { notes, selected } = editor;
    const note = notes[selected];
    const signature = `${melody.beatsPerMeasure}/${melody.beatType}`;
    meter.replaceChildren(...[...new Set(["2/4","3/4","4/4","6/8",signature])].map(s => new Option(s, s)));
    meter.value = signature;
    duration.replaceChildren(...Array.from(lengths, ([value, key]) => new Option(t(key), String(value))));
    if (!lengths.has(note.duration)) duration.add(new Option(t("edit.custom", { n: note.duration }), ""));
    duration.value = lengths.has(note.duration) ? String(note.duration) : "";
    const marks = editor.marks;
    repeatStart.checked = marks.start;
    repeatEnd.checked = marks.end > 0;
    const passes = marks.endings.join(",");
    ending.replaceChildren(new Option(t("edit.noEnding"), ""),
      ...[...new Set(["1", "2", passes])].filter(Boolean).map(n => new Option(n.replaceAll(",", ". ") + ".", n)));
    ending.value = passes;
    document.getElementById("repeat-label")!.textContent = t("edit.repeat", { n: note.measure + 1 });
    button("previous-note").disabled = selected === 0;
    button("next-note").disabled = selected === notes.length - 1;
    button("remove-note").disabled = notes.length === 1;
    button("undo").disabled = !editor.canUndo;
    list.replaceChildren();
    let group: HTMLFieldSetElement;
    notes.forEach((n, i) => {
      const bar = t("edit.bar", { n: n.measure + 1 });
      if (n.measure !== notes[i - 1]?.measure) {
        group = document.createElement("fieldset");
        const legend = document.createElement("legend");
        legend.textContent = bar;
        group.append(legend);
        list.append(group);
      }
      const b = document.createElement("button");
      b.className = "btn";
      b.textContent = midiToName(n.midi) + " · " + t(lengths.get(n.duration) ?? "edit.custom", { n: n.duration });
      b.setAttribute("aria-pressed", String(i === selected));
      b.onclick = () => select(i, true);
      group.append(b);
      if (i === selected) document.getElementById("selected-note")!.textContent = bar + " · " + midiToName(n.midi);
    });
    const active = list.querySelector<HTMLElement>('[aria-pressed="true"]')!;
    const offset = active.getBoundingClientRect().top - list.getBoundingClientRect().top;
    if (offset < 0 || offset + active.offsetHeight > list.clientHeight) list.scrollTop += offset - 40;
  }

  function select(index: number, focus = false) {
    editor.select(index);
    render();
    if (focus) focusSelected();
  }

  function focusSelected() {
    list.querySelector<HTMLElement>('[aria-pressed="true"]')?.focus({ preventScroll: true });
  }

  function commit(preview?: number) {
    melody = onEdit(editor.xml, preview);
    render();
  }

  toggle.onclick = () => {
    if (pendingXml) {
      editor = new Editor(pendingXml);
      pendingXml = "";
    }
    panel.hidden = !panel.hidden;
    toggle.setAttribute("aria-expanded", String(!panel.hidden));
    render();
  };
  function onArrow(event: KeyboardEvent) {
    if (panel.hidden || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey ||
        !(event.target instanceof HTMLButtonElement)) return;
    switch (event.key) {
      case "ArrowLeft": select(editor.selected - 1, true); break;
      case "ArrowRight": select(editor.selected + 1, true); break;
      case "ArrowUp":
      case "ArrowDown":
        commit(editor.shift(event.key === "ArrowUp" ? 1 : -1));
        focusSelected();
        break;
      default: return;
    }
    event.preventDefault();
  }
  panel.addEventListener("keydown", onArrow);
  toggle.addEventListener("keydown", onArrow);
  button("previous-note").onclick = () => select(editor.selected - 1);
  button("next-note").onclick = () => select(editor.selected + 1);
  button("undo").onclick = () => { editor.undo(); commit(); };
  button("insert-note").onclick = () => { editor.insert(); commit(); };
  button("remove-note").onclick = () => { editor.remove(); commit(); };
  meter.onchange = () => { editor.meter(meter.value); commit(); };
  repeatStart.onchange = () => { editor.repeat({ start: repeatStart.checked }); commit(); };
  repeatEnd.onchange = () => { editor.repeat({ end: repeatEnd.checked }); commit(); };
  ending.onchange = () => { editor.repeat({ ending: ending.value }); commit(); };
  duration.onchange = () => { editor.duration(Number(duration.value)); commit(); };
  panel.querySelectorAll<HTMLButtonElement>("[data-shift]").forEach(b => {
    b.onclick = () => commit(editor.shift(Number(b.dataset.shift)));
  });
  return {
    render,
    reset(xml: string, m: Melody) {
      panel.hidden = true;
      toggle.setAttribute("aria-expanded", "false");
      pendingXml = xml;
      melody = m;
    },
  };
}
