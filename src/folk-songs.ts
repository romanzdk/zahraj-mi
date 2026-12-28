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
function song({ bars, ...data }: Song) {
  const measures = bars.split(" ").map((bar, i) => {
    const notes = Array.from(bar.matchAll(/([A-Ga-gRL])(-*)/g), ([token, step]) => {
      const letter = step === "L" ? "B" : step.toUpperCase();
      const octave = step === "L" ? 3 : step === letter ? 4 : 5;
      const pitch = step === "R" ? "<rest/>" :
        `<pitch><step>${letter}</step><octave>${octave}</octave></pitch>`;
      const type = token.length === 1 ? "eighth" : token.length === 2 ? "quarter" : "half";
      return `<note>${pitch}<duration>${token.length}</duration><type>${type}</type></note>`;
    });
    const intro = i ? "" : `<attributes><divisions>2</divisions><key><fifths>${data.key === "G dur" ? 1 : 0}</fifths><mode>major</mode></key>
      <time><beats>${data.meter[0]}</beats><beat-type>4</beat-type></time>
      <clef><sign>G</sign><line>2</line></clef></attributes><sound tempo="${data.tempo}"/>`;
    return `<measure number="${i + 1}">${intro}${notes.join("")}</measure>`;
  });
  const xml = `<score-partwise version="4.0"><work><work-title>${data.title}</work-title></work>
    <part-list><score-part id="P1"><part-name> </part-name></score-part></part-list>
    <part id="P1">${measures.join("")}</part></score-partwise>`;
  return { ...data, xml };
}

// Traditional tunes in sing-along arrangements. Halí, belí and Travička
// use different meters from the recorder versions at zuskomzaka.cz/midi-mp3-noty/.
export const folkSongs = [
  song({
    id: "skakal-pes", title: "Skákal pes přes oves", meter: "2/4", key: "G dur", tempo: 100,
    bars: "ddB- ddB- dded d-c- ccA- ccA- ccdc c-B-",
    lyrics: `Skákal pes přes oves,
přes zelenou louku,
šel za ním myslivec,
péro na klobouku.

Pejsku náš, co děláš,
žes tak vesel stále?
Řek’ bych vám, nevím sám,
hop a skáču dále.`,
  }),
  song({
    id: "ovcaci", title: "Ovčáci, čtveráci", meter: "2/4", key: "C dur", tempo: 112,
    bars: "C-E- G-R- C-E- G-R- EEDE F-D- EEDE F-D- E-D- C-R-",
    lyrics: `Ovčáci, čtveráci,
vy jste naši vičku
i tu čočovičku
vypásli.

To je lež jako věž,
nebyla to vička
ani čočovička,
byl oves.`,
  }),
  song({
    id: "kocka", title: "Kočka leze dírou", meter: "2/4", key: "C dur", tempo: 105,
    bars: "CDEF G-G- A-A- G--- A-A- G--- FFFF E-E- D-D- C--- FFFF E-E- D-D- C---",
    lyrics: `Kočka leze dírou, pes oknem, pes oknem,
nebude-li pršet, nezmoknem,
nebude-li pršet, nezmoknem.

A když bude pršet, zmokneme, zmokneme,
na sluníčku zase uschneme,
na sluníčku zase uschneme.`,
  }),
  song({
    id: "pec", title: "Pec nám spadla", meter: "2/4", key: "C dur", tempo: 98,
    bars: "ECCC ECCC EEFE EDD- DLLL DLLL DDED DCC-",
    lyrics: `Pec nám spadla, pec nám spadla,
kdopak nám ji postaví?
Starý pecař není doma
a mladý to neumí.

Zavoláme na dědečka,
ten má velké kladivo,
dá do toho čtyři rány
a už je to hotovo.`,
  }),
  song({
    id: "prsi", title: "Prší, prší, jen se leje", meter: "2/4", key: "C dur", tempo: 102,
    bars: "GGAG GGAG GGAG GGAG EEEE DDD- DDGG CCC- EEEE DDD- DDGG CCC-",
    lyrics: `Prší, prší, jen se leje,
kam koníčky pojedeme?
Pojedeme na luka,
až kukačka zakuká.
Pojedeme na luka,
až kukačka zakuká.

Kukačka už zakukala,
má panenka zaplakala.
Ty kukačko, nekukej,
má panenko, neplakej.
Ty kukačko, nekukej,
má panenko, neplakej.`,
  }),
  song({
    id: "hali-beli", title: "Halí, belí", meter: "4/4", key: "C dur", tempo: 72,
    bars: "E-D-E-C- E-D-E-C- E-D-E-C- E-D-E-C-",
    lyrics: `Halí, belí, koně v zelí,
a hříbátka v petrželi.

Halí, belí, kočka v zelí,
a pes v koši, on ji straší.

Kočička se polekala,
ven okýnkem utíkala.`,
  }),
  song({
    id: "travicka", title: "Travička zelená", meter: "3/4", key: "C dur", tempo: 126,
    bars: "E-E-F- G-G-E- FFD-D- GGE-E- E-E-F- G-G-E- FFD-D- C-E-C- FFD-D- GGE-E- FFD-D- GGE-E- E-E-F- G-G-E- FFD-D- C-E-C-",
    lyrics: `Travička zelená, to je moje potěšení,
travička zelená, to je moje peřina.
Když si smyslím, na ni sednu,
když si smyslím, do ní lehnu,
travička zelená, to je moje peřina.

Travička zelená, to je moje potěšení,
travička zelená, to je moje peřina.
Jak se zjara začne pučit,
nechci já se doma učit,
travička zelená, to je moje peřina.`,
  }),
  song({
    id: "bezi-liska", title: "Běží liška k Táboru", meter: "2/4", key: "C dur", tempo: 96,
    bars: "CECE G-GG CECE D-DD CEGE DDE- CEGE DDC-",
    lyrics: `Běží liška k Táboru,
nese pytel zázvoru.
Ježek za ní pospíchá,
že jí pytel rozpíchá.

Běž, zajíčku, běž za ní,
pober jí to koření.
Liška se mu schovala,
ještě se mu vysmála.`,
  }),
];
