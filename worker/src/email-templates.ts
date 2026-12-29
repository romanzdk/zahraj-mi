export type Lang = "cs" | "en";

const HOME = "https://zahrajnoty.cz/";

const FRAME = {
  cs: {
    fallback: "Pokud tlačítko nefunguje, zkopíruj tento odkaz do prohlížeče.",
    footer: "Na tenhle e-mail nejde odpovědět. Kontakt:",
  },
  en: {
    fallback: "If the button does not work, copy this link into your browser.",
    footer: "Replies to this e-mail are not read. Contact:",
  },
};

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface Mail {
  attachments?: { filename: string; content: string }[];
  subject: string;
  html: string;
  text: string;
}

export function plain(html: string): string {
  return html
    .replace(/<li>/g, "- ")
    .replace(/<br>\n?|<\/(p|h2|h3|li|blockquote)>/g, "\n")
    .replace(/<h[23]>/g, "\n")
    .replace(/<a href="(https?:[^"]*)">([^<]*)<\/a>/g, "$2 ($1)")
    .replace(/<[^>]+>/g, "")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&nbsp;", "\u00a0")
    .replaceAll("&amp;", "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** `html` goes in as it is, so everything a person typed must already be escaped in it. */
function message(lang: Lang, m: { subject: string; title: string; copy: string; button: string; url: string; html?: string }): Mail {
  const link = escapeHtml(m.url);
  const { fallback, footer } = FRAME[lang];
  const text = `${m.title}\n\n${m.copy}\n\n${m.button}: ${m.url}\n\n${m.html ? `${plain(m.html)}\n\n` : ""}Zahraj noty · zahrajnoty.cz\n${footer} https://romanzdk.com`;
  const html = `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(m.subject)}</title></head>
<body style="margin:0;background:#f7f4ee;color:#223735;font:17px/1.6 Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:32px 12px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="width:100%;max-width:560px;background:white;border-radius:20px;overflow:hidden">
<tr><td bgcolor="#1f5f5b" style="padding:24px;color:white;font:bold 24px Georgia,serif">♫ &nbsp; Zahraj noty</td></tr>
<tr><td style="padding:24px">
<h1 style="font:bold 26px Georgia,serif;color:#1f5f5b;margin:0">${escapeHtml(m.title)}</h1>
<p>${escapeHtml(m.copy)}</p>
<p><a href="${link}" style="display:inline-block;background:#1f5f5b;color:white;padding:13px 22px;border-radius:30px;text-decoration:none;font-weight:bold">${escapeHtml(m.button)}</a></p>
<p style="font-size:14px;overflow-wrap:anywhere;word-break:break-all">${fallback}<br><a style="color:#1f5f5b" href="${link}">${link}</a></p>${m.html ?? ""}</td></tr>
<tr><td style="border-top:1px solid #f7f4ee;padding:20px 24px;font-size:14px"><a style="color:#1f5f5b" href="${HOME}">zahrajnoty.cz</a><br>${footer} <a style="color:#1f5f5b" href="https://romanzdk.com">romanzdk.com</a></td></tr>
</table></td></tr></table></body></html>`;
  return { subject: m.subject, html, text };
}

export const magicLink = (lang: Lang, url: string): Mail =>
  message(
    lang,
    lang === "cs"
      ? {
          subject: "Přihlášení do aplikace Zahraj noty",
          title: "Tady je tvůj přihlašovací odkaz",
          copy: "Odkaz platí 15 minut a jen jednou. Nikomu ho neposílej. Pokud ses nepřihlašoval(a), zprávu ignoruj.",
          button: "Přihlásit se",
          url,
        }
      : {
          subject: "Sign in to Zahraj noty",
          title: "Here is your sign-in link",
          copy: "The link works once and for 15 minutes. Do not forward it. If you did not try to sign in, ignore this message.",
          button: "Sign in",
          url,
        },
  );

export const welcome = (lang: Lang, songs: number): Mail =>
  message(
    lang,
    lang === "cs"
      ? {
          subject: "Vítej v aplikaci Zahraj noty",
          title: "Co si dnes zazpíváme?",
          copy: `Účet je hotový. Z fotky nebo PDF si s ním můžeš nechat přečíst písničky zdarma, celkem ${songs}. Každá strana se počítá zvlášť. Lidové písničky ze zpěvníku a přehrávání uložených písní se nepočítají.`,
          button: "Otevřít aplikaci",
          url: HOME,
        }
      : {
          subject: "Welcome to Zahraj noty",
          title: "What shall we sing today?",
          copy: `Your account is ready. It lets you have songs read from a photo or PDF for free, ${songs} in total. Each page counts separately. The folk songs in the songbook and playing your saved songs do not count.`,
          button: "Open the app",
          url: HOME,
        },
  );

/** Carries the whole contract, because the law wants the buyer to have it before the service starts. */
export const contractConfirmed = (lang: Lang, order: string, purchase: string, contract: string): Mail =>
  message(
    lang,
    lang === "cs"
      ? {
          subject: `Potvrzení objednávky ${order} – Zahraj noty`,
          title: "Děkujeme, platba proběhla",
          copy: `Koupeno: ${purchase}. Číslo objednávky je ${order}. Níže je celá smlouva s podmínkami, zprávu si schovej. Doklad ti pošle Stripe.`,
          button: "Otevřít účet",
          url: `${HOME}#ucet`,
          html: contract,
        }
      : {
          subject: `Order ${order} confirmed – Zahraj noty`,
          title: "Thank you, payment received",
          copy: `You bought: ${purchase}. Your order number is ${order}. The whole contract with the terms is below in Czech, the language it is made in. Please keep this message. Stripe sends you the receipt.`,
          button: "Open the account",
          url: `${HOME}#ucet`,
          html: contract,
        },
  );

export const renewalStopped = (lang: Lang, until: string): Mail =>
  message(
    lang,
    lang === "cs"
      ? {
          subject: "Obnova předplatného Zahraj noty je zrušená",
          title: "Předplatné se už neobnoví",
          copy: `Další platba se nestrhne. Číst můžeš dál do ${until}, pak předplatné skončí.`,
          button: "Otevřít účet",
          url: `${HOME}#ucet`,
        }
      : {
          subject: "Your Zahraj noty subscription will not renew",
          title: "The renewal is cancelled",
          copy: `You will not be charged again. You can keep reading until ${until}, then the subscription ends.`,
          button: "Open the account",
          url: `${HOME}#ucet`,
        },
  );

export const withdrawalReceived = (lang: Lang, statement: string, automatic: boolean): Mail => {
  const html = `<blockquote style="margin:16px 0;padding:12px 16px;background:#f7f4ee">${escapeHtml(statement).replaceAll("\n", "<br>\n")}</blockquote>`;
  return message(
    lang,
    lang === "cs"
      ? {
          subject: "Přijal jsem tvoje odstoupení od smlouvy – Zahraj noty",
          title: "Odstoupení od smlouvy jsem přijal",
          copy: automatic
            ? "Nákup je ukončený a nic dalšího se nestrhne. Celou částku ti vracím stejným způsobem, jakým přišla, nejpozději do 14 dnů. Níže je přesné znění oznámení."
            : "Oznámení posoudím osobně a výsledek ti napíšu. Níže je jeho přesné znění.",
          button: "Otevřít aplikaci",
          url: HOME,
          html,
        }
      : {
          subject: "Your withdrawal from the contract was received – Zahraj noty",
          title: "I received your withdrawal",
          copy: automatic
            ? "The purchase has ended and nothing more will be charged. The full amount goes back the way it came, within 14 days. The exact text of the notice is below."
            : "I will look at the notice in person and write to you with the result. Its exact text is below.",
          button: "Open the app",
          url: HOME,
          html,
        },
  );
};

export const ownerNotice = (title: string, copy: string): Mail =>
  message("cs", { subject: `[Zahraj noty] ${title}`, title, copy, button: "Otevřít Stripe", url: "https://dashboard.stripe.com/" });

export const subscriptionCancelled = (lang: Lang): Mail =>
  message(
    lang,
    lang === "cs"
      ? {
          subject: "Předplatné aplikace Zahraj noty skončilo",
          title: "Předplatné skončilo",
          copy: "Další platba se nestrhne. Koupené písničky z balíčku ti zůstávají a lidové písničky můžeš dál přehrávat zdarma.",
          button: "Otevřít aplikaci",
          url: HOME,
        }
      : {
          subject: "Your Zahraj noty subscription has ended",
          title: "Your subscription has ended",
          copy: "You will not be charged again. Songs left from a pack stay yours, and the folk songs keep playing for free.",
          button: "Open the app",
          url: HOME,
        },
  );

/** Resend sends mails with the same `once` a single time a day, so a retry cannot repeat one. */
export async function send(key: string, to: string, mail: Mail, once?: string): Promise<void> {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json", ...(once ? { "Idempotency-Key": once } : {}) },
    body: JSON.stringify({ from: "Zahraj noty <ahoj@zahrajnoty.cz>", to, ...mail }),
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Resend answered ${response.status}`);
}
