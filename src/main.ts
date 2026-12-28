import "./style.css";
import { unzipSync, strFromU8 } from "fflate";
import { countEvent } from "./analytics";
import { AiError, checkAccess, codeFromUrl, isKnownVisitor, newCode, recognizeWithAi, storeCode, storeNewCode, storedCode, type AiAccess } from "./ai";
import { applyTranslations, getLang, setLang, t, type Key, type Lang } from "./i18n";
import { melodyRange, midiToName, parseMusicXml, type Melody } from "./melody";
import { melodyToMidi } from "./midi";
import { isIos } from "./device";
import { diagnostics } from "./diagnostics";
import { deleteSong, listSongs, saveSong, updateSong, type Song, type SongSettings } from "./library";
import { Player, type InstrumentId } from "./player";
import { ScoreView } from "./score";
import { humanToken } from "./turnstile";
import { fitToVoice, VOICES } from "./voice";

const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const els = {
  dropzone: $("dropzone"),
  cameraInput: $<HTMLInputElement>("camera-input"),
  fileInput: $<HTMLInputElement>("file-input"),
  xmlInput: $<HTMLInputElement>("xml-input"),
  demoButton: $<HTMLButtonElement>("demo-button"),
  preview: $("preview"),
  previewImg: $<HTMLImageElement>("preview-img"),
  recognizeButton: $<HTMLButtonElement>("recognize-button"),
  resetButton: $<HTMLButtonElement>("reset-button"),
  turnstile: $("turnstile"),
  aiRemaining: $("ai-remaining"),
  more: $("more"),
  moreButton: $<HTMLButtonElement>("more-button"),
  moreThanks: $("more-thanks"),
  aiBox: $("ai-box"),
  aiInvite: $<HTMLDetailsElement>("ai-invite"),
  aiForm: $<HTMLFormElement>("ai-form"),
  aiCode: $<HTMLInputElement>("ai-code"),
  aiFormError: $("ai-form-error"),
  aiLogout: $<HTMLButtonElement>("ai-logout"),
  aiNotice: $("ai-notice"),
  status: $("status"),
  statusText: $("status-text"),
  statusDetails: $<HTMLDetailsElement>("status-details"),
  statusLog: $("status-log"),
  copyLog: $<HTMLButtonElement>("copy-log"),
  playerCard: $("player-card"),
  melodyInfo: $("melody-info"),
  playButton: $<HTMLButtonElement>("play-button"),
  pitchButton: $<HTMLButtonElement>("pitch-button"),
  countin: $("countin"),
  tempo: $<HTMLInputElement>("tempo"),
  tempoValue: $<HTMLOutputElement>("tempo-value"),
  transposeValue: $<HTMLOutputElement>("transpose-value"),
  transposeDown: $<HTMLButtonElement>("transpose-down"),
  transposeReset: $<HTMLButtonElement>("transpose-reset"),
  transposeUp: $<HTMLButtonElement>("transpose-up"),
  voice: $<HTMLSelectElement>("voice"),
  instrument: $<HTMLSelectElement>("instrument"),
  fromMeasure: $<HTMLInputElement>("from-measure"),
  toMeasure: $<HTMLInputElement>("to-measure"),
  countIn: $<HTMLInputElement>("count-in"),
  loop: $<HTMLInputElement>("loop"),
  score: $("score"),
  downloadMidi: $<HTMLButtonElement>("download-midi"),
  downloadXml: $<HTMLButtonElement>("download-xml"),
  library: $("library"),
  libraryList: $<HTMLUListElement>("library-list"),
};

const player = new Player();
const scoreView = new ScoreView(els.score);

const state = {
  image: null as Blob | null,
  imageUrl: "",
  musicXml: "",
  melody: null as Melody | null,
  transpose: 0,
  songId: null as string | null,
  demo: false,
  playCounted: false,
  busy: false,
  /** Invite code in use. */
  code: null as string | null,
  /** Songs left, as the server last said; null until asked. */
  access: null as AiAccess | null,
  statusKey: null as { key: Key; vars: Record<string, string | number>; isError: boolean } | null,
};

function setStatus(key: Key | null, vars: Record<string, string | number> = {}, isError = false, details = ""): void {
  state.statusKey = key ? { key, vars, isError } : null;
  els.statusDetails.hidden = !details;
  els.statusDetails.open = false;
  els.statusLog.textContent = details;
  renderStatus();
}

function renderStatus(): void {
  const s = state.statusKey;
  els.status.hidden = !s;
  if (!s) return;
  els.statusText.textContent = t(s.key, s.vars);
  els.status.classList.toggle("error", s.isError);
  els.status.classList.toggle("working", state.busy);
}

function setBusy(busy: boolean): void {
  state.busy = busy;
  els.recognizeButton.disabled = busy;
  els.resetButton.disabled = busy;
  els.demoButton.disabled = busy;
  els.library.inert = busy;
  els.aiBox.inert = busy;
  renderStatus();
}

const scrollTo = (el: HTMLElement, block: ScrollLogicalPosition = "start") => el.scrollIntoView({ block });

/** The demo is only shown: its notes come from a file, so there is nothing to read. */
function showImage(file: Blob, demo = false): void {
  if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
  state.image = demo ? null : file;
  state.imageUrl = URL.createObjectURL(file);
  els.previewImg.src = state.imageUrl;
  els.preview.hidden = false;
  els.dropzone.hidden = true;
  setStatus(null);
  renderAi();
  if (demo) return;
  // Saved songs push the photo and its button below the screen; the photo has no height until it loads.
  const show = () => {
    // The notice says where the photo goes, so it must be seen together with the button above it.
    if (state.image === file) scrollTo(els.more.hidden ? els.aiNotice : els.more, "nearest");
  };
  els.previewImg.decode().then(show, show);
}

/** A photo to read. The count is asked again at zero: a lost reading may have been given back since. */
function takePhoto(file: Blob): void {
  showImage(file);
  if (!state.access || state.access.remaining === 0) refreshAccess();
}

function resetInput(): void {
  if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
  state.image = null;
  state.imageUrl = "";
  els.preview.hidden = true;
  els.dropzone.hidden = false;
  setStatus(null);
}

const MORE_KEY = "wantsMore";
let wantsMore = false;
try {
  wantsMore = localStorage.getItem(MORE_KEY) !== null;
} catch {
  // storage may be blocked
}

function renderAi(): void {
  const { access, code } = state;
  const usedUp = !code && access?.remaining === 0;
  els.recognizeButton.hidden = usedUp || !state.image;
  els.more.hidden = !usedUp;
  els.moreButton.hidden = wantsMore;
  els.moreThanks.textContent = wantsMore ? t("more.thanks") : "";
  els.aiRemaining.hidden = !access || usedUp;
  if (access) {
    els.aiRemaining.textContent = code
      ? t("ai.remainingInvite", { name: access.name ?? "", n: access.remaining })
      : t("ai.remainingFree", { n: access.remaining });
  }
  els.aiInvite.hidden = Boolean(code);
  els.aiLogout.hidden = !code;
}

async function loadAccess(): Promise<AiAccess> {
  const code = state.code;
  const access = await checkAccess(code);
  if (state.code === code) {
    state.access = access;
    if (code) storeCode(code);
  }
  renderAi();
  return access;
}

/** Shows how many songs are left; when the server does not answer, reading asks again and reports it. */
function refreshAccess(): void {
  loadAccess().catch(() => undefined);
}

function useCode(code: string | null, access: AiAccess | null = null): void {
  storeCode(code);
  state.code = code;
  state.access = access;
  renderAi();
}

/** The server does not know this code: back to the one that worked before an invite link, if any. */
function rejectCode(rejected: string | null): void {
  // Two requests can report the same bad code; the second must not drop the good one.
  if (state.code !== rejected) return;
  const before = storedCode();
  useCode(before === state.code ? null : before);
}

function setFormError(key: Key | null): void {
  els.aiFormError.textContent = key ? t(key) : "";
  // Translated again when the language changes.
  if (key) els.aiFormError.dataset.i18n = key;
  else delete els.aiFormError.dataset.i18n;
}

async function activateAi(code: string): Promise<void> {
  setFormError(null);
  try {
    useCode(code, await checkAccess(code));
    els.aiRemaining.focus();
  } catch (err) {
    setFormError(err instanceof AiError && err.code === "invalid_code" ? "ai.invalid" : "ai.offline");
  }
}

const AI_ERRORS: Partial<Record<string, Key>> = {
  daily_limit: "ai.dailyLimit",
  ip_limit: "ai.ipLimit",
  busy: "ai.busy",
  robot_check: "ai.robotCheck",
  no_notes: "status.noNotes",
  too_long: "ai.tooLong",
  bad_image: "ai.badImage",
  invalid_code: "ai.invalid",
  offline: "ai.offline",
};

async function readNotes(): Promise<void> {
  const { image, code } = state;
  if (!image || state.busy) return;
  setBusy(true);
  setStatus("ai.working");
  scrollTo(els.status, "nearest");
  let done = false;
  try {
    const access = state.access ?? (await loadAccess());
    if (!code && access.remaining === 0) throw new AiError("free_used", "no free songs left");
    const { musicXml, remaining } = await recognizeWithAi(image, code, async () => {
      const token = await humanToken(els.turnstile, access.siteKey ?? "", getLang(), () => {
        setStatus("ai.confirmHuman");
        scrollTo(els.status, "nearest");
      });
      setStatus("ai.working");
      return token;
    });
    state.access = { ...access, remaining };
    // The song is paid for: save it before drawing, which can fail.
    openMelody(musicXml);
    countEvent("rozpoznano");
    setStatus("status.done");
    remember(musicXml, image);
    // Another tap would read the same photo again and cost another song.
    state.image = null;
    done = true;
    await scoreView.show(musicXml).catch((err: unknown) => {
      // When saving failed too, that message matters more.
      if (state.songId) setStatus("status.notDrawn", {}, true, `${String(err)}\n${diagnostics()}`);
      console.error(err);
    });
    setBusy(false);
  } catch (err) {
    setBusy(false);
    const reason = err instanceof AiError ? err.code : "";
    if (reason === "free_used") {
      state.access = { ...state.access, remaining: 0 };
      setStatus(null);
    } else {
      const details = `${String(err)}\n${diagnostics()}`;
      setStatus(AI_ERRORS[reason] ?? "ai.error", {}, true, details);
      console.error(err);
      if (reason === "invalid_code") rejectCode(code);
      // After a lost connection the server may not have given the song back yet.
      if (reason !== "offline") refreshAccess();
    }
  }
  renderAi();
  // Above the player, so that the songs left (or the offer) and the player are both on the screen.
  const target = els.more.hidden ? (done ? els.aiRemaining : els.status) : els.more;
  scrollTo(target, done ? "start" : "nearest");
  // The button lost the focus while it was disabled, and may be gone now.
  (els.recognizeButton.hidden ? target : els.recognizeButton).focus({ preventScroll: true });
}

async function loadMusicXml(xml: string, demo = false): Promise<void> {
  openMelody(xml, demo);
  await scoreView.show(xml);
}

/** Everything but the drawn score. */
function openMelody(xml: string, demo = false): void {
  const melody = parseMusicXml(xml);
  if (melody.notes.length === 0) throw new AiError("no_notes", "no notes");
  player.reset();
  state.musicXml = xml;
  state.melody = melody;
  state.transpose = 0;
  state.songId = null;
  state.demo = demo;
  state.playCounted = false;
  els.playerCard.dataset.pitches = melody.notes.map((n) => n.midi).join(",");
  els.voice.value = "";
  els.tempo.value = String(Math.round(melody.tempo));
  els.fromMeasure.max = els.toMeasure.max = String(melody.measureCount);
  els.fromMeasure.value = "1";
  els.toMeasure.value = String(melody.measureCount);
  els.playerCard.hidden = false;
  renderPlayer();
}

function renderPlayer(): void {
  const m = state.melody;
  if (!m) return;
  els.tempoValue.textContent = els.tempo.value;
  els.transposeValue.textContent = state.transpose > 0 ? `+${state.transpose}` : String(state.transpose);
  const range = melodyRange(m.notes);
  const parts = [
    t("player.notes", { n: m.notes.length, m: m.measureCount }),
    t(m.timeGuessed ? "player.timeGuessed" : "player.time", { t: `${m.beatsPerMeasure}/${m.beatType}` }),
  ];
  if (range) {
    parts.push(t("player.range", { low: midiToName(range.low + state.transpose), high: midiToName(range.high + state.transpose) }));
  }
  els.melodyInfo.textContent = (m.title ? `${m.title} · ` : "") + parts.join(" · ");
  // Replacing the text node under a pressed finger cancels the tap (no click fires).
  const label = t(player.isPlaying ? "player.stop" : "player.play");
  if (els.playButton.textContent !== label) els.playButton.textContent = label;
  els.playButton.classList.toggle("playing", player.isPlaying);
}

function setTranspose(value: number): void {
  state.transpose = Math.max(-24, Math.min(24, value));
  renderPlayer();
  saveSettings();
  restartIfPlaying();
}

function restartIfPlaying(): void {
  if (player.isPlaying) void play();
}

async function play(): Promise<void> {
  const m = state.melody;
  if (!m) return;
  const from = Number(els.fromMeasure.value) || 1;
  const to = Number(els.toMeasure.value) || m.measureCount;
  const started = player.play(m, {
    tempo: Number(els.tempo.value),
    transpose: state.transpose,
    instrument: els.instrument.value as InstrumentId,
    countIn: els.countIn.checked,
    loop: els.loop.checked,
    fromMeasure: Math.min(from, to) - 1,
    toMeasure: Math.max(from, to) - 1,
  });
  renderPlayer();
  try {
    await started;
    clearSoundError();
    // Once per loaded song: tempo or key changes restart playback and must not count again.
    if (player.isPlaying && !state.playCounted) {
      state.playCounted = true;
      countEvent(state.demo ? "prehrano-ukazka" : "prehrano");
    }
  } catch (err) {
    soundFailed(err);
  }
  renderPlayer();
}

function soundFailed(err: unknown): void {
  setStatus("player.loadError", {}, true, String(err));
}

function clearSoundError(): void {
  if (state.statusKey?.key === "player.loadError") setStatus(null);
}

function download(data: BlobPart, type: string, ext: string): void {
  const name = (state.melody?.title || "melodie").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "melodie";
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function readMusicXmlFile(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (!isZip) return new TextDecoder().decode(bytes);
  const files = unzipSync(bytes);
  const container = files["META-INF/container.xml"];
  const rootPath = container ? /full-path="([^"]+)"/.exec(strFromU8(container))?.[1] : undefined;
  const entry =
    (rootPath && files[rootPath]) ||
    Object.entries(files).find(([name]) => !name.startsWith("META-INF/") && /\.(xml|musicxml)$/i.test(name))?.[1];
  if (!entry) throw new Error("MXL");
  return strFromU8(entry);
}

function fillVoiceOptions(): void {
  const current = els.voice.value;
  els.voice.innerHTML = "";
  const none = new Option(t("player.voice.none"), "");
  els.voice.add(none);
  for (const v of VOICES) els.voice.add(new Option(t(`voice.${v.id}` as Key), v.id));
  els.voice.value = current;
}

function renderLanguage(lang: Lang): void {
  setLang(lang);
  document.querySelectorAll<HTMLButtonElement>("[data-lang]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.lang === lang));
  });
  fillVoiceOptions();
  renderStatus();
  renderPlayer();
  renderAi();
  renderLibrary();
}

/** For small follow-up writes (settings, name, thumbnail): a failure must not interrupt singing, so it stays silent. */
function store(write: () => void): void {
  try {
    write();
  } catch {
    // storage full or blocked
  }
}

function currentSettings(): SongSettings {
  return {
    tempo: Number(els.tempo.value),
    transpose: state.transpose,
    voice: els.voice.value,
    instrument: els.instrument.value,
    from: Number(els.fromMeasure.value),
    to: Number(els.toMeasure.value),
    countIn: els.countIn.checked,
    loop: els.loop.checked,
  };
}

function applySettings(s: SongSettings): void {
  els.tempo.value = String(s.tempo);
  state.transpose = s.transpose;
  els.voice.value = s.voice;
  els.instrument.value = s.instrument;
  // Songs saved before an instrument was removed would leave the list empty.
  if (!els.instrument.value) els.instrument.value = "piano";
  els.fromMeasure.value = String(s.from);
  els.toMeasure.value = String(s.to);
  els.countIn.checked = s.countIn;
  els.loop.checked = s.loop;
  player.preload(els.instrument.value as InstrumentId).catch(soundFailed);
  renderPlayer();
}

function saveSettings(): void {
  const id = state.songId;
  if (id) store(() => updateSong(id, { settings: currentSettings() }));
}

async function thumbnail(image: Blob): Promise<string | null> {
  try {
    const bitmap = await createImageBitmap(image);
    const canvas = document.createElement("canvas");
    canvas.width = 160;
    canvas.height = Math.max(1, Math.round((160 * bitmap.height) / bitmap.width));
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    return canvas.toDataURL("image/jpeg", 0.7);
  } catch {
    return null;
  }
}

/** Saves the song that was just loaded, or picks up the saved copy (and its settings) when the same notes come in again. */
function remember(xml: string, image: Blob | null, fileName = ""): void {
  const existing = listSongs().find((s) => s.xml === xml);
  if (existing) {
    state.songId = existing.id;
    if (existing.settings) applySettings(existing.settings);
    setStatus("status.savedSettings");
    return;
  }
  const now = new Date();
  const song: Song = {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    name:
      state.melody?.title ||
      fileName ||
      t("library.defaultName", { date: now.toLocaleString(getLang(), { dateStyle: "short", timeStyle: "short" }) }),
    createdAt: now.getTime(),
    xml,
    thumb: null,
    settings: currentSettings(),
  };
  try {
    saveSong(song);
  } catch {
    setStatus("status.notSaved", {}, true);
    return;
  }
  state.songId = song.id;
  navigator.storage?.persist?.().catch(() => undefined);
  renderLibrary();
  // The thumbnail comes after the save, so a slow decode never holds back the song id and a full storage never costs the song.
  if (image) {
    void thumbnail(image).then((thumb) => {
      if (!thumb) return;
      store(() => updateSong(song.id, { thumb }));
      renderLibrary();
    });
  }
}

const songTemplate = document.createElement("template");
songTemplate.innerHTML =
  '<li><button type="button" class="song-open"><img class="song-thumb" alt="" /><span class="song-text"><span class="song-name"></span><small class="muted"></small></span></button>' +
  '<button type="button" class="btn small song-rename">✏️</button><button type="button" class="btn small song-delete">🗑️</button></li>';

function renderLibrary(): void {
  const songs = listSongs();
  els.library.hidden = songs.length === 0;
  els.libraryList.replaceChildren(
    ...songs.map((song) => {
      const li = (songTemplate.content.cloneNode(true) as DocumentFragment).firstElementChild as HTMLLIElement;
      li.dataset.id = song.id;
      const img = li.querySelector("img")!;
      if (song.thumb) img.src = song.thumb;
      else img.replaceWith(Object.assign(document.createElement("span"), { className: "song-thumb", textContent: "🎵" }));
      li.querySelector(".song-name")!.textContent = song.name;
      li.querySelector("small")!.textContent = new Date(song.createdAt).toLocaleDateString(getLang());
      for (const [cls, key] of [["song-rename", "library.rename"], ["song-delete", "library.delete"]] as const) {
        const b = li.querySelector(`.${cls}`)!;
        b.setAttribute("aria-label", t(key));
        b.setAttribute("title", t(key));
      }
      return li;
    }),
  );
}

async function openSong(song: Song): Promise<void> {
  resetInput();
  try {
    await loadMusicXml(song.xml);
    scrollTo(els.playerCard);
  } catch (err) {
    setStatus("status.badFile", { msg: err instanceof Error ? err.message : String(err) }, true);
    return;
  }
  state.songId = song.id;
  if (song.settings) applySettings(song.settings);
  setStatus(null);
}

player.setEvents({
  onNote: (note) => {
    els.countin.textContent = "";
    scoreView.moveTo(note.start);
  },
  onCountIn: (beat) => {
    els.countin.textContent = t("player.countBeat", { n: beat });
  },
  onEnd: () => {
    els.countin.textContent = "";
    scoreView.hideCursor();
    renderPlayer();
  },
});

for (const input of [els.cameraInput, els.fileInput]) {
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) takePhoto(file);
  });
}

els.dropzone.addEventListener("dragover", (e) => {
  e.preventDefault();
  els.dropzone.classList.add("over");
});
els.dropzone.addEventListener("dragleave", () => els.dropzone.classList.remove("over"));
els.dropzone.addEventListener("drop", (e) => {
  e.preventDefault();
  els.dropzone.classList.remove("over");
  const file = e.dataTransfer?.files[0];
  if (!file) return;
  if (file.type.startsWith("image/")) {
    takePhoto(file);
  } else {
    void openMusicXml(file);
  }
});

async function openMusicXml(file: File): Promise<void> {
  try {
    const xml = await readMusicXmlFile(file);
    await loadMusicXml(xml);
    scrollTo(els.playerCard);
    setStatus(null);
    remember(xml, null, file.name.replace(/\.(musicxml|xml|mxl)$/i, ""));
  } catch (err) {
    setStatus("status.badFile", { msg: err instanceof Error ? err.message : String(err) }, true);
  }
}

els.xmlInput.addEventListener("change", () => {
  const file = els.xmlInput.files?.[0];
  els.xmlInput.value = "";
  if (file) void openMusicXml(file);
});

els.demoButton.addEventListener("click", async () => {
  const base = `${import.meta.env.BASE_URL}demo/oda-na-radost`;
  const [img, xml] = await Promise.all([fetch(`${base}.png`).then((r) => r.blob()), fetch(`${base}.musicxml`).then((r) => r.text())]);
  showImage(img, true);
  await loadMusicXml(xml, true);
  scrollTo(els.playerCard);
});

els.recognizeButton.addEventListener("click", () => void readNotes());
els.moreButton.addEventListener("click", () => {
  countEvent("chci-dalsi");
  wantsMore = true;
  store(() => localStorage.setItem(MORE_KEY, "1"));
  renderAi();
  els.moreThanks.focus();
});
els.aiForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const code = els.aiCode.value.trim();
  if (code) void activateAi(code);
});
els.aiLogout.addEventListener("click", () => {
  useCode(null);
  if (!state.busy) setStatus(null);
  els.aiInvite.querySelector("summary")?.focus();
  if (state.image || isKnownVisitor()) refreshAccess();
});
els.copyLog.addEventListener("click", () => {
  void navigator.clipboard?.writeText(els.statusLog.textContent ?? "").then(() => {
    els.copyLog.textContent = t("status.copied");
  });
});
els.resetButton.addEventListener("click", resetInput);

els.playButton.addEventListener("click", () => {
  if (player.isPlaying) {
    player.stop();
    els.countin.textContent = "";
    scoreView.hideCursor();
    renderPlayer();
  } else {
    void play();
  }
});

els.pitchButton.addEventListener("click", () => {
  const m = state.melody;
  const from = (Number(els.fromMeasure.value) || 1) - 1;
  const first = m?.notes.find((n) => n.measure >= from) ?? m?.notes[0];
  if (first) player.playPitch(first.midi + state.transpose, els.instrument.value as InstrumentId).catch(soundFailed);
});

els.tempo.addEventListener("input", renderPlayer);
els.tempo.addEventListener("change", restartIfPlaying);
els.transposeDown.addEventListener("click", () => setTranspose(state.transpose - 1));
els.transposeUp.addEventListener("click", () => setTranspose(state.transpose + 1));
els.transposeReset.addEventListener("click", () => {
  els.voice.value = "";
  setTranspose(0);
});
els.voice.addEventListener("change", () => {
  const voice = VOICES.find((v) => v.id === els.voice.value);
  if (voice && state.melody) setTranspose(fitToVoice(state.melody.notes, voice));
});
els.instrument.addEventListener("change", () => {
  clearSoundError();
  player.preload(els.instrument.value as InstrumentId).catch(soundFailed);
  restartIfPlaying();
});
for (const el of [els.fromMeasure, els.toMeasure, els.countIn, els.loop]) el.addEventListener("change", restartIfPlaying);

els.playerCard.addEventListener("change", saveSettings);

els.libraryList.addEventListener("click", (e) => {
  const button = (e.target as Element).closest("button");
  const id = button?.closest("li")?.dataset.id;
  const song = listSongs().find((s) => s.id === id);
  if (!button || !song || state.busy) return;
  if (button.classList.contains("song-open")) {
    void openSong(song);
    return;
  }
  if (button.classList.contains("song-rename")) {
    const name = prompt(t("library.renamePrompt"), song.name)?.trim();
    if (name) store(() => updateSong(song.id, { name }));
  } else if (button.classList.contains("song-delete")) {
    if (!confirm(t("library.deleteConfirm", { name: song.name }))) return;
    store(() => deleteSong(song.id));
    if (state.songId === song.id) state.songId = null;
  }
  const action = button.className.match(/song-\w+/)?.[0];
  renderLibrary();
  // The list is rebuilt, so keyboard focus goes back to the same button, or to the first song after a delete.
  (els.libraryList.querySelector<HTMLElement>(`li[data-id="${song.id}"] .${action}`) ?? els.libraryList.querySelector<HTMLElement>(".song-open"))?.focus();
});

els.downloadMidi.addEventListener("click", () => {
  if (state.melody) download(melodyToMidi(state.melody, state.transpose, Number(els.tempo.value)), "audio/midi", "mid");
});
els.downloadXml.addEventListener("click", () => {
  if (state.musicXml) download(state.musicXml, "application/vnd.recordare.musicxml+xml", "musicxml");
});

document.querySelectorAll<HTMLButtonElement>("[data-lang]").forEach((b) => {
  b.addEventListener("click", () => renderLanguage(b.dataset.lang as Lang));
});

type Theme = "light" | "dark" | "system";
const systemDark = matchMedia("(prefers-color-scheme: dark)");

function savedTheme(): Theme {
  try {
    const saved = localStorage.getItem("theme");
    if (saved === "light" || saved === "dark") return saved;
  } catch {
    // storage may be blocked
  }
  return "system";
}

function renderTheme(theme: Theme): void {
  const dark = theme === "dark" || (theme === "system" && systemDark.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelectorAll<HTMLButtonElement>("[data-theme-choice]").forEach((b) => {
    b.setAttribute("aria-pressed", String(b.dataset.themeChoice === theme));
  });
}

document.querySelectorAll<HTMLButtonElement>("[data-theme-choice]").forEach((b) => {
  b.addEventListener("click", () => {
    const theme = b.dataset.themeChoice as Theme;
    try {
      if (theme === "system") localStorage.removeItem("theme");
      else localStorage.setItem("theme", theme);
    } catch {
      // storage may be blocked
    }
    renderTheme(theme);
  });
});
systemDark.addEventListener("change", () => renderTheme(savedTheme()));
renderTheme(savedTheme());

$("silent-hint").hidden = !isIos;
$("library-ios").hidden = !isIos;

applyTranslations();
renderLanguage(getLang());
const linkCode = codeFromUrl();
// Saved at once: the address no longer has it, and the server may be down or init.js may reload the page.
if (linkCode) storeNewCode(linkCode);
const unconfirmed = linkCode ?? newCode();
state.code = unconfirmed ?? storedCode();
renderAi();
if (state.code) {
  const code = state.code;
  loadAccess().catch((err: unknown) => {
    if (!(err instanceof AiError) || err.code !== "invalid_code") {
      if (unconfirmed) setStatus("ai.offline", {}, true);
      return;
    }
    if (state.code !== code) return;
    rejectCode(code);
    if (state.code) {
      setStatus("ai.invalid", {}, true);
      scrollTo(els.status, "center");
      refreshAccess();
      return;
    }
    els.aiInvite.open = true;
    setFormError("ai.invalid");
    scrollTo(els.aiFormError, "center");
  });
} else if (isKnownVisitor()) {
  refreshAccess();
}
