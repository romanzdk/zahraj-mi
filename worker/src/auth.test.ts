import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { auth, currentUser, type AccountEnv } from "./auth.ts";
import { magicLink, welcome } from "./email-templates.ts";
import { database } from "./test-db.ts";

const API = "https://api.zahrajnoty.cz/api/auth/";
const SITE = "https://zahrajnoty.cz";

let sql: ReturnType<typeof database>["sql"];
let env: AccountEnv;
let mails: { to: string; subject: string; text: string }[];
let google: { token: Response; profile: object };

beforeEach(() => {
  const fresh = database();
  sql = fresh.sql;
  mails = [];
  google = { token: Response.json({ access_token: "t" }), profile: { sub: "g1", email: "Anna@gmail.com", email_verified: true } };
  env = {
    DB: fresh.db,
    SESSION_SECRET: "secret",
    RESEND_API_KEY: "resend",
    GOOGLE_CLIENT_ID: "id",
    GOOGLE_CLIENT_SECRET: "key",
    APP_ORIGIN: SITE,
    ACCOUNT_LIMIT: "10",
    MAIL_DAILY_LIMIT: "40",
  };
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    if (url.includes("resend")) {
      mails.push(JSON.parse(String(init.body)));
      return Response.json({});
    }
    return url.includes("userinfo") ? Response.json(google.profile) : google.token.clone();
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const post = (path: string, body: object = {}, headers: Record<string, string> = {}) =>
  auth(new Request(API + path, { method: "POST", headers, body: JSON.stringify(body) }), env);
const askLink = (email = "anna@example.org", ip = "192.0.2.1", lang = "cs") => post("magic-link", { email, lang }, { "CF-Connecting-IP": ip });
const lastToken = () => /#prihlaseni=([\w-]+)/.exec(mails.at(-1)!.text)![1];
const cookieOf = (res: Response, name: string) => res.headers.getSetCookie().find((c) => c.startsWith(`__Host-${name}=`))!;
const user = (cookie: string) => currentUser(new Request(API, { headers: { Cookie: cookie.split(";")[0] } }), env);

describe("sign-in link", () => {
  it("is off without the database, a secret or the mail key", async () => {
    env.RESEND_API_KEY = undefined;
    expect((await askLink()).status).toBe(503);
    env.SESSION_SECRET = undefined;
    expect((await askLink()).status).toBe(503);
    expect((await auth(new Request(`${API}me`), { ...env, DB: undefined })).status).toBe(503);
  });

  it("leads to the page, which signs in once with a POST", async () => {
    expect((await askLink(" Anna@Example.org ")).status).toBe(200);
    expect(mails[0].to).toBe("anna@example.org");
    expect(mails[0].text).toContain(`${SITE}/#prihlaseni=`);
    const token = lastToken();
    expect(sql.prepare("SELECT token_hash FROM magic_links").get()!.token_hash).not.toBe(token);

    expect((await auth(new Request(`${API}verify?token=${token}`), env)).status, "a mail filter opening it").toBe(404);
    const res = await post("verify", { token });
    expect(res.status).toBe(204);
    const cookie = cookieOf(res, "session");
    expect(cookie).toContain("HttpOnly; Secure; SameSite=Lax; Path=/");
    expect((await user(cookie))?.email).toBe("anna@example.org");
    expect((await post("verify", { token })).status).toBe(401);

    await post("logout", {}, { Cookie: cookie.split(";")[0] });
    expect(await user(cookie)).toBeNull();
  });

  it("signs out every device of the account at once", async () => {
    const signIn = async (email: string) => {
      await askLink(email);
      return cookieOf(await post("verify", { token: lastToken() }), "session").split(";")[0];
    };
    const [phone, laptop, other] = [await signIn("a@example.org"), await signIn("a@example.org"), await signIn("b@example.org")];
    expect((await post("logout-all", {})).status).toBe(401);
    expect((await post("logout-all", {}, { Cookie: phone })).status).toBe(204);
    expect([await user(phone), await user(laptop)]).toEqual([null, null]);
    expect(await user(other)).not.toBeNull();
  });

  it("expires after 15 minutes and the session after 30 days", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 29), toFake: ["Date"] });
    await askLink();
    vi.advanceTimersByTime(15 * 60_000);
    expect((await post("verify", { token: lastToken() })).status).toBe(401);
    await askLink();
    const cookie = cookieOf(await post("verify", { token: lastToken() }), "session");
    vi.advanceTimersByTime(30 * 86_400_000 - 1000);
    expect(await user(cookie)).not.toBeNull();
    vi.advanceTimersByTime(1000);
    expect(await user(cookie)).toBeNull();
  });

  it("welcomes a new account once, in the language of the page", async () => {
    await askLink("anna@example.org", "192.0.2.1", "en");
    expect(mails[0].subject).toBe("Sign in to Zahraj noty");
    await post("verify", { token: lastToken(), lang: "en" });
    expect(mails[1].subject).toBe("Welcome to Zahraj noty");
    await askLink();
    await post("verify", { token: lastToken() });
    expect(mails).toHaveLength(3);
  });

  it("refuses broken addresses and bodies", async () => {
    for (const email of ["", "anna", "a@b", "a@b.cz,c@d.cz", "a b@c.cz", `${"a".repeat(250)}@b.cz`]) expect((await askLink(email)).status).toBe(400);
    expect((await post("verify", { token: 5 })).status).toBe(401);
    expect((await auth(new Request(`${API}verify`, { method: "POST", body: "null" }), env)).status).toBe(401);
    expect(mails).toHaveLength(0);
  });

  it("limits links per address, per network and mails per day", async () => {
    vi.useFakeTimers({ now: Date.UTC(2026, 11, 29), toFake: ["Date"] });
    for (let i = 0; i < 3; i++) expect((await askLink("anna@example.org", `192.0.2.${i}`)).status).toBe(200);
    expect((await askLink("anna@example.org", "192.0.2.9")).status).toBe(429);
    vi.advanceTimersByTime(15 * 60_000);
    expect((await askLink("anna@example.org", "192.0.2.9")).status).toBe(200);

    for (let i = 0; i < 15; i++) expect((await askLink(`p${i}@example.org`, `2001:db8:1:2::${i}`)).status).toBe(200);
    expect((await askLink("p99@example.org", "2001:db8:1:2::99")).status).toBe(429);

    env.MAIL_DAILY_LIMIT = String(mails.length + 1);
    expect((await askLink("last@example.org", "198.51.100.1")).status).toBe(200);
    expect((await askLink("over@example.org", "198.51.100.2")).status).toBe(503);
  });
});

describe("Google", () => {
  async function start(lang = "cs") {
    const res = await auth(new Request(`${API}google?lang=${lang}`), env);
    const params = new URL(res.headers.get("Location")!).searchParams;
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("redirect_uri")).toBe(`${API}google/callback`);
    return { state: params.get("state")!, cookie: cookieOf(res, "oauth").split(";")[0] };
  }
  const callback = (query: string, cookie = "") => auth(new Request(`${API}google/callback?${query}`, { headers: { Cookie: cookie } }), env);
  const signIn = async (lang?: string) => {
    const { state, cookie } = await start(lang);
    return callback(`code=x&state=${state}`, cookie);
  };

  it("signs in and joins the account with the same address", async () => {
    await askLink("anna@gmail.com");
    await post("verify", { token: lastToken() });
    const res = await signIn();
    expect(res.status).toBe(303);
    expect(res.headers.get("Location")).toBe(`${SITE}/#ucet`);
    expect(cookieOf(res, "oauth")).toContain("Max-Age=0");
    expect((await user(cookieOf(res, "session")))?.email).toBe("anna@gmail.com");
    expect(sql.prepare("SELECT count(*) AS n FROM users").get()!.n).toBe(1);
  });

  it("keeps the language for the welcome mail", async () => {
    await signIn("en");
    expect(mails[0].subject).toBe("Welcome to Zahraj noty");
  });

  it("always comes back to the page, signed out, when something is wrong", async () => {
    const { state, cookie } = await start();
    const ending = async (res: Response | Promise<Response>) => {
      const r = await res;
      expect(cookieOf(r, "session")).toBeUndefined();
      return r.headers.get("Location")!.replace(`${SITE}/#`, "");
    };
    expect(await ending(callback(`error=access_denied&state=${state}`, cookie))).toBe("prihlaseni-zruseno");
    expect(await ending(callback("code=x&state=other", cookie))).toBe("prihlaseni-chyba");
    expect(await ending(callback(`code=x&state=${state}`))).toBe("prihlaseni-chyba");
    google.profile = { sub: "g1", email: "anna@gmail.com", email_verified: false };
    expect(await ending(signIn())).toBe("prihlaseni-chyba");
    google.profile = { sub: "g1", email: "anna@seznam.cz", email_verified: true };
    expect(await ending(signIn())).toBe("prihlaseni-emailem");
    google.token = new Response("{}", { status: 400 });
    expect(await ending(signIn())).toBe("prihlaseni-chyba");
    env.GOOGLE_CLIENT_ID = undefined;
    expect(await ending(auth(new Request(`${API}google`), env))).toBe("prihlaseni-chyba");
  });

  it("does not hand an account over to another Google identity", async () => {
    await signIn();
    google.profile = { sub: "g2", email: "anna@gmail.com", email_verified: true };
    expect((await signIn()).headers.get("Location")).toBe(`${SITE}/#prihlaseni-emailem`);
  });
});

it("escapes links and has a text alternative", () => {
  const mail = magicLink("cs", 'https://example.org/?a=1&b="x"');
  expect(mail.html).toContain("a=1&amp;b=&quot;x&quot;");
  expect(mail.text).toContain('a=1&b="x"');
  expect(welcome("en", 10).text).toContain("10 in total");
});
