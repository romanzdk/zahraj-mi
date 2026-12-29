import { balance, claim } from "./vouchers.ts";
import { createHash, createHmac } from "node:crypto";
import { afterEach, expect, it, vi } from "vitest";
import { now } from "./auth.ts";
import { billing } from "./billing.ts";
import { readBuyer } from "./contract.ts";
import { plain } from "./email-templates.ts";
import { catchUp, packBalance, reserve } from "./orders.ts";
import { TERMS_VERSION } from "./pricing.ts";
import { verified } from "./stripe.ts";
import { terms } from "./terms.ts";
import { database } from "./test-db.ts";

afterEach(() => vi.unstubAllGlobals());
const secret = "whsec_test";
const sign = (raw: string, time = now()) => `t=${time},v1=${createHmac("sha256", secret).update(`${time}.${raw}`).digest("hex")}`;
const base = "https://api.zahrajnoty.cz/api/billing/";
const school = { kind: "organization", name: "MŠ <Sluníčko>", address: "Dlouhá 1, Praha", ico: "25596641" };

interface MailBody { attachments?: { filename: string; content: string }[]; to: string; subject: string; html: string; text: string }

function fixture() {
  const { db, sql } = database();
  sql.exec("INSERT INTO users(id,email,created_at) VALUES('u','a@example.org',1)");
  sql.prepare("INSERT INTO sessions VALUES(?,'u',?)").run(createHash("sha256").update("test:key").digest("base64url"), now() + 60);
  const env = {
    DB: db,
    APP_ORIGIN: "https://zahrajnoty.cz",
    ACCOUNT_LIMIT: "3",
    MAIL_DAILY_LIMIT: "40",
    PAYMENTS_ENABLED: "true",
    RESEND_API_KEY: "key",
    STRIPE_SECRET_KEY: "test",
    STRIPE_WEBHOOK_SECRET: secret,
    STRIPE_PRICE_SUB_MONTHLY: "price_month",
    STRIPE_PRICE_SUB_SCHOOL_YEARLY: "price_school",
    STRIPE_PRICE_PACK_20: "price_pack",
    STRIPE_PRICE_GIFT_20: "price_gift",
    SESSION_SECRET: "key",
  };
  const mails: MailBody[] = [];
  const calls: { method: string; path: string; body: Record<string, string>; key: string | null }[] = [];
  const service = { mail: 200, refund: 200, expire: 200, sub: { customer: "cus", status: "active", cancel_at: null as number | null, cancel_at_period_end: false, price: "price_month" } };
  let sessions = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("resend.com")) {
      if (service.mail === 200) mails.push(JSON.parse(String(init.body)));
      return new Response("{}", { status: service.mail });
    }
    const path = url.replace("https://api.stripe.com/v1/", "");
    calls.push({ method: init.method!, path, body: Object.fromEntries(new URLSearchParams(String(init.body ?? ""))), key: new Headers(init.headers).get("Idempotency-Key") });
    if (path === "customers") return Response.json({ id: "cus" });
    if (path.endsWith("/expire")) return Response.json({}, { status: service.expire });
    if (path === "checkout/sessions") return Response.json({ id: `cs${++sessions}`, url: `https://checkout.stripe.com/${sessions}` });
    if (path === "refunds") return Response.json({}, { status: service.refund });
    if (path.startsWith("invoice_payments")) return Response.json({ data: [{ payment: { payment_intent: "pi_sub" } }] });
    if (path.startsWith("subscriptions/")) {
      const { price, ...sub } = service.sub;
      return Response.json({ ...sub, items: { data: [{ price: { id: price }, current_period_end: now() + 1000 }] } });
    }
    return Response.json({ url: "https://stripe.com/portal" });
  }));
  const event = (type: string, object: object) => {
    const body = JSON.stringify({ id: "evt", type, data: { object: { customer: "cus", ...object } } });
    return billing(new Request(base + "webhook", { method: "POST", body, headers: { "Stripe-Signature": sign(body) } }), env);
  };
  const post = (path: string, body: object, cookie = "__Host-session=test") =>
    billing(new Request(base + path, { method: "POST", headers: { Cookie: cookie }, body: JSON.stringify(body) }), env);
  const mine = async () => (await billing(new Request(base + "me", { headers: { Cookie: "__Host-session=test" } }), env)).json<Record<string, unknown>>();
  const order = (id: string) => sql.prepare("SELECT * FROM orders WHERE id=?").get(id)!;
  const last = () => String(sql.prepare("SELECT id FROM orders ORDER BY rowid DESC").get()?.id);
  /** Orders, and pays unless told not to. */
  const buy = async (plan = "pack_20", over: object = {}, pay = true) => {
    const res = await post("checkout", { plan, immediate: true, buyer: { kind: "person" }, ...over });
    expect(res.status).toBe(200);
    const id = last();
    if (pay) await event("checkout.session.completed", session(id, plan));
    return id;
  };
  const session = (id: string, plan = "pack_20") => ({
    id: "cs", metadata: { order: id }, payment_status: "paid", currency: "czk",
    ...(plan === "pack_20" || plan === "gift_20" ? { amount_total: 8900, payment_intent: "pi", invoice: "in" } : { amount_total: plan === "sub_monthly" ? 14900 : 149000, payment_intent: null, invoice: "in", subscription: "sub" }),
  });
  const withdraw = (id: string, over: object = {}, cookie = "") => post("withdraw", { name: "Jana Nováková", email: "a@example.org", order: id, ...over }, cookie);
  return { db, sql, env, event, post, mine, order, buy, session, withdraw, mails, calls, service };
}

it("verifies the exact raw payload, rotated signatures and timestamp tolerance", async () => {
  const header = sign("hello");
  expect(await verified("hello", "v1=bad," + header, secret)).toBe(true);
  expect(await verified("hello ", header, secret)).toBe(false);
  expect(await verified("hello", header, "wrong")).toBe(false);
  for (const t of [-301, 301]) expect(await verified("hello", sign("hello", now() + t), secret)).toBe(false);
});

it("requires configured payments and mail, a real signature and login", async () => {
  const { env, post } = fixture();
  const ask = () => new Request(base + "checkout", { method: "POST" });
  expect((await billing(ask(), { ...env, PAYMENTS_ENABLED: "false" })).status).toBe(503);
  expect((await billing(ask(), env)).status).toBe(401);
  expect((await billing(new Request(base + "webhook", { method: "POST" }), env)).status).toBe(400);
  Object.assign(env, { RESEND_API_KEY: undefined });
  expect((await post("checkout", { plan: "pack_20", immediate: true, buyer: { kind: "person" } })).status).toBe(503);
});

it("checks who buys: a school needs its name, address and a valid number", async () => {
  expect(readBuyer(school)).toEqual(school);
  expect(readBuyer({ ...school, ico: "255 96 641" })).toEqual(school);
  for (const over of [{ ico: "25596642" }, { ico: "" }, { name: " " }, { address: "x".repeat(141) }]) expect(readBuyer({ ...school, ...over })).toBeNull();
  const { post } = fixture();
  const order = async (body: object) => (await post("checkout", { immediate: true, plan: "pack_20", ...body })).status;
  expect(await order({})).toBe(400);
  expect(await order({ plan: "free", buyer: { kind: "person" } })).toBe(400);
  expect(await order({ immediate: false, buyer: { kind: "person" } })).toBe(400);
  expect(await order({ plan: "sub_school_yearly", buyer: { kind: "person" } })).toBe(400);
});

it("mails the whole contract before anything opens, once despite repeated and concurrent events", async () => {
  const { db, buy, event, session, order, mails } = fixture();
  const id = await buy("pack_20", {}, false);
  expect(id).toMatch(/^ZN-[A-Z2-9]{10}$/);
  await event("checkout.session.completed", { ...session(id), payment_status: "unpaid" });
  expect(await packBalance(db, "u")).toBe(0);
  await expect(event("checkout.session.completed", { ...session(id), amount_total: 100 })).rejects.toThrow("wrong amount");
  await event("checkout.session.completed", session(id));
  await Promise.all([event("checkout.session.completed", session(id)), event("checkout.session.async_payment_succeeded", session(id))]);
  expect(await packBalance(db, "u")).toBe(20);
  expect(mails).toHaveLength(1);
  expect(mails[0]).toMatchObject({ to: "a@example.org" });
  expect(mails[0].html).toContain(terms());
  for (const part of [id, "IČO 09680357", TERMS_VERSION, "Vzorový formulář pro odstoupení", "výslovně požádal"]) expect(mails[0].text).toContain(part);
  expect(mails[0].text).not.toMatch(/<\/?[a-z]/);
  expect(order(id).contract).toContain(id);
});

it("keeps the purchase closed while the contract cannot be mailed, and opens it in the hourly run", async () => {
  const { db, env, buy, event, session, mine, service, mails } = fixture();
  const id = await buy("sub_monthly", {}, false);
  service.mail = 500;
  await expect(event("checkout.session.completed", session(id, "sub_monthly"))).rejects.toThrow("Resend");
  expect(await mine()).toMatchObject({ plan: null, subscribed: true, orders: [{ id, state: "waiting" }] });
  await catchUp(env, db);
  expect(await mine()).toMatchObject({ plan: null });
  service.mail = 200;
  await catchUp(env, db);
  await catchUp(env, db);
  expect(await mine()).toMatchObject({ plan: "sub_monthly", orders: [{ id, state: "active", withdraw: true }] });
  expect(mails).toHaveLength(1);
});

it("records each use on the oldest order, only for a successful read", async () => {
  const { sql, db, buy, order } = fixture();
  const [first, second] = [await buy(), await buy()];
  sql.prepare("UPDATE orders SET used=19, paid_at=5 WHERE id=?").run(first);
  const failed = await reserve(db, "u");
  expect(await packBalance(db, "u")).toBe(20);
  await failed!(false);
  expect(order(first).used).toBe(19);
  const [a, b] = [await reserve(db, "u"), await reserve(db, "u")];
  await a!(true);
  await a!(true);
  await b!(true);
  expect([order(first).used, order(second).used]).toEqual([20, 1]);
  await reserve(db, "u");
  sql.exec("UPDATE reservations SET expires_at=1");
  expect(await packBalance(db, "u")).toBe(19);
  sql.exec("UPDATE orders SET used=20");
  expect(await reserve(db, "u")).toBeNull();
});

it("follows failed payments, tells when the renewal stops, and keeps packs after the end", async () => {
  const { event, sql, buy, mine, service, mails } = fixture();
  await buy();
  await buy("sub_monthly", { lang: "en" });
  const invoice = { id: "in", parent: { subscription_details: { subscription: "sub" } } };
  service.sub.status = "past_due";
  await event("invoice.payment_failed", invoice);
  expect(await mine()).toMatchObject({ plan: null, unpaid: true });
  service.sub.status = "active";
  await event("invoice.paid", invoice);
  expect(await mine()).toMatchObject({ plan: "sub_monthly", ends: null });
  mails.length = 0;
  service.sub.cancel_at_period_end = true;
  await event("customer.subscription.updated", { id: "sub" });
  await event("customer.subscription.updated", { id: "sub" });
  expect(mails.map((m) => m.subject)).toEqual(["Your Zahraj noty subscription will not renew"]);
  expect(await mine()).toMatchObject({ renews: null, ends: expect.any(Number) });
  await event("customer.subscription.deleted", { id: "sub" });
  await event("customer.subscription.deleted", { id: "sub" });
  expect(mails).toHaveLength(2);
  expect(sql.prepare("SELECT * FROM users").get()).toMatchObject({ plan: "free", subscription_id: null });
  expect(await mine()).toMatchObject({ plan: null, credits: 20, orders: expect.arrayContaining([expect.objectContaining({ state: "ended" })]) });
});

it("lets nobody pay two subscriptions at once", async () => {
  const { post, buy, calls, service, sql } = fixture();
  const ask = () => post("checkout", { plan: "sub_monthly", immediate: true, buyer: { kind: "person" } });
  await buy("sub_monthly", {}, false);
  expect((await ask()).status).toBe(200);
  expect(calls.filter((c) => c.path.endsWith("/expire")).map((c) => c.path)).toEqual(["checkout/sessions/cs1/expire"]);
  expect(sql.prepare("SELECT count(*) AS n FROM orders").get()?.n).toBe(1);
  service.expire = 400;
  expect(await (await ask()).json()).toEqual({ error: "payment_pending" });
  sql.exec("UPDATE users SET subscription_id='sub'");
  expect(await (await ask()).json()).toEqual({ error: "already_subscribed" });
});

it("orders by server-owned prices, with the school on the invoice, and opens the customer's own portal", async () => {
  const { buy, post, calls, order } = fixture();
  await buy("pack_20", { buyer: school }, false);
  const id = await buy("sub_school_yearly", { buyer: school }, false);
  await post("portal", {});
  const [, pack, customer, sub, portal] = calls.map((c) => c.body);
  expect(pack).toMatchObject({
    mode: "payment", "line_items[0][price]": "price_pack", client_reference_id: "u",
    "invoice_creation[invoice_data][custom_fields][2][value]": school.ico,
  });
  expect(customer).toMatchObject({ "invoice_settings[custom_fields][0][value]": school.name });
  expect(sub).toMatchObject({ mode: "subscription", "line_items[0][price]": "price_school", "metadata[order]": id });
  expect(sub["custom_text[submit][message]"]).toMatch(/1\s490\sKč.*každý rok, dokud obnovu nezrušíš/);
  expect(portal.customer).toBe("cus");
  expect(order(id).contract).toContain("MŠ &lt;Sluníčko&gt;, Dlouhá 1, Praha, IČO 25596641");
});

it("ends and returns a purchase the buyer steps back from without signing in", async () => {
  const { db, buy, withdraw, calls, mails, order, event, mine } = fixture();
  const id = await buy();
  mails.length = 0;
  const res = await withdraw(`objednávka ${id.toLowerCase()}`);
  const answer = await res.json<{ statement: string }>();
  expect(answer).toMatchObject({ automatic: true, mailed: true });
  for (const part of ["Jana Nováková", id.toLowerCase(), "a@example.org", "čas v Praze"]) expect(answer.statement).toContain(part);
  expect(plain(mails[0].html)).toContain("odstupuji od smlouvy");
  expect(mails.map((m) => m.to)).toEqual(["a@example.org", "romanzdk@gmail.com"]);
  expect(calls.filter((c) => c.path === "refunds")).toMatchObject([{ body: { payment_intent: "pi" }, key: "refund-" + id }]);
  expect(await packBalance(db, "u")).toBe(0);
  const refunded = order(id).refunded_at;
  await event("charge.refunded", { payment_intent: "pi", refunded: true });
  expect(order(id).refunded_at).toBe(refunded);
  await withdraw(id);
  expect(calls.filter((c) => c.path === "refunds")).toHaveLength(1);
  expect(await mine()).toMatchObject({ orders: [{ state: "withdrawn", withdraw: false }] });
});

it("stops a subscription at once, and finishes a failed refund and mail later", async () => {
  const { db, env, buy, withdraw, calls, order, mine, service, sql, mails } = fixture();
  const id = await buy("sub_monthly");
  mails.length = 0;
  service.mail = service.refund = 500;
  expect(await (await withdraw(id, { email: "other@example.org" }, "__Host-session=test")).json()).toMatchObject({ automatic: true, mailed: false });
  expect(await mine()).toMatchObject({ plan: null });
  expect(calls).toContainEqual(expect.objectContaining({ method: "DELETE", path: "subscriptions/sub" }));
  expect(order(id).refunded_at).toBeNull();
  service.mail = service.refund = 200;
  await catchUp(env, db);
  expect(order(id)).toMatchObject({ refunded_at: expect.any(Number), payment_intent: "pi_sub" });
  expect(sql.prepare("SELECT mailed_at FROM withdrawals").get()?.mailed_at).toBeTruthy();
  expect(mails.map((m) => m.to)).toEqual(["other@example.org"]);
});

it("accepts every notice, but leaves to the seller what it cannot be sure about", async () => {
  const { db, sql, buy, withdraw, calls, mails } = fixture();
  const id = await buy();
  const ofSchool = await buy("pack_20", { buyer: school });
  const late = await buy();
  sql.prepare("UPDATE orders SET paid_at=? WHERE id=?").run(now() - 21 * 86_400, late);
  mails.length = 0;
  const automatic = async (...args: Parameters<typeof withdraw>) => (await (await withdraw(...args)).json<{ automatic: boolean }>()).automatic;
  expect(await automatic(id, { email: "stranger@example.org", name: "<b>x</b>" })).toBe(false);
  expect(await automatic(ofSchool)).toBe(false);
  expect(await automatic(late)).toBe(false);
  expect(await automatic("balíček z úterý")).toBe(false);
  expect(calls.filter((c) => c.path === "refunds")).toHaveLength(0);
  expect(await packBalance(db, "u")).toBe(60);
  expect(mails).toHaveLength(8);
  expect(mails[0].html).not.toContain("<b>x</b>");
  expect((await withdraw("", {})).status).toBe(400);
  expect((await withdraw(id, { email: "x" })).status).toBe(400);
  for (let i = 0; i < 6; i++) await withdraw(id, { email: "stranger@example.org" });
  expect((await withdraw(id)).status).toBe(429);
});

it("closes a pack refunded in Stripe, but not a subscription, which goes on until cancelled", async () => {
  const { db, buy, event, mine, sql } = fixture();
  await buy();
  await buy("sub_monthly");
  sql.exec("UPDATE orders SET payment_intent='pi_sub' WHERE plan='sub_monthly'");
  await event("charge.refunded", { payment_intent: "pi", refunded: false });
  expect(await packBalance(db, "u")).toBe(20);
  await event("charge.refunded", { payment_intent: "pi", refunded: true });
  await event("charge.refunded", { payment_intent: "pi_sub", refunded: true });
  expect(await packBalance(db, "u")).toBe(0);
  expect(await mine()).toMatchObject({ plan: "sub_monthly" });
});

it("forgets unpaid orders after a month and keeps paid ones when the account goes", async () => {
  const { db, env, buy, sql, order } = fixture();
  const kept = await buy();
  await buy("pack_20", {}, false);
  sql.exec("UPDATE orders SET created_at=1");
  await catchUp(env, db);
  sql.exec("DELETE FROM users");
  expect(sql.prepare("SELECT count(*) AS n FROM orders").get()?.n).toBe(1);
  expect(order(kept)).toMatchObject({ user_id: null, email: "a@example.org" });
});

const gift = (sql: ReturnType<typeof database>["sql"]) =>
  sql.prepare("SELECT * FROM vouchers").get() as { code: string; expires_at: number; voided_at: number | null };

it("sells a single printable gift, without crediting its buyer on payment or replay", async () => {
  const { db, sql, buy, calls, mails, mine, event, session, post } = fixture();
  expect((await post("checkout", { plan: "gift_20" }, "")).status).toBe(401);
  const id = await buy("gift_20", {}, false);
  expect(gift(sql)).toBeUndefined();
  expect(calls.at(-1)?.body).toMatchObject({ mode: "payment", "line_items[0][price]": "price_gift" });
  await event("checkout.session.completed", session(id, "gift_20"));
  await event("checkout.session.async_payment_succeeded", session(id, "gift_20"));
  expect(mails).toHaveLength(1);
  const { code } = gift(sql);
  expect(code).toMatch(/^[A-Z2-9]{4}(-[A-Z2-9]{4}){2}$/);
  expect(mails[0].html).toContain(terms());
  expect(mails[0].text).toContain("https://zahrajnoty.cz/#poukaz=" + code);
  const pdf = atob(mails[0].attachments![0].content);
  expect(pdf.startsWith("%PDF-")).toBe(true);
  expect(pdf).toContain(code);
  expect(pdf.slice(Number(pdf.split("startxref\n")[1].split("\n")[0]))).toMatch(/^xref/);
  expect((await mine()).credits).toBe(0);
  expect(await balance(db, "u")).toBe(0);
  sql.exec("INSERT INTO users(id,email,created_at) VALUES('recipient','b@example.org',1)");
  expect(await claim(db, "recipient", code)).toBe(true);
  expect(await claim(db, "u", code)).toBe(false);
  sql.exec("UPDATE vouchers SET expires_at=1");
  expect(await balance(db, "recipient")).toBe(20);
});

it("retries the same card and contract after mail failure, clamping six months to February", async () => {
  const { db, sql, buy, service, mails, env, event, session } = fixture();
  using _clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2028-08-31T12:00Z"));
  sql.exec("UPDATE sessions SET expires_at=2000000000");
  const id = await buy("gift_20", {}, false);
  service.mail = 503;
  await expect(event("checkout.session.completed", session(id, "gift_20"))).rejects.toThrow();
  const first = gift(sql);
  expect(first.expires_at).toBe(Date.parse("2029-02-28T12:00Z") / 1000);
  service.mail = 200;
  await catchUp(env, db);
  expect(atob(mails[0].attachments![0].content)).toContain(first.code);
  expect(sql.prepare("SELECT count(*) n FROM vouchers").get()?.n).toBe(1);
});

it.each(["stripe", "withdraw"])("voids an unused gift on %s and blocks late redemption", async (source) => {
  const { db, sql, buy, event, withdraw, order } = fixture();
  const id = await buy("gift_20");
  if (source === "stripe") await event("charge.refunded", { refunded: true, payment_intent: "pi" });
  else await withdraw(id);
  expect(order(id).refunded_at).toBeTruthy();
  expect(gift(sql).voided_at).toBeTruthy();
  expect(await claim(db, "u", gift(sql).code)).toBe(false);
});

it.each(["stripe", "withdraw"])("alerts the administrator on %s of a redeemed gift", async (source) => {
  const { db, sql, buy, event, withdraw, calls, mails, env } = fixture();
  Object.assign(env, { ADMIN_EMAIL: "admin@example.org" });
  const id = await buy("gift_20");
  await claim(db, "u", gift(sql).code);
  if (source === "stripe") await event("charge.refunded", { refunded: true, payment_intent: "pi" });
  else expect(await (await withdraw(id)).json()).toMatchObject({ automatic: false });
  expect(mails.at(-1)).toMatchObject({ to: "admin@example.org", text: expect.stringContaining(id) });
  expect(mails.at(-1)?.text).toContain("uplatněn");
  expect(calls.some(c => c.path === "refunds")).toBe(false);
  expect(await balance(db, "u")).toBe(20);
});

it("does not issue a gift when Stripe reports its refund before checkout completion", async () => {
  const { sql, buy, event, session, mails } = fixture();
  const id = await buy("gift_20", {}, false);
  await event("charge.refunded", { refunded: true, payment_intent: "pi", metadata: { order: id } });
  await event("checkout.session.completed", session(id, "gift_20"));
  expect(gift(sql)).toBeUndefined();
  expect(mails).toHaveLength(0);
});

it("keeps a withdrawn code void while a failed Stripe refund is retried", async () => {
  const { sql, db, env, buy, service, withdraw, order } = fixture();
  const id = await buy("gift_20");
  service.refund = 500;
  await withdraw(id);
  expect(order(id).refunded_at).toBeNull();
  expect(await claim(db, "u", gift(sql).code)).toBe(false);
  service.refund = 200;
  await catchUp(env, db);
  expect(order(id).refunded_at).toBeTruthy();
});

it("retries a redeemed gift alert after a mail outage and ignores subsequent duplicates", async () => {
  const { sql, db, env, buy, service, event, mails } = fixture();
  const id = await buy("gift_20");
  await claim(db, "u", gift(sql).code);
  const notify = () => event("charge.refunded", { refunded: true, payment_intent: "pi" });
  service.mail = 503;
  await notify();
  service.mail = 200;
  await catchUp(env, db);
  await notify();
  await catchUp(env, db);
  expect(mails).toHaveLength(2);
  expect(mails[1].text).toContain(id);
});
