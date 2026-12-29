import { describe, expect, it } from "vitest";
import { database } from "./test-db.ts";
import { createVouchers, claim, balance } from "./vouchers.ts";

describe("vouchers", () => {
  it("creates a full batch with shareable links and a 180 day expiry", async () => {
    const { db } = database();
    const before = Math.floor(Date.now() / 1000);
    const batch = await createVouchers(db, { songs: 10, count: 100, note: " Sbor " });
    expect(new Set(batch!.map(v => v.code)).size).toBe(100);
    for (const v of batch!) {
      expect(v.code).toMatch(/^[2-9A-HJKMNP-Z]{4}(-[2-9A-HJKMNP-Z]{4}){2}$/);
      expect(v.link).toBe("https://zahrajnoty.cz/#poukaz=" + v.code);
      expect(v.expires_at).toBeGreaterThanOrEqual(before + 180 * 86400);
      expect(v.expires_at - v.created_at).toBe(180 * 86400);
      expect(v.note).toBe("Sbor");
    }
  });

  it.each([null, {}, { songs: 0 }, { songs: 1.5 }, { songs: 1, count: 101 }, { songs: 1, expiresInDays: -1 }])("rejects invalid batches %j", async body => {
    expect(await createVouchers(database().db, body)).toBeNull();
  });

  it("adds multiple vouchers to the same permanent balance", async () => {
    const { db, sql } = database();
    sql.exec("INSERT INTO users(id,email,google_sub,created_at) VALUES ('u','a',NULL,1)");
    const batch = await createVouchers(db, { songs: 3, count: 2 });
    for (const v of batch!) expect(await claim(db, "u", v.code)).toBe(true);
    expect(await balance(db, "u")).toBe(6);
  });

  it("credits only one claimant, rejects expired vouchers and keeps redeemed songs", async () => {
    const { db, sql } = database();
    sql.exec("INSERT INTO users(id,email,google_sub,created_at) VALUES ('u','a',NULL,1), ('v','b',NULL,1)");
    const batch = await createVouchers(db, { songs: 5, count: 2, expiresInDays: 1 });
    const [a,b] = batch!;
    const results = await Promise.all(["u","v"].map(id => claim(db, id, a.code.toLowerCase())));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect(await claim(db, "u", a.code)).toBeFalsy();
    sql.exec("UPDATE vouchers SET expires_at = 1");
    expect(await claim(db, "u", b.code)).toBeFalsy();
    expect(await balance(db, "u") + await balance(db, "v")).toBe(5);
  });
});
