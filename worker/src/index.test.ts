import { createHash } from "node:crypto";
import { afterEach, describe, expect, it, vi } from "vitest";
import { database } from "./test-db.ts";

const waiting: Promise<unknown>[] = [];
vi.mock("cloudflare:workers", () => ({
  waitUntil: (p: Promise<unknown>) => void waiting.push(p),
  DurableObject: class {
    constructor(
      readonly ctx: unknown,
      readonly env: unknown,
    ) {}
  },
}));

const { default: worker, DailyUsage, bearer, corsHeaders, readImages } = await import("./index.ts");
type Env = import("./index.ts").Env;
const { validateMelody, wrongLengths } = await import("./melody.ts");

/** Like the real binding: one object per name, every call crosses an async boundary. */
function usageNamespace(): Env["USAGE"] {
  const objects = new Map<string, InstanceType<typeof DailyUsage>>();
  return {
    idFromName: (name: string) => name,
    get(name: string) {
      if (!objects.has(name)) {
        const kv = new Map<string, unknown>();
        const ctx = {
          storage: {
            kv: { get: (k: string) => kv.get(k), put: (k: string, v: unknown) => void kv.set(k, v) },
            setAlarm: async () => undefined,
            deleteAll: async () => kv.clear(),
          },
        };
        objects.set(name, new DailyUsage(ctx as never, {} as never));
      }
      const o = objects.get(name)!;
      return {
        remaining: async (l: number, p: string) => o.remaining(l, p),
        take: async (l: number, p: string, d: number) => o.take(l, p, d),
        giveBack: async (p: string) => o.giveBack(p),
        retake: async (p: string | null, bad: boolean) => o.retake(p, bad),
        voucherAttempt: async (id: string) => o.voucherAttempt(id),
        voucherSuccess: async (id: string) => o.voucherSuccess(id),
      };
    },
  } as unknown as Env["USAGE"];
}

function env(codes: Record<string, string> = { "abc123": "Jana" }, limit = "2", over: Partial<Env> = {}): Env {
  const store = new Map(Object.entries(codes).map(([c, n]) => [`code:${c}`, n]));
  return {
    OPENROUTER_API_KEY: "test",
    ALLOWED_ORIGINS: "https://romanzdk.github.io",
    MODEL: "test/model",
    REASONING_EFFORT: "low",
    TURNSTILE_SITE_KEY: "site-key",
    TURNSTILE_SECRET_KEY: "turnstile-secret",
    DAILY_LIMIT: limit,
    FREE_LIMIT: "3",
    APP_ORIGIN: "https://zahrajnoty.cz",
    ACCOUNT_LIMIT: "10",
    MAIL_DAILY_LIMIT: "40",
    IP_DAILY_LIMIT: "10",
    TOTAL_DAILY_LIMIT: "30",
    TOTAL_MONTHLY_LIMIT: "125",
    PAID_DAILY_LIMIT: "100",
    PAID_MONTHLY_LIMIT: "1000",
    KV: {
      get: async (k: string) => store.get(k) ?? null,
      put: async (k: string, v: string) => void store.set(k, v),
      list: async () => ({ keys: [...store.keys()].map((name) => ({ name })) }),
    } as unknown as KVNamespace,
    USAGE: usageNamespace(),
    ...over,
  };
}

/** Browsers always send the size of the body; `new Request` alone does not. */
const req = (path: string, init: RequestInit = {}) => {
  const headers = new Headers(init.headers);
  if (typeof init.body === "string" && !headers.has("Content-Length")) headers.set("Content-Length", String(init.body.length));
  return new Request(`https://w.example${path}`, { ...init, headers });
};

describe("access", () => {
  it("reads only well-formed bearer codes", () => {
    expect(bearer(req("/", { headers: { Authorization: "Bearer abc123" } }))).toBe("abc123");
    expect(bearer(req("/", { headers: { Authorization: "Bearer a b" } }))).toBeNull();
    expect(bearer(req("/"))).toBeNull();
  });

  it("allows CORS only for listed origins", () => {
    expect(corsHeaders("https://romanzdk.github.io", "https://romanzdk.github.io")["Access-Control-Allow-Origin"]).toBe(
      "https://romanzdk.github.io",
    );
    expect(corsHeaders("https://evil.example", "https://romanzdk.github.io")).toEqual({});
  });

  it("sends security headers with every kind of answer", async () => {
    for (const [path, method] of [["/api/me", "GET"], ["/api/me", "OPTIONS"], ["/api/auth/me", "GET"], ["/nothing", "GET"]]) {
      const { headers } = await worker.fetch(req(path, { method }), env());
      expect(headers.get("X-Content-Type-Options")).toBe("nosniff");
      expect(headers.get("Strict-Transport-Security")).toBe("max-age=31536000");
    }
  });

  it("rejects unknown codes and tells known people their quota", async () => {
    const e = env();
    const bad = await worker.fetch(req("/api/me", { headers: { Authorization: "Bearer nope12" } }), e);
    expect(bad.status).toBe(401);
    const ok = await worker.fetch(req("/api/me", { headers: { Authorization: "Bearer abc123" } }), e);
    expect(await ok.json()).toEqual({ name: "Jana", remaining: 2 });
  });

  it("refuses a request that is not an image", async () => {
    const res = await worker.fetch(
      req("/api/recognize", { method: "POST", headers: { Authorization: "Bearer abc123" }, body: JSON.stringify({ image: "hello" }) }),
      env(),
    );
    expect(res.status).toBe(400);
  });

  it("stops at the daily limit", async () => {
    const e = env({ abc123: "Jana" }, "0");
    const res = await worker.fetch(
      req("/api/recognize", { method: "POST", headers: { Authorization: "Bearer abc123" }, body: "{}" }),
      e,
    );
    expect(res.status).toBe(429);
  });
});

describe("daily limit under parallel requests", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("lets exactly DAILY_LIMIT of many parallel requests through", async () => {
    const melody = { title: "", keyFifths: 0, beats: 4, beatType: 4, tempo: 0, measures: [{ notes: [{ pitch: "C4", duration: 4, lyric: "" }] }] };
    const openRouter = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return Response.json({ choices: [{ message: { content: JSON.stringify(melody) } }], usage: { cost: 0, completion_tokens: 50 } });
    });
    vi.stubGlobal("fetch", openRouter);
    const e = env({ abc123: "Jana" }, "3");
    const send = () =>
      worker.fetch(
        req("/api/recognize", { method: "POST", headers: { Authorization: "Bearer abc123" }, body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }) }),
        e,
      );
    const statuses = (await Promise.all(Array.from({ length: 10 }, send))).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 429, 429, 429, 429, 429, 429, 429]);
    expect(openRouter).toHaveBeenCalledTimes(3);
    const me = await worker.fetch(req("/api/me", { headers: { Authorization: "Bearer abc123" } }), e);
    expect(await me.json()).toEqual({ name: "Jana", remaining: 0 });
  });

  it("sends max_tokens to the model", async () => {
    const openRouter = vi.fn(async (_url: string, init: RequestInit) => {
      expect(JSON.parse(String(init.body)).max_tokens).toBeGreaterThan(0);
      return Response.json({ choices: [{ finish_reason: "length", message: { content: "{" } }] });
    });
    vi.stubGlobal("fetch", openRouter);
    const res = await worker.fetch(
      req("/api/recognize", { method: "POST", headers: { Authorization: "Bearer abc123" }, body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }) }),
      env(),
    );
    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: "too_long" });
  });
});

describe("reading without an invite", () => {
  const melody = { title: "", keyFifths: 0, beats: 4, beatType: 4, tempo: 0, measures: [{ notes: [{ pitch: "C4", duration: 4, lyric: "" }] }] };
  const answer = (m: unknown = melody) => Response.json({ choices: [{ message: { content: JSON.stringify(m) } }], usage: { cost: 0.03, completion_tokens: 50 } });
  const ANNA = "11111111-1111-4111-8111-111111111111";
  const visitor = (n: number) => `22222222-2222-4222-8222-${String(n).padStart(12, "0")}`;

  /** Turnstile accepts the token "human"; `model` answers for OpenRouter. */
  function stubServices(model: () => Response | Promise<Response> = answer) {
    const openRouter = vi.fn(async (_init: RequestInit) => model());
    const siteverify = vi.fn(async (init: RequestInit) => {
      const { secret, response } = JSON.parse(String(init.body)) as { secret: string; response: string };
      return Response.json({ success: secret === "turnstile-secret" && response === "human" });
    });
    vi.stubGlobal("fetch", async (url: string, init: RequestInit) => (url.includes("siteverify") ? siteverify(init) : openRouter(init)));
    return { openRouter, siteverify };
  }

  const read = async (e: Env, { id = ANNA, ip = "192.0.2.1", token = "human" } = {}) => {
    const res = await worker.fetch(
      req("/api/recognize", {
        method: "POST",
        headers: { "X-Visitor": id, "X-Turnstile": token, "CF-Connecting-IP": ip },
        body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }),
      }),
      e,
    );
    return { status: res.status, body: (await res.json()) as { error?: string; remaining?: number } };
  };
  const me = async (e: Env, id?: string) =>
    (await worker.fetch(req("/api/me", { headers: id ? { "X-Visitor": id } : {} }), e)).json();

  afterEach(() => vi.unstubAllGlobals());

  describe("with an account", () => {
    const SITE = "https://zahrajnoty.cz";
    const signedIn = (over: Partial<Env> = {}) => {
      const { db, sql } = database();
      sql.exec("INSERT INTO users(id,email,google_sub,created_at) VALUES ('u', 'a@example.org', NULL, 1)");
      sql.prepare("INSERT INTO sessions VALUES (?, 'u', 9999999999)").run(createHash("sha256").update("t:secret").digest("base64url"));
      return env({ abc123: "Jana" }, "2", { ALLOWED_ORIGINS: `${SITE},https://other.example`, DB: db, SESSION_SECRET: "secret", ACCOUNT_LIMIT: "2", ...over });
    };
    const headers = { Origin: SITE, Cookie: "__Host-session=t", "X-Visitor": ANNA, "X-Turnstile": "human" };
    const readAs = (e: Env) =>
      worker.fetch(req("/api/recognize", { method: "POST", headers, body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }) }), e);
    const meAs = async (e: Env, h: Record<string, string>) => (await worker.fetch(req("/api/me", { headers: h }), e)).json();

    const admin = "/api/admin/vouchers";
    const voucher = "/api/auth/voucher";
    const post = (e: Env, path: string, body: unknown, over = {}) =>
      worker.fetch(req(path, { method: "POST", headers: { ...headers, ...over }, body: JSON.stringify(body) }), e);
    const generate = async (e: Env) => {
      const result = await post(e, admin, { songs: 2, count: 2 });
      return (await result.json<{ vouchers: { code: string }[] }>()).vouchers[0].code;
    };
    const owner = { ADMIN_EMAIL: "a@example.org" };
    const account = async (e: Env) => (await worker.fetch(req("/api/auth/me", { headers }), e)).json();

    it("restricts creation and history to the admin, redemption to signed-in users on the site", async () => {
      const e = signedIn();
      expect((await post(e, admin, { songs: 2 })).status).toBe(403);
      expect((await worker.fetch(req(admin, { headers }), e)).status).toBe(403);
      Object.assign(e, owner);
      expect((await post(e, admin, { songs: 2 }, { Origin: "https://other.example" })).status).toBe(403);
      expect((await post(e, admin, { songs: 0 })).status).toBe(400);
      const code = await generate(e);
      expect((await post(e, voucher, { code }, { Cookie: "" })).status).toBe(401);
      expect((await post(e, voucher, { code }, { Origin: "https://other.example" })).status).toBe(403);
      expect(await (await post(e, voucher, { code })).json()).toEqual({ bonusSongs: 2 });
      expect((await post(e, voucher, { code })).status).toBe(400);
      expect(await (await worker.fetch(req(admin, { headers }), e)).json()).toMatchObject({ batches: [{ issued: 2, used: 1 }], redeemed: [{ code }] });
    });

    it("blocks after ten failed guesses in a rolling hour, excluding successes", async () => {
      vi.useFakeTimers();
      try {
        const e = signedIn(owner);
        const code = await generate(e);
        expect((await post(e, voucher, { code })).status).toBe(200);
        const guesses = await Promise.all(Array.from({ length: 11 }, () => post(e, voucher, { code: "bad" })));
        expect(guesses.filter(r => r.status === 400)).toHaveLength(10);
        expect(guesses.filter(r => r.status === 429)).toHaveLength(1);
        vi.advanceTimersByTime(3600000);
        expect((await post(e, voucher, { code: "bad" })).status).toBe(400);
      } finally {
        vi.useRealTimers();
      }
    });

    it("spends the account allowance, then the pack, then redeemed songs", async () => {
      stubServices();
      const e = signedIn({ ...owner, PAYMENTS_ENABLED: "true", ACCOUNT_LIMIT: "1" });
      await post(e, voucher, { code: await generate(e) });
      await e.DB!.prepare(`INSERT INTO orders(id,user_id,email,plan,lang,buyer,terms,contract,created_at,paid_at,confirmed_at,songs)
        VALUES ('ZN-1','u','','pack_20','cs','{}','','',1,1,1,1)`).run();
      expect(await meAs(e, headers)).toMatchObject({ remaining: 4 });
      for (const remaining of [3, 2, 1, 0]) {
        expect(await (await readAs(e)).json()).toMatchObject({ remaining });
        expect(await account(e)).toMatchObject({ bonusSongs: Math.min(remaining, 2) });
      }
    });

    it("uses free songs before credits and never overspends concurrent reads", async () => {
      stubServices();
      const e = signedIn(owner);
      await post(e, voucher, { code: await generate(e) });
      expect(await meAs(e, headers)).toMatchObject({ remaining: 4 });
      await readAs(e);
      await readAs(e);
      expect(await account(e)).toMatchObject({ bonusSongs: 2 });
      expect(await (await readAs(e)).json()).toMatchObject({ remaining: 1 });
      expect((await Promise.all([readAs(e), readAs(e)])).map(r => r.status).sort()).toEqual([200, 402]);
      expect(await account(e)).toMatchObject({ bonusSongs: 0 });
    });

    it.each(["TOTAL_DAILY_LIMIT", "TOTAL_MONTHLY_LIMIT"])("refunds credit when %s is full", async limit => {
      stubServices();
      const e = signedIn({ ...owner, ACCOUNT_LIMIT: "0", [limit]: "0" });
      await post(e, voucher, { code: await generate(e) });
      expect((await readAs(e)).status).toBe(503);
      expect(await account(e)).toMatchObject({ bonusSongs: 2 });
    });

    it("refunds a failed model call and one bad photo without reopening free quota", async () => {
      const e = signedIn({ ...owner, ACCOUNT_LIMIT: "1" });
      await post(e, voucher, { code: await generate(e) });
      stubServices();
      await readAs(e);
      stubServices(() => Response.json({ choices: [] }));
      expect((await readAs(e)).status).toBe(502);
      stubServices(() => answer(hidden));
      expect(await (await readAs(e)).json()).toMatchObject({ remaining: 2, retake: true });
      expect(await (await readAs(e)).json()).toMatchObject({ remaining: 1, retake: false });
      expect(await account(e)).toMatchObject({ bonusSongs: 1 });
    });

    it("counts the account's songs, apart from the browser's", async () => {
      stubServices();
      const e = signedIn();
      expect(await meAs(e, headers)).toEqual({ account: true, remaining: 2, siteKey: "site-key" });
      expect(await (await readAs(e)).json()).toMatchObject({ remaining: 1 });
      expect((await readAs(e)).status).toBe(200);
      expect((await readAs(e)).status).toBe(402);
      expect(await me(e, ANNA)).toMatchObject({ remaining: 3 });
    });

    it("trusts the cookie only from the site itself, and prefers an invite", async () => {
      const e = signedIn();
      expect(await meAs(e, { ...headers, Origin: "https://other.example" })).not.toHaveProperty("account");
      expect(await meAs(e, { ...headers, Authorization: "Bearer abc123" })).toEqual({ name: "Jana", remaining: 2 });
      const allows = async (origin: string) =>
        (await worker.fetch(req("/api/me", { headers: { Origin: origin } }), e)).headers.get("Access-Control-Allow-Credentials");
      expect(await allows(SITE)).toBe("true");
      expect(await allows("https://other.example")).toBeNull();
    });

    it("reads from a pack after the free songs, charging only what was read, and lets a school share its limit", async () => {
      const { db, sql } = database();
      sql.exec("INSERT INTO users (id, email, created_at) VALUES ('u', 'a@example.org', 1)");
      sql.prepare("INSERT INTO sessions VALUES (?, 'u', 9999999999)").run(createHash("sha256").update("t:secret").digest("base64url"));
      const order = (id: string, plan: string, songs: number, sub: string | null) =>
        sql.prepare("INSERT INTO orders (id, user_id, email, plan, lang, buyer, terms, contract, created_at, paid_at, confirmed_at, songs, subscription_id) VALUES (?, 'u', '', ?, 'cs', '{}', '', '', 1, 1, 1, ?, ?)").run(id, plan, songs, sub);
      order("ZN-1", "pack_20", 1, null);
      const e = signedIn({ DB: db, PAYMENTS_ENABLED: "true", ACCOUNT_LIMIT: "1", IP_DAILY_LIMIT: "1", TOTAL_DAILY_LIMIT: "0" });
      const credits = () => sql.prepare("SELECT sum(songs - used) AS n FROM orders").get()?.n;
      stubServices();
      expect(await meAs(e, headers)).toMatchObject({ account: true, remaining: 2 });
      expect(await (await readAs(e)).json()).toMatchObject({ remaining: 1 });
      expect(credits()).toBe(1);
      stubServices(() => new Response("{}", { status: 500 }));
      expect((await readAs(e)).status).toBe(502);
      expect(credits()).toBe(1);
      stubServices(() => answer({ ...melody, measures: [{ ...melody.measures[0], uncertain: true }] }));
      expect(await (await readAs(e)).json()).toMatchObject({ remaining: 1, retake: true });
      expect(credits()).toBe(1);
      stubServices();
      expect(await (await readAs(e)).json()).toMatchObject({ remaining: 0 });
      expect(credits()).toBe(0);
      expect((await readAs(e)).status).toBe(402);

      order("ZN-2", "pack_20", 5, null);
      order("ZN-3", "sub_school_yearly", 0, "sub");
      sql.exec("UPDATE users SET subscription_id = 'sub', plan = 'sub_school_yearly', subscription_status = 'active', subscription_period_end = 9999999999");
      expect(await meAs(e, headers)).toMatchObject({ subscribed: true, remaining: 60 });
      for (let i = 0; i < 60; i++) expect((await readAs(e)).status).toBe(200);
      const over = await readAs(e);
      expect([over.status, await over.json()]).toEqual([429, { error: "plan_limit" }]);
      expect(credits()).toBe(5);
      await Promise.all(waiting);
      expect(sql.prepare("SELECT who, outcome, count FROM readings ORDER BY who, outcome").all()).toMatchObject([
        { who: "account", outcome: "read", count: 1 },
        { who: "paid", outcome: "model_failed", count: 1 },
        { who: "paid", outcome: "read", count: 61 },
        { who: "paid", outcome: "retake", count: 1 },
      ]);
      waiting.length = 0;

      sql.exec("UPDATE users SET plan = 'free'");
      const busy = await readAs({ ...e, PAID_DAILY_LIMIT: "1" });
      expect([busy.status, await busy.json()]).toEqual([503, { error: "busy" }]);
      expect(credits()).toBe(5);
      expect(waiting.splice(0)).toHaveLength(2);
    });

    it("lets Stripe in without an origin, but nobody else", async () => {
      const post = async (path: string) => (await worker.fetch(req(path, { method: "POST" }), signedIn())).status;
      expect(await post("/api/billing/webhook")).toBe(503);
      expect(await post("/api/billing/checkout")).toBe(403);
    });

    it("sends sign-in mails only from the site and to people", async () => {
      stubServices();
      const e = signedIn({ RESEND_API_KEY: "key" });
      const ask = (over: Record<string, string>) =>
        worker.fetch(req("/api/auth/magic-link", { method: "POST", headers: { ...headers, ...over }, body: JSON.stringify({ email: "a@example.org" }) }), e);
      expect((await ask({ Origin: "https://other.example" })).status).toBe(403);
      expect(await (await ask({ "X-Turnstile": "robot" })).json()).toEqual({ error: "robot_check" });
      const res = await ask({});
      expect(res.status).toBe(200);
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      expect(res.headers.get("Access-Control-Allow-Origin")).toBe(SITE);
    });

    it("shows the overview only to the owner, from the site", async () => {
      stubServices();
      const e = signedIn({ ADMIN_EMAIL: "Jana@example.org" });
      const ask = (over: Record<string, string> = {}) => worker.fetch(req("/api/admin", { headers: { ...headers, ...over } }), e);
      expect((await ask()).status).toBe(403);
      e.ADMIN_EMAIL = undefined;
      expect((await ask()).status).toBe(403);
      e.ADMIN_EMAIL = "A@example.org";
      expect((await ask({ Cookie: "" })).status).toBe(403);
      expect((await ask({ Origin: "https://romanzdk.github.io" })).status).toBe(403);
      expect(await (await worker.fetch(req("/api/auth/me", { headers }), e)).json()).toMatchObject({ admin: true });

      waiting.length = 0;
      expect((await readAs(e)).status).toBe(200);
      await Promise.all(waiting);
      const res = await ask();
      expect(res.headers.get("Cache-Control")).toBe("private, no-store");
      const day = new Date().toISOString().slice(0, 10);
      expect(await res.json()).toMatchObject({
        limits: [{ id: "all:day", used: 1, limit: 30 }, { id: "all:month", used: 1, limit: 125 }, { id: "mail", used: 0, limit: 40 }],
        readings: [{ day, who: "account", outcome: "read", count: 1 }],
        accounts: { total: 1, latest: [{ email: "a@example.org", songs: 1 }] },
        invites: [{ name: "Jana", used: 0, limit: 2 }],
      });
      waiting.length = 0;
    });
  });

  it("offers the free songs to a newcomer", async () => {
    expect(await me(env())).toEqual({ remaining: 3, siteKey: "site-key" });
  });

  it("reads three songs and refuses the fourth without calling the model", async () => {
    const { openRouter } = stubServices();
    const e = env();
    for (const left of [2, 1, 0]) expect(await read(e)).toMatchObject({ status: 200, body: { remaining: left } });
    expect(await read(e)).toEqual({ status: 402, body: { error: "free_used" } });
    expect(openRouter).toHaveBeenCalledTimes(3);
    expect(await me(e, ANNA)).toMatchObject({ remaining: 0 });
    expect(await read(e, { id: visitor(1) })).toMatchObject({ status: 200, body: { remaining: 2 } });
  });

  const hidden = { ...melody, measures: [melody.measures[0], { ...melody.measures[0], uncertain: true }] };

  it("gives a badly readable photo back, but never two in a row", async () => {
    let photo: unknown = hidden;
    stubServices(() => answer(photo));
    const e = env();
    expect(await read(e)).toMatchObject({ body: { remaining: 3, retake: true } });
    expect(await read(e)).toMatchObject({ body: { remaining: 2, retake: false } });
    expect(await read(e)).toMatchObject({ body: { remaining: 2, retake: true } });
    photo = melody;
    expect(await read(e)).toMatchObject({ body: { remaining: 1, retake: false } });
    expect(await me(e, ANNA)).toMatchObject({ remaining: 1 });
  });

  it("counts a photo with only a small part hidden", async () => {
    stubServices(() => answer({ ...melody, measures: [...Array(3).fill(melody.measures[0]), hidden.measures[1]] }));
    expect(await read(env())).toMatchObject({ body: { remaining: 2, retake: false } });
  });

  it("lets only three of many parallel requests through", async () => {
    stubServices(async () => {
      await new Promise((r) => setTimeout(r, 5));
      return answer();
    });
    const e = env();
    const statuses = (await Promise.all(Array.from({ length: 8 }, () => read(e)))).map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 402, 402, 402, 402, 402]);
  });

  it("does not charge the visitor for a failed reading", async () => {
    let model = () => new Response("{}", { status: 500 });
    stubServices(() => model());
    const e = env();
    expect(await read(e)).toMatchObject({ status: 502, body: { error: "model_failed" } });
    model = () => answer({ ...melody, measures: [{ notes: [{ pitch: "rest", duration: 4, lyric: "" }] }] });
    expect(await read(e)).toMatchObject({ status: 422, body: { error: "no_notes" } });
    expect(await me(e, ANNA)).toMatchObject({ remaining: 3 });
  });

  it("keeps details of the AI account out of the answer", async () => {
    stubServices(() => Response.json({ error: { message: "Key limit exceeded for key abc" } }, { status: 403 }));
    expect(await read(env())).toEqual({ status: 503, body: { error: "busy" } });
  });

  it("answers a failed model call without its message, but logs it with the cost", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    stubServices(() => Response.json({ error: { message: "No auth credentials for org_123" } }, { status: 401 }));
    expect(await read(env())).toEqual({ status: 502, body: { error: "model_failed" } });
    stubServices(() => Response.json({ choices: [{ message: { content: "sorry" } }], usage: { cost: 0.07, completion_tokens: 9 } }));
    expect(await read(env())).toEqual({ status: 502, body: { error: "model_failed" } });
    const lines = log.mock.calls.map(([line]) => JSON.parse(String(line)));
    log.mockRestore();
    expect(lines[0].error).toContain("org_123");
    expect(lines[1]).toMatchObject({ who: "visitor", cost: 0.07, tokens: 9, error: expect.stringContaining("not JSON") });
  });

  it("logs why the robot check failed", async () => {
    const log = vi.spyOn(console, "log").mockImplementation(() => undefined);
    stubServices();
    await read(env({}, "2", { TURNSTILE_SECRET_KEY: "" }));
    vi.stubGlobal("fetch", async () => Response.json({ success: false, "error-codes": ["invalid-input-secret"] }));
    await read(env());
    const lines = log.mock.calls.map(([line]) => String(line));
    log.mockRestore();
    expect(lines[0]).toContain("TURNSTILE_SECRET_KEY");
    expect(lines[1]).toContain("invalid-input-secret");
  });

  it.each([["too big", String(60 * 1024 * 1024)], ["of unknown size", ""]])("refuses a body %s before reading it", async (_name, size) => {
    const { siteverify } = stubServices();
    const res = await worker.fetch(
      req("/api/recognize", {
        method: "POST",
        headers: { "X-Visitor": ANNA, "X-Turnstile": "human", "Content-Length": size },
        body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }),
      }),
      env(),
    );
    expect(res.status).toBe(413);
    expect(siteverify).not.toHaveBeenCalled();
  });

  it("does not even read the photo of a robot, which could fill the memory", async () => {
    stubServices();
    const request = req("/api/recognize", { method: "POST", headers: { "X-Visitor": ANNA, "X-Turnstile": "robot" }, body: "{}" });
    expect((await worker.fetch(request, env())).status).toBe(403);
    expect(request.bodyUsed).toBe(false);
  });

  it("lets the page send the robot check across origins", () => {
    expect(corsHeaders("https://romanzdk.github.io", "https://romanzdk.github.io")["Access-Control-Allow-Headers"]).toContain("X-Turnstile");
  });

  it("reads nothing when a limit is not a number", async () => {
    const { openRouter } = stubServices();
    expect((await read(env({}, "2", { TOTAL_DAILY_LIMIT: "30/day" }))).status).toBe(503);
    expect(openRouter).not.toHaveBeenCalled();
  });

  it("counts failed readings into the common limit, because they cost money too", async () => {
    stubServices(() => new Response("{}", { status: 500 }));
    const e = env({}, "2", { TOTAL_DAILY_LIMIT: "2" });
    await read(e, { id: visitor(1), ip: "192.0.2.1" });
    await read(e, { id: visitor(2), ip: "192.0.2.2" });
    expect(await read(e, { id: visitor(3), ip: "192.0.2.3" })).toEqual({ status: 503, body: { error: "busy" } });
  });

  it("refuses robots before anything is counted or paid", async () => {
    const { openRouter } = stubServices();
    const e = env();
    expect(await read(e, { token: "robot" })).toEqual({ status: 403, body: { error: "robot_check" } });
    expect(await read(e, { token: "" })).toEqual({ status: 403, body: { error: "robot_check" } });
    expect(openRouter).not.toHaveBeenCalled();
    expect(await me(e, ANNA)).toMatchObject({ remaining: 3 });
  });

  it("refuses everyone when the robot check is not configured or not answering", async () => {
    const { openRouter } = stubServices();
    expect((await read(env({}, "2", { TURNSTILE_SECRET_KEY: "" }))).status).toBe(403);
    vi.stubGlobal("fetch", async () => {
      throw new TypeError("network");
    });
    expect((await read(env())).status).toBe(403);
    expect(openRouter).not.toHaveBeenCalled();
  });

  it("slows down one address, also across the addresses of one IPv6 network", async () => {
    stubServices();
    const e = env({}, "2", { IP_DAILY_LIMIT: "2" });
    await read(e, { id: visitor(1), ip: "2001:db8:1:2::1" });
    await read(e, { id: visitor(2), ip: "2001:db8:1:2:ffff::9" });
    expect(await read(e, { id: visitor(3), ip: "2001:db8:1:2::3" })).toEqual({ status: 429, body: { error: "ip_limit" } });
    expect(await me(e, visitor(3))).toMatchObject({ remaining: 3 });
    expect((await read(e, { id: visitor(3), ip: "2001:db8:1:3::3" })).status).toBe(200);
  });

  it.each(["TOTAL_DAILY_LIMIT", "TOTAL_MONTHLY_LIMIT"] as const)("stops everyone, invited people included, at %s", async (limit) => {
    const { openRouter } = stubServices();
    const e = env({ abc123: "Jana" }, "20", { [limit]: "1" });
    expect((await read(e)).status).toBe(200);
    expect(await read(e, { id: visitor(1), ip: "192.0.2.2" })).toEqual({ status: 503, body: { error: "busy" } });
    expect(await me(e, visitor(1))).toMatchObject({ remaining: 3 });
    const invited = await worker.fetch(
      req("/api/recognize", { method: "POST", headers: { Authorization: "Bearer abc123" }, body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }) }),
      e,
    );
    expect(invited.status).toBe(503);
    expect(openRouter).toHaveBeenCalledTimes(1);
  });

  it("wants a proper visitor id and does not let a wrong invite code fall back to the free songs", async () => {
    stubServices();
    expect(await read(env(), { id: "me" })).toEqual({ status: 400, body: { error: "bad_visitor" } });
    const res = await worker.fetch(req("/api/me", { headers: { Authorization: "Bearer nope12", "X-Visitor": ANNA } }), env());
    expect(res.status).toBe(401);
  });

  it("asks for the configured effort and only for providers that keep nothing", async () => {
    const { openRouter } = stubServices();
    await read(env());
    const sent = JSON.parse(String(openRouter.mock.calls[0][0].body));
    expect(sent.reasoning).toEqual({ effort: "low" });
    expect(sent.provider).toMatchObject({ zdr: true, data_collection: "deny", only: ["openai", "azure"] });
  });
});

describe("DailyUsage", () => {
  it("forgets a finished period, never goes below zero and deletes itself", async () => {
    const kv = new Map<string, unknown>();
    const alarms: number[] = [];
    const usage = new DailyUsage(
      {
        storage: {
          kv: { get: (k: string) => kv.get(k), put: (k: string, v: unknown) => void kv.set(k, v) },
          setAlarm: async (at: number) => void alarms.push(at),
          deleteAll: async () => kv.clear(),
        },
      } as never,
      {} as never,
    );
    expect(usage.take(1, "2026-12-28", 3)).toBe(true);
    expect(usage.take(1, "2026-12-28", 3)).toBe(false);
    expect(usage.take(1, "2026-12-29", 3)).toBe(true);
    usage.giveBack("2026-12-28");
    expect(usage.remaining(1, "2026-12-29")).toBe(0);
    usage.giveBack("2026-12-29");
    usage.giveBack("2026-12-29");
    expect(usage.remaining(1, "2026-12-29")).toBe(1);
    expect(alarms).toHaveLength(2);
    expect(alarms[0]).toBeGreaterThan(Date.now() + 2.9 * 86_400_000);
    await usage.alarm();
    expect(kv.size).toBe(0);
  });
});

describe("readImages", () => {
  const jpeg = "data:image/jpeg;base64,AAAA";
  it("accepts a page with enlarged parts", () => {
    expect(readImages({ image: jpeg, crops: [jpeg, jpeg] })).toEqual({ image: jpeg, crops: [jpeg, jpeg] });
    expect(readImages({ image: jpeg })).toEqual({ image: jpeg, crops: [] });
  });
  it("refuses non-images, too many parts and script in the data", () => {
    expect(readImages({ image: "data:text/html;base64,AAAA" })).toBeNull();
    expect(readImages({ image: jpeg, crops: Array(7).fill(jpeg) })).toBeNull();
    expect(readImages({ image: jpeg, crops: ["data:image/png;base64,AA<script>"] })).toBeNull();
  });
});

describe("validateMelody", () => {
  const good = {
    title: "T",
    keyFifths: 0,
    beats: 3,
    beatType: 4,
    tempo: 0,
    measures: [{ notes: [{ pitch: "E4", duration: 1, lyric: "Za" }, { pitch: "rest", duration: 2, lyric: "" }] }],
  };

  it("accepts a valid melody", () => {
    expect(validateMelody(good).measures).toHaveLength(1);
  });

  it("turns a note the model could not name into a rest and marks the measure", () => {
    const notes = [{ pitch: "unknown", duration: 1, lyric: "Za" }, { pitch: "E4", duration: 2, lyric: "" }];
    const { measures } = validateMelody({ ...good, measures: [good.measures[0], { notes }] });
    expect(measures.map((m) => m.uncertain)).toEqual([false, true]);
    expect(measures[1].notes[0]).toMatchObject({ pitch: "rest", duration: 1, lyric: "" });
  });

  it("marks what the model is unsure of and measures of a wrong length", () => {
    const bar = (duration: number, more = {}) => ({ notes: [{ pitch: "E4", duration, lyric: "" }], ...more });
    const { measures } = validateMelody({ ...good, measures: [bar(3), bar(2), bar(3, { uncertain: true }), bar(3)] });
    expect(measures.map((m) => m.uncertain)).toEqual([false, true, true, false]);
  });

  it("rejects songs without pitches, bad lengths and time signatures", () => {
    expect(validateMelody(good).measures[0]).toMatchObject({ repeatStart: false, repeatEnd: false, ending: "", sign: "" });
    const signs = (bar: object) => validateMelody({ ...good, measures: [{ ...good.measures[0], ...bar }] }).measures[0];
    expect(signs({ repeatStart: true, repeatEnd: true, ending: "2., 1.", sign: "dc" }))
      .toMatchObject({ repeatStart: true, repeatEnd: true, ending: "1,2", sign: "dc" });
    expect(signs({ repeatEnd: "yes", ending: null, sign: "volta" })).toMatchObject({ repeatEnd: false, ending: "", sign: "" });
    expect(() => validateMelody({ ...good, measures: [{ notes: [{ pitch: "H4", duration: 1, lyric: "" }] }] })).toThrow(/no notes/);
    expect(() => validateMelody({ ...good, measures: [{ notes: [{ pitch: "C4", duration: 0, lyric: "" }] }] })).toThrow(/duration/);
    expect(() => validateMelody({ ...good, beatType: 3 })).toThrow(/time/);
    expect(() => validateMelody({ ...good, measures: [{ notes: [{ pitch: "rest", duration: 1, lyric: "" }] }] })).toThrow(/no notes/);
  });
});

describe("wrongLengths", () => {
  const bars = (lengths: number[], marks: Record<number, object> = {}) =>
    wrongLengths({
      ...{ title: "", keyFifths: 0, beats: 3, beatType: 4, tempo: 0 },
      measures: lengths.map((duration, i) => ({ notes: [{ pitch: "E4", duration, lyric: "" }], ...marks[i] })),
    } as never).flatMap((wrong, i) => (wrong ? [i] : []));

  it("finds short and long measures", () => expect(bars([3, 2, 3, 4, 3, 3])).toEqual([1, 3]));
  it("allows a pickup and a short last measure, but no long ones", () => {
    expect(bars([1, 3, 3, 2])).toEqual([]);
    expect(bars([4, 3, 3, 4])).toEqual([0, 3]);
  });
  it("allows a measure split by a repeat", () => expect(bars([3, 2, 1, 3], { 1: { repeatEnd: true } })).toEqual([]));
  it("allows a change of time", () => expect(bars([3, 3, 3, 2, 2, 2, 3])).toEqual([]));
});

describe("a visitor who leaves during the reading", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("gets the song back once, the money cap keeps it", async () => {
    waiting.length = 0;
    const leave = new AbortController();
    vi.stubGlobal("fetch", async (url: string) => {
      if (url.includes("siteverify")) return Response.json({ success: true });
      leave.abort();
      return Response.json({ error: { message: "boom" } }, { status: 500 });
    });
    const e = env();
    const visitor = { "X-Visitor": "11111111-2222-4333-8444-555555555555", "X-Turnstile": "t" };
    const usage = (name: string) => e.USAGE.get(e.USAGE.idFromName(name));
    await usage(`visitor:${visitor["X-Visitor"]}`).take(3, "ever", 1);
    await worker.fetch(
      req("/api/recognize", {
        method: "POST",
        headers: visitor,
        signal: leave.signal,
        body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }),
      }),
      e,
    );
    await Promise.all(waiting);
    const me = await worker.fetch(req("/api/me", { headers: visitor }), e);
    expect(await me.json()).toMatchObject({ remaining: 2 });
    expect(await usage("all:day").remaining(30, new Date().toISOString().slice(0, 10))).toBe(29);
    expect(waiting).toHaveLength(1);
  });

  it("is not read at all when they left during the robot check", async () => {
    const leave = new AbortController();
    const openRouter = vi.fn();
    vi.stubGlobal("fetch", async (url: string) => {
      if (!url.includes("siteverify")) return openRouter();
      leave.abort();
      return Response.json({ success: true });
    });
    const e = env();
    const visitor = { "X-Visitor": "11111111-2222-4333-8444-555555555555", "X-Turnstile": "t" };
    await worker.fetch(
      req("/api/recognize", {
        method: "POST",
        headers: visitor,
        signal: leave.signal,
        body: JSON.stringify({ image: "data:image/jpeg;base64,AAAA" }),
      }),
      e,
    );
    expect(openRouter).not.toHaveBeenCalled();
    const me = await worker.fetch(req("/api/me", { headers: visitor }), e);
    expect(await me.json()).toMatchObject({ remaining: 3 });
  });
});

it.each(["turnstile-secret", ""])("limits invite guesses per network and hour with Turnstile key %j", async (key) => {
  const e = env(undefined, "2", { TURNSTILE_SECRET_KEY: key });
  const check = (code: string, ip = "192.0.2.1", read = false) => worker.fetch(req(read ? "/api/recognize" : "/api/me", {
    method: read ? "POST" : "GET",
    headers: { Authorization: "Bearer " + code, "CF-Connecting-IP": ip },
  }), e);
  const now = vi.spyOn(Date, "now").mockReturnValue(0);
  try {
    for (let i = 0; i < 10; i++) {
      expect((await check("abc123")).status).toBe(200);
      expect((await check(i ? "wrong123" : "bad format")).status).toBe(401);
    }
    expect((await check("abc123", undefined, true)).status).toBe(429);
    expect((await check("wrong123")).status).toBe(429);
    expect((await check("wrong123", "192.0.2.2")).status).toBe(401);
    now.mockReturnValue(3600000);
    expect((await check("abc123")).status).toBe(200);
  } finally {
    now.mockRestore();
  }
});
