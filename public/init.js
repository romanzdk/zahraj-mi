// Outside Chromium and Firefox, coi-serviceworker relies on COEP "credentialless", which Safari
// lacks: there it never isolates the page and only reloads it, so in Safari it is off and removed.
var chromiumOrFirefox = !!(window.chrome || window.netscape);
window.coi = {
  shouldRegister: function () { return chromiumOrFirefox; },
  shouldDeregister: function () { return !chromiumOrFirefox; },
};

// Before first paint, so a saved dark choice does not flash light.
(function () {
  var pref = "system";
  try { pref = localStorage.getItem("theme") || "system"; } catch (e) {}
  var dark = pref === "dark" || (pref === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
})();
