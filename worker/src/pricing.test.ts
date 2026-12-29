import { expect, it } from "vitest";
import { subscriptionMonth } from "./pricing.ts";

const at = (iso: string) => Date.parse(iso);
const month = (end: string, now: string) => subscriptionMonth(at(end) / 1000, at(now));

it("counts a yearly subscription by its own months", () => {
  expect(month("2027-03-15T10:00:00Z", "2026-06-15T09:59:59Z")).toBe("2026-05-15T10:00:00.000Z");
  expect(month("2027-03-15T10:00:00Z", "2026-06-15T10:00:00Z")).toBe("2026-06-15T10:00:00.000Z");
  expect(month("2027-03-15T10:00:00Z", "2027-03-15T09:00:00Z")).toBe("2027-02-15T10:00:00.000Z");
});

it("starts on the last day in a shorter month", () => {
  expect(month("2027-08-31T10:00:00Z", "2027-03-01T00:00:00Z")).toBe("2027-02-28T10:00:00.000Z");
  expect(month("2027-08-31T10:00:00Z", "2027-02-28T00:00:00Z")).toBe("2027-01-31T10:00:00.000Z");
});
