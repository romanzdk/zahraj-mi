/** Attached to error messages, so a visitor can copy it into a bug report. */
export function diagnostics(): string {
  return [`app ${__APP_VERSION__}`, `ua ${navigator.userAgent}`, `online ${String(navigator.onLine)}`].join("\n");
}
