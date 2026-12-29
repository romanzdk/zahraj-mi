// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";

const call = vi.hoisted(() => vi.fn());
vi.mock("./ai", () => ({ call }));

it("creates a voucher batch, refreshes the history and copies codes and links separately", async () => {
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync("prehled.html", "utf8"), "text/html").body.innerHTML;
  const code = "ABCD-EFGH-JKMN";
  const link = "https://zahrajnoty.cz/#poukaz=" + code;
  const writeText = vi.fn();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  call.mockResolvedValueOnce({
    limits: [], openrouter: null, readings: [], accounts: { latest: [], total: 0, week: 0 }, invites: [],
  }).mockResolvedValueOnce({ batches: [], vouchers: [], redeemed: [] })
    .mockResolvedValueOnce({ vouchers: [{ code, link }] })
    .mockResolvedValueOnce({ batches: [{ issued: 1, used: 0 }], vouchers: [{ code, songs: 10, created_at: 1, expires_at: 2 }], redeemed: [] });
  await import("./admin");
  const get = (id: string) => document.getElementById(id)!;
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  get("batch").dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(get("vouchers").textContent).toContain(code));
  expect(get("batches").textContent).toContain("0 z 1");
  expect(JSON.parse(call.mock.calls[2][2].body)).toEqual({ songs: 10, count: 1, expiresInDays: 180, note: "" });
  get("copy-codes").click();
  get("copy-links").click();
  expect(writeText.mock.calls).toEqual([[code], [link]]);
});
