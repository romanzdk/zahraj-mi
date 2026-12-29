import { countEvent } from "./analytics";
import { commonChords, melodyKey, suggestChords, transposeChord, type ChordMap } from "./chords";
import { t } from "./i18n";
import type { Melody } from "./melody";
import { drawQr, shareUrl, type SharedSong } from "./share";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

export function setupSongTools(save: () => void, restart: () => void, song: () => SharedSong) {
  const enabled = $<HTMLInputElement>("accompaniment");
  const row = $("chords");
  const lyrics = $<HTMLTextAreaElement>("lyrics");
  const large = $<HTMLButtonElement>("large-text");
  const sing = $<HTMLDialogElement>("sing");
  const smaller = $<HTMLButtonElement>("smaller");
  const larger = $<HTMLButtonElement>("larger");
  const share = $<HTMLDialogElement>("share");
  const rights = $<HTMLInputElement>("rights");
  const link = $<HTMLInputElement>("share-link");
  const qr = $<HTMLCanvasElement>("qr");
  const message = $("share-message");
  const result = $("share-result");
  const copy = $("copy-share");
  let overrides: ChordMap = {};
  let automatic: (string | null)[] = [];
  let choices: string[] = [];
  let transpose = 0;
  let size = 3;

  function renderChords(shift = transpose) {
    transpose = shift;
    row.hidden = !enabled.checked;
    row.replaceChildren();
    if (row.hidden) return;
    automatic.forEach((suggestion, index) => {
      const label = document.createElement("label");
      label.textContent = t("edit.bar", { n: index + 1 });
      const select = document.createElement("select");
      const current = overrides[index];
      const auto = suggestion ? transposeChord(suggestion, shift) : "–";
      select.add(new Option(auto + " (auto)", ""));
      for (const symbol of new Set([...choices, current])) {
        if (symbol) select.add(new Option(transposeChord(symbol, shift), symbol));
      }
      select.add(new Option(t("chords.none"), "-"));
      select.value = current === null ? "-" : current ?? "";
      select.onchange = () => {
        if (!select.value) delete overrides[index];
        else overrides[index] = select.value === "-" ? null : select.value;
        save();
        restart();
      };
      label.append(select);
      row.append(label);
    });
  }

  enabled.onchange = () => {
    renderChords();
    restart();
  };
  lyrics.oninput = () => {
    large.disabled = !lyrics.value.trim();
    save();
  };
  function resize(next: number) {
    size = next;
    $("sing-text").style.fontSize = size + "rem";
    smaller.disabled = size <= 2;
    larger.disabled = size >= 6;
  }
  large.onclick = () => {
    $("sing-text").textContent = lyrics.value;
    resize(size);
    sing.showModal();
    $("sing-text").scrollTop = 0;
  };
  $("sing-play").onclick = () => $("play-button").click();
  for (const dialog of [sing, share]) {
    dialog.querySelector<HTMLButtonElement>("[data-i18n='dialog.close']")!.onclick = () => dialog.close();
  }
  smaller.onclick = () => resize(size - 0.5);
  larger.onclick = () => resize(size + 0.5);

  function clearLink() {
    result.hidden = qr.hidden = true;
    link.value = message.textContent = "";
    copy.textContent = t("share.copy");
    qr.width = 0;
  }
  share.onclose = () => {
    rights.checked = false;
    clearLink();
  };
  $("share-button").onclick = () => {
    rights.checked = false;
    clearLink();
    share.showModal();
  };
  rights.onchange = async () => {
    clearLink();
    if (!rights.checked) return;
    try {
      link.value = shareUrl(song(), location.href);
    } catch {
      message.textContent = t("share.error");
      return;
    }
    result.hidden = false;
    countEvent("sdileno");
    const url = link.value;
    try {
      await drawQr(qr, url);
      if (link.value === url) qr.hidden = false;
    } catch {
      if (link.value === url) message.textContent = t("share.noQr");
    }
  };
  copy.onclick = async () => {
    try {
      await navigator.clipboard.writeText(link.value);
      copy.textContent = t("share.copied");
    } catch {
      link.select();
      message.textContent = t("share.manual");
    }
  };

  function suggest(m: Melody) {
    const key = melodyKey(m);
    automatic = suggestChords(m, key);
    choices = commonChords(key);
    renderChords();
  }

  return {
    enabled, suggest, renderChords,
    reset(m: Melody) {
      enabled.checked = false;
      transpose = 0;
      $<HTMLDetailsElement>("lyrics-panel").open = false;
      lyrics.value = "";
      large.disabled = true;
      overrides = {};
      suggest(m);
    },
    restore(data: { lyrics?: string; chords?: ChordMap }) {
      lyrics.value = data.lyrics ?? "";
      large.disabled = !lyrics.value.trim();
      overrides = { ...data.chords };
      renderChords();
    },
    fields: () => ({ lyrics: lyrics.value, chords: overrides }),
    chords: () => automatic.map((symbol, i) => i in overrides ? overrides[i] : symbol),
  };
}
