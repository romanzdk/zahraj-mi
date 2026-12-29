import { call } from "./ai";
import { applyTranslations, getLang, t } from "./i18n";

const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = get<HTMLFormElement>("withdraw");
const button = form.querySelector("button")!;

applyTranslations();
document.title = `${t("withdraw.title")} | Zahraj noty`;

for (const [name, value] of new URLSearchParams(location.hash.slice(1))) {
  const field = form.elements.namedItem(name);
  if (field instanceof HTMLInputElement) field.value = value;
}
// The e-mail must not stay in the history or in a copied address.
history.replaceState(null, "", location.pathname);

form.addEventListener("submit", (event) => {
  event.preventDefault();
  void send();
});

async function send(): Promise<void> {
  button.disabled = true;
  get("withdraw-failed").hidden = true;
  try {
    const answer = await call<{ statement: string; automatic: boolean; mailed: boolean }>(
      "/api/billing/withdraw",
      { "Content-Type": "application/json" },
      { method: "POST", body: JSON.stringify({ ...Object.fromEntries(new FormData(form)), lang: getLang() }) },
    );
    get("withdraw-text").textContent = answer.statement;
    get("withdraw-result").textContent = t(answer.automatic ? "withdraw.automatic" : "withdraw.manual");
    get("withdraw-mail").textContent = t(answer.mailed ? "withdraw.mailed" : "withdraw.notMailed");
    form.hidden = true;
    get("withdraw-done").hidden = false;
    get("withdraw-done").querySelector("h2")!.focus();
  } catch (err) {
    get("withdraw-failed").hidden = false;
    console.error(err);
  } finally {
    button.disabled = false;
  }
}
