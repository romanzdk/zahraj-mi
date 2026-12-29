import { createHmac } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { billing, packBalance, reserve, verified } from "./billing.ts";
import { now } from "./auth.ts";
import { TERMS_VERSION } from "./pricing.ts";
import { database } from "./test-db.ts";

afterEach(() => vi.unstubAllGlobals());
const secret = "whsec_test";
const sign = (raw: string, time = now()) =>
  "t=" +
  time +
  ",v1=" +
  createHmac("sha256", secret)
    .update(time + "." + raw)
    .digest("hex");
const base = "https://api.zahrajnoty.cz/api/billing/";
function fixture() {
  const { db, sql } = database(["0001_accounts.sql", "0002_billing.sql"]);
  sql.exec(
    "INSERT INTO users(id,email,stripe_customer_id,created_at) VALUES('u','a@example.org','cus',1)",
  );
  const env = {
    DB: db,
    APP_ORIGIN: "https://zahrajnoty.cz",
    ACCOUNT_LIMIT: "3",
    MAIL_DAILY_LIMIT: "40",
    PAYMENTS_ENABLED: "true",
    STRIPE_SECRET_KEY: "test",
    STRIPE_WEBHOOK_SECRET: secret,
    STRIPE_PRICE_SUB_MONTHLY: "price_month",
    STRIPE_PRICE_PACK_20: "price_pack",
    SESSION_SECRET: "key",
  };
  const event = (id: string, type: string, object: object) => {
    const body = JSON.stringify({ id, type, data: { object: { customer: "cus", ...object } } });
    return billing(
      new Request(base + "webhook", { method: "POST", body, headers: { "Stripe-Signature": sign(body) } }),
      env,
    );
  };
  return { db, sql, env, event };
}

it("verifies the exact raw payload, rotated signatures and timestamp tolerance", async () => {
  const header = sign("hello");
  expect(await verified("hello", "v1=bad," + header, secret)).toBe(true);
  expect(await verified("hello ", header, secret)).toBe(false);
  expect(await verified("hello", header, "wrong")).toBe(false);
  for (const t of [-301, 301]) expect(await verified("hello", sign("hello", now() + t), secret)).toBe(false);
});

it("requires configured payments, a real signature and login", async () => {
  const { env } = fixture();
  const post = () => new Request(base + "checkout", { method: "POST" });
  expect((await billing(post(), { ...env, PAYMENTS_ENABLED: "false" })).status).toBe(503);
  expect((await billing(post(), env)).status).toBe(401);
  expect((await billing(new Request(base + "webhook", { method: "POST" }), env)).status).toBe(400);
});

it("credits a paid checkout once despite repeated and concurrent events", async () => {
  const { db, event } = fixture();
  const pack = {
    id: "cs",
    client_reference_id: "u",
    metadata: { plan: "pack_20" },
    payment_status: "paid",
    currency: "czk",
    amount_total: 8900,
    mode: "payment",
  };
  const complete = "checkout.session.completed";
  await event("early", complete, { ...pack, payment_status: "unpaid" });
  await event("wrong", complete, { ...pack, client_reference_id: "other" });
  expect(await packBalance(db, "u")).toBe(0);
  await Promise.all([event("ok", complete, pack), event("ok", complete, pack)]);
  await event("ok", complete, pack);
  await event("other", "checkout.session.async_payment_succeeded", pack);
  expect(await packBalance(db, "u")).toBe(20);
});

it("charges only a successful read and releases failed or abandoned holds", async () => {
  const { sql, db } = fixture();
  sql.exec("UPDATE users SET credits=1");
  const failed = await reserve(db, "u");
  expect(await reserve(db, "u")).toBeNull();
  expect(sql.prepare("SELECT credits FROM users").get()?.credits).toBe(1);
  await failed!(false);
  expect(await packBalance(db, "u")).toBe(1);
  await reserve(db, "u");
  sql.exec("UPDATE reservations SET expires_at=1");
  const success = await reserve(db, "u");
  await success!(true);
  await success!(true);
  expect(await packBalance(db, "u")).toBe(0);
});

it("refreshes subscription periods, failed payments and cancellation without losing credits", async () => {
  const { event, sql } = fixture();
  const stripe = (status: string) =>
    Response.json({
      customer: "cus",
      status,
      items: { data: [{ price: { id: "price_month" }, current_period_end: now() + 1000 }] },
    });
  vi.stubGlobal("fetch", vi.fn().mockResolvedValueOnce(stripe("active")).mockResolvedValueOnce(stripe("past_due")));
  const user = () => sql.prepare("SELECT * FROM users").get();
  sql.exec("UPDATE users SET credits=4");
  await event("updated", "customer.subscription.updated", { id: "sub" });
  expect(user()?.plan).toBe("sub_monthly");
  await event("failed", "invoice.payment_failed", {
    id: "invoice",
    parent: { subscription_details: { subscription: "sub" } },
  });
  expect(user()?.subscription_status).toBe("past_due");
  await event("deleted", "customer.subscription.deleted", { id: "sub" });
  expect(user()).toMatchObject({ plan: "free", subscription_id: null, credits: 4 });
});

it("tells the page what is paid, and thanks the buyer in the language of the order", async () => {
  const { env, sql, event } = fixture();
  const mails: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (_: string, options: RequestInit) => (mails.push(String(options.body)), new Response("{}"))));
  Object.assign(env, { RESEND_API_KEY: "key" });
  await event("ok", "checkout.session.completed", {
    id: "cs", client_reference_id: "u", metadata: { plan: "pack_20", lang: "en" },
    payment_status: "paid", currency: "czk", amount_total: 8900, mode: "payment",
  });
  expect(mails).toHaveLength(1);
  expect(mails[0]).toContain("Pack of 20 songs · 89\u00a0CZK one-off");
  const { createHash } = await import("node:crypto");
  sql.prepare("INSERT INTO sessions VALUES(?,'u',?)").run(createHash("sha256").update("test:key").digest("base64url"), now() + 60);
  const mine = (cookie: string) => billing(new Request(base + "me", { headers: { Cookie: cookie } }), env);
  expect((await mine("")).status).toBe(401);
  expect(await (await mine("__Host-session=test")).json()).toEqual({ plan: null, credits: 20, customer: true, subscribed: false, unpaid: false });
});

it("maps plans to server-owned Stripe prices and uses the signed-in customer for portal access", async () => {
  const { env, sql } = fixture();
  const { createHash } = await import("node:crypto");
  sql
    .prepare("INSERT INTO sessions VALUES(?,'u',?)")
    .run(createHash("sha256").update("test:key").digest("base64url"), now() + 60);
  const mock = vi.fn(async (_: string, options: RequestInit) =>
    Response.json({ url: "https://stripe.com/" + String(options.method) }),
  );
  vi.stubGlobal("fetch", mock);
  const post = (path: string, plan?: string) =>
    billing(
      new Request(base + path, {
        method: "POST",
        headers: { Cookie: "__Host-session=test" },
        body: JSON.stringify({ plan, immediate: true }),
      }),
      env,
    );
  expect((await post("checkout", "free")).status).toBe(400);
  await post("checkout", "pack_20");
  await post("checkout", "sub_monthly");
  await post("portal");
  const bodies = mock.mock.calls.map((c) => Object.fromEntries(new URLSearchParams(String(c[1].body))));
  expect(bodies[0]).toMatchObject({
    mode: "payment",
    "line_items[0][price]": "price_pack",
    client_reference_id: "u",
    "metadata[plan]": "pack_20",
    "metadata[terms]": TERMS_VERSION,
  });
  expect(bodies[1]).toMatchObject({ mode: "subscription", "line_items[0][price]": "price_month" });
  expect(bodies[1]["custom_text[submit][message]"]).toMatch(/149\sKč.*každý měsíc, dokud obnovu nezrušíš/);
  expect(bodies[2].customer).toBe("cus");
});
