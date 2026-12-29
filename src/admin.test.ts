// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { beforeEach, expect, it, vi } from "vitest";

const call = vi.hoisted(() => vi.fn());
vi.mock("./ai", () => ({ call }));

const overview = {
  limits: [], openrouter: null, readings: [], accounts: { latest: [], total: 0, week: 0 }, invites: [],
};

beforeEach(() => {
  vi.resetModules();
  call.mockReset();
  document.body.innerHTML = new DOMParser().parseFromString(readFileSync("prehled.html", "utf8"), "text/html").body.innerHTML;
});

it("shows activity, retention and song counts in the users section", async () => {
  call.mockResolvedValueOnce({ ...overview, users: {
    active: 4, byWho: { account: 1, visitor: 2, invite: 1 }, active7d: 2, active30d: 3,
    returning: 1, avgSongs: 3.5, medianSongs: 2.5, buckets: { one: 1, twoToThree: 2, fourPlus: 1 },
  } }).mockResolvedValueOnce({ batches: [], vouchers: [], redeemed: [] });
  await import("./admin");
  const section = document.getElementById("users")!.closest("section")!;
  await vi.waitFor(() => expect(section.textContent).toContain("1 (25 %)"));
  expect(section.querySelector("h2")!.textContent).toBe("Uživatelé");
  expect(section.textContent).toContain("29. 12. 2026");
  expect([...section.querySelectorAll("tbody tr")].map(row => row.lastElementChild!.textContent))
    .toEqual(["4", "1 / 2 / 1", "2 / 3", "1 (25 %)", "3,50 / 2,50", "1", "2", "1"]);
});

it("creates a voucher batch, refreshes the history and copies codes and links separately", async () => {
  const code = "ABCD-EFGH-JKMN";
  const link = "https://zahrajnoty.cz/#poukaz=" + code;
  const writeText = vi.fn();
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  call.mockResolvedValueOnce({
    ...overview, users: { active: 0 },
  }).mockResolvedValueOnce({ batches: [], vouchers: [], redeemed: [] })
    .mockResolvedValueOnce({ vouchers: [{ code, link }] })
    .mockResolvedValueOnce({ batches: [{ issued: 1, used: 0 }], vouchers: [{ code, songs: 10, created_at: 1, expires_at: 2 }], redeemed: [] });
  await import("./admin");
  const get = (id: string) => document.getElementById(id)!;
  await vi.waitFor(() => expect(call).toHaveBeenCalledTimes(2));
  expect(get("users").textContent).toContain("Zatím žádný aktivní uživatel.");
  get("batch").dispatchEvent(new Event("submit", { cancelable: true }));
  await vi.waitFor(() => expect(get("vouchers").textContent).toContain(code));
  expect(get("batches").textContent).toContain("0 z 1");
  expect(JSON.parse(call.mock.calls[2][2].body)).toEqual({ songs: 10, count: 1, expiresInDays: 180, note: "" });
  get("copy-codes").click();
  get("copy-links").click();
  expect(writeText.mock.calls).toEqual([[code], [link]]);
});
