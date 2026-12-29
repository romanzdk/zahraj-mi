// The owner's overview of what is read, what it costs and how close the limits are. The Worker decides who may see it.
import { AiError, call } from "./ai";

interface Overview {
  limits: { id: string; used: number; limit: number }[];
  openrouter: { month: number; limit: number | null; remaining: number | null } | null;
  readings: { day: string; who: string; outcome: string; count: number; cost: number }[];
  users: {
    active: number;
    byWho: { account: number; visitor: number; invite: number };
    active7d: number;
    active30d: number;
    returning: number;
    avgSongs: number;
    medianSongs: number;
    buckets: { one: number; twoToThree: number; fourPlus: number };
  };
  accounts: { total: number; week: number; songs: number; latest: { email: string; created: number; songs: number }[] };
  invites: { name: string; used: number; limit: number }[];
}

const LIMITS: Record<string, string> = {
  "all:day": "Čtení dnes",
  "all:month": "Čtení tento měsíc",
  mail: "E-maily dnes",
};
const REFUSED = ["busy", "ip_limit", "free_used", "daily_limit"];
const READ = ["read", "retake"];

const get = (id: string) => document.getElementById(id)!;
const amount = (value: number) => value.toLocaleString("cs-CZ", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const usd = (value: number) => `${amount(value)} USD`;
const date = (value: string | number) => new Date(value).toLocaleDateString("cs-CZ", { day: "numeric", month: "numeric" });

function meter(name: string, used: number, limit: number, text = `${used} z ${limit}`): HTMLElement {
  const row = document.createElement("div");
  row.className = used >= limit * 0.8 ? "limit high" : "limit";
  const line = document.createElement("div");
  const label = document.createElement("span");
  label.textContent = name;
  const value = document.createElement("strong");
  value.textContent = text;
  line.append(label, value);
  const bar = document.createElement("progress");
  bar.max = limit || 1;
  bar.value = used;
  bar.setAttribute("aria-label", name);
  row.append(line, bar);
  return row;
}

/** Numbers go to the right. */
function table(heads: string[], rows: (string | number)[][], empty: string): HTMLElement {
  if (!rows.length) {
    const p = document.createElement("p");
    p.textContent = empty;
    return p;
  }
  const el = document.createElement("table");
  const fill = (row: HTMLTableRowElement, tag: "th" | "td", values: (string | number)[]) =>
    values.forEach((value, i) => {
      const cell = document.createElement(tag);
      cell.textContent = String(value);
      if (i > 0) cell.className = "number";
      row.append(cell);
    });
  fill(el.createTHead().insertRow(), "th", heads);
  const body = el.createTBody();
  for (const row of rows) fill(body.insertRow(), "td", row);
  return el;
}

function show(o: Overview): void {
  const money = o.openrouter;
  get("limits").replaceChildren(
    ...o.limits.map((l) => meter(LIMITS[l.id] ?? l.id, l.used, l.limit)),
    money?.limit
      ? meter("Útrata u OpenRouteru", money.limit - (money.remaining ?? money.limit), money.limit, `${amount(money.limit - (money.remaining ?? money.limit))} z ${usd(money.limit)}`)
      : table([], [], money ? `Útrata u OpenRouteru tento měsíc: ${usd(money.month)}, klíč nemá limit.` : "OpenRouter teď neodpovídá, útratu neznám."),
  );

  const sum = (rows: Overview["readings"], outcomes?: string[]) => rows.filter((r) => !outcomes || outcomes.includes(r.outcome)).reduce((n, r) => n + r.count, 0);
  const cost = (rows: Overview["readings"]) => rows.reduce((n, r) => n + r.cost, 0);
  const failed = (rows: Overview["readings"]) => sum(rows) - sum(rows, READ) - sum(rows, REFUSED);
  const by = (who: string) => sum(o.readings.filter((r) => r.who === who), READ);
  get("sums").textContent =
    `Přečteno ${sum(o.readings, READ)} (bez účtu ${by("visitor")}, s účtem ${by("account")}, na pozvánku ${by("invite")}), nepovedlo se ${failed(o.readings)}, odmítnuto kvůli limitu ${sum(o.readings, REFUSED)}, cena ${usd(cost(o.readings))}.`;
  const days = [...new Set(o.readings.map((r) => r.day))];
  get("days").replaceChildren(
    table(
      ["Den", "Čtení", "Špatná fotka", "Chyba", "Limit", "USD"],
      days.map((day) => {
        const rows = o.readings.filter((r) => r.day === day);
        return [date(day), sum(rows, READ), sum(rows, ["retake"]), failed(rows), sum(rows, REFUSED), amount(cost(rows))];
      }),
      "Zatím nikdo nic nečetl.",
    ),
  );

  const u = o.users;
  get("users").replaceChildren(
    table(["Aktivita", "Hodnota"], u.active ? [
      ["Aktivní uživatelé celkem", u.active],
      ["Účty / bez účtu / pozvánky", `${u.byWho.account} / ${u.byWho.visitor} / ${u.byWho.invite}`],
      ["Aktivní za 7 / 30 dní", `${u.active7d} / ${u.active30d}`],
      ["Vracející se uživatelé", `${u.returning} (${Math.round(100 * u.returning / u.active)} %)`],
      ["Písniček na uživatele (průměr / medián)", `${amount(u.avgSongs)} / ${amount(u.medianSongs)}`],
      ["1 písnička", u.buckets.one],
      ["2–3 písničky", u.buckets.twoToThree],
      ["4 a více písniček", u.buckets.fourPlus],
    ] : [], "Zatím žádný aktivní uživatel."),
  );

  get("accounts-sum").textContent = `Celkem ${o.accounts.total}, za posledních 7 dní ${o.accounts.week}. Tady jsou nejnovější:`;
  get("accounts").replaceChildren(
    table(["E-mail", "Od", "Zdarma"], o.accounts.latest.map((a) => [a.email, date(a.created * 1000), `${a.songs} z ${o.accounts.songs}`]), "Zatím žádný."),
  );
  get("invites").replaceChildren(table(["Jméno", "Čtení dnes"], o.invites.map((i) => [i.name, `${i.used} z ${i.limit}`]), "Žádná pozvánka."));
  get("status").hidden = true;
  get("overview").hidden = false;
  setupVouchers();
}

call<Overview>("/api/admin", {}).then(show, (err: unknown) => {
  get("status").textContent =
    err instanceof AiError && err.code === "forbidden"
      ? "Přehled vidí jen správce. Přihlas se v aplikaci jeho účtem a otevři stránku znovu."
      : "Přehled se nepodařilo načíst. Zkus to za chvíli.";
  console.error(err);
});

interface Voucher {
  code: string;
  songs: number;
  note: string | null;
  expires_at: number;
  created_at: number;
  redeemed_at: number | null;
}

function setupVouchers() {
  const path = "/api/admin/vouchers";
  const form = get("batch") as HTMLFormElement;
  const submit = form.querySelector("button")!;
  const status = get("voucher-status");
  const codes = get("codes") as HTMLTextAreaElement;
  const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString("cs-CZ");
  let revision = 0;
  let batch: { code: string; link: string }[] = [];

  async function refresh() {
    const current = ++revision;
    try {
      const { batches, vouchers, redeemed } = await call<{
        batches: (Omit<Voucher, "code" | "redeemed_at"> & { issued: number; used: number })[];
        vouchers: Voucher[];
        redeemed: Pick<Voucher, "code" | "songs" | "note" | "redeemed_at">[];
      }>(path, {});
      if (current !== revision) return;
      get("batches").replaceChildren(table(
        ["Vytvořeno", "Poznámka", "Písničky na poukaz", "Platí do", "Uplatněno"],
        batches.map(b => [day(b.created_at), b.note ?? "", b.songs, day(b.expires_at), b.used + " z " + b.issued]),
        "Zatím žádné dávky.",
      ));
      get("vouchers").replaceChildren(table(
        ["Kód", "Písničky", "Poznámka", "Vytvořen", "Platí do", "Uplatněn"],
        vouchers.map(v => [v.code, v.songs, v.note ?? "", day(v.created_at), day(v.expires_at), v.redeemed_at ? day(v.redeemed_at) : "–"]),
        "Zatím žádné poukazy.",
      ));
      get("redeemed").replaceChildren(table(
        ["Kód", "Písničky", "Poznámka", "Uplatněn"],
        redeemed.map(v => [v.code, v.songs, v.note ?? "", day(v.redeemed_at!)]),
        "Zatím žádná uplatnění.",
      ));
    } catch {
      if (current === revision) status.textContent = "Historii poukazů se nepodařilo načíst.";
    }
  }

  form.addEventListener("submit", async event => {
    event.preventDefault();
    if (submit.disabled) return;
    submit.disabled = true;
    get("generated").hidden = true;
    status.textContent = "Vytvářím poukazy…";
    const data = new FormData(form);
    try {
      const result = await call<{ vouchers: typeof batch }>(path, { "Content-Type": "application/json" }, {
        method: "POST",
        body: JSON.stringify({
          songs: Number(data.get("songs")), count: Number(data.get("count")),
          expiresInDays: Number(data.get("expiresInDays")), note: data.get("note"),
        }),
      });
      batch = result.vouchers;
      codes.value = batch.map(v => v.code).join("\n");
      get("generated").hidden = false;
      status.textContent = "Vytvořeno poukazů: " + batch.length;
      await refresh();
    } catch {
      status.textContent = "Vytvoření se nepodařilo ověřit. Před dalším pokusem obnov stránku a zkontroluj poslední poukazy.";
    } finally {
      submit.disabled = false;
    }
  });

  for (const field of ["code", "link"] as const) {
    get("copy-" + field + "s").addEventListener("click", async () => {
      codes.value = batch.map(v => v[field]).join("\n");
      try {
        await navigator.clipboard.writeText(codes.value);
        status.textContent = "Zkopírováno.";
      } catch {
        codes.select();
        status.textContent = "Zkopíruj označený text ručně.";
      }
    });
  }
  void refresh();
}
