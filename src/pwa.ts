import { isIos } from "./device";

interface InstallPrompt extends Event {
  prompt(): Promise<void>;
}

export function setupPwa() {
  const offline = document.getElementById("offline")!;
  const install = document.getElementById("install")!;
  const hint = document.getElementById("install-hint")!;
  const update = () => { offline.hidden = navigator.onLine; };
  window.addEventListener("online", update);
  window.addEventListener("offline", update);
  update();

  if (import.meta.env.PROD && location.hostname !== "localhost" && "serviceWorker" in navigator) {
    navigator.serviceWorker.register(`${import.meta.env.BASE_URL}sw.js`).catch(error => {
      console.warn("Offline support unavailable", error);
    });
  }

  if (matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone) return;
  if (isIos && /Version\/.*Safari/.test(navigator.userAgent)) {
    install.hidden = false;
    install.setAttribute("aria-expanded", "false");
    install.onclick = () => {
      hint.hidden = !hint.hidden;
      install.setAttribute("aria-expanded", String(!hint.hidden));
    };
  }
  window.addEventListener("beforeinstallprompt", event => {
    event.preventDefault();
    install.hidden = false;
    install.onclick = () => {
      install.hidden = true;
      void (event as InstallPrompt).prompt();
    };
  });
  window.addEventListener("appinstalled", () => { install.hidden = hint.hidden = true; });
}
