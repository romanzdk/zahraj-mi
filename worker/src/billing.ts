import { currentUser, error, now, type AccountEnv } from "./auth.ts";
import { paymentConfirmed, send, subscriptionCancelled, type Lang } from "./email-templates.ts";
import { commitment, cost, label, TERMS_VERSION, tiers, type PaidPlan, type Plan, type SubscriptionPlan } from "./pricing.ts";

export interface Wallet {
  stripe_customer_id: string | null;
  plan: Plan;
  subscription_id: string | null;
  subscription_status: string | null;
  subscription_period_end: number | null;
  credits: number;
}

/** The columns come with migration 0002, so nothing may ask for them while payments are off. */
export const paymentsOn = (env: AccountEnv) => env.PAYMENTS_ENABLED === "true" && !!env.DB;

export const wallet = (db: D1Database, user: string) =>
  db
    .prepare("SELECT stripe_customer_id,plan,subscription_id,subscription_status,subscription_period_end,credits FROM users WHERE id=?")
    .bind(user)
    .first<Wallet>();

export function activePlan(w: Wallet): SubscriptionPlan | null {
  if (w.plan !== "sub_monthly" && w.plan !== "sub_school_yearly") return null;
  const paid = ["active", "trialing"].includes(w.subscription_status ?? "") && (w.subscription_period_end ?? 0) > now();
  return paid ? w.plan : null;
}

export async function verified(raw: string, header: string, secret: string) {
  const values = header.split(",").map((v) => v.trim().split("="));
  const timestamp = values.find(([k]) => k === "t")?.[1];
  if (!timestamp || !/^\d+$/.test(timestamp) || Math.abs(now() - Number(timestamp)) > 300) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "verify",
  ]);
  for (const [k, v] of values) {
    if (k !== "v1" || !/^[a-f0-9]{64}$/i.test(v)) continue;
    const signature = Uint8Array.from(v.match(/../g)!, (pair) => parseInt(pair, 16));
    if (await crypto.subtle.verify("HMAC", key, signature, encoder.encode(timestamp + "." + raw))) return true;
  }
  return false;
}

async function stripe<T>(env: AccountEnv, path: string, data?: Record<string, string>, idempotency?: string) {
  const headers = new Headers({
    Authorization: "Bearer " + env.STRIPE_SECRET_KEY,
    "Stripe-Version": "2025-03-31.basil",
  });
  if (idempotency) headers.set("Idempotency-Key", idempotency);
  const response = await fetch("https://api.stripe.com/v1/" + path, {
    headers,
    method: data ? "POST" : "GET",
    body: data ? new URLSearchParams(data) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) throw new Error(`Stripe answered ${response.status}`);
  return response.json<T>();
}
const prices = (env: AccountEnv) => ({
  pack_20: env.STRIPE_PRICE_PACK_20,
  sub_monthly: env.STRIPE_PRICE_SUB_MONTHLY,
  sub_school_yearly: env.STRIPE_PRICE_SUB_SCHOOL_YEARLY,
});
interface StripeObject {
  id: string;
  customer: string;
  subscription?: string;
  parent?: { subscription_details?: { subscription: string } };
  client_reference_id?: string;
  metadata?: { plan?: PaidPlan; lang?: Lang };
  mode?: string;
  payment_status?: string;
  amount_total?: number;
  currency?: string;
}
interface Subscription {
  customer: string;
  status: string;
  items: { data: { price: { id: string }; current_period_end: number }[] };
}
async function webhook(req: Request, env: AccountEnv, db: D1Database) {
  if (!env.STRIPE_WEBHOOK_SECRET) return error("payments_not_configured", 503);
  const raw = await req.text();
  if (!(await verified(raw, req.headers.get("Stripe-Signature") ?? "", env.STRIPE_WEBHOOK_SECRET)))
    return error("invalid_signature", 400);
  const {
    id,
    type,
    data: { object: o },
  } = JSON.parse(raw) as { id: string; type: string; data: { object: StripeObject } };
  const ok = () => Response.json({ received: true });
  if (await db.prepare("SELECT id FROM stripe_events WHERE id=?").bind(id).first()) return ok();
  const checkout = type === "checkout.session.completed" || type === "checkout.session.async_payment_succeeded";
  const deleted = type === "customer.subscription.deleted";
  const invoice = type === "invoice.payment_failed" || type === "invoice.paid";
  if (!checkout && !invoice && !deleted && type !== "customer.subscription.updated") return ok();
  const user = await db
    .prepare("SELECT id,email,subscription_id FROM users WHERE stripe_customer_id=?")
    .bind(o.customer ?? null)
    .first<{ id: string; email: string; subscription_id: string | null }>();
  if (!user || (checkout && user.id !== o.client_reference_id)) return ok();
  const lang: Lang = o.metadata?.lang === "en" ? "en" : "cs";
  const bought = (plan: PaidPlan) => paymentConfirmed(lang, `${label(plan, lang)} · ${cost(plan, lang)}`);
  let update: D1PreparedStatement;
  let mail;
  if (checkout && o.mode === "payment") {
    if (
      o.payment_status !== "paid" ||
      o.metadata?.plan !== "pack_20" ||
      o.currency !== "czk" ||
      o.amount_total !== tiers.pack_20.price * 100
    )
      return ok();
    update = db
      .prepare("UPDATE users SET credits=credits+? WHERE id=? AND changes()=1")
      .bind(tiers.pack_20.songs, user.id);
    mail = bought("pack_20");
  } else {
    const sub = invoice
      ? (o.parent?.subscription_details?.subscription ?? o.subscription)
      : checkout
        ? o.subscription
        : o.id;
    if (!sub || (user.subscription_id && user.subscription_id !== sub)) return ok();
    if (deleted) {
      update = db
        .prepare(
          `UPDATE users SET plan='free',subscription_status='canceled',subscription_period_end=NULL,subscription_id=NULL
        WHERE id=? AND subscription_id=? AND changes()=1`,
        )
        .bind(user.id, sub);
      mail = subscriptionCancelled(lang);
    } else {
      // Stripe delivers events out of order. Read the current subscription including its latest renewal.
      const current = await stripe<Subscription>(env, "subscriptions/" + encodeURIComponent(sub));
      const item = current.items.data[0];
      const plan = (["sub_monthly", "sub_school_yearly"] as const).find(
        (p) => prices(env)[p] && prices(env)[p] === item?.price.id,
      );
      if (!plan || current.customer !== o.customer || current.status === "canceled") return ok();
      update = db
        .prepare(
          `UPDATE users SET plan=?,subscription_status=?,subscription_period_end=?,subscription_id=?
        WHERE id=? AND (subscription_id IS NULL OR subscription_id=?) AND changes()=1`,
        )
        .bind(plan, current.status, item.current_period_end, sub, user.id, sub);
      if (checkout && o.payment_status === "paid") mail = bought(plan);
    }
  }
  // The marker and conditional mutation share a D1 transaction, including concurrent retries.
  const [, result] = await db.batch([
    db.prepare("INSERT OR IGNORE INTO stripe_events VALUES(?,?,?,?)").bind(id, type, now(), checkout ? o.id : null),
    update,
  ]);
  if (result.meta.changes && mail && env.RESEND_API_KEY) {
    await send(env.RESEND_API_KEY, user.email, mail).catch((err: unknown) => console.log(JSON.stringify({ billingMail: String(err) })));
  }
  return ok();
}

export async function billing(req: Request, env: AccountEnv): Promise<Response> {
  const db = env.DB;
  const unavailable = () => error("payments_not_configured", 503);
  if (!db || !env.STRIPE_SECRET_KEY || !paymentsOn(env)) return unavailable();
  const path = new URL(req.url).pathname;
  const mine = req.method === "GET" && path === "/api/billing/me";
  if (req.method !== "POST" && !mine) return error("method", 405);
  if (path === "/api/billing/webhook") return webhook(req, env, db);
  const user = await currentUser(req, env);
  const account = user && (await wallet(db, user.id));
  if (!account) return error("unauthorized", 401);
  if (mine) {
    return Response.json({
      plan: activePlan(account),
      credits: await packBalance(db, user.id),
      customer: !!account.stripe_customer_id,
      subscribed: !!account.subscription_id,
      unpaid: account.subscription_status === "past_due" || account.subscription_status === "unpaid",
    });
  }
  const back = env.APP_ORIGIN + "/#ucet";
  let customer = account.stripe_customer_id;
  if (path === "/api/billing/portal") {
    if (!customer) return error("no_customer", 400);
    const { url } = await stripe<{ url: string }>(env, "billing_portal/sessions", { customer, return_url: back });
    return Response.json({ url });
  }
  if (path !== "/api/billing/checkout") return error("not_found", 404);
  const body = await req.json<{ plan: PaidPlan; immediate: boolean; lang?: unknown } | null>().catch(() => null);
  if (!body || body.immediate !== true || !Object.hasOwn(prices(env), body.plan)) return error("invalid_order", 400);
  const plan = body.plan;
  const lang = body.lang === "en" ? "en" : "cs";
  const price = prices(env)[plan];
  if (!price || !env.STRIPE_WEBHOOK_SECRET) return unavailable();
  const pack = plan === "pack_20";
  if (!pack && account.subscription_id) return error("already_subscribed", 409);
  if (!customer) {
    const created = await stripe<{ id: string }>(
      env,
      "customers",
      { email: user.email, "metadata[user_id]": user.id },
      "customer-" + user.id,
    );
    customer = created.id;
    await db.prepare("UPDATE users SET stripe_customer_id=? WHERE id=?").bind(customer, user.id).run();
  }
  const { url } = await stripe<{ url: string }>(
    env,
    "checkout/sessions",
    {
      customer,
      mode: pack ? "payment" : "subscription",
      client_reference_id: user.id,
      "metadata[plan]": plan,
      "metadata[immediate]": "true",
      "metadata[terms]": TERMS_VERSION,
      "metadata[lang]": lang,
      "line_items[0][price]": price,
      "line_items[0][quantity]": "1",
      success_url: env.APP_ORIGIN + "/#zaplaceno",
      cancel_url: back,
      locale: lang,
      billing_address_collection: "required",
      "custom_text[submit][message]": commitment(plan, lang),
      "customer_update[address]": "auto",
      "customer_update[name]": "auto",
      "tax_id_collection[enabled]": "true",
      ...(pack ? { "invoice_creation[enabled]": "true" } : { "subscription_data[metadata][plan]": plan, "subscription_data[metadata][lang]": lang }),
    },
    pack ? undefined : `subscription-${user.id}-${plan}-${lang}-${Math.floor(now() / 1800)}`,
  );
  return Response.json({ url });
}

export function packBalance(db: D1Database, user: string) {
  return db
    .prepare(
      `SELECT credits-(SELECT count(*) FROM reservations WHERE user_id=users.id AND expires_at>?) AS balance
    FROM users WHERE id=?`,
    )
    .bind(now(), user)
    .first<number>("balance")
    .then((n) => n ?? 0);
}

export async function reserve(db: D1Database, user: string) {
  const id = crypto.randomUUID();
  const [, result] = await db.batch([
    db.prepare("DELETE FROM reservations WHERE expires_at<=?").bind(now()),
    db
      .prepare(
        `INSERT INTO reservations SELECT ?,id,? FROM users WHERE id=? AND
      credits>(SELECT count(*) FROM reservations WHERE user_id=users.id)`,
      )
      .bind(id, now() + 900, user),
  ]);
  if (!result.meta.changes) return null;
  return async (success: boolean) => {
    const release = db.prepare("DELETE FROM reservations WHERE id=?").bind(id);
    if (!success) return release.run();
    return db.batch([release, db.prepare("UPDATE users SET credits=credits-1 WHERE id=? AND changes()=1").bind(user)]);
  };
}
