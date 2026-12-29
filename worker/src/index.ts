import { DurableObject, waitUntil } from "cloudflare:workers";
import { balance, redeem, refund, spend } from "./vouchers.ts";
import { adminVouchers, isAdmin, overview } from "./admin.ts";
import { auth, currentUser, type AccountEnv } from "./auth.ts";
import { activePlan, billing, paymentsOn, wallet } from "./billing.ts";
import { NoNotesError } from "./melody.ts";
import { network } from "./network.ts";
import { BudgetError, recognizeWithModel, TooLongError, type Spent } from "./openrouter.ts";
import { catchUp, packBalance, reserve, tellOwner } from "./orders.ts";
import { subscriptionMonth, tiers, type SubscriptionPlan } from "./pricing.ts";
import { record, type Who } from "./stats.ts";

export interface Env extends AccountEnv {
  OPENROUTER_API_KEY: string;
  /** Without it nobody but invited people can read (every robot check fails). */
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY: string;
  ALLOWED_ORIGINS: string;
  MODEL: string;
  REASONING_EFFORT: string;
  FREE_LIMIT: string;
  DAILY_LIMIT: string;
  IP_DAILY_LIMIT: string;
  TOTAL_DAILY_LIMIT: string;
  TOTAL_MONTHLY_LIMIT: string;
  /** The same for everybody who pays, so free readings cannot use up theirs. */
  PAID_DAILY_LIMIT: string;
  PAID_MONTHLY_LIMIT: string;
  /** "code:<invite code>" -> person's name. */
  KV: KVNamespace;
  /** One object per invite code, visitor, IP address, and two each for everybody who reads free and who pays. */
  USAGE: DurableObjectNamespace<DailyUsage>;
}

const MAX_IMAGE_CHARS = 8 * 1024 * 1024;
const MAX_TOTAL_CHARS = 24 * 1024 * 1024;
/** The images and the little JSON around them. */
const MAX_BODY_BYTES = MAX_TOTAL_CHARS + 64 * 1024;
/** As many as the page sends (see src/crops.ts). */
const MAX_CROPS = 6;
/** public/privacy.html names these two; a model from elsewhere needs a change in both places. */
const PROVIDERS = ["openai", "azure"];
const DATA_URL = /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/;

/** The page and its enlarged parts, or null when the request is not usable. */
export function readImages(body: unknown): { image: string; crops: string[] } | null {
  const b = body as { image?: unknown; crops?: unknown } | null;
  const image = typeof b?.image === "string" ? b.image : "";
  const crops = Array.isArray(b?.crops) ? b.crops : [];
  if (crops.length > MAX_CROPS || !crops.every((c) => typeof c === "string")) return null;
  const all = [image, ...(crops as string[])];
  if (!all.every((d) => d.length <= MAX_IMAGE_CHARS && DATA_URL.test(d))) return null;
  if (all.reduce((sum, d) => sum + d.length, 0) > MAX_TOTAL_CHARS) return null;
  return { image, crops: crops as string[] };
}

export function corsHeaders(origin: string | null, allowed: string): Record<string, string> {
  const list = allowed.split(",").map((s) => s.trim());
  if (!origin || !list.includes(origin)) return {};
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Visitor, X-Turnstile",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

export function bearer(request: Request): string | null {
  const m = /^Bearer\s+([A-Za-z0-9_-]{6,64})$/.exec(request.headers.get("Authorization") ?? "");
  return m ? m[1] : null;
}

/** The random id a browser without an invite made up for itself. */
export function visitorId(request: Request): string | null {
  const id = request.headers.get("X-Visitor") ?? "";
  return /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id) ? id : null;
}

const today = () => new Date().toISOString().slice(0, 10);
const thisMonth = () => today().slice(0, 7);
const DAY_MS = 86_400_000;
/** From this share of guessed measures the photo is worth taking again. */
const BAD_PHOTO = 1 / 3;

/** Counts readings in one period (a day, a month or "ever"). Calls to one object run one at a time and storage.kv is
 * synchronous, so parallel requests cannot all pass the check before one of them counts (KV is eventually consistent). */
export class DailyUsage extends DurableObject {
  // Reserve before looking up a code so concurrent guesses also count.
  voucherAttempt(id: string): boolean {
    const now = Date.now();
    const attempts = this.attempts().filter(a => a.time > now - 3_600_000);
    if (attempts.length >= 10) return false;
    this.ctx.storage.kv.put("attempts", [...attempts, { id, time: now }]);
    void this.ctx.storage.setAlarm(now + DAY_MS);
    return true;
  }

  voucherSuccess(id: string): void {
    this.ctx.storage.kv.put("attempts", this.attempts().filter(a => a.id !== id));
  }

  private attempts() {
    return this.ctx.storage.kv.get<{ id: string; time: number }[]>("attempts") ?? [];
  }

  private used(period: string): number {
    const u = this.ctx.storage.kv.get<{ period: string; used: number }>("usage");
    return u?.period === period ? u.used : 0;
  }

  /** Gives a badly readable photo back, but never two in a row, or bad photos would be read for free forever.
   * A song from a pack is not counted here, so it has no period. */
  retake(period: string | null, badPhoto: boolean): boolean {
    const free = badPhoto && !this.ctx.storage.kv.get<boolean>("retake");
    this.ctx.storage.kv.put("retake", free);
    if (free && period) this.giveBack(period);
    return free;
  }

  remaining(limit: number, period: string): number {
    return Math.max(0, limit - this.used(period));
  }

  /** Counts one reading, or returns false when the limit is used up. The count is deleted `keepDays` after the last one. */
  take(limit: number, period: string, keepDays: number): boolean {
    const used = this.used(period);
    // Written so that a limit that is not a number (a typo in the settings) lets nobody through.
    if (!(used < limit)) return false;
    this.ctx.storage.kv.put("usage", { period, used: used + 1 });
    void this.ctx.storage.setAlarm(Date.now() + keepDays * DAY_MS);
    return true;
  }

  giveBack(period: string): void {
    const used = this.used(period);
    if (used > 0) this.ctx.storage.kv.put("usage", { period, used: used - 1 });
  }

  async alarm(): Promise<void> {
    await this.ctx.storage.deleteAll();
  }
}

interface Counter {
  /** Name of the DailyUsage object. Invite codes have no colon, so the other names cannot clash with them. */
  name: string;
  period: string;
  limit: number;
  keepDays: number;
  /** What the page is told when the limit is used up. */
  error: string;
  status: number;
}

/** The model may set it only later, which the type checker does not see in a closure. */
const costOf = (spent: Spent | null) => spent?.costUsd ?? 0;
const usage = (env: Env, c: Counter) => env.USAGE.get(env.USAGE.idFromName(c.name));
const remaining = (env: Env, c: Counter) => usage(env, c).remaining(c.limit, c.period);

const inviteCounter = (env: Env, code: string): Counter => ({
  name: code,
  period: today(),
  limit: Number(env.DAILY_LIMIT),
  keepDays: 3,
  error: "daily_limit",
  status: 429,
});

const visitorCounter = (env: Env, id: string): Counter => ({
  name: `visitor:${id}`,
  period: "ever",
  limit: Number(env.FREE_LIMIT),
  keepDays: 365,
  error: "free_used",
  status: 402,
});

const accountCounter = (env: Env, id: string): Counter => ({
  name: `account:${id}`,
  period: "ever",
  limit: Number(env.ACCOUNT_LIMIT),
  keepDays: 365,
  error: "free_used",
  status: 402,
});

const subscriptionCounter = (id: string, plan: SubscriptionPlan, end: number): Counter => ({
  name: `subscription:${id}`,
  period: subscriptionMonth(end),
  limit: tiers[plan].monthly,
  keepDays: 62,
  error: "plan_limit",
  status: 429,
});

async function ipCounter(env: Env, request: Request): Promise<Counter> {
  const text = new TextEncoder();
  const secret = await crypto.subtle.importKey("raw", text.encode(env.TURNSTILE_SECRET_KEY || env.OPENROUTER_API_KEY), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  // Object names stay readable in Cloudflare, so the address itself must not be one.
  const mac = await crypto.subtle.sign("HMAC", secret, text.encode(network(request.headers.get("CF-Connecting-IP") ?? "")));
  const hash = [...new Uint8Array(mac)].map((b) => b.toString(16).padStart(2, "0")).join("");
  return { name: `ip:${hash}`, period: today(), limit: Number(env.IP_DAILY_LIMIT), keepDays: 3, error: "ip_limit", status: 429 };
}

/** The money brake: everybody together, failed readings included. */
const totalCounters = (env: Env, paid: boolean): Counter[] => {
  const [who, day, month] = paid ? ["paid", env.PAID_DAILY_LIMIT, env.PAID_MONTHLY_LIMIT] : ["all", env.TOTAL_DAILY_LIMIT, env.TOTAL_MONTHLY_LIMIT];
  return [
    { name: `${who}:day`, period: today(), limit: Number(day), keepDays: 3, error: "busy", status: 503 },
    { name: `${who}:month`, period: thisMonth(), limit: Number(month), keepDays: 62, error: "busy", status: 503 },
  ];
};

/** Counts the reading in every counter, or in none and returns the one that is used up. */
async function takeAll(env: Env, counters: Counter[]): Promise<Counter | null> {
  for (const [i, c] of counters.entries()) {
    if (await usage(env, c).take(c.limit, c.period, c.keepDays)) continue;
    for (const taken of counters.slice(0, i)) await usage(env, taken).giveBack(taken.period);
    return c;
  }
  return null;
}

async function isHuman(env: Env, token: string | null, ip: string | null): Promise<boolean> {
  if (!env.TURNSTILE_SECRET_KEY) {
    console.log(JSON.stringify({ turnstile: "TURNSTILE_SECRET_KEY is not set" }));
    return false;
  }
  if (!token) return false;
  try {
    const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret: env.TURNSTILE_SECRET_KEY, response: token, ...(ip ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(10_000),
    });
    const answer = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    if (answer.success !== true) console.log(JSON.stringify({ turnstile: answer["error-codes"] ?? "refused" }));
    return answer.success === true;
  } catch (err) {
    console.log(JSON.stringify({ turnstile: String(err) }));
    return false;
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const origin = request.headers.get("Origin");
    const cors: Record<string, string> = {
      ...corsHeaders(origin, env.ALLOWED_ORIGINS),
      "Strict-Transport-Security": "max-age=31536000",
      "X-Content-Type-Options": "nosniff",
    };
    // Only the real site may use the session cookie, not the other origins that are allowed to read notes.
    const trusted = origin === env.APP_ORIGIN;
    if (trusted) cors["Access-Control-Allow-Credentials"] = "true";
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { ...cors, "Content-Type": "application/json" } });

    if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
    const path = new URL(request.url).pathname;

    if (path.startsWith("/api/auth/") || path.startsWith("/api/billing/")) {
      if (request.method === "POST" && !trusted && path !== "/api/billing/webhook") return json({ error: "origin" }, 403);
      if (path === "/api/auth/magic-link" && !(await isHuman(env, request.headers.get("X-Turnstile"), request.headers.get("CF-Connecting-IP")))) {
        return json({ error: "robot_check" }, 403);
      }
      try {
        let res: Response;
        if (path === "/api/auth/voucher" && request.method === "POST") {
          const user = await currentUser(request, env);
          if (!user) return json({ error: "unauthorized" }, 401);
          res = await redeem(request, env, user.id);
        } else res = await (path.startsWith("/api/auth/") ? auth : billing)(request, env);
        const headers = new Headers(res.headers);
        for (const [k, v] of Object.entries(cors)) headers.set(k, v);
        headers.set("Cache-Control", "private, no-store");
        return new Response(res.body, { status: res.status, headers });
      } catch (err) {
        console.log(JSON.stringify({ auth: path, error: String(err) }));
        return json({ error: "auth_failed" }, 502);
      }
    }

    const vouchers = path === "/api/admin/vouchers" && ["GET", "POST"].includes(request.method);
    if (vouchers || (request.method === "GET" && path === "/api/admin")) {
      const user = trusted ? await currentUser(request, env) : null;
      if (!isAdmin(env, user)) return json({ error: "forbidden" }, 403);
      cors["Cache-Control"] = "private, no-store";
      if (vouchers) {
        const data = await adminVouchers(request, env.DB!);
        return data ? json(data) : json({ error: "invalid_batch" }, 400);
      }
      const used = async (c: Counter) => c.limit - (await remaining(env, c));
      const totals = await Promise.all([...totalCounters(env, false), ...(paymentsOn(env) ? totalCounters(env, true) : [])].map(async (c) => ({ id: c.name, used: await used(c), limit: c.limit })));
      const data = await overview(env, totals, (id) => used(accountCounter(env, id)), (c) => used(inviteCounter(env, c)));
      return json(data);
    }

    const invited = request.headers.has("Authorization");
    const code = bearer(request);
    let name: string | null = null;
    if (invited) {
      const networkKey = (await ipCounter(env, request)).name;
      const attempts = env.USAGE.get(env.USAGE.idFromName(`guesses:${networkKey}`));
      const hour = String(Math.floor(Date.now() / 3_600_000));
      // Reserve before looking up the code so concurrent guesses cannot bypass the limit.
      if (!(await attempts.take(10, hour, 1))) return json({ error: "invite_limit" }, 429);
      name = code ? await env.KV.get(`code:${code}`) : null;
      if (name === null) return json({ error: "invalid_code" }, 401);
      await attempts.giveBack(hour);
    }
    const visitor = visitorId(request);
    const user = !code && trusted ? await currentUser(request, env) : null;
    const money = user && paymentsOn(env) ? await wallet(env.DB!, user.id) : null;
    const plan = money && activePlan(money);
    // Songs from a pack wait until the account's free ones are used, and rest during a subscription.
    const pack = user && !plan && money && money.songs > 0 ? user.id : null;
    const person = code ? inviteCounter(env, code)
      : user && plan ? subscriptionCounter(user.id, plan, money.subscription_period_end!)
      : user ? accountCounter(env, user.id)
      : visitor ? visitorCounter(env, visitor) : null;

    const left = async (c: Counter) => (await remaining(env, c)) + (user && !plan ? await balance(env.DB!, user.id) : 0) + (pack ? await packBalance(env.DB!, pack) : 0);

    if (request.method === "GET" && path === "/api/me") {
      if (code) return json({ name, remaining: await remaining(env, person!) });
      return json({ remaining: person ? await left(person) : Number(env.FREE_LIMIT), siteKey: env.TURNSTILE_SITE_KEY, ...(user ? { account: true } : {}), ...(plan ? { subscribed: true } : {}) });
    }

    if (request.method === "POST" && path === "/api/recognize") {
      if (!person) return json({ error: "bad_visitor" }, 400);
      if ((await left(person)) <= 0) return json({ error: person.error }, person.status);
      // The size and the robot check come before the body, because big ones could use up the memory shared with other readings.
      const size = Number(request.headers.get("Content-Length"));
      if (!(size > 0 && size <= MAX_BODY_BYTES)) return json({ error: "bad_image" }, 413);
      if (!code && !(await isHuman(env, request.headers.get("X-Turnstile"), request.headers.get("CF-Connecting-IP")))) {
        return json({ error: "robot_check" }, 403);
      }
      const images = readImages(await request.json().catch(() => null));
      if (!images) return json({ error: "bad_image" }, 400);
      const free = !pack || (await remaining(env, person)) > 0;
      const settlePack = free ? null : await reserve(env.DB!, pack);
      if (!free && !settlePack) return json({ error: "free_used" }, 402);
      const who: Who = code ? "invite" : plan || !free ? "paid" : user ? "account" : "visitor";
      const count = (outcome: string, cost?: number) => {
        if (env.DB) waitUntil(record(env.DB, today(), who, outcome, cost));
      };
      // One school shares one address, so those who paid are not held back by it.
      const caps = [
        ...(code || plan || pack ? [] : [await ipCounter(env, request)]),
        ...totalCounters(env, !!(plan || pack)),
      ];
      let full = await takeAll(env, free ? [person, ...caps] : caps);
      const bonus = full === person && user && !plan && await spend(env.DB!, user.id);
      if (bonus) {
        try {
          full = await takeAll(env, caps);
        } finally {
          if (full) await refund(env.DB!, user.id);
        }
      }
      if (full) {
        await settlePack?.(false);
        const total = /^(all|paid):/.test(full.name);
        console.log(JSON.stringify({ limit: total ? full.name : full.error }));
        if (total && (plan || pack)) {
          waitUntil(tellOwner(env, `${full.name}-${today()}`, "Vyčerpaný limit pro platící", `Počítadlo ${full.name} je na limitu ${full.limit}. Platící teď nemohou číst, zvyš PAID_ limit ve wrangler.toml.`));
        }
        count(full.error);
        return json({ error: full.error }, full.status);
      }
      let settled = false;
      const giveBack = async () => {
        if (settled) return;
        settled = true;
        if (settlePack) await settlePack(false);
        else if (bonus) await refund(env.DB!, user.id);
        else await usage(env, person).giveBack(person.period);
      };
      // A phone that locks or loses signal ends the request, and the code after the model call may never run.
      request.signal.addEventListener("abort", () => waitUntil(giveBack()));
      if (request.signal.aborted) {
        await giveBack();
        count("left");
        return json({ error: "left" }, 499);
      }
      let spent: Spent | null = null;
      const log = (outcome: object) =>
        console.log(JSON.stringify({ who, model: env.MODEL, crops: images.crops.length, cost: spent?.costUsd, tokens: spent?.outputTokens, seconds: spent?.seconds, ...outcome }));
      try {
        const result = await recognizeWithModel(
          env.OPENROUTER_API_KEY,
          env.MODEL,
          images.image,
          images.crops,
          "https://zahrajnoty.cz/",
          env.REASONING_EFFORT,
          (s) => (spent = s),
          PROVIDERS,
        );
        const gone = settled;
        settled = true;
        const { measures } = result.melody;
        const guessed = measures.filter((m) => m.uncertain).length;
        const retake = !gone && (await usage(env, person).retake(settlePack || bonus ? null : person.period, guessed >= measures.length * BAD_PHOTO));
        if (retake && bonus) await refund(env.DB!, user.id);
        log({ measures: measures.length, guessed, retake });
        count(gone ? "left" : retake ? "retake" : "read", costOf(spent));
        // The notes are read; a failed count must not take them away. The hold on the song runs out by itself.
        await settlePack?.(!retake).catch((err: unknown) => console.log(JSON.stringify({ pack: String(err) })));
        return json({ ...result, retake, remaining: await left(person) });
      } catch (err) {
        await giveBack();
        log({ error: String(err) });
        const [failure, status]: [string, number] =
          err instanceof BudgetError ? ["busy", 503]
          : err instanceof NoNotesError ? ["no_notes", 422]
          : err instanceof TooLongError ? ["too_long", 422]
          : ["model_failed", 502];
        count(failure, costOf(spent));
        return json({ error: failure }, status);
      }
    }

    return json({ error: "not_found" }, 404);
  },

  async scheduled(_controller: ScheduledController, env: Env): Promise<void> {
    if (paymentsOn(env)) await catchUp(env, env.DB!);
  },
} satisfies ExportedHandler<Env>;
