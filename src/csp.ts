/**
 * Builds the Content-Security-Policy for index.html.
 *
 * Directives that work in <meta http-equiv="Content-Security-Policy"> only
 * (frame-ancestors, report-uri and sandbox are ignored in <meta> and warn in the console).
 *
 * Why non-obvious sources are needed:
 * - script-src https://gc.zgo.at: GoatCounter analytics script (pinned with SRI in index.html).
 * - script-src, frame-src https://challenges.cloudflare.com: Turnstile robot check (Cloudflare changes the
 *   script, so it cannot be pinned).
 * - worker-src 'self' blob:: local PDF.js module worker and Tone.js clock worker.
 * - style-src 'unsafe-inline': OpenSheetMusicDisplay sets inline styles on rendered score/cursor nodes.
 * - img-src blob: data:: uploaded photo preview (URL.createObjectURL) and saved song thumbnails
 *   (canvas.toDataURL), plus https://zahrajmi.goatcounter.com for GoatCounter's <img> fallback.
 * - connect-src: own samples/demo ('self'), GoatCounter beacons, and VITE_AI_API_URL.
 */
export function buildCsp(aiApiUrl?: string): string {
  const connectSources = ["'self'", "https://zahrajmi.goatcounter.com"];
  const trimmed = aiApiUrl?.trim();
  if (trimmed) {
    const origin = new URL(trimmed).origin;
    if (!connectSources.includes(origin)) connectSources.push(origin);
  }

  return [
    "default-src 'none'",
    "script-src 'self' https://gc.zgo.at https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' blob: data: https://zahrajmi.goatcounter.com",
    `connect-src ${connectSources.join(" ")}`,
    "font-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}
