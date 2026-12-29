declare global {
  interface Window {
    goatcounter?: { count?: (vars: { path: string; event: boolean }) => void };
  }
}

export type AppEvent =
  | "cteni-zahajeno" | "rozpoznano" | "cteni-selhalo" | "limit"
  | "prehrano" | "prehrano-ukazka" | "chci-dalsi" | "prihlaseno" | "sdileno";

/** No-op when count.js is blocked or has not loaded yet; GoatCounter itself ignores localhost. */
export function countEvent(path: AppEvent): void {
  window.goatcounter?.count?.({ path, event: true });
}
