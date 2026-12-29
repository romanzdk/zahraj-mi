# Zahraj noty 🎵

**Snap a photo of sheet music, hear the melody and sing along.**
An AI model reads the notes, your browser does the rest. Three songs are free without signing up, three more with a free account.

[![CI](https://github.com/romanzdk/zahraj-mi/actions/workflows/ci.yml/badge.svg)](https://github.com/romanzdk/zahraj-mi/actions/workflows/ci.yml)
[![License: AGPL v3](https://img.shields.io/badge/license-AGPL--3.0-blue.svg)](LICENSE)

👉 **Try it: [zahrajnoty.cz](https://zahrajnoty.cz/)**

> 🇨🇿 Vyfoť noty ze zpěvníku, aplikace je přečte a zahraje melodii, do které můžeš zpívat.
> Můžeš zpomalit tempo, posunout tóninu podle svého hlasu, nechat si dát první tón nebo opakovat jen pár taktů. Přečtené písně si prohlížeč pamatuje i s nastavením, takže je příště pustíš bez focení.
> Noty čte AI. Tři písničky zdarma bez registrace, další tři s účtem.

![Zahraj noty – the player with the recognized score](docs/screenshot.png)

## Features

- 📷 **Photo or scan in, melody out.** Take a picture with your phone or upload up to four images or a PDF of up to four pages. Each successfully read page uses one reading. A MusicXML file works too.
- 🎹 **Made for singing.** Tempo slider, count-in, *starting note* button, loop a range of measures. Pick the sound: piano, flute, guitar, violin or organ.
- 🎶 **Sing together.** Switch on piano accompaniment, change or mute individual chords and include them in the MP3. Paste lyrics and use *Large text* to sing from a distance.
- 🔗 **Share a song.** Confirm the work is yours or in the public domain, then copy the link or scan the QR code. Anyone with the link can open and save the score, lyrics and settings. The browser compresses them into the URL fragment. It leaves out your photo and invite code.
- 🎚️ **Fits your voice.** Transpose by semitones or pick a voice type (bass, tenor, alto, soprano, child) and the melody moves into a comfortable range.
- 👀 **See what was read.** The recognized score is shown with a cursor that follows the music, so mistakes are easy to spot. Measures the model had to guess are marked. Edit pitches, note lengths, repeats and the time signature, insert or delete notes, or undo a change.
- 🗂️ **Your songs, remembered.** Every recognized song is saved in your browser with its tempo, key and other settings. Open it again from *My songs* without taking a new photo. Your library stays on this device. Clearing the site data removes them, and Safari on iPhone may clear them after a week without a visit unless the page is added to the Home Screen.
- 💾 **Take it with you.** Download the melody as MP3 (selected measures with optional repeats, up to 10 minutes) or MIDI (in your chosen key and tempo) or the score as MusicXML.
- 🔒 **Careful with your data.** The photo goes to the AI model only after you click, and the server never stores it; your browser keeps a small thumbnail with the saved song ([privacy](https://zahrajnoty.cz/privacy.html)). An account is optional: it needs only an e-mail address, by a link or Google. Visits, successful readings, playbacks and clicks on "I want more" are counted with [GoatCounter](https://www.goatcounter.com/), without cookies.
- 📚 **Folk songs included.** Eight Czech folk songs with lyrics are ready to play without a photo.
- 📴 **Works offline.** Install it to the home screen; saved songs play without internet. Only reading photos needs it.
- 🌍 Czech and English interface, light and dark mode, works on phones.

## How it works

```mermaid
flowchart LR
  photo[Photo or PDF] --> page[Page in the browser]
  page -->|pages and enlarged strips| worker[Cloudflare Worker]
  worker -->|melody as JSON| page
  page --> xml[MusicXML]
  file[MusicXML file] --> xml
  xml --> score[Score: OpenSheetMusicDisplay]
  xml --> sound[Sound: Tone.js]
  worker --> model[AI model via OpenRouter]
  worker --> robots[Turnstile: robot check]
  worker --> counters[(Durable Objects: limits)]
  worker --> db[(D1: accounts, daily sums)]
  worker --> mail[Resend: sign-in e-mails]
  worker --> google[Google sign-in]
  worker <-->|only when payments are on| stripe[Stripe: payments]
```

1. **Reading** – PDF.js renders PDF pages locally. For each page the browser sends the image and enlarged strips of it to a small Cloudflare Worker ([`worker/`](worker/README.md)). The Worker keeps the API key, checks that the visitor is not a robot, counts the free songs and asks an AI model for the melody. It also keeps the optional accounts and shows the owner [an overview](worker/README.md#overview-for-the-owner) of usage and limits.
2. **Melody** – the answer becomes MusicXML with a single singable line. An uploaded MusicXML file is reduced to the first part, its first voice and the top note of every chord, with tied notes merged.
3. **Playback** – [Tone.js](https://tonejs.github.io/) plays the line with recorded samples of a piano, flute, guitar, violin or organ with an optional piano accompaniment, and [OpenSheetMusicDisplay](https://opensheetmusicdisplay.org/) draws the score.

Until December 2026 the notes were read in the browser by [homr](https://github.com/liebharc/homr). It took minutes on a phone and made more mistakes on poor photos, see the [comparison](worker/README.md#results).

### Limitations

- Best results come from a **single melody line**, printed, photographed straight and sharp (like a songbook page).
- Handwritten music, very dense piano scores and low-light photos are often misread. Always check the shown score.
- Accompaniment is suggested from the melody, so it may differ from printed chords. Repeats are played with their endings, D.C., D.S., Fine and Coda; a sign the reading missed can be added in the editor.
- Sharing supports up to 256 KiB of uncompressed song data and 32,000 characters in the URL. Some messaging apps shorten long links. If a link is too long for a QR code, copy it instead.

## Running locally

Requires Node.js 22+.

```bash
npm ci
npm run dev
```

Open <http://localhost:5173>. Without a Worker everything but reading photos works. To read them, run the Worker
([how](worker/README.md#running-locally)) and start the site with `VITE_AI_API_URL=http://localhost:8787 npm run dev`.

Other commands:

| Command | What it does |
|---|---|
| `npm test` | Unit tests (MusicXML parsing, voice fitting, MIDI export) |
| `npm run typecheck` | TypeScript check |
| `npm run build` | Production build into `dist/` |
| `VITE_AI_API_URL=https://ai.invalid VITE_AUTH_ENABLED=true npm run build && npm run test:e2e` | Browser tests with Playwright against the built site and a mocked Worker |
| `npm run make-demo` | Regenerate the demo song (`public/demo/`) |

## Deployment

Every push to `main` runs the tests, builds the site and deploys it to GitHub Pages ([`.github/workflows/ci.yml`](.github/workflows/ci.yml)).
It is a static site, so any static host works. The Worker is deployed separately, see [`worker/README.md`](worker/README.md).

## Contributing

Bug reports with a photo that was misread are very welcome – see [CONTRIBUTING.md](CONTRIBUTING.md).

## License

[AGPL-3.0](LICENSE).
Third-party components and their licenses are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
The sound samples in `public/samples/` keep their own license (CC BY 3.0, see the notices), not the AGPL.
