// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { voucherLink, pendingVoucher } from "./vouchers";

const voucher = "ABCD-EFGH-JKMN";

it("removes the query fallback without dropping other parameters or the sign-in token", () => {
  history.replaceState(null, "", "/?lang=en&poukaz=" + voucher + "#prihlaseni=token");
  expect(voucherLink()).toBe(voucher);
  expect(location.search + location.hash).toBe("?lang=en#prihlaseni=token");
});

it("keeps a linked voucher through sign-in and only claims it after confirmation", async () => {
  vi.stubEnv("VITE_AUTH_ENABLED", "true");
  vi.stubEnv("VITE_AI_API_URL", "https://api.example.org");
  const fetch = vi.fn()
    .mockResolvedValueOnce(Response.json({ error: "unauthorized" }, { status: 401 }))
    .mockResolvedValueOnce(Response.json({ email: "a@example.org", bonusSongs: 0 }))
    .mockResolvedValueOnce(Response.json({ bonusSongs: 10 }));
  vi.stubGlobal("fetch", fetch);
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync("index.html", "utf8"), "text/html").body.innerHTML;
  history.replaceState(null, "", "/#poukaz=" + voucher);
  const dialog = document.querySelector("dialog#account") as HTMLDialogElement;
  dialog.showModal = () => { dialog.open = true; };
  const { setupAccount } = await import("./account");
  const changed = vi.fn();
  setupAccount(changed);
  await vi.waitFor(() => expect(dialog.hasAttribute("aria-busy")).toBe(false));
  expect(dialog.open).toBe(true);
  expect(location.hash).toBe("");
  expect(pendingVoucher()).toBe(voucher);
  expect(document.getElementById("account-voucher-hint")!.hidden).toBe(false);
  history.replaceState(null, "", "/#ucet");
  window.dispatchEvent(new Event("hashchange"));
  await vi.waitFor(() => expect(document.getElementById("account-details")!.hidden).toBe(false));
  expect(document.querySelector<HTMLInputElement>("#account-code")!.value).toBe(voucher);
  expect(fetch).toHaveBeenCalledTimes(2);
  document.getElementById("account-voucher")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(document.getElementById("account-count")!.textContent).toBe("10"));
  expect(fetch).toHaveBeenLastCalledWith("https://api.example.org/api/auth/voucher", expect.objectContaining({
    method: "POST", body: JSON.stringify({ code: voucher }), credentials: "include",
  }));
  expect(changed).toHaveBeenCalledTimes(2);
  expect(pendingVoucher()).toBe("");
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
