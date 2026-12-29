import type { Lang } from "./email-templates.ts";

export const TERMS_VERSION = "2026-12-29";
export const tiers = {
  free: { price: 0, songs: 3 },
  pack_20: { price: 89, songs: 20 },
  sub_monthly: { price: 149, daily: 10 },
  sub_school_yearly: { price: 1490, daily: 30, seats: 5 },
} as const;
export type Plan = keyof typeof tiers;
export type PaidPlan = Exclude<Plan, "free">;
export type SubscriptionPlan = Exclude<PaidPlan, "pack_20">;

const names: Record<Lang, Record<Plan, string>> = {
  cs: { free: "Zdarma", pack_20: `Balíček ${tiers.pack_20.songs} písniček`, sub_monthly: "Učitelka", sub_school_yearly: "Celá MŠ" },
  en: { free: "Free", pack_20: `Pack of ${tiers.pack_20.songs} songs`, sub_monthly: "Teacher", sub_school_yearly: "Whole kindergarten" },
};
const periods: Record<Lang, Record<Plan, string>> = {
  cs: { free: "", pack_20: " jednorázově", sub_monthly: " / měsíc", sub_school_yearly: " / rok" },
  en: { free: "", pack_20: " one-off", sub_monthly: " / month", sub_school_yearly: " / year" },
};

export const label = (plan: Plan, lang: Lang = "cs") => names[lang][plan];
export const cost = (plan: Plan, lang: Lang = "cs") =>
  tiers[plan].price.toLocaleString(lang === "cs" ? "cs-CZ" : "en-GB") + (lang === "cs" ? "\u00a0Kč" : "\u00a0CZK") + periods[lang][plan];
