import { allowed, currentUser, EMAIL, error, language, now, type AccountEnv } from "./auth.ts";
import { pragueTime, type Buyer } from "./contract.ts";
import { contractConfirmed, ownerNotice, send, withdrawalReceived, type Lang } from "./email-templates.ts";
import { issueGift } from "./gift.ts";
import { network } from "./network.ts";
import { cost, label, type PaidPlan } from "./pricing.ts";
import { stripe, StripeError } from "./stripe.ts";
import { SELLER } from "./terms.ts";

export interface Order {
  id: string;
  user_id: string | null;
  email: string;
  plan: PaidPlan;
  lang: Lang;
  buyer: string;
  contract: string;
  songs: number;
  used: number;
  payment_intent: string | null;
  invoice_id: string | null;
  subscription_id: string | null;
  paid_at: number | null;
  confirmed_at: number | null;
  withdrawn_at: number | null;
  refunded_at: number | null;
}

const DAY = 86_400;
/** The law gives 14 days and moves the end past weekends and holidays, so a few more are let through. */
const WITHDRAW_DAYS = 20;
const UNPAID_DAYS = 30;
const LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export const newOrderId = () => "ZN-" + [...crypto.getRandomValues(new Uint8Array(10))].map((b) => LETTERS[b & 31]).join("");

/** An order gives songs only once its contract has been mailed and until the buyer steps back from it. */
export const USABLE = "confirmed_at IS NOT NULL AND withdrawn_at IS NULL AND refunded_at IS NULL";

export const canWithdraw = (o: Order) =>
  o.paid_at !== null && o.paid_at > now() - WITHDRAW_DAYS * DAY && !o.withdrawn_at && !o.refunded_at && (JSON.parse(o.buyer) as Buyer).kind === "person";

export function packBalance(db: D1Database, user: string) {
  return db
    .prepare(
      `SELECT coalesce(sum(songs-used-(SELECT count(*) FROM reservations WHERE order_id=orders.id AND expires_at>?)),0) AS balance
       FROM orders WHERE user_id=? AND ${USABLE}`,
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
        `INSERT INTO reservations SELECT ?,id,? FROM orders WHERE user_id=? AND ${USABLE}
         AND songs-used>(SELECT count(*) FROM reservations WHERE order_id=orders.id) ORDER BY paid_at LIMIT 1`,
      )
      .bind(id, now() + 900, user),
  ]);
  if (!result.meta.changes) return null;
  return async (success: boolean) => {
    const release = db.prepare("DELETE FROM reservations WHERE id=?").bind(id);
    if (!success) return release.run();
    return db.batch([db.prepare("UPDATE orders SET used=used+1 WHERE id=(SELECT order_id FROM reservations WHERE id=?)").bind(id), release]);
  };
}

/** Tells the seller; `once` keeps a repeated problem to one mail a day. */
export async function tellOwner(env: AccountEnv, once: string, title: string, copy: string, to = SELLER.email) {
  if (!env.RESEND_API_KEY) return;
  await send(env.RESEND_API_KEY, to, ownerNotice(title, copy), once).catch((err: unknown) => console.log(JSON.stringify({ ownerMail: String(err) })));
}

export async function alertGiftRefund(env: AccountEnv, db: D1Database, id: string) {
  if (!env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not set");
  const mail = ownerNotice("Vrácená platba za uplatněný poukaz",
    `Objednávka ${id}. Poukaz byl uplatněn před vrácením platby. Zkontroluj připsaná čtení ručně.`);
  await send(env.RESEND_API_KEY, env.ADMIN_EMAIL?.trim() || SELLER.email, mail, `gift-refund-${id}`);
  await db.prepare("UPDATE vouchers SET refund_alerted_at=? WHERE order_id=?").bind(now(), id).run();
}

const day = () => new Date().toISOString().slice(0, 10);

/** Mails the contract and only then opens what was bought. Throws when the mail does not go out, so it is tried again. */
export async function confirm(env: AccountEnv, db: D1Database, o: Order) {
  if (!env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not set");
  const gift = o.plan === "gift_20" ? await issueGift(db, o.id, o.lang) : null;
  if (o.plan === "gift_20" && !gift) return;
  const mail = contractConfirmed(o.lang, o.id, `${label(o.plan, o.lang)} · ${cost(o.plan, o.lang)}`, (gift?.html ?? "") + o.contract);
  if (gift) mail.attachments = [gift.attachment];
  await send(env.RESEND_API_KEY, o.email, mail, `order-${o.id}`);
  await db.prepare("UPDATE orders SET confirmed_at=? WHERE id=? AND confirmed_at IS NULL").bind(now(), o.id).run();
}

/** Every step may run again: a stopped subscription and a returned payment stay as they are. */
async function refund(env: AccountEnv, db: D1Database, o: Order) {
  if (o.subscription_id) {
    await stripe(env, "subscriptions/" + encodeURIComponent(o.subscription_id), "DELETE").catch((err: unknown) => {
      if (!(err instanceof StripeError && err.status === 404)) throw err;
    });
  }
  let payment = o.payment_intent;
  if (!payment && o.invoice_id) {
    const { data } = await stripe<{ data: { payment?: { payment_intent?: string } }[] }>(
      env,
      `invoice_payments?status=paid&invoice=${encodeURIComponent(o.invoice_id)}`,
    );
    payment = data[0]?.payment?.payment_intent ?? null;
  }
  if (!payment) throw new Error("no payment to refund");
  await stripe(env, "refunds", { payment_intent: payment, "metadata[order]": o.id }, "refund-" + o.id).catch((err: unknown) => {
    if (!(err instanceof StripeError && err.code === "charge_already_refunded")) throw err;
  });
  await db.prepare("UPDATE orders SET refunded_at=?,payment_intent=? WHERE id=?").bind(now(), payment, o.id).run();
}

interface Withdrawal {
  id: string;
  email: string;
  lang: Lang;
  statement: string;
  automatic: number;
}

async function mailWithdrawal(env: AccountEnv, db: D1Database, w: Withdrawal) {
  if (!env.RESEND_API_KEY) throw new Error("RESEND_API_KEY is not set");
  await send(env.RESEND_API_KEY, w.email, withdrawalReceived(w.lang, w.statement, !!w.automatic), `withdrawal-${w.id}`);
  await db.prepare("UPDATE withdrawals SET mailed_at=? WHERE id=?").bind(now(), w.id).run();
}

const text = (value: unknown, max: number) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "");

/** Works without signing in, because the law wants stepping back to be as easy as buying. */
export async function withdraw(req: Request, env: AccountEnv, db: D1Database): Promise<Response> {
  const body = await req.json<Record<string, unknown> | null>().catch(() => null);
  const lang = language(body?.lang);
  const [name, what, email] = [text(body?.name, 100), text(body?.order, 200), text(body?.email, 255).toLowerCase()];
  if (!name || !what || email.length > 254 || !EMAIL.test(email)) return error("invalid_withdrawal", 400);
  const ip = network(req.headers.get("CF-Connecting-IP") ?? "");
  if (!(await allowed(env, `withdraw-ip:${ip}`, 10, DAY)) || !(await allowed(env, `withdraw:${email}`, 5, DAY))) return error("rate_limit", 429);

  const id = /ZN-[A-Z0-9]{10}/.exec(what.toUpperCase())?.[0];
  const order = id ? await db.prepare("SELECT * FROM orders WHERE id=?").bind(id).first<Order>() : null;
  const user = await currentUser(req, env);
  const owner = order && (order.email === email || (user !== null && user.id === order.user_id));
  const eligible = !!owner && (canWithdraw(order) || order.withdrawn_at !== null);
  const at = now();
  const statement =
    lang === "cs"
      ? `Oznamuji, že odstupuji od smlouvy o poskytnutí služby Zahraj noty.\nObjednávka: ${what}\nJméno: ${name}\nE-mail: ${email}\nPřijato: ${pragueTime(at)}`
      : `I hereby withdraw from the contract for the Zahraj noty service.\nOrder: ${what}\nName: ${name}\nE-mail: ${email}\nReceived: ${pragueTime(at, "en")}`;
  const notice = crypto.randomUUID();
  const orderId = order?.id ?? null;
  // Decide in the same transaction that voids the code, since the recipient may be redeeming it now.
  await db.batch([
    db.prepare(`INSERT INTO withdrawals(id,order_id,email,lang,statement,automatic,created_at)
      SELECT ?,?,?,?,?,? AND NOT EXISTS(SELECT 1 FROM vouchers WHERE order_id=? AND redeemed_at IS NOT NULL),?`)
      .bind(notice, orderId, email, lang, statement, Number(eligible), orderId, at),
    db.prepare(`UPDATE orders SET withdrawn_at=? WHERE id=? AND withdrawn_at IS NULL
      AND EXISTS(SELECT 1 FROM withdrawals WHERE id=? AND automatic=1)`).bind(at, orderId, notice),
  ]);
  const w = (await db.prepare("SELECT * FROM withdrawals WHERE id=?").bind(notice).first<Withdrawal>())!;
  const automatic = !!w.automatic;
  const redeemed = owner && order.plan === "gift_20" && !automatic &&
    await db.prepare("SELECT redeemed_at FROM vouchers WHERE order_id=?").bind(order.id).first<number>("redeemed_at");

  // The notice is saved, so whatever fails from here on is finished by the hourly run.
  const failed = (step: string) => (err: unknown) => (console.log(JSON.stringify({ withdrawal: step, error: String(err) })), false);
  const mailed = await mailWithdrawal(env, db, w).then(() => true, failed("mail"));
  let money = "Vyřiď ho ručně: automaticky to nešlo (neznámá objednávka, jiný e-mail, organizace nebo po lhůtě).";
  if (redeemed) money = "Poukaz byl uplatněn. Odstoupení a vrácení peněz vyřiď ručně.";
  if (automatic) {
    const done = order!.refunded_at !== null || (await refund(env, db, order!).then(() => true, failed("refund")));
    money = done ? "Peníze jsou vrácené, nic dělat nemusíš." : "Vrácení peněz se nepovedlo, zkusí se znovu každou hodinu.";
  }
  await tellOwner(env, `withdrawal-owner-${w.id}`, "Odstoupení od smlouvy", `${statement.replaceAll("\n", " · ")} — ${money}`, redeemed ? env.ADMIN_EMAIL?.trim() || SELLER.email : SELLER.email);
  return Response.json({ statement, automatic, mailed });
}

/** Finishes what failed on the way: contracts and confirmations not mailed, refunds not sent. */
export async function catchUp(env: AccountEnv, db: D1Database) {
  const each = async <T extends { id: string }>(what: string, query: string, act: (row: T) => Promise<unknown>) => {
    const { results } = await db.prepare(query).all<T>();
    for (const row of results) {
      try {
        await act(row);
      } catch (err) {
        console.log(JSON.stringify({ catchUp: what, id: row.id, error: String(err) }));
        await tellOwner(env, `stuck-${row.id}-${day()}`, `${what} se nedaří`, `Číslo ${row.id}. Zkouší se to každou hodinu, podívej se na to.`);
      }
    }
  };
  await each<{ id: string }>("Upozornění na vrácený poukaz",
    `SELECT orders.id FROM orders JOIN vouchers ON vouchers.order_id=orders.id
     WHERE orders.refunded_at IS NOT NULL AND vouchers.redeemed_at IS NOT NULL AND vouchers.refund_alerted_at IS NULL LIMIT 20`,
    ({ id }) => alertGiftRefund(env, db, id));
  await each<Order>("Potvrzení objednávky", "SELECT * FROM orders WHERE paid_at IS NOT NULL AND confirmed_at IS NULL AND withdrawn_at IS NULL AND refunded_at IS NULL LIMIT 20", (o) => confirm(env, db, o));
  await each<Withdrawal>("Potvrzení odstoupení", "SELECT * FROM withdrawals WHERE mailed_at IS NULL LIMIT 20", (w) => mailWithdrawal(env, db, w));
  await each<Order>("Vrácení peněz", "SELECT * FROM orders WHERE withdrawn_at IS NOT NULL AND refunded_at IS NULL LIMIT 20", (o) => refund(env, db, o));
  await db.prepare("DELETE FROM orders WHERE paid_at IS NULL AND created_at<?").bind(now() - UNPAID_DAYS * DAY).run();
}
