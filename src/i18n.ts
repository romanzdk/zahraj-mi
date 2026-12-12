export type Lang = "cs" | "en";

const cs = {
  tagline: "Vyfoť noty, pusť si melodii a zpívej.",
  "step1.title": "Noty",
  "step1.camera": "Vyfotit noty",
  "step1.upload": "Nahrát obrázek",
  "step1.drop": "nebo sem přetáhni obrázek (JPG, PNG)",
  "step1.musicxml": "Mám soubor MusicXML",
  "step1.demo": "Nemáš noty po ruce? Pusť si ukázku",
  "step1.tips": "Tip: fotografuj rovně a ostře, při dobrém světle a jen jednu píseň. Nejlépe funguje jedna melodická linka (jako ve zpěvníku).",
  "step1.recognize": "Rozpoznat noty",
  "step1.another": "Jiný obrázek",
  "step1.firstTime": "Noty se čtou přímo ve tvém zařízení, obrázek nikam neodchází. Poprvé se stáhne rozpoznávací model (asi 100–160 MB, raději přes Wi-Fi), pak už zůstane v prohlížeči.",
  "status.starting": "Připravuji rozpoznávání not…",
  "status.retrying": "Něco se zadrhlo, zkouším to znovu jiným způsobem…",
  "status.interrupted": "Stránka se během rozpoznávání sama znovu načetla, nejspíš zařízení došla paměť. Zkus to znovu, případně fotku ořízni jen na noty a zavři ostatní karty.",
  "status.details": "Technické detaily (pro nahlášení chyby)",
  "status.copy": "Zkopírovat",
  "status.copied": "Zkopírováno",
  "status.models": "Stahuji rozpoznávací model: {loaded} MB…",
  "status.reading": "Čtu noty: řádek {done} z {total}…",
  "status.elapsed": "({s} s)",
  "status.done": "Hotovo. Zkontroluj noty, rozpoznání nemusí být přesné.",
  "status.noNotes": "V obrázku jsem nenašel žádné noty. Zkus ostřejší fotku nebo jen jednu píseň.",
  "status.error": "Rozpoznání se nepovedlo: {msg}",
  "status.badFile": "Soubor se nepodařilo načíst: {msg}",
  "status.notSaved": "Píseň se nepodařilo uložit v prohlížeči (paměť je plná nebo ukládání blokované). Hrát ji můžeš dál. Pokud máš uložených hodně písní, pár starších smaž.",
  "status.savedSettings": "Tuhle píseň už máš uloženou, načetl jsem tvoje nastavení.",
  "library.title": "Moje písně",
  "library.defaultName": "Píseň {date}",
  "library.rename": "Přejmenovat",
  "library.renamePrompt": "Název písně",
  "library.delete": "Smazat",
  "library.deleteConfirm": "Smazat píseň „{name}“?",
  "library.iosNote": "Písně jsou uložené jen v tomto prohlížeči. Na iPhonu si stránku přidej na plochu, jinak je Safari může po týdnu bez návštěvy smazat.",
  "status.unsupported": "Tenhle prohlížeč neumí spustit rozpoznávání not. Zkus aktuální Chrome, Edge, Firefox nebo Safari.",
  "step2.title": "Přehrát a zpívat",
  "player.play": "Přehrát",
  "player.stop": "Zastavit",
  "player.pitch": "Dej tón",
  "player.tempo": "Tempo",
  "player.transpose": "Tónina",
  "player.semitones": "půltónů",
  "player.voice": "Přizpůsobit hlasu",
  "player.voice.none": "—",
  "voice.bass": "Bas (muž, nízko)",
  "voice.tenor": "Tenor (muž, výš)",
  "voice.alto": "Alt (žena, níž)",
  "voice.soprano": "Soprán (žena, výš)",
  "voice.child": "Dětský hlas",
  "player.instrument": "Zvuk",
  "instrument.piano": "Klavír",
  "instrument.flute": "Flétna",
  "instrument.guitar": "Kytara",
  "instrument.violin": "Housle",
  "instrument.organ": "Varhany",
  "player.loadError": "Zvuk nástroje se nepodařilo načíst. Zkontroluj připojení k internetu a zkus to znovu.",
  "player.silentHint": "Neslyšíš nic? Vypni na iPhonu tichý režim a zesil hlasitost.",
  "player.countIn": "Předtaktí",
  "player.loop": "Opakovat dokola",
  "player.measures": "Takty",
  "player.range": "Rozsah melodie: {low}–{high}",
  "player.notes": "{n} not, {m} taktů",
  "player.time": "takt {t}",
  "player.timeGuessed": "takt {t} (odhad)",
  "player.countBeat": "Počítám: {n}",
  "download.midi": "Stáhnout MIDI",
  "download.musicxml": "Stáhnout MusicXML",
  "footer.privacy": "Vše běží ve tvém prohlížeči: obrázky ani noty se nikam neposílají (kromě čtení pomocí AI pro pozvané). Návštěvnost počítá GoatCounter, bez cookies.",
  "ai.have": "Mám pozvánku na čtení pomocí AI",
  "ai.use": "Použít",
  "ai.logout": "Odhlásit",
  "ai.button": "Přečíst pomocí AI",
  "ai.active": "Čtení pomocí AI je zapnuté ({name}, dnes zbývá {n}). Hodí se hlavně na rozmazané nebo malé fotky.",
  "ai.invalid": "Tenhle kód neplatí.",
  "ai.offline": "Server pro čtení pomocí AI teď neodpovídá.",
  "ai.working": "Noty čte AI (Claude), obrázek se kvůli tomu posílá přes OpenRouter do USA… obvykle 20–60 s.",
  "ai.done": "Hotovo, noty přečetla AI (dnes zbývá {n}). Zkontroluj je.",
  "ai.limit": "Dnešní limit čtení pomocí AI je vyčerpaný. Zkus to zítra.",
  "ai.error": "AI noty nepřečetla: {msg}",
  "footer.privacyLink": "Ochrana údajů",
  "footer.star": "Dát hvězdičku na GitHubu",
  "footer.credits": "Licence a zvuky",
  "footer.engine": "Rozpoznávání not: homr (open source)",
  "footer.author": "Vytvořil",
  "footer.ctaTitle": "Chcete rychlejší verzi s kvalitnějším rozpoznáváním?",
  "footer.ctaText": "Rozpoznávání na serveru, víc hlasů, akordy. Ozvěte se mi.",
  "footer.ctaButton": "Kontaktujte mě",
  "lang.label": "Jazyk",
  "ai.codeLabel": "Kód pozvánky",
  "ai.privacy": "Kam se při čtení pomocí AI posílá fotka",
  "theme.label": "Vzhled",
  "theme.light": "Světlý vzhled",
  "theme.dark": "Tmavý vzhled",
  "theme.system": "Vzhled podle systému",
};

const en: Record<keyof typeof cs, string> = {
  tagline: "Snap your sheet music, play the melody and sing along.",
  "step1.title": "Sheet music",
  "step1.camera": "Take a photo",
  "step1.upload": "Upload image",
  "step1.drop": "or drop an image here (JPG, PNG)",
  "step1.musicxml": "I have a MusicXML file",
  "step1.demo": "No sheet music at hand? Try the example",
  "step1.tips": "Tip: shoot straight and sharp, in good light, one song at a time. A single melody line (like in a songbook) works best.",
  "step1.recognize": "Recognize notes",
  "step1.another": "Another image",
  "step1.firstTime": "Notes are read right on your device, the image never leaves it. The first time, the recognition model is downloaded (about 100–160 MB, Wi-Fi recommended); after that it stays in your browser.",
  "status.starting": "Preparing note recognition…",
  "status.retrying": "Something got stuck, trying again another way…",
  "status.interrupted": "The page reloaded itself during recognition, most likely the device ran out of memory. Try again, crop the photo to just the notes and close other tabs.",
  "status.details": "Technical details (for bug reports)",
  "status.copy": "Copy",
  "status.copied": "Copied",
  "status.models": "Downloading the recognition model: {loaded} MB…",
  "status.reading": "Reading notes: line {done} of {total}…",
  "status.elapsed": "({s} s)",
  "status.done": "Done. Check the notes, recognition may not be perfect.",
  "status.noNotes": "No notes found in the image. Try a sharper photo or just one song.",
  "status.error": "Recognition failed: {msg}",
  "status.badFile": "Could not open the file: {msg}",
  "status.notSaved": "The song could not be saved in this browser (storage is full or blocked). You can still play it. If you have saved many songs, delete a few older ones.",
  "status.savedSettings": "You already saved this song, so your saved settings are back.",
  "library.title": "My songs",
  "library.defaultName": "Song {date}",
  "library.rename": "Rename",
  "library.renamePrompt": "Song name",
  "library.delete": "Delete",
  "library.deleteConfirm": "Delete the song “{name}”?",
  "library.iosNote": "Songs are kept in this browser only. On iPhone, add this page to your Home Screen, otherwise Safari may clear them after a week without a visit.",
  "status.unsupported": "This browser cannot run note recognition. Try a current Chrome, Edge, Firefox or Safari.",
  "step2.title": "Play and sing",
  "player.play": "Play",
  "player.stop": "Stop",
  "player.pitch": "Starting note",
  "player.tempo": "Tempo",
  "player.transpose": "Key",
  "player.semitones": "semitones",
  "player.voice": "Fit to voice",
  "player.voice.none": "—",
  "voice.bass": "Bass (low male)",
  "voice.tenor": "Tenor (high male)",
  "voice.alto": "Alto (low female)",
  "voice.soprano": "Soprano (high female)",
  "voice.child": "Child",
  "player.instrument": "Sound",
  "instrument.piano": "Piano",
  "instrument.flute": "Flute",
  "instrument.guitar": "Guitar",
  "instrument.violin": "Violin",
  "instrument.organ": "Organ",
  "player.loadError": "The instrument sound could not be loaded. Check your internet connection and try again.",
  "player.silentHint": "No sound? Turn off silent mode on your iPhone and turn the volume up.",
  "player.countIn": "Count-in",
  "player.loop": "Loop",
  "player.measures": "Measures",
  "player.range": "Melody range: {low}–{high}",
  "player.notes": "{n} notes, {m} measures",
  "player.time": "{t} time",
  "player.timeGuessed": "{t} time (guessed)",
  "player.countBeat": "Counting: {n}",
  "download.midi": "Download MIDI",
  "download.musicxml": "Download MusicXML",
  "footer.privacy": "Everything runs in your browser: images and notes are never uploaded (except AI reading for invited users). Visits are counted by GoatCounter, without cookies.",
  "ai.have": "I have an invite for AI reading",
  "ai.use": "Use",
  "ai.logout": "Sign out",
  "ai.button": "Read with AI",
  "ai.active": "AI reading is on ({name}, {n} left today). Best for blurry or small photos.",
  "ai.invalid": "This code is not valid.",
  "ai.offline": "The AI reading server is not responding right now.",
  "ai.working": "AI (Claude) is reading the notes, the image is sent via OpenRouter to the USA for this… usually 20–60 s.",
  "ai.done": "Done, the notes were read by AI ({n} left today). Please check them.",
  "ai.limit": "Today's AI reading limit is used up. Try again tomorrow.",
  "ai.error": "AI could not read the notes: {msg}",
  "footer.privacyLink": "Privacy",
  "footer.star": "Star on GitHub",
  "footer.credits": "Credits and licenses",
  "footer.engine": "Note recognition: homr (open source)",
  "footer.author": "Made by",
  "footer.ctaTitle": "Want a faster version with better recognition?",
  "footer.ctaText": "Server-side recognition, more voices, chords. Get in touch.",
  "footer.ctaButton": "Contact me",
  "lang.label": "Language",
  "ai.codeLabel": "Invite code",
  "ai.privacy": "Where your photo goes during AI reading",
  "theme.label": "Appearance",
  "theme.light": "Light theme",
  "theme.dark": "Dark theme",
  "theme.system": "Match system theme",
};

export type Key = keyof typeof cs;

const dictionaries: Record<Lang, Record<Key, string>> = { cs, en };

function initialLang(): Lang {
  try {
    const saved = localStorage.getItem("lang");
    if (saved === "cs" || saved === "en") return saved;
  } catch {
    // storage may be blocked
  }
  return navigator.language.toLowerCase().startsWith("cs") || navigator.language.toLowerCase().startsWith("sk") ? "cs" : "en";
}

let lang: Lang = initialLang();

export function getLang(): Lang {
  return lang;
}

export function setLang(next: Lang): void {
  lang = next;
  try {
    localStorage.setItem("lang", next);
  } catch {
    // storage may be blocked
  }
  applyTranslations();
}

export function t(key: Key, vars: Record<string, string | number> = {}): string {
  return dictionaries[lang][key].replace(/\{(\w+)\}/g, (_, k: string) => String(vars[k] ?? ""));
}

export function applyTranslations(root: ParentNode = document): void {
  document.documentElement.lang = lang;
  root.querySelectorAll<HTMLElement>("[data-i18n]").forEach((el) => {
    el.textContent = t(el.dataset.i18n as Key);
  });
  root.querySelectorAll<HTMLElement>("[data-i18n-label]").forEach((el) => {
    const text = t(el.dataset.i18nLabel as Key);
    el.setAttribute("aria-label", text);
    if (el.tagName === "BUTTON") el.title = text;
  });
}
