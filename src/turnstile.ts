// Cloudflare Turnstile: tells people from robots, mostly without asking anything.

interface Turnstile {
  render(
    el: HTMLElement,
    options: {
      sitekey: string;
      appearance: "interaction-only";
      size: "normal" | "compact";
      language: string;
      callback: (token: string) => void;
      "error-callback": (code: string) => boolean;
      "before-interactive-callback": () => void;
    },
  ): string;
  remove(id: string): void;
}

declare global {
  interface Window {
    turnstile?: Turnstile;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
const QUIET_MS = 30_000;
const INTERACTIVE_MS = 180_000;

let loading: Promise<void> | null = null;

function load(): Promise<void> {
  loading ??= new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    const fail = () => {
      window.clearTimeout(timer);
      script.remove();
      loading = null;
      reject(new Error("turnstile script did not load"));
    };
    const timer = window.setTimeout(fail, QUIET_MS);
    script.src = SCRIPT;
    script.onload = () => {
      window.clearTimeout(timer);
      resolve();
    };
    script.onerror = fail;
    document.head.append(script);
  });
  return loading;
}

/** A one-time token for one reading. `box` must be visible: Turnstile may show a checkbox in it, `onAsk` says when. */
export async function humanToken(box: HTMLElement, siteKey: string, language: string, onAsk: () => void): Promise<string> {
  await load();
  const turnstile = window.turnstile;
  if (!turnstile) throw new Error("turnstile is missing");
  let id: string | undefined;
  let timer = 0;
  try {
    return await new Promise<string>((resolve, reject) => {
      const limit = (ms: number) => {
        window.clearTimeout(timer);
        timer = window.setTimeout(() => reject(new Error("turnstile timed out")), ms);
      };
      limit(QUIET_MS);
      id = turnstile.render(box, {
        sitekey: siteKey,
        appearance: "interaction-only",
        // The normal box is 300 px wide.
        size: box.clientWidth < 300 ? "compact" : "normal",
        language,
        callback: resolve,
        "error-callback": (code) => {
          reject(new Error(`turnstile error ${code}`));
          return true;
        },
        "before-interactive-callback": () => {
          limit(INTERACTIVE_MS);
          onAsk();
        },
      });
    });
  } finally {
    window.clearTimeout(timer);
    if (id !== undefined) turnstile.remove(id);
  }
}
