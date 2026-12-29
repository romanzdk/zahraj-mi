import { createVouchers } from "./vouchers.ts";
import { mailsToday, type User } from "./auth.ts";
import type { Env } from "./index.ts";
import type { DayRow } from "./stats.ts";

const DAYS = 30;
const LATEST_ACCOUNTS = 30;

export interface Limit {
  id: string;
  used: number;
  limit: number;
}

export const isAdmin = (env: { ADMIN_EMAIL?: string }, user: User | null) =>
  !!env.ADMIN_EMAIL && user?.email.toLowerCase() === env.ADMIN_EMAIL.trim().toLowerCase();

/** What the key has really cost this month, and its hard stop. Null when OpenRouter does not answer. */
async function money(key: string) {
  try {
    const res = await fetch("https://openrouter.ai/api/v1/key", { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(10_000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { data } = await res.json<{ data: { usage_monthly: number; limit: number | null; limit_remaining: number | null } }>();
    return { month: data.usage_monthly, limit: data.limit, remaining: data.limit_remaining };
  } catch (err) {
    console.log(JSON.stringify({ admin: "openrouter", error: String(err) }));
    return null;
  }
}

async function userMetrics(db: D1Database, today: string) {
  const row = await db.prepare(`
    WITH actors AS (
      SELECT min(who) AS who, sum(songs) AS total, count(*) AS days, max(day) AS last_day
      FROM user_activity WHERE songs > 0 AND day <= ?1 GROUP BY actor
    ), ranked AS (
      SELECT *, row_number() OVER (ORDER BY total) AS position, count(*) OVER () AS n FROM actors
    )
    SELECT count(*) AS active,
      count(*) FILTER (WHERE who = 'account') AS account,
      count(*) FILTER (WHERE who = 'visitor') AS visitor,
      count(*) FILTER (WHERE who = 'invite') AS invite,
      count(*) FILTER (WHERE last_day >= date(?1, '-6 days')) AS active7d,
      count(*) FILTER (WHERE last_day >= date(?1, '-29 days')) AS active30d,
      count(*) FILTER (WHERE days >= 2) AS "returning",
      coalesce(avg(total), 0) AS avgSongs,
      coalesce(avg(total) FILTER (WHERE position IN ((n + 1) / 2, (n + 2) / 2)), 0) AS medianSongs,
      count(*) FILTER (WHERE total = 1) AS one,
      count(*) FILTER (WHERE total BETWEEN 2 AND 3) AS twoToThree,
      count(*) FILTER (WHERE total >= 4) AS fourPlus
    FROM ranked
  `).bind(today).first<Record<string, number>>();
  const { account, visitor, invite, one, twoToThree, fourPlus, ...metrics } = row!;
  return { ...metrics, byWho: { account, visitor, invite }, buckets: { one, twoToThree, fourPlus } };
}

/** Everything the owner sees. `songs` and `invite` say how much an account or an invite code has used. */
export async function overview(
  env: Env,
  totals: Limit[],
  songs: (account: string) => Promise<number>,
  invite: (code: string) => Promise<number>,
): Promise<object> {
  const db = env.DB!;
  const now = Math.floor(Date.now() / 1000);
  const since = new Date(Date.now() - (DAYS - 1) * 86_400_000).toISOString().slice(0, 10);
  const invites = async () => {
    const { keys } = await env.KV.list({ prefix: "code:" });
    return Promise.all(
      keys.map(async ({ name }) => ({ name: await env.KV.get(name), used: await invite(name.slice("code:".length)), limit: Number(env.DAILY_LIMIT) })),
    );
  };
  const accounts = async () => {
    const { results } = await db
      .prepare("SELECT id, email, created_at FROM users ORDER BY created_at DESC LIMIT ?")
      .bind(LATEST_ACCOUNTS)
      .all<{ id: string; email: string; created_at: number }>();
    return Promise.all(results.map(async (u) => ({ email: u.email, created: u.created_at, songs: await songs(u.id) })));
  };
  const [mails, openrouter, readings, counts, latest, invited, users] = await Promise.all([
    mailsToday(env),
    money(env.OPENROUTER_API_KEY),
    db.prepare("SELECT * FROM readings WHERE day >= ? ORDER BY day DESC").bind(since).all<DayRow>(),
    db.prepare("SELECT count(*) AS total, coalesce(sum(created_at > ?), 0) AS week FROM users").bind(now - 7 * 86_400).first(),
    accounts(),
    invites(),
    userMetrics(db, new Date(now * 1000).toISOString().slice(0, 10)),
  ]);
  return {
    limits: [...totals, { id: "mail", used: mails, limit: Number(env.MAIL_DAILY_LIMIT) }],
    openrouter,
    readings: readings.results,
    users,
    accounts: { ...counts, songs: Number(env.ACCOUNT_LIMIT), latest },
    invites: invited,
  };
}

export async function adminVouchers(request: Request, db: D1Database) {
  if (request.method === "POST") {
    const vouchers = await createVouchers(db, await request.json().catch(() => null));
    return vouchers ? { vouchers } : null;
  }
  const batches = await db.prepare(
    `SELECT created_at, note, songs, expires_at, count(*) AS issued, count(redeemed_at) AS used
     FROM vouchers GROUP BY batch_id ORDER BY created_at DESC, max(rowid) DESC LIMIT 20`,
  ).all();
  const recent = await db.prepare("SELECT * FROM vouchers ORDER BY created_at DESC, rowid DESC LIMIT 100").all();
  const redeemed = await db.prepare(
    "SELECT code, songs, note, redeemed_at FROM vouchers WHERE redeemed_at IS NOT NULL ORDER BY redeemed_at DESC LIMIT 20",
  ).all();
  return { batches: batches.results, vouchers: recent.results, redeemed: redeemed.results };
}
