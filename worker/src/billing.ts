import { currentUser, error, language, now, type AccountEnv } from "./auth.ts";
import { contract, pragueDate, readBuyer, type Buyer } from "./contract.ts";
import { renewalStopped, send, subscriptionCancelled, type Lang } from "./email-templates.ts";
import { alertGiftRefund, canWithdraw, confirm, newOrderId, packBalance, USABLE, withdraw, type Order } from "./orders.ts";
import { commitment, TERMS_VERSION, tiers, type PaidPlan, type Plan, type SubscriptionPlan } from "./pricing.ts";
import { stripe, verified } from "./stripe.ts";
import { SELLER } from "./terms.ts";

export interface Wallet {
  stripe_customer_id: string | null;
  plan: Plan;
  subscription_id: string | null;
  subscription_status: string | null;
  subscription_period_end: number | null;
  subscription_ends: number;
  /** Whether the contract of the current subscription was mailed and still holds. */
  confirmed: number;
  /** Songs left in packs, the ones being read right now included. */
  songs: number;
}

/** The columns come with migration 0004, so nothing may ask for them while payments are off. */
export const paymentsOn = (env: AccountEnv) => env.PAYMENTS_ENABLED === "true" && !!env.DB;

export const wallet = (db: D1Database, user: string) =>
  db
    .prepare(
      `SELECT stripe_customer_id,plan,subscription_id,subscription_status,subscription_period_end,subscription_ends,
       EXISTS(SELECT 1 FROM orders WHERE subscription_id=users.subscription_id AND ${USABLE}) AS confirmed,
       (SELECT coalesce(sum(songs-used),0) FROM orders WHERE user_id=users.id AND ${USABLE}) AS songs
       FROM users WHERE id=?`,
    )
    .bind(user)
    .first<Wallet>();

export function activePlan(w: Wallet): SubscriptionPlan | null {
  if (w.plan !== "sub_monthly" && w.plan !== "sub_school_yearly") return null;
  const paid = ["active", "trialing"].includes(w.subscription_status ?? "") && (w.subscription_period_end ?? 0) > now();
  return paid && w.confirmed ? w.plan : null;
}

const prices = (env: AccountEnv) => ({
  gift_20: env.STRIPE_PRICE_GIFT_20,
  pack_20: env.STRIPE_PRICE_PACK_20,
  sub_monthly: env.STRIPE_PRICE_SUB_MONTHLY,
  sub_school_yearly: env.STRIPE_PRICE_SUB_SCHOOL_YEARLY,
});

interface StripeObject {
  id: string;
  customer: string;
  subscription?: string | null;
  invoice?: string | null;
  payment_intent?: string | null;
  parent?: { subscription_details?: { subscription: string } };
  metadata?: { order?: string };
  payment_status?: string;
  amount_total?: number;
  currency?: string;
  refunded?: boolean;
}
interface Subscription {
  customer: string;
  status: string;
  cancel_at: number | null;
  cancel_at_period_end: boolean;
  items: { data: { price: { id: string }; current_period_end: number }[] };
}
interface Subscriber {
  id: string;
  email: string;
  subscription_id: string | null;
  subscription_ends: number;
}

const orderBy = (db: D1Database, column: "id" | "subscription_id", value: string) =>
  db.prepare(`SELECT * FROM orders WHERE ${column}=?`).bind(value).first<Order>();

/** Stripe delivers events out of order, so the current subscription is read instead of the one in the event. */
async function refresh(env: AccountEnv, db: D1Database, customer: string, sub: string, lang: Lang) {
  const user = await db
    .prepare("SELECT id,email,subscription_id,subscription_ends FROM users WHERE stripe_customer_id=?")
    .bind(customer)
    .first<Subscriber>();
  if (!user || (user.subscription_id && user.subscription_id !== sub)) return;
  const current = await stripe<Subscription>(env, "subscriptions/" + encodeURIComponent(sub));
  const item = current.items.data[0];
  const plan = (["sub_monthly", "sub_school_yearly"] as const).find((p) => prices(env)[p] && prices(env)[p] === item?.price.id);
  if (!plan || current.customer !== customer || current.status === "canceled") return;
  await db
    .prepare(
      `UPDATE users SET plan=?,subscription_status=?,subscription_period_end=?,subscription_id=?
       WHERE id=? AND (subscription_id IS NULL OR subscription_id=?)`,
    )
    .bind(plan, current.status, item.current_period_end, sub, user.id, sub)
    .run();
  const ends = current.cancel_at ?? (current.cancel_at_period_end ? item.current_period_end : 0);
  if (ends === user.subscription_ends) return;
  // Saved only after the mail went out, so a failed one is sent when Stripe repeats the event.
  if (ends && env.RESEND_API_KEY) await send(env.RESEND_API_KEY, user.email, renewalStopped(lang, pragueDate(ends, lang)), `ends-${sub}-${ends}`);
  await db.prepare("UPDATE users SET subscription_ends=? WHERE id=? AND subscription_id=?").bind(ends, user.id, sub).run();
}

async function paid(env: AccountEnv, db: D1Database, o: StripeObject) {
  if (!o.metadata?.order || o.payment_status !== "paid") return;
  const order = await orderBy(db, "id", o.metadata.order);
  if (!order) throw new Error(`paid order ${o.metadata.order} is missing`);
  if (o.currency !== "czk" || o.amount_total !== tiers[order.plan].price * 100) throw new Error(`order ${order.id} was paid with a wrong amount`);
  await db
    .prepare("UPDATE orders SET paid_at=?,payment_intent=?,invoice_id=?,subscription_id=? WHERE id=? AND paid_at IS NULL")
    .bind(now(), o.payment_intent ?? null, o.invoice ?? null, o.subscription ?? null, order.id)
    .run();
  if (o.subscription) await refresh(env, db, o.customer, o.subscription, order.lang);
  if (!order.confirmed_at && !order.withdrawn_at && !order.refunded_at) await confirm(env, db, order);
}

async function ended(env: AccountEnv, db: D1Database, sub: string) {
  const user = await db.prepare("SELECT id,email FROM users WHERE subscription_id=?").bind(sub).first<Subscriber>();
  const result = await db
    .prepare(
      `UPDATE users SET plan='free',subscription_status='canceled',subscription_period_end=NULL,subscription_id=NULL,subscription_ends=0
       WHERE subscription_id=?`,
    )
    .bind(sub)
    .run();
  const order = await orderBy(db, "subscription_id", sub);
  // Who stepped back from the contract already has a mail that says it ended.
  if (!user || !result.meta.changes || order?.withdrawn_at || !env.RESEND_API_KEY) return;
  await send(env.RESEND_API_KEY, user.email, subscriptionCancelled(order?.lang ?? "cs"), `ended-${sub}`).catch((err: unknown) =>
    console.log(JSON.stringify({ billingMail: String(err) })),
  );
}

async function webhook(req: Request, env: AccountEnv, db: D1Database) {
  if (!env.STRIPE_WEBHOOK_SECRET) return error("payments_not_configured", 503);
  const raw = await req.text();
  if (!(await verified(raw, req.headers.get("Stripe-Signature") ?? "", env.STRIPE_WEBHOOK_SECRET))) return error("invalid_signature", 400);
  const {
    type,
    data: { object: o },
  } = JSON.parse(raw) as { type: string; data: { object: StripeObject } };
  switch (type) {
    case "checkout.session.completed":
    case "checkout.session.async_payment_succeeded":
      await paid(env, db, o);
      break;
    case "customer.subscription.deleted":
      await ended(env, db, o.id);
      break;
    case "customer.subscription.updated":
    case "invoice.paid":
    case "invoice.payment_failed": {
      const sub = type.startsWith("invoice.") ? (o.parent?.subscription_details?.subscription ?? o.subscription) : o.id;
      if (sub) await refresh(env, db, o.customer, sub, (await orderBy(db, "subscription_id", sub))?.lang ?? "cs");
      break;
    }
    case "charge.refunded":
      // A subscription given back by hand in Stripe goes on until it is cancelled there, and so does what was paid for it since.
      if (o.refunded && o.payment_intent) {
        // A charge can be refunded before Checkout sends its completion event.
        const refunded = await db.prepare(
          `UPDATE orders SET refunded_at=? WHERE refunded_at IS NULL AND (subscription_id IS NULL OR withdrawn_at IS NOT NULL)
           AND (payment_intent=? OR (plan='gift_20' AND payment_intent IS NULL AND id=?)) RETURNING id, plan`,
        ).bind(now(), o.payment_intent, o.metadata?.order ?? null).first<Pick<Order, "id" | "plan">>();
        if (refunded?.plan === "gift_20" && await db.prepare("SELECT redeemed_at FROM vouchers WHERE order_id=?").bind(refunded.id).first("redeemed_at")) {
          await alertGiftRefund(env, db, refunded.id).catch((err: unknown) =>
            console.log(JSON.stringify({ giftRefund: refunded.id, error: String(err) })));
        }
      }
  }
  return Response.json({ received: true });
}

/** What the buyer sees about an order. */
function summary(o: Order, account: Wallet) {
  const state = o.withdrawn_at || o.refunded_at
    ? "withdrawn"
    : !o.confirmed_at
      ? "waiting"
      : o.subscription_id && o.subscription_id !== account.subscription_id
        ? "ended"
        : "active";
  return { id: o.id, plan: o.plan, paid: o.paid_at, left: o.songs - o.used, state, withdraw: canWithdraw(o) };
}

/** Closes subscription checkouts still open elsewhere, or says no: two paid ones would charge the same person twice. */
async function closeOpenCheckouts(env: AccountEnv, db: D1Database, user: string): Promise<boolean> {
  const { results } = await db
    .prepare("SELECT id,checkout_id FROM orders WHERE user_id=? AND paid_at IS NULL AND plan IN ('sub_monthly','sub_school_yearly') AND created_at>?")
    .bind(user, now() - CHECKOUT_SECONDS)
    .all<{ id: string; checkout_id: string | null }>();
  for (const open of results) {
    if (!open.checkout_id) return false;
    // Stripe refuses to close one that is already paid.
    const closed = await stripe(env, `checkout/sessions/${encodeURIComponent(open.checkout_id)}/expire`, {}).then(() => true, () => false);
    if (!closed) return false;
    await db.prepare("DELETE FROM orders WHERE id=? AND paid_at IS NULL").bind(open.id).run();
  }
  return true;
}
/** Stripe keeps a checkout open for at least 30 minutes. */
const CHECKOUT_SECONDS = 32 * 60;

/** The school's name and number for the invoice. Stripe allows fields up to 40 and values up to 140 characters. */
const invoiceFields = (buyer: Buyer, prefix: string): Record<string, string> => ({
  [`${prefix}[footer]`]: `${SELLER.name}, IČO ${SELLER.ico}, ${SELLER.address}. Není plátce DPH.`,
  ...(buyer.kind === "person"
    ? {}
    : Object.fromEntries(
        [["Odběratel", buyer.name], ["Sídlo", buyer.address], ["IČO", buyer.ico]].flatMap(([name, value], i) => [
          [`${prefix}[custom_fields][${i}][name]`, name],
          [`${prefix}[custom_fields][${i}][value]`, value],
        ]),
      )),
});

async function checkout(req: Request, env: AccountEnv, db: D1Database, user: { id: string; email: string }, account: Wallet) {
  const body = await req.json<{ plan: PaidPlan; immediate: boolean; lang?: unknown; buyer?: unknown } | null>().catch(() => null);
  if (!body || body.immediate !== true || !Object.hasOwn(prices(env), body.plan)) return error("invalid_order", 400);
  const { plan } = body;
  const buyer = readBuyer(body.buyer);
  if (!buyer || (plan === "sub_school_yearly" && buyer.kind === "person")) return error("invalid_buyer", 400);
  const lang = language(body.lang);
  const price = prices(env)[plan];
  if (!price || !env.STRIPE_WEBHOOK_SECRET || !env.RESEND_API_KEY) return error("payments_not_configured", 503);
  const oneOff = plan === "pack_20" || plan === "gift_20";
  if (!oneOff && account.subscription_id) return error("already_subscribed", 409);
  if (!oneOff && !(await closeOpenCheckouts(env, db, user.id))) return error("payment_pending", 409);

  let customer = account.stripe_customer_id;
  if (!customer) {
    const created = await stripe<{ id: string }>(env, "customers", { email: user.email, "metadata[user_id]": user.id }, "customer-" + user.id);
    customer = created.id;
    await db.prepare("UPDATE users SET stripe_customer_id=? WHERE id=?").bind(customer, user.id).run();
  }
  // Invoices of a subscription take the fields from the customer; an empty value clears those of an earlier order.
  if (!oneOff) {
    await stripe(env, "customers/" + encodeURIComponent(customer), {
      ...(buyer.kind === "person" ? { "invoice_settings[custom_fields]": "" } : {}),
      ...invoiceFields(buyer, "invoice_settings"),
    });
  }
  const id = newOrderId();
  const created = now();
  const inserted = await db
    .prepare(
      `INSERT INTO orders(id,user_id,email,plan,lang,buyer,terms,contract,created_at,songs)
       SELECT ?,?,?,?,?,?,?,?,?,? WHERE ? OR NOT EXISTS
       (SELECT 1 FROM orders WHERE user_id=? AND paid_at IS NULL AND plan IN ('sub_monthly','sub_school_yearly') AND created_at>?)`,
    )
    .bind(
      id, user.id, user.email, plan, lang, JSON.stringify(buyer), TERMS_VERSION,
      contract({ id, email: user.email, plan, buyer, created }), created, plan === "pack_20" ? tiers.pack_20.songs : 0,
      Number(oneOff), user.id, created - CHECKOUT_SECONDS,
    )
    .run();
  if (!inserted.meta.changes) return error("payment_pending", 409);
  try {
    const session = await stripe<{ id: string; url: string }>(env, "checkout/sessions", {
      customer,
      mode: oneOff ? "payment" : "subscription",
      client_reference_id: user.id,
      "metadata[order]": id,
      "line_items[0][price]": price,
      "line_items[0][quantity]": "1",
      success_url: env.APP_ORIGIN + "/#zaplaceno",
      cancel_url: env.APP_ORIGIN + "/#ucet",
      locale: lang,
      billing_address_collection: "required",
      "custom_text[submit][message]": commitment(plan, lang),
      "customer_update[address]": "auto",
      "customer_update[name]": "auto",
      "tax_id_collection[enabled]": "true",
      ...(oneOff
        ? { submit_type: "pay", "payment_intent_data[metadata][order]": id, "invoice_creation[enabled]": "true", ...invoiceFields(buyer, "invoice_creation[invoice_data]") }
        : { expires_at: String(created + 31 * 60) }),
    }, "checkout-" + id);
    await db.prepare("UPDATE orders SET checkout_id=? WHERE id=?").bind(session.id, id).run();
    return Response.json({ url: session.url });
  } catch (err) {
    await db.prepare("DELETE FROM orders WHERE id=? AND paid_at IS NULL").bind(id).run();
    throw err;
  }
}

export async function billing(req: Request, env: AccountEnv): Promise<Response> {
  const db = env.DB;
  if (!db || !env.STRIPE_SECRET_KEY || !paymentsOn(env)) return error("payments_not_configured", 503);
  const path = new URL(req.url).pathname;
  const mine = req.method === "GET" && path === "/api/billing/me";
  if (req.method !== "POST" && !mine) return error("method", 405);
  if (path === "/api/billing/webhook") return webhook(req, env, db);
  if (path === "/api/billing/withdraw") return withdraw(req, env, db);
  const user = await currentUser(req, env);
  const account = user && (await wallet(db, user.id));
  if (!account) return error("unauthorized", 401);
  if (mine) {
    const { results } = await db.prepare("SELECT * FROM orders WHERE user_id=? AND paid_at IS NOT NULL ORDER BY paid_at DESC LIMIT 20").bind(user.id).all<Order>();
    return Response.json({
      plan: activePlan(account),
      credits: await packBalance(db, user.id),
      customer: !!account.stripe_customer_id,
      subscribed: !!account.subscription_id,
      unpaid: account.subscription_status === "past_due" || account.subscription_status === "unpaid",
      renews: account.subscription_id && !account.subscription_ends ? account.subscription_period_end : null,
      ends: account.subscription_ends || null,
      orders: results.map((o) => summary(o, account)),
    });
  }
  if (path === "/api/billing/checkout") return checkout(req, env, db, user, account);
  if (path !== "/api/billing/portal") return error("not_found", 404);
  if (!account.stripe_customer_id) return error("no_customer", 400);
  const { url } = await stripe<{ url: string }>(env, "billing_portal/sessions", { customer: account.stripe_customer_id, return_url: env.APP_ORIGIN + "/#ucet" });
  return Response.json({ url });
}
