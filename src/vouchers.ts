const key = "pendingVoucher";

export function voucherLink(): string | null {
  const url = new URL(location.href);
  const hash = url.hash.startsWith("#poukaz=");
  const code = (hash ? new URLSearchParams(url.hash.slice(1)) : url.searchParams).get("poukaz");
  if (code === null) return null;
  if (hash) url.hash = "";
  url.searchParams.delete("poukaz");
  history.replaceState(history.state, "", url);
  return code.trim().slice(0, 32);
}

export function pendingVoucher(code?: string): string {
  try {
    if (code === undefined) return sessionStorage.getItem(key) ?? "";
    if (code) sessionStorage.setItem(key, code);
    else sessionStorage.removeItem(key);
  } catch {
    // With storage blocked, the input still survives a sign-in in this tab.
  }
  return code ?? "";
}
