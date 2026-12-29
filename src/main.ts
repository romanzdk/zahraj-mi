import { ACCOUNTS, PAYMENTS, setupAccount } from "./account";
import { setupPwa } from "./pwa";
import { folkSongs } from "./folk-songs";
import "./style.css";
import { setupSongTools } from "./song-tools";
import { decodeShare } from "./share";
import { MusicFileLimit, readMusicXmlFile } from "./music-file";
import { countEvent } from "./analytics";
import { setupEditor } from "./editor-view";
import { maxPages, PageLimit, PdfSizeLimit, pdfPages } from "./pdf";
import { AiError, guessedMeasures, mergeAiMelodies, aiMelodyToMusicXml, type AiMelody, checkAccess, codeFromUrl, isKnownVisitor, newCode, recognizeWithAi, storeCode, storeNewCode, storedCode, type AiAccess } from "./ai";
import { applyTranslations, getLang, setLang, t, type Key, type Lang } from "./i18n";
import { hasRepeats, melodyRange, midiToName, parseMusicXml, type Melody } from "./melody";
import { melodyToMidi } from "./midi";
import { isIos } from "./device";
import { diagnostics } from "./diagnostics";
import { deleteSong, listSongs, saveSong, updateSong, type Song, type SongSettings } from "./library";
import { Player, type PlayOptions, type InstrumentId } from "./player";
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
  pages: $("pages"),
  pageCount: $("page-count"),
  recognizeButton: $<HTMLButtonElement>("recognize-button"),
  resetButton: $<HTMLButtonElement>("reset-button"),
  turnstile: $("turnstile"),
  aiRemaining: $("ai-remaining"),
  more: $("more"),
  moreText: $("more-text"),
  moreSignIn: $<HTMLButtonElement>("more-sign-in"),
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
  songTitle: $("song-title"),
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
  repeats: $<HTMLInputElement>("repeats"),
  downloadMp3: $<HTMLButtonElement>("download-mp3"),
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
  pages: [] as Blob[],
  completed: [] as AiMelody[],
  musicXml: "",
  melody: null as Melody | null,
  transpose: 0,
  songId: null as string | null,
  sharedTitle: null as string | null,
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
  els.dropzone.inert = busy;
  $("edit-toggle").inert = busy;
  $("editor").inert = busy;
  els.library.inert = busy;
  $("folk-songs").inert = busy;
  els.aiBox.inert = busy;
  renderStatus();
}

const scrollTo = (el: HTMLElement, block: ScrollLogicalPosition = "start") => el.scrollIntoView({ block });

function showPages(pages: Blob[], demo = false): void {
  resetInput();
  state.pages = demo ? [] : pages;
  for (const page of pages) {
    const img = new Image();
    if (!els.pages.childElementCount) img.id = "preview-img";
    img.src = URL.createObjectURL(page);
    img.alt = "";
    els.pages.append(img);
  }
  els.preview.hidden = false;
  els.dropzone.hidden = true;
  renderAi();
  if (demo) return;
  const show = () => {
    if (state.pages === pages) scrollTo(els.more.hidden ? els.aiNotice : els.more, "nearest");
  };
  els.pages.querySelector("img")!.decode().then(show, show);
  if (!state.access || state.access.remaining === 0) refreshAccess();
}

const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);

async function choosePages(files: File[]) {
  if (!files.length || state.busy) return;
  if (files.length > maxPages || (files.length > 1 && files.some(isPdf))) {
    setStatus("pages.limit", { n: maxPages }, true);
    return;
  }
  const pdf = isPdf(files[0]);
  setBusy(true);
  setStatus("pages.prepare");
  try {
    if (pdf) {
      showPages(await pdfPages(files[0]));
    } else {
      for (const file of files) {
        const image = new Image();
        image.src = URL.createObjectURL(file);
        try {
          await image.decode();
          if (!image.naturalWidth || !image.naturalHeight) throw new Error("Empty image");
        } finally {
          URL.revokeObjectURL(image.src);
        }
      }
      showPages(files);
    }
  } catch (error) {
    const key = error instanceof PageLimit ? "pages.limit" : error instanceof PdfSizeLimit ? "pages.size"
      : pdf ? "pages.bad" : "ai.badImage";
    setStatus(key, { n: maxPages }, true, String(error));
  } finally {
    setBusy(false);
  }
}

function resetInput(): void {
  for (const img of els.pages.querySelectorAll("img")) URL.revokeObjectURL(img.src);
  els.pages.replaceChildren();
  state.pages = [];
  state.completed = [];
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
  els.recognizeButton.hidden = usedUp || !state.pages.length;
  els.pageCount.hidden = state.pages.length < 2;
  els.pageCount.textContent = t("pages.count", { n: state.pages.length });
  if (state.completed.length && !state.busy) els.pageCount.textContent += " " + t("pages.retry", { n: state.completed.length });
  if (usedUp && els.more.hidden) countEvent("limit");
  els.more.hidden = !usedUp;
  const canSignIn = ACCOUNTS && !access?.account;
  const canBuy = PAYMENTS && !!access?.account && !access.subscribed;
  els.moreText.textContent = t(canSignIn ? "more.signIn" : access?.subscribed ? "more.nextMonth" : canBuy ? "more.buy" : access?.account ? "more.offerAccount" : "more.offer");
  els.moreSignIn.hidden = !canSignIn && !canBuy;
  els.moreSignIn.dataset.i18n = canBuy ? "more.choose" : "account.signIn";
  els.moreSignIn.textContent = t(canBuy ? "more.choose" : "account.signIn");
  const asksInterest = !canSignIn && !canBuy && !access?.subscribed;
  els.moreButton.hidden = !asksInterest || wantsMore;
  els.moreThanks.textContent = asksInterest && wantsMore ? t("more.thanks") : "";
  els.aiRemaining.hidden = !access || usedUp;
  if (access) {
    els.aiRemaining.textContent = code
      ? t("ai.remainingInvite", { name: access.name ?? "", n: access.remaining })
      : access.subscribed ? t("ai.remainingPlan", { n: access.remaining })
      : access.account ? t("ai.remainingAccount", { n: access.remaining })
      : t("ai.remainingFree", { n: access.remaining });
  }
  els.aiNotice.hidden = els.recognizeButton.hidden;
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
    $<HTMLDialogElement>("account").close();
    els.aiRemaining.focus();
  } catch (err) {
    setFormError(err instanceof AiError ? AI_ERRORS[err.code] ?? "ai.offline" : "ai.offline");
  }
}

const AI_ERRORS: Partial<Record<string, Key>> = {
  invite_limit: "ai.inviteLimit",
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
  const { pages, completed, code } = state;
  if (!pages.length || state.busy) return;
  setBusy(true);
  countEvent("cteni-zahajeno");
  setStatus("ai.working");
  scrollTo(els.status, "nearest");
  let done = false;
  let guessed = "";
  let retake = false;
  try {
    const access = state.access ?? (await loadAccess());
    if (!code && access.remaining === 0) throw new AiError("free_used", "no free songs left");
    if (pages.length > 1 && pages.length - completed.length > access.remaining) {
      setBusy(false);
      countEvent("limit");
      setStatus("pages.insufficient", {}, true);
      return;
    }
    while (completed.length < pages.length) {
      const progress = () => pages.length === 1 ? setStatus("ai.working")
        : setStatus("pages.progress", { i: completed.length + 1, n: pages.length });
      progress();
      const { melody, remaining, retake: free } = await recognizeWithAi(pages[completed.length], code, async () => {
        const token = await humanToken(els.turnstile, access.siteKey ?? "", getLang(), () => {
          setStatus("ai.confirmHuman");
          scrollTo(els.status, "nearest");
        });
        progress();
        return token;
      });
      state.access = { ...access, remaining };
      retake ||= free === true;
      completed.push(melody);
    }
    const read = mergeAiMelodies(completed);
    guessed = guessedMeasures(read.measures);
    const musicXml = aiMelodyToMusicXml(read);
    // The song is paid for: save it before drawing, which can fail.
    openMelody(musicXml);
    countEvent("rozpoznano");
    if (!guessed) setStatus("status.done");
    else setStatus(retake ? "status.retake" : /\D/.test(guessed) ? "status.guessedMany" : "status.guessedOne", { m: guessed });
    remember(musicXml, pages[0]);
    // Another tap would read the same photo again and cost another song.
    state.pages = [];
    state.completed = [];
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
      countEvent(["daily_limit", "ip_limit", "invite_limit"].includes(reason) ? "limit" : "cteni-selhalo");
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
  const target = els.more.hidden ? (done && !guessed ? els.aiRemaining : els.status) : els.more;
  scrollTo(target, done ? "start" : "nearest");
  // The button lost the focus while it was disabled, and may be gone now.
  (els.recognizeButton.hidden ? target : els.recognizeButton).focus({ preventScroll: true });
}

function loadMusicXml(xml: string, demo = false): Promise<void> {
  openMelody(xml, demo);
  return drawScore(xml);
}

async function drawScore(xml: string): Promise<void> {
  $("edit-toggle").inert = true;
  try {
    await scoreView.show(xml);
  } finally {
    $("edit-toggle").inert = false;
  }
}

const songTools = setupSongTools(() => {
  if (state.sharedTitle !== null) return;
  if (!state.songId) {
    remember(state.musicXml, null, "", true);
    return;
  }
  try {
    updateSong(state.songId, songTools.fields());
  } catch {
    setStatus("status.notSaved", {}, true);
  }
}, restartIfPlaying, () => ({
  ...songTools.fields(),
  title: savedName() ?? state.sharedTitle ?? state.melody?.title ?? "",
  xml: state.musicXml,
  tempo: Number(els.tempo.value),
  transpose: state.transpose,
  accompaniment: songTools.enabled.checked,
}));

/** Everything but the drawn score. */
function openMelody(xml: string, demo = false): void {
  const melody = parseMusicXml(xml);
  if (melody.notes.length === 0) throw new AiError("no_notes", "no notes");
  player.reset();
  editor.reset(xml, melody);
  state.sharedTitle = null;
  $("shared-banner").hidden = true;
  songTools.reset(melody);
  els.repeats.checked = true;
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
  $("how-it-works").hidden = true;
  renderTitle();
  renderPlayer();
}

const editor = setupEditor((xml, preview) => {
  player.stop();
  els.countin.textContent = "";
  const melody = parseMusicXml(xml);
  state.musicXml = xml;
  state.melody = melody;
  songTools.suggest(melody);
  els.playerCard.dataset.pitches = melody.notes.map(n => n.midi).join(",");
  renderPlayer();
  if (preview !== undefined) player.playPitch(preview + state.transpose, els.instrument.value as InstrumentId, 0.4).catch(soundFailed);
  if (state.songId) {
    try {
      updateSong(state.songId, { xml });
    } catch {
      setStatus("status.notSaved", {}, true);
    }
  } else if (state.sharedTitle === null) remember(xml, null);
  void scoreView.show(xml).catch(err => setStatus("status.notDrawn", {}, true, String(err)));
  return melody;
});

const savedName = () => listSongs().find((song) => song.id === state.songId)?.name;

function renderTitle(): void {
  els.songTitle.textContent = state.sharedTitle || savedName() || state.melody?.title || t("step2.title");
}

function renderPlayer(): void {
  const m = state.melody;
  if (!m) return;
  els.tempoValue.textContent = els.tempo.value;
  els.repeats.parentElement!.hidden = !hasRepeats(m);
  els.transposeValue.textContent = state.transpose
    ? (state.transpose > 0 ? "+" : "−") + Math.abs(state.transpose)
    : t("player.original").toLowerCase();
  const range = melodyRange(m.notes);
  const parts = [
    t("player.notes", { n: m.notes.length, m: m.measureCount }),
    t(m.timeGuessed ? "player.timeGuessed" : "player.time", { t: `${m.beatsPerMeasure}/${m.beatType}` }),
  ];
  if (range) {
    parts.push(t("player.range", { low: midiToName(range.low + state.transpose), high: midiToName(range.high + state.transpose) }));
  }
  els.melodyInfo.textContent = parts.join(" · ");
  // Replacing the text node under a pressed finger cancels the tap (no click fires).
  const label = t(player.isPlaying ? "player.stop" : "player.play");
  if (els.playButton.textContent !== label) els.playButton.textContent = label;
  if ($("sing-play").textContent !== label) $("sing-play").textContent = label;
  els.playButton.classList.toggle("playing", player.isPlaying);
}

function setTranspose(value: number): void {
  state.transpose = Math.max(-24, Math.min(24, value));
  songTools.renderChords(state.transpose);
  renderPlayer();
  saveSettings();
  restartIfPlaying();
}

function restartIfPlaying(): void {
  if (player.isPlaying) void play();
}

function playOptions(m: Melody): PlayOptions {
  const from = Number(els.fromMeasure.value) || 1;
  const to = Number(els.toMeasure.value) || m.measureCount;
  return {
    tempo: Number(els.tempo.value),
    transpose: state.transpose,
    instrument: els.instrument.value as InstrumentId,
    countIn: els.countIn.checked,
    loop: els.loop.checked,
    accompaniment: songTools.enabled.checked,
    repeats: els.repeats.checked,
    chords: songTools.chords(),
    fromMeasure: Math.min(from, to) - 1,
    toMeasure: Math.max(from, to) - 1,
  };
}

async function play(): Promise<void> {
  const m = state.melody;
  if (!m) return;
  const started = player.play(m, playOptions(m));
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

function download(data: BlobPart, type: string, ext: string, title = state.melody?.title): void {
  const name = (title || "melodie").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-|-$/g, "") || "melodie";
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${name}.${ext}`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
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
    b.hidden = b.dataset.lang === lang;
  });
  fillVoiceOptions();
  editor.render();
  songTools.renderChords();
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
    accompaniment: songTools.enabled.checked,
    repeats: els.repeats.checked,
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
  els.repeats.checked = s.repeats ?? true;
  songTools.enabled.checked = s.accompaniment ?? false;
  songTools.renderChords(state.transpose);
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
function remember(xml: string, image: Blob | null, fileName = "", newCopy = false): void {
  const existing = !newCopy && listSongs().find((s) => s.xml === xml);
  if (existing) {
    state.songId = existing.id;
    renderTitle();
    songTools.restore(existing);
    if (existing.settings) applySettings(existing.settings);
    setStatus("status.savedSettings");
    return;
  }
  const now = new Date();
  const song: Song = {
    id: `${now.getTime()}-${Math.random().toString(36).slice(2, 8)}`,
    ...songTools.fields(),
    name:
      state.sharedTitle ||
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
  '<button type="button" class="btn small song-rename"><svg class="icon" aria-hidden="true"><use href="#i-pencil" /></svg></button><button type="button" class="btn small song-delete"><svg class="icon" aria-hidden="true"><use href="#i-trash" /></svg></button></li>';

function renderLibrary(): void {
  renderTitle();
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
    const drawn = loadMusicXml(song.xml);
    state.songId = song.id;
    renderTitle();
    songTools.restore(song);
    if (song.settings) applySettings(song.settings);
    await drawn;
    scrollTo(els.playerCard);
  } catch (err) {
    setStatus("status.badFile", {}, true, String(err));
    return;
  }

  setStatus(null);
}

player.setEvents({
  onNote: (note) => {
    els.countin.textContent = "";
    scoreView.moveTo(note.measure, note.start - (state.melody?.measureStarts[note.measure] ?? 0));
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
    const files = Array.from(input.files ?? []);
    input.value = "";
    void choosePages(files);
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
  const files = Array.from(e.dataTransfer?.files ?? []);
  if (files.length === 1 && /\.(musicxml|xml|mxl)$/i.test(files[0].name)) void openMusicXml(files[0]);
  else void choosePages(files);
});

async function openMusicXml(file: File): Promise<void> {
  try {
    const xml = await readMusicXmlFile(file);
    const drawn = loadMusicXml(xml);
    setStatus(null);
    remember(xml, null, file.name.replace(/\.(musicxml|xml|mxl)$/i, ""));
    await drawn;
    scrollTo(els.playerCard);
  } catch (err) {
    setStatus(err instanceof MusicFileLimit ? "status.fileLimit" : "status.badFile", {}, true, String(err));
  }
}

els.xmlInput.addEventListener("change", () => {
  const file = els.xmlInput.files?.[0];
  els.xmlInput.value = "";
  if (file) void openMusicXml(file);
});

function focusPlayer(): void {
  scrollTo(els.playerCard);
  els.playButton.focus({ preventScroll: true });
}

for (const song of folkSongs) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.song = song.id;
  button.textContent = song.title;
  button.onclick = () => {
    resetInput();
    openMelody(song.xml);
    songTools.restore(song);
    focusPlayer();
    void drawScore(song.xml).catch(err => setStatus("status.notDrawn", {}, true, String(err)));
  };
  $("folk-songs").append(button);
}

els.demoButton.addEventListener("click", async () => {
  const base = `${import.meta.env.BASE_URL}demo/oda-na-radost`;
  setBusy(true);
  try {
    const [image, score] = await Promise.all([fetch(`${base}.png`), fetch(`${base}.musicxml`)]);
    if (!image.ok || !score.ok) throw new Error(`Demo: ${image.status}, ${score.status}`);
    showPages([await image.blob()], true);
    await loadMusicXml(await score.text(), true);
    focusPlayer();
  } catch (error) {
    setStatus("status.demoError", {}, true, String(error));
  } finally {
    setBusy(false);
  }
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
  if (state.pages.length || isKnownVisitor()) refreshAccess();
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
for (const el of [els.fromMeasure, els.toMeasure, els.countIn, els.loop, els.repeats]) el.addEventListener("change", restartIfPlaying);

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

els.downloadMp3.addEventListener("click", async () => {
  const m = state.melody;
  if (!m) return;
  const options = playOptions(m);
  const title = savedName() || m.title;
  const button = els.downloadMp3;
  button.disabled = true;
  button.dataset.i18n = "download.rendering";
  button.textContent = t("download.rendering");
  try {
    const { renderMp3 } = await import("./mp3");
    download(await renderMp3(m, options), "audio/mpeg", "mp3", title);
  } catch (err) {
    setStatus("download.error", {}, true, String(err));
    scrollTo(els.status, "nearest");
  } finally {
    button.disabled = false;
    button.dataset.i18n = "download.mp3";
    button.textContent = t("download.mp3");
  }
});

els.downloadMidi.addEventListener("click", () => {
  if (state.melody) download(melodyToMidi(state.melody, state.transpose, Number(els.tempo.value), els.repeats.checked), "audio/midi", "mid");
});
els.downloadXml.addEventListener("click", () => {
  if (state.musicXml) download(state.musicXml, "application/vnd.recordare.musicxml+xml", "musicxml");
});

document.querySelectorAll<HTMLButtonElement>("[data-lang]").forEach((b) => {
  b.addEventListener("click", () => {
    renderLanguage(b.dataset.lang as Lang);
    document.querySelector<HTMLButtonElement>("[data-lang]:not([hidden])")?.focus();
  });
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

const cameraPrimary = matchMedia("(max-width: 720px), (pointer: coarse)");
function updatePrimaryAction() {
  els.cameraInput.closest("label")!.classList.toggle("primary", cameraPrimary.matches);
  els.fileInput.closest("label")!.classList.toggle("primary", !cameraPrimary.matches);
}
cameraPrimary.addEventListener("change", updatePrimaryAction);
updatePrimaryAction();

applyTranslations();
setupPwa();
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
      if (err instanceof AiError && err.code === "invite_limit") setStatus("ai.inviteLimit", {}, true);
      else if (unconfirmed) setStatus("ai.offline", {}, true);
      return;
    }
    if (state.code !== code) return;
    rejectCode(code);
    setStatus("ai.invalid", {}, true);
    scrollTo(els.status, "center");
    if (state.code) refreshAccess();
  });
} else if (isKnownVisitor()) {
  refreshAccess();
}

$("save-shared").onclick = () => {
  remember(state.musicXml, null, "", true);
  if (state.songId) {
    state.sharedTitle = null;
    $("shared-banner").hidden = true;
    setStatus("share.saved");
  }
};

function openShare() {
  const hash = location.hash;
  if (!hash.startsWith("#s=")) return;
  history.replaceState(null, "", location.pathname + location.search);
  try {
    const data = decodeShare(hash);
    resetInput();
    openMelody(data.xml);
    state.sharedTitle = data.title;
    renderTitle();
    songTools.restore(data);
    applySettings({ ...currentSettings(), tempo: data.tempo, transpose: data.transpose, accompaniment: data.accompaniment });
    $("shared-banner").hidden = false;
    scrollTo(els.playerCard);
    void drawScore(data.xml).catch(err => setStatus("status.notDrawn", {}, true, String(err)));
  } catch {
    setStatus("share.invalid", {}, true);
    scrollTo(els.status);
  }
}
window.addEventListener("hashchange", openShare);
openShare();

const openAccount = setupAccount(refreshAccess);
els.moreSignIn.addEventListener("click", openAccount);
