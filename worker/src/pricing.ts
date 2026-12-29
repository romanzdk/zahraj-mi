import type { Lang } from "./email-templates.ts";

export const TERMS_VERSION = "2026-12-29";
const twenty = { price: 89, songs: 20 } as const;
export const tiers = {
  free: { price: 0, songs: 3 },
  pack_20: twenty,
  gift_20: twenty,
  sub_monthly: { price: 149, monthly: 60 },
  sub_school_yearly: { price: 1490, monthly: 60, seats: 5 },
} as const;
export type Plan = keyof typeof tiers;
export type PaidPlan = Exclude<Plan, "free">;
export type SubscriptionPlan = Exclude<PaidPlan, "pack_20" | "gift_20">;

const names: Record<Lang, Record<Plan, string>> = {
  cs: { free: "Zdarma", pack_20: `Balíček ${tiers.pack_20.songs} písniček`, gift_20: `Dárkový poukaz — ${twenty.songs} písniček`, sub_monthly: "Učitelka", sub_school_yearly: "Celá MŠ" },
  en: { free: "Free", pack_20: `Pack of ${tiers.pack_20.songs} songs`, gift_20: `Gift voucher — ${twenty.songs} songs`, sub_monthly: "Teacher", sub_school_yearly: "Whole kindergarten" },
};
const periods: Record<Lang, Record<Plan, string>> = {
  cs: { free: "", pack_20: " jednorázově", gift_20: " jednorázově", sub_monthly: " / měsíc", sub_school_yearly: " / rok" },
  en: { free: "", pack_20: " one-off", gift_20: " one-off", sub_monthly: " / month", sub_school_yearly: " / year" },
};

export const label = (plan: Plan, lang: Lang = "cs") => names[lang][plan];
export const cost = (plan: Plan, lang: Lang = "cs") =>
  tiers[plan].price.toLocaleString(lang === "cs" ? "cs-CZ" : "en-GB") + (lang === "cs" ? "\u00a0Kč" : "\u00a0CZK") + periods[lang][plan];

const perMonth = (lang: Lang) =>
  (tiers.sub_school_yearly.price / 12).toLocaleString(lang === "cs" ? "cs-CZ" : "en-GB", { maximumFractionDigits: 2 });

/** The month of the subscription that runs now, counted back from the end of the paid time, so a yearly one has twelve. */
export function subscriptionMonth(end: number, now = Date.now()): string {
  const last = new Date(end * 1000);
  for (let back = 1; ; back++) {
    const start = new Date(last);
    start.setUTCDate(1);
    start.setUTCMonth(last.getUTCMonth() - back);
    const days = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 0)).getUTCDate();
    start.setUTCDate(Math.min(last.getUTCDate(), days));
    if (start.getTime() <= now) return start.toISOString();
  }
}

/** What the buyer commits to; the law wants it right next to the button that orders. */
export const commitment = (plan: PaidPlan, lang: Lang = "cs"): string =>
  ({
    cs: {
      pack_20: `${tiers.pack_20.songs} čtení, jedno je jedna úspěšně přečtená stránka. Zaplatíš jednou, nic se neobnovuje a čtení nevyprší. Při aktivním předplatném se použijí až po jeho skončení.`,
      gift_20: "Jednorázová platba. E-mailem dostaneš kód a PDF k vytištění. Kód platí 6 měsíců od zaplacení. Po uplatnění připsaná čtení nevyprší.",
      sub_monthly: `Až ${tiers.sub_monthly.monthly} stránek měsíčně pro jednu osobu. Platíš předem na měsíc, pak se platba ${cost(plan)} opakuje každý měsíc, dokud obnovu nezrušíš.`,
      sub_school_yearly: `Až ${tiers.sub_school_yearly.monthly} stránek měsíčně dohromady až pro ${tiers.sub_school_yearly.seats} učitelek jedné školky. Platíš předem celý rok (vychází na ${perMonth("cs")}\u00a0Kč měsíčně), pak se platba ${cost(plan)} opakuje každý rok, dokud obnovu nezrušíš.`,
    },
    en: {
      pack_20: `${tiers.pack_20.songs} readings, one is one page read successfully. You pay once, nothing renews and readings do not expire. During a subscription they wait until it ends.`,
      gift_20: "Pay once. We email you a code and a printable PDF. Redeem within 6 months of payment. Credited songs never expire.",
      sub_monthly: `Up to ${tiers.sub_monthly.monthly} pages a month for one person. You pay for a month in advance, then ${cost(plan, "en")} is charged every month until you cancel the renewal.`,
      sub_school_yearly: `Up to ${tiers.sub_school_yearly.monthly} pages a month in total for up to ${tiers.sub_school_yearly.seats} teachers of one kindergarten. You pay for the whole year in advance (${perMonth("en")}\u00a0CZK a month), then ${cost(plan, "en")} is charged every year until you cancel the renewal.`,
    },
  })[lang][plan];
