// Before first paint, so a saved dark choice does not flash light.
(function () {
  var pref = "system";
  try { pref = localStorage.getItem("theme") || "system"; } catch (e) {}
  var dark = pref === "dark" || (pref === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();

// Until December 2026 the notes were read in the browser. That left a service worker, whose headers would
// block the robot check, and about 150 MB of models. Other projects share this origin: touch only our own.
(function () {
  if (window.caches) caches.delete("homr-web-models").catch(function () {});
  if (!navigator.serviceWorker) return;
  navigator.serviceWorker.getRegistration().then(function (reg) {
    var worker = reg && (reg.active || reg.waiting || reg.installing);
    if (!worker || reg.scope !== new URL("./", location.href).href) return;
    if (!/\/coi-serviceworker\.js$/.test(worker.scriptURL)) return;
    return reg.unregister().then(function (done) {
      if (done && navigator.serviceWorker.controller) location.reload();
    });
  }).catch(function () {});
})();
