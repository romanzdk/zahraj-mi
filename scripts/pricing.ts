import type { Plugin } from "vite";
import { commitment, tiers, label, cost, TERMS_VERSION, type Plan } from "../worker/src/pricing";

export function pricingPages(): Plugin {
  let enabled = false;
  return {
    name: "pricing-pages",
    configResolved({ env }) {
      enabled = env.VITE_AUTH_ENABLED === "true" && env.VITE_PAYMENTS_ENABLED === "true";
    },
    transformIndexHtml(html, context) {
      if (!/\/(cenik|podminky)\.html$/.test(context.path)) return html;
      const details: Record<Plan, string> = {
        free: `${tiers.free.songs} písničky bez registrace a další ${tiers.free.songs}, když se přihlásíš. Bez platební karty.`,
        pack_20: commitment("pack_20"),
        sub_monthly: commitment("sub_monthly"),
        sub_school_yearly: `${commitment("sub_school_yearly")} Faktura pro MŠ.`,
      };
      const plans = Object.keys(tiers) as Plan[];
      const schema = {
        "@context": "https://schema.org",
        "@type": "Product",
        name: "Zahraj noty – čtení not",
        offers: plans.map((p) => ({
          "@type": "Offer",
          name: label(p),
          price: tiers[p].price,
          priceCurrency: "CZK",
          url: "https://zahrajnoty.cz/cenik.html",
          availability: "https://schema.org/" + (p === "free" || enabled ? "InStock" : "OutOfStock"),
        })),
      };
      return html
        .replace("<!--version-->", TERMS_VERSION)
        .replace(
          "<!--notice-->",
          enabled
            ? ""
            : '<p class="note">Placené tarify připravujeme. Zatím můžeš číst zdarma, nákup není dostupný.</p>',
        )
        .replace(
          "<!--tariffs-->",
          plans.map((p) => `<li><strong>${label(p)} · ${cost(p)}</strong> — ${details[p]}</li>`).join(""),
        )
        .replace(
          "<!--offers-->",
          plans
            .map(
              (p) =>
                `<section><h2>${label(p)}</h2><strong>${cost(p)}</strong><p>${details[p]}</p>${
                  p === "free"
                    ? '<a href="./">Vyzkoušet zdarma</a>'
                    : enabled
                      ? '<a href="./#ucet">Vybrat v účtu</a>'
                      : ""
                }</section>`,
            )
            .join("") + `<script type="application/ld+json">${JSON.stringify(schema)}</script>`,
        );
    },
  };
}
