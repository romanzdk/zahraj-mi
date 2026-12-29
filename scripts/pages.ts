import { JSDOM } from "jsdom";
import type { Plugin } from "vite";
import { folkSongs } from "../src/folk-songs";
import { applyTranslations } from "../src/i18n";
import { buildCsp } from "../src/csp";

const site = "https://zahrajnoty.cz/";
const path = (id: string) => `pisnicky/${id}/`;
const escapeHtml = (text: string) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

function links(base: string, except?: string) {
  return folkSongs.filter(song => song.id !== except).map(song =>
    `<li><a href="${base}${path(song.id)}">${escapeHtml(song.title)}</a></li>`).join("\n");
}

export function songPage(song: typeof folkSongs[number], base: string, stylesheet: string) {
  const url = site + path(song.id);
  const title = escapeHtml(song.title) + " – noty, text a přehrání | Zahraj noty";
  const description = `${escapeHtml(song.title)} – noty a text české lidové písničky. Pusť si melodii v tónině ${song.key}, uprav tempo a zpívej podle textu.`;
  const data = [
    {
      "@context": "https://schema.org", "@type": "MusicComposition", name: song.title, url,
      musicalKey: song.key, genre: "Česká lidová píseň",
      lyrics: { "@type": "CreativeWork", inLanguage: "cs", text: song.lyrics },
    },
    {
      "@context": "https://schema.org", "@type": "BreadcrumbList",
      itemListElement: [
        { "@type": "ListItem", position: 1, name: "Zahraj noty", item: site },
        { "@type": "ListItem", position: 2, name: song.title, item: url },
      ],
    },
  ];
  return `<!doctype html>
<html lang="cs">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta http-equiv="Content-Security-Policy" content="${buildCsp()}">
  <title>${title}</title>
  <meta name="description" content="${description}">
  <link rel="canonical" href="${url}">
  <meta property="og:url" content="${url}">
  <meta property="og:type" content="music.song">
  <meta property="og:locale" content="cs_CZ">
  <meta property="og:site_name" content="Zahraj noty">
  <meta property="og:title" content="${title}">
  <meta property="og:description" content="${description}">
  <meta property="og:image" content="${site}og.png">
  <link rel="icon" href="${base}favicon.svg">
  <link rel="stylesheet" href="${stylesheet}">
  <script src="${base}init.js"></script>
  <script type="application/ld+json">${JSON.stringify(data).replaceAll("<", "\\u003c")}</script>
</head>
<body>
  <main class="song-page">
    <a href="${base}">← Zahraj noty</a>
    <h1>${escapeHtml(song.title)}</h1>
    <p>Česká lidová píseň · ${song.key} · takt ${song.meter} · ${song.tempo} úderů za minutu</p>
    <a class="btn primary big" href="${base}#pisen=${song.id}">Přehrát v aplikaci</a>
    <h2>Noty</h2>
    <img src="noty.svg" alt="Notový zápis písně ${escapeHtml(song.title)}">
    <h2>Text písničky</h2>
    <p class="verses">${escapeHtml(song.lyrics)}</p>
    <nav><h2>Další lidové písničky</h2><ul>${links(base, song.id)}</ul></nav>
  </main>
</body>
</html>`;
}

export function pagesPlugin(): Plugin {
  let base: string;
  return {
    name: "zahraj-mi-pages",
    apply: "build",
    configResolved(config) { base = config.base; },
    generateBundle: {
      order: "post",
      async handler(_, bundle) {
        const index = bundle["index.html"];
        if (index?.type !== "asset") throw new Error("Missing built index.html");
        const dom = new JSDOM(String(index.source));
        const doc = dom.window.document;
        doc.querySelector("#song-pages")!.innerHTML = links(base);
        for (const link of doc.querySelectorAll('a[href="privacy.html"], a[href="prehled.html"]')) {
          link.setAttribute("href", base + link.getAttribute("href"));
        }
        for (const attr of ["href", "src"]) {
          for (const el of doc.querySelectorAll(`[${attr}^="./"]`)) {
            el.setAttribute(attr, base + el.getAttribute(attr)!.slice(2));
          }
        }
        index.source = dom.serialize();
        applyTranslations(doc, "en");
        const emit = (fileName: string, source: string) => this.emitFile({ type: "asset", fileName, source });
        emit("en/index.html", dom.serialize());

        const { default: createModule } = await import("verovio/wasm");
        const { VerovioToolkit } = await import("verovio/esm");
        const toolkit = new VerovioToolkit(await createModule());
        toolkit.setOptions({ pageWidth: 1200, pageHeight: 6000, adjustPageHeight: true, header: "none", footer: "none", xmlIdSeed: 1 });
        const css = doc.querySelector('link[rel="stylesheet"]')!.getAttribute("href")!;
        for (const song of folkSongs) {
          if (!toolkit.loadData(song.xml) || toolkit.getPageCount() !== 1) throw new Error(`Invalid score: ${song.id}`);
          emit(path(song.id) + "noty.svg", toolkit.renderToSVG(1));
          emit(path(song.id) + "index.html", songPage(song, base, css));
        }
        const urls = ["", "en/", "privacy.html", ...folkSongs.map(song => path(song.id))];
        emit("sitemap.xml", `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(route => `  <url><loc>${site}${route}</loc></url>`).join("\n")}
</urlset>\n`);
      },
    },
  };
}
