// Cloudflare Turnstile: tells people from robots, mostly without asking anything.

interface Turnstile {
  render(
    el: HTMLElement,
    options: {
      sitekey: string;
      appearance: "interaction-only";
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
    script.src = SCRIPT;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      loading = null;
      reject(new Error("turnstile script did not load"));
    };
    document.head.append(script);
  });
  return loading;
}

/** A one-time token for one reading. `box` must be visible: Turnstile may show a checkbox in it. */
export async function humanToken(box: HTMLElement, siteKey: string, language: string): Promise<string> {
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
        language,
        callback: resolve,
        "error-callback": (code) => {
          reject(new Error(`turnstile error ${code}`));
          return true;
        },
        "before-interactive-callback": () => limit(INTERACTIVE_MS),
      });
    });
  } finally {
    window.clearTimeout(timer);
    if (id !== undefined) turnstile.remove(id);
  }
}
