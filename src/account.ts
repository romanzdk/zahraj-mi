// Optional sign-in: a link by e-mail or Google. The session is a cookie of the Worker, which scripts cannot read.
import { countEvent } from "./analytics";
import { AiError, API, call, checkAccess } from "./ai";
import { getLang, t, type Key } from "./i18n";
import { pendingVoucher, voucherLink } from "./vouchers";
import { humanToken } from "./turnstile";

/** Set where the Worker has its accounts ready and runs on the same site as the page. */
export const ACCOUNTS = import.meta.env.VITE_AUTH_ENABLED === "true";

const HINT_KEY = "signedIn";
const RESEND_S = 60;

const ERRORS: Partial<Record<string, Key>> = {
  invalid_voucher: "voucher.invalid",
  voucher_limit: "voucher.limit",
  offline: "ai.offline",
  robot_check: "ai.robotCheck",
  bad_email: "account.badEmail",
  rate_limit: "account.rateLimit",
  mail_busy: "account.mailBusy",
  bad_link: "account.badLink",
};

/** How the Worker says on the way back from Google that nobody was signed in. */
const RETURNS: Partial<Record<string, Key>> = {
  "#prihlaseni-zruseno": "account.cancelled",
  "#prihlaseni-emailem": "account.useEmail",
  "#prihlaseni-chyba": "account.googleFailed",
};

type View = "login" | "sent" | "confirm" | "details";

function remembered(): boolean {
  try {
    return localStorage.getItem(HINT_KEY) !== null;
  } catch {
    return false;
  }
}

function remember(signedIn: boolean): void {
  try {
    if (signedIn) localStorage.setItem(HINT_KEY, "1");
    else localStorage.removeItem(HINT_KEY);
  } catch {
    // storage may be blocked; the dialog then asks the server when opened
  }
}

/** `onChange` runs after signing in or out. Returns what opens the dialog. */
export function setupAccount(onChange: () => void): () => void {
  if (!ACCOUNTS) return () => undefined;
  const get = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(`account-${id}`) as T;
  const dialog = document.getElementById("account") as HTMLDialogElement;
  const open = get<HTMLButtonElement>("open");
  const email = get<HTMLInputElement>("email");
  const code = get<HTMLInputElement>("code");
  code.value = pendingVoucher();
  const resend = get<HTMLButtonElement>("resend");
  const status = get("status");
  const views: Record<View, HTMLElement> = { login: get("login"), sent: get("sent"), confirm: get("confirm"), details: get("details") };
  const titles: Record<View, Key> = { login: "account.title", sent: "account.sentTitle", confirm: "account.confirmTitle", details: "account.detailsTitle" };
  let view: View = "login";
  let signedIn = remembered();
  let token = "";
  let busy = false;
  let resendTimer = 0;

  // data-i18n keeps the text right when the language changes.
  const setText = (el: HTMLElement, key: Key | null) => {
    el.textContent = key ? t(key) : "";
    if (key) el.dataset.i18n = key;
    else delete el.dataset.i18n;
  };

  function show(next: View, message: Key | null = null, isError = false): void {
    view = next;
    get("voucher-hint").hidden = next !== "login" || !code.value;
    for (const [name, el] of Object.entries(views)) el.hidden = name !== next;
    setText(get("title"), titles[next]);
    setText(status, message);
    status.classList.toggle("error", isError);
  }

  function showBalance(songs: number) {
    get("bonus").hidden = !songs;
    get("count").textContent = String(songs);
  }

  function setUser(user: { email: string; admin?: boolean; bonusSongs: number } | null): void {
    const changed = signedIn !== (user !== null);
    signedIn = user !== null;
    if (changed && signedIn) countEvent("prihlaseno");
    remember(signedIn);
    showBalance(user?.bonusSongs ?? 0);
    setText(open, user ? "account.open" : "account.signIn");
    get("user").textContent = user?.email ?? "";
    get("admin").hidden = !user?.admin;
    if (changed) onChange();
  }

  async function run(action: () => Promise<void>): Promise<void> {
    if (busy) return;
    busy = true;
    dialog.setAttribute("aria-busy", "true");
    setText(status, "account.wait");
    status.classList.remove("error");
    try {
      await action();
    } catch (err) {
      const code = err instanceof AiError ? err.code : "robot_check";
      setText(status, ERRORS[code] ?? "account.failed");
      status.classList.add("error");
      if (code === "bad_link") show("login", "account.badLink", true);
      console.error(err);
    } finally {
      busy = false;
      dialog.removeAttribute("aria-busy");
    }
  }

  const post = (path: string, body: object = {}, headers: Record<string, string> = {}) =>
    call(`/api/auth/${path}`, { "Content-Type": "application/json", ...headers }, { method: "POST", body: JSON.stringify(body) });

  /** Asks the server who is signed in; shows it, or leaves the form as it is. */
  async function refresh(): Promise<void> {
    const user = await call<{ email: string; admin?: boolean; bonusSongs: number }>("/api/auth/me", {}).catch((err: unknown) => {
      if (err instanceof AiError && err.code === "unauthorized") return null;
      throw err;
    });
    setUser(user);
    if (user) show("details");
    else if (view === "details") show("login");
    else setText(status, null);
  }

  function waitToResend(): void {
    window.clearInterval(resendTimer);
    let left = RESEND_S;
    const tick = () => {
      resend.disabled = left > 0;
      if (left > 0) {
        setText(resend, null);
        resend.textContent = t("account.resendIn", { n: left-- });
      } else {
        setText(resend, "account.resend");
        window.clearInterval(resendTimer);
      }
    };
    tick();
    resendTimer = window.setInterval(tick, 1000);
  }

  const sendLink = () =>
    run(async () => {
      const { siteKey } = await checkAccess(null);
      const human = await humanToken(get("turnstile"), siteKey ?? "", getLang(), () => setText(status, "ai.confirmHuman"));
      await post("magic-link", { email: email.value, lang: getLang() }, { "X-Turnstile": human });
      get("sent-to").textContent = email.value.trim();
      show("sent");
      get("title").focus();
      waitToResend();
    });

  function openDialog(): void {
    if (!dialog.open) dialog.showModal();
    if (view === "login" || view === "details") void run(refresh);
  }

  /** The end of a sign-in link or of the way through Google; anything else after # is not for us. */
  function readHash(): void {
    const voucher = voucherLink();
    if (voucher !== null) {
      code.value = pendingVoucher(voucher);
      if (!location.hash.startsWith("#prihlaseni") && location.hash !== "#ucet") {
        show("login");
        openDialog();
        return;
      }
    }
    const { hash } = location;
    const link = /^#prihlaseni=([\w-]+)$/.exec(hash);
    const failure = RETURNS[hash];
    if (!link && !failure && hash !== "#ucet") return;
    // The token must not stay in the history or in a copied address.
    history.replaceState(null, "", location.pathname + location.search);
    if (link) {
      token = link[1];
      show("confirm");
    } else if (failure) show("login", failure, true);
    if (!dialog.open) dialog.showModal();
    if (!link && !failure) void run(refresh);
  }

  open.hidden = false;
  open.addEventListener("click", openDialog);
  get("close").addEventListener("click", () => dialog.close());
  get("google").addEventListener("click", () => location.assign(`${API}/api/auth/google?lang=${getLang()}`));
  views.login.addEventListener("submit", (e) => {
    e.preventDefault();
    void sendLink();
  });
  resend.addEventListener("click", () => void sendLink());
  get("change").addEventListener("click", () => {
    show("login");
    email.focus();
  });
  get("finish").addEventListener("click", () =>
    void run(async () => {
      await post("verify", { token, lang: getLang() });
      await refresh();
    }),
  );
  get("voucher").addEventListener("submit", (event) => {
    event.preventDefault();
    void run(async () => {
      const result = await call<{ bonusSongs: number }>("/api/auth/voucher", { "Content-Type": "application/json" }, {
        method: "POST", body: JSON.stringify({ code: code.value }),
      }).catch((err: unknown) => {
        if (err instanceof AiError && err.code === "unauthorized") {
          pendingVoucher(code.value);
          setUser(null);
          show("login");
          return null;
        }
        throw err;
      });
      if (!result) return;
      code.value = pendingVoucher("");
      showBalance(result.bonusSongs);
      show("details", "voucher.success");
      onChange();
    });
  });
  get("logout").addEventListener("click", () =>
    void run(async () => {
      await post("logout");
      code.value = pendingVoucher("");
      setUser(null);
      show("login", "account.signedOut");
    }),
  );
  // The link usually opens in another tab; the photo waits in this one.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && view === "sent") void run(refresh);
  });
  window.addEventListener("hashchange", readHash);

  show("login");
  setText(open, signedIn ? "account.open" : "account.signIn");
  readHash();
  if (signedIn && !dialog.open) void refresh().catch(() => undefined);
  return openDialog;
}
