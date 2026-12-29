import { escapeHtml } from "./email-templates.ts";
import { commitment, cost, label, TERMS_VERSION, type PaidPlan } from "./pricing.ts";
import { SELLER, SITE, terms } from "./terms.ts";

export type Buyer = { kind: "person" } | { kind: "organization"; name: string; address: string; ico: string };

function validIco(ico: string): boolean {
  if (!/^\d{8}$/.test(ico)) return false;
  const sum = [...ico.slice(0, 7)].reduce((total, digit, i) => total + Number(digit) * (8 - i), 0);
  return (11 - (sum % 11)) % 10 === Number(ico[7]);
}

const line = (value: unknown, max: number) => {
  const text = typeof value === "string" ? value.replace(/\s+/g, " ").trim() : "";
  return text.length <= max ? text : "";
};

/** Null when an organisation is missing something its invoice needs. */
export function readBuyer(value: unknown): Buyer | null {
  const b = value as { kind?: unknown; name?: unknown; address?: unknown; ico?: unknown } | null | undefined;
  if (b?.kind === "person") return { kind: "person" };
  if (b?.kind !== "organization") return null;
  // A Stripe invoice field holds at most 140 characters.
  const [name, address, ico] = [line(b.name, 140), line(b.address, 140), line(b.ico, 20).replaceAll(" ", "")];
  return name && address && validIco(ico) ? { kind: "organization", name, address, ico } : null;
}

export const pragueTime = (seconds: number, lang: "cs" | "en" = "cs") =>
  new Date(seconds * 1000).toLocaleString(lang === "cs" ? "cs-CZ" : "en-GB", { timeZone: "Europe/Prague", dateStyle: "long", timeStyle: "medium" }) +
  (lang === "cs" ? " (čas v Praze)" : " (Prague time)");
export const pragueDate = (seconds: number, lang: "cs" | "en" = "cs") =>
  new Date(seconds * 1000).toLocaleDateString(lang === "cs" ? "cs-CZ" : "en-GB", { timeZone: "Europe/Prague", dateStyle: "long" });

export function contract(o: { id: string; email: string; plan: PaidPlan; buyer: Buyer; created: number }): string {
  const { buyer } = o;
  const who = buyer.kind === "person" ? o.email : `${buyer.name}, ${buyer.address}, IČO ${buyer.ico}, ${o.email}`;
  const withdraw =
    buyer.kind === "person"
      ? `Od smlouvy můžeš bez důvodu odstoupit do 14 dnů od jejího uzavření: <a href="${SITE}odstoupeni.html">${SITE}odstoupeni.html</a>, e-mailem nebo poštou. Podrobnosti a formulář jsou v článku 8 podmínek.`
      : "Smlouvu uzavírá organizace, ne spotřebitel, proto se na ni právo odstoupit bez důvodu nevztahuje.";
  return `<h2>Smlouva o digitální službě ${o.id}</h2>
<ul><li><strong>Prodávající:</strong> ${SELLER.name}, IČO ${SELLER.ico}, ${SELLER.address}, ${SELLER.email}, ${SELLER.phone}. Není plátce DPH.</li>
<li><strong>Kupující:</strong> ${escapeHtml(who)}</li>
<li><strong>Objednáno:</strong> ${pragueTime(o.created)}. Smlouva je uzavřená přijetím platby.</li>
<li><strong>Služba:</strong> ${label(o.plan)}. ${commitment(o.plan)}</li>
<li><strong>Cena:</strong> ${cost(o.plan)}, konečná.</li>
<li><strong>Začátek:</strong> Při objednávce jsi výslovně požádal(a), aby služba začala hned po zaslání tohoto potvrzení, tedy před uplynutím lhůty pro odstoupení.</li>
<li><strong>Odstoupení:</strong> ${withdraw}</li></ul>
<h2>Obchodní podmínky, verze ${TERMS_VERSION}</h2>
${terms()}`;
}
