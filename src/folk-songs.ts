interface Song {
  id: string;
  title: string;
  meter: "2/4" | "3/4" | "4/4";
  key: "C dur" | "G dur";
  tempo: number;
  lyrics: string;
  bars: string;
}

// Each space starts a bar. Upper case is octave 4, lower case octave 5.
// L is low B. A dash extends the preceding eighth by another eighth, R is a rest.
// In the lyrics | splits a word into sung syllables, one for each note.
function syllables(verse: string): { text: string; syllabic: string }[] {
  // Prepositions without a vowel are sung with the next word.
  return verse.replace(/(^|\s)([kvsz])\s+/gi, "$1$2\u00a0").split(/[ \n]+/).flatMap(word => {
    const parts = word.split("|");
    return parts.map((part, i) => ({
      text: i < parts.length - 1 ? part.replace(/-$/, "") : part,
      syllabic: parts.length === 1 ? "single" : i === 0 ? "begin" : i === parts.length - 1 ? "end" : "middle",
    }));
  });
}

function song({ bars, lyrics, ...data }: Song) {
  const verses = lyrics.split("\n\n").map(syllables);
  let sung = 0;
  const measures = bars.split(" ").map((bar, i) => {
    const notes = Array.from(bar.matchAll(/([A-Ga-gRL])(-*)/g), ([token, step]) => {
      const letter = step === "L" ? "B" : step.toUpperCase();
      const octave = step === "L" ? 3 : step === letter ? 4 : 5;
      const pitch = step === "R" ? "<rest/>" :
        `<pitch><step>${letter}</step><octave>${octave}</octave></pitch>`;
      const type = token.length === 1 ? "eighth" : token.length === 2 ? "quarter" : "half";
      const words = step === "R" ? "" : verses.map((verse, v) => {
        const { text, syllabic } = verse[sung] ?? { text: "", syllabic: "single" };
        return `<lyric number="${v + 1}"><syllabic>${syllabic}</syllabic><text>${text}</text></lyric>`;
      }).join("");
      if (step !== "R") sung++;
      return `<note>${pitch}<duration>${token.length}</duration><type>${type}</type>${words}</note>`;
    });
    const intro = i ? "" : `<attributes><divisions>2</divisions><key><fifths>${data.key === "G dur" ? 1 : 0}</fifths><mode>major</mode></key>
      <time><beats>${data.meter[0]}</beats><beat-type>4</beat-type></time>
      <clef><sign>G</sign><line>2</line></clef></attributes><sound tempo="${data.tempo}"/>`;
    return `<measure number="${i + 1}">${intro}${notes.join("")}</measure>`;
  });
  const xml = `<score-partwise version="4.0"><work><work-title>${data.title}</work-title></work>
    <part-list><score-part id="P1"><part-name> </part-name></score-part></part-list>
    <part id="P1">${measures.join("")}</part></score-partwise>`;
  return { ...data, lyrics: lyrics.replaceAll("|", ""), syllables: verses.map(verse => verse.length), xml };
}

// Traditional tunes in sing-along arrangements. Halí, belí and Travička
// use different meters from the recorder versions at zuskomzaka.cz/midi-mp3-noty/.
export const folkSongs = [
  song({
    id: "skakal-pes", title: "Skákal pes přes oves", meter: "2/4", key: "G dur", tempo: 100,
    bars: "ddB- ddB- dded d-c- ccA- ccA- ccdc c-B-",
    lyrics: `Ská|kal pes přes o|ves,
přes ze|le|nou lou|ku,
šel za ním mys|li|vec,
pé|ro na klo|bou|ku.

Pej|sku náš, co dě|láš,
žes tak ve|sel stá|le?
Řek’ bych vám, ne|vím sám,
hop a ská|ču dá|le.`,
  }),
  song({
    id: "ovcaci", title: "Ovčáci, čtveráci", meter: "2/4", key: "C dur", tempo: 112,
    bars: "C-E- G-R- C-E- G-R- EEDE F-D- EEDE F-D- E-D- C-R-",
    lyrics: `Ov|čá|ci, čtve|rá|ci,
vy jste na|ši vič|ku
i tu čo|čo|vič|ku
vy|pás|li.

To je lež ja|ko věž,
ne|by|la to vič|ka
a|ni čo|čo|vič|ka,
byl o|ves.`,
  }),
  song({
    id: "kocka", title: "Kočka leze dírou", meter: "2/4", key: "C dur", tempo: 105,
    bars: "CDEF G-G- A-A- G--- A-A- G--- FFFF E-E- D-D- C--- FFFF E-E- D-D- C---",
    lyrics: `Koč|ka le|ze dí|rou, pes ok|nem, pes ok|nem,
ne|bu|de-|li pr|šet, ne|zmok|nem,
ne|bu|de-|li pr|šet, ne|zmok|nem.

A když bu|de pr|šet, zmok|ne|me, zmok|ne|me,
na slu|níč|ku za|se u|schne|me,
na slu|níč|ku za|se u|schne|me.`,
  }),
  song({
    id: "pec", title: "Pec nám spadla", meter: "2/4", key: "C dur", tempo: 98,
    bars: "ECCC ECCC EEFE EDD- DLLL DLLL DDED DCC-",
    lyrics: `Pec nám spad|la, pec nám spad|la,
kdo|pak nám ji po|sta|ví?
Sta|rý pe|cař ne|ní do|ma
a mla|dý to ne|u|mí.

Za|vo|lá|me na dě|deč|ka,
ten má vel|ké kla|di|vo,
dá do to|ho čty|ři rá|ny
a už je to ho|to|vo.`,
  }),
  song({
    id: "prsi", title: "Prší, prší, jen se leje", meter: "2/4", key: "C dur", tempo: 102,
    bars: "GGAG GGAG GGAG GGAG EEEE DDD- DDGG CCC- EEEE DDD- DDGG CCC-",
    lyrics: `Pr|ší, pr|ší, jen se le|je,
kam ko|níč|ky po|je|de|me?
Po|je|de|me na lu|ka,
až ku|kač|ka za|ku|ká.
Po|je|de|me na lu|ka,
až ku|kač|ka za|ku|ká.

Ku|kač|ka už za|ku|ka|la,
má pa|nen|ka za|pla|ka|la.
Ty ku|kač|ko, ne|ku|kej,
má pa|nen|ko, ne|pla|kej.
Ty ku|kač|ko, ne|ku|kej,
má pa|nen|ko, ne|pla|kej.`,
  }),
  song({
    id: "hali-beli", title: "Halí, belí", meter: "4/4", key: "C dur", tempo: 72,
    bars: "E-D-E-C- E-D-E-C- E-D-E-C- E-D-E-C-",
    lyrics: `Ha|lí, be|lí, ko|ně v ze|lí,
a hří|bát|ka v pe|tr|že|li.

Ha|lí, be|lí, koč|ka v ze|lí,
a pes v ko|ši, on ji stra|ší.

Ko|čič|ka se po|le|ka|la,
ven o|kýn|kem u|tí|ka|la.`,
  }),
  song({
    id: "travicka", title: "Travička zelená", meter: "3/4", key: "C dur", tempo: 126,
    bars: "E-E-F- G-G-E- FFD-D- GGE-E- E-E-F- G-G-E- FFD-D- C-E-C- FFD-D- GGE-E- FFD-D- GGE-E- E-E-F- G-G-E- FFD-D- C-E-C-",
    lyrics: `Tra|vič|ka ze|le|ná, to je mo|je po|tě|še|ní,
tra|vič|ka ze|le|ná, to je mo|je pe|ři|na.
Když si smys|lím, na ni sed|nu,
když si smys|lím, do ní leh|nu,
tra|vič|ka ze|le|ná, to je mo|je pe|ři|na.

Tra|vič|ka ze|le|ná, to je mo|je po|tě|še|ní,
tra|vič|ka ze|le|ná, to je mo|je pe|ři|na.
Jak se zja|ra zač|ne pu|čit,
ne|chci já se do|ma u|čit,
tra|vič|ka ze|le|ná, to je mo|je pe|ři|na.`,
  }),
  song({
    id: "bezi-liska", title: "Běží liška k Táboru", meter: "2/4", key: "C dur", tempo: 96,
    bars: "CECE G-GG CECE D-DD CEGE DDE- CEGE DDC-",
    lyrics: `Bě|ží liš|ka k Tá|bo|ru,
ne|se py|tel zá|zvo|ru.
Je|žek za ní po|spí|chá,
že jí py|tel roz|pí|chá.

Běž, za|jíč|ku, běž za ní,
po|ber jí to ko|ře|ní.
Liš|ka se mu scho|va|la,
ješ|tě se mu vy|smá|la.`,
  }),
];
