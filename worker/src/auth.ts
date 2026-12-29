import { balance } from "./vouchers.ts";
import { isAdmin } from "./admin.ts";
import { magicLink, send, welcome, type Lang } from "./email-templates.ts";
import { network } from "./network.ts";

export interface AccountEnv {
  /** Accounts are off (503) without the database or SESSION_SECRET. */
  DB?: D1Database;
  SESSION_SECRET?: string;
  RESEND_API_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  /** The page that may use the session cookie. */
  APP_ORIGIN: string;
  ACCOUNT_LIMIT: string;
  MAIL_DAILY_LIMIT: string;
  /** "true" sells; it needs migration 0004 and the STRIPE_ values. */
  PAYMENTS_ENABLED?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_PRICE_PACK_20?: string;
  STRIPE_PRICE_GIFT_20?: string;
  STRIPE_PRICE_SUB_MONTHLY?: string;
  STRIPE_PRICE_SUB_SCHOOL_YEARLY?: string;
  /** Who sees the overview; nobody without it. */
  ADMIN_EMAIL?: string;
}

export interface User {
  id: string;
  email: string;
}

const QUARTER = 15 * 60;
const DAY = 86_400;
const SESSION = 30 * DAY;
const LINKS_PER_IP = 15;
const LINKS_PER_EMAIL = 3;

export const now = () => Math.floor(Date.now() / 1000);
export const error = (code: string, status: number) => Response.json({ error: code }, { status });
export const language = (value: unknown): Lang => (value === "en" ? "en" : "cs");

const encode = (data: Uint8Array) =>
  btoa(String.fromCharCode(...data)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const random = () => encode(crypto.getRandomValues(new Uint8Array(32)));
const digest = async (value: string) =>
  encode(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value))));
const keyed = (env: AccountEnv, value: string) => digest(`${value}:${env.SESSION_SECRET}`);

const cookie = (key: string, value: string, seconds: number) =>
  `__Host-${key}=${value}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${seconds}`;

function readCookie(request: Request, key: string): string | undefined {
  const prefix = `__Host-${key}=`;
  return request.headers.get("Cookie")?.split(/;\s*/).find((c) => c.startsWith(prefix))?.slice(prefix.length);
}

export async function currentUser(request: Request, env: AccountEnv): Promise<User | null> {
  const token = readCookie(request, "session");
  if (!env.DB || !env.SESSION_SECRET || !token) return null;
  return env.DB.prepare("SELECT users.id, users.email FROM users JOIN sessions ON users.id = user_id WHERE token_hash = ? AND expires_at > ?")
    .bind(await keyed(env, token), now())
    .first<User>();
}

export const EMAIL = /^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/;

/** Counts one use and says whether it is still within the limit. */
export async function allowed(env: AccountEnv, key: string, max: number, seconds: number): Promise<boolean> {
  const row = await env.DB!.prepare("INSERT INTO auth_limits VALUES (?, 1, ?) ON CONFLICT (bucket) DO UPDATE SET hits = hits + 1 RETURNING hits")
    .bind(`${await keyed(env, key)}:${Math.floor(now() / seconds)}`, now() + seconds)
    .first<{ hits: number }>();
  return row !== null && row.hits <= max;
}

/** The Resend account is shared with another app, whose sign-in mails must not run out because of this one. */
const mailAllowed = (env: AccountEnv) => allowed(env, "mail", Number(env.MAIL_DAILY_LIMIT), DAY);

export async function mailsToday(env: AccountEnv): Promise<number> {
  const bucket = `${await keyed(env, "mail")}:${Math.floor(now() / DAY)}`;
  return (await env.DB!.prepare("SELECT hits FROM auth_limits WHERE bucket = ?").bind(bucket).first<number>("hits")) ?? 0;
}

/** Signs the owner of `email` in, creating the account the first time. Null when the address belongs to another Google account. */
async function startSession(env: AccountEnv, email: string, lang: Lang, googleSub: string | null = null): Promise<string | null> {
  const db = env.DB!;
  const id = crypto.randomUUID();
  const user = await db
    .prepare(
      `INSERT INTO users (id, email, google_sub, created_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (email) DO UPDATE SET google_sub = coalesce(users.google_sub, excluded.google_sub)
       WHERE excluded.google_sub IS NULL OR users.google_sub IS NULL OR users.google_sub = excluded.google_sub
       RETURNING id`,
    )
    .bind(id, email, googleSub, now())
    .first<{ id: string }>();
  if (!user) return null;
  const token = random();
  await db.prepare("INSERT INTO sessions VALUES (?, ?, ?)").bind(await keyed(env, token), user.id, now() + SESSION).run();
  if (user.id === id && env.RESEND_API_KEY && (await mailAllowed(env))) {
    await send(env.RESEND_API_KEY, email, welcome(lang, Number(env.ACCOUNT_LIMIT))).catch((err: unknown) =>
      console.log(JSON.stringify({ welcome: String(err) })),
    );
  }
  return cookie("session", token, SESSION);
}

async function requestLink(request: Request, env: AccountEnv): Promise<Response> {
  const db = env.DB!;
  if (!env.RESEND_API_KEY) return error("auth_not_configured", 503);
  const body = await request.json<{ email?: unknown; lang?: unknown } | null>().catch(() => null);
  const email = typeof body?.email === "string" ? body.email.trim().toLowerCase() : "";
  if (email.length > 254 || !EMAIL.test(email)) return error("bad_email", 400);
  const ip = network(request.headers.get("CF-Connecting-IP") ?? "");
  if (!(await allowed(env, `ip:${ip}`, LINKS_PER_IP, QUARTER)) || !(await allowed(env, `email:${email}`, LINKS_PER_EMAIL, QUARTER))) {
    return error("rate_limit", 429);
  }
  if (!(await mailAllowed(env))) {
    console.log(JSON.stringify({ limit: "mail" }));
    return error("mail_busy", 503);
  }
  const token = random();
  await db.batch([
    ...["sessions", "auth_limits", "magic_links"].map((table) => db.prepare(`DELETE FROM ${table} WHERE expires_at <= ?`).bind(now())),
    db.prepare("INSERT INTO magic_links VALUES (?, ?, ?)").bind(await digest(token), email, now() + QUARTER),
  ]);
  // The page asks for one more click: school mail filters open links on their own, which would use up a one-time link.
  await send(env.RESEND_API_KEY, email, magicLink(language(body?.lang), `${env.APP_ORIGIN}/#prihlaseni=${token}`));
  return Response.json({ sent: true });
}

async function useLink(request: Request, env: AccountEnv): Promise<Response> {
  const body = await request.json<{ token?: unknown; lang?: unknown } | null>().catch(() => null);
  const token = typeof body?.token === "string" ? body.token : "";
  const row = await env.DB!.prepare("DELETE FROM magic_links WHERE token_hash = ? AND expires_at > ? RETURNING email")
    .bind(await digest(token), now())
    .first<{ email: string }>();
  const session = row && (await startSession(env, row.email, language(body?.lang)));
  if (!session) return error("bad_link", 401);
  return new Response(null, { status: 204, headers: { "Set-Cookie": session } });
}

/** Google sends a person here, not a script, so every ending leads back to the page. */
function backToPage(env: AccountEnv, hash: string, session?: string): Response {
  const headers = new Headers({ Location: `${env.APP_ORIGIN}/#${hash}` });
  if (session) headers.append("Set-Cookie", session);
  headers.append("Set-Cookie", cookie("oauth", "", 0));
  return new Response(null, { status: 303, headers });
}

async function startGoogle(url: URL, clientId: string): Promise<Response> {
  const state = random();
  const verifier = random();
  const query = new URLSearchParams({
    client_id: clientId,
    redirect_uri: `${url.origin}/api/auth/google/callback`,
    response_type: "code",
    scope: "openid email",
    state,
    code_challenge_method: "S256",
    code_challenge: await digest(verifier),
    prompt: "select_account",
  });
  const lang = language(url.searchParams.get("lang"));
  return new Response(null, {
    status: 302,
    headers: {
      Location: `https://accounts.google.com/o/oauth2/v2/auth?${query}`,
      "Set-Cookie": cookie("oauth", `${state}.${verifier}.${lang}`, 600),
    },
  });
}

async function finishGoogle(request: Request, url: URL, env: AccountEnv, clientId: string, clientSecret: string): Promise<Response> {
  const [state, verifier, lang] = readCookie(request, "oauth")?.split(".") ?? [];
  if (url.searchParams.get("error") === "access_denied") return backToPage(env, "prihlaseni-zruseno");
  const code = url.searchParams.get("code");
  const failed = (reason: string) => {
    console.log(JSON.stringify({ google: reason }));
    return backToPage(env, "prihlaseni-chyba");
  };
  if (!code || !state || !verifier || url.searchParams.get("state") !== state) return failed("state");
  try {
    const token = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        code,
        client_id: clientId,
        client_secret: clientSecret,
        redirect_uri: `${url.origin}/api/auth/google/callback`,
        code_verifier: verifier,
        grant_type: "authorization_code",
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!token.ok) return failed(`token ${token.status}`);
    const { access_token } = await token.json<{ access_token: string }>();
    const info = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      headers: { Authorization: `Bearer ${access_token}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!info.ok) return failed(`userinfo ${info.status}`);
    const profile = await info.json<{ email?: string; sub?: string; email_verified?: boolean; hd?: string }>();
    if (!profile.sub || !profile.email || profile.email_verified !== true) return failed("identity");
    const email = profile.email.toLowerCase();
    // Google checked a mailbox elsewhere only once, at signup; it may have a new owner since.
    if (!profile.hd && !email.endsWith("@gmail.com")) return backToPage(env, "prihlaseni-emailem");
    const session = await startSession(env, email, language(lang), profile.sub);
    return session ? backToPage(env, "ucet", session) : backToPage(env, "prihlaseni-emailem");
  } catch (err) {
    return failed(String(err));
  }
}

export async function auth(request: Request, env: AccountEnv): Promise<Response> {
  const url = new URL(request.url);
  if (!env.DB || !env.SESSION_SECRET) return error("auth_not_configured", 503);
  switch (`${request.method} ${url.pathname}`) {
    case "GET /api/auth/me": {
      const user = await currentUser(request, env);
      return user ? Response.json({ email: user.email, bonusSongs: await balance(env.DB, user.id), ...(isAdmin(env, user) ? { admin: true } : {}) }) : error("unauthorized", 401);
    }
    case "POST /api/auth/logout": {
      const token = readCookie(request, "session");
      if (token) await env.DB.prepare("DELETE FROM sessions WHERE token_hash = ?").bind(await keyed(env, token)).run();
      return new Response(null, { status: 204, headers: { "Set-Cookie": cookie("session", "", 0) } });
    }
    case "POST /api/auth/logout-all": {
      const user = await currentUser(request, env);
      if (!user) return error("unauthorized", 401);
      await env.DB.prepare("DELETE FROM sessions WHERE user_id = ?").bind(user.id).run();
      return new Response(null, { status: 204, headers: { "Set-Cookie": cookie("session", "", 0) } });
    }
    case "POST /api/auth/magic-link":
      return requestLink(request, env);
    case "POST /api/auth/verify":
      return useLink(request, env);
    case "GET /api/auth/google":
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return backToPage(env, "prihlaseni-chyba");
      return startGoogle(url, env.GOOGLE_CLIENT_ID);
    case "GET /api/auth/google/callback":
      if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) return backToPage(env, "prihlaseni-chyba");
      return finishGoogle(request, url, env, env.GOOGLE_CLIENT_ID, env.GOOGLE_CLIENT_SECRET);
    default:
      return error("not_found", 404);
  }
}
