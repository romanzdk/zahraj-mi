import type { Env } from "./index.ts";

const alphabet = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";
const now = () => Math.floor(Date.now() / 1000);

export function generateCode() {
  let code = "";
  while (code.length < 12) {
    for (const byte of crypto.getRandomValues(new Uint8Array(12))) {
      if (byte >= 256 - (256 % alphabet.length)) continue;
      code += alphabet[byte % alphabet.length];
      if (code.length === 12) break;
    }
  }
  return code.match(/.{4}/g)!.join("-");
}

const positive = (n: unknown, max: number): n is number =>
  typeof n === "number" && Number.isInteger(n) && n > 0 && n <= max;

export async function createVouchers(db: D1Database, body: unknown) {
  if (!body || typeof body !== "object") return null;
  const { songs, count = 1, expiresInDays = 180, note = "" } = body as Record<string, unknown>;
  if (!positive(songs, 1_000_000) || !positive(count, 100) || !positive(expiresInDays, 3650) ||
      typeof note !== "string" || note.length > 120) return null;
  const batch = crypto.randomUUID();
  const created_at = now();
  const expires_at = created_at + expiresInDays * 86400;
  const vouchers = Array.from({ length: count }, () => {
    const code = generateCode();
    return { code, songs, created_at, expires_at, note: note.trim() || null, link: "https://zahrajnoty.cz/#poukaz=" + code };
  });
  const insert = "INSERT INTO vouchers(code,batch_id,songs,note,created_at,expires_at) VALUES (?,?,?,?,?,?)";
  await db.batch(vouchers.map(v => db.prepare(insert).bind(v.code, batch, songs, v.note, created_at, expires_at)));
  return vouchers;
}

export async function balance(db: D1Database, id: string) {
  return (await db.prepare("SELECT songs FROM user_credits WHERE user_id = ?").bind(id).first<number>("songs")) ?? 0;
}

export async function claim(db: D1Database, id: string, value: unknown) {
  if (typeof value !== "string" || value.length > 32) return false;
  const code = value.toUpperCase().replace(/[-\s]/g, "").match(/.{1,4}/g)?.join("-");
  if (!code || code.length !== 14) return false;
  const time = now();
  const result = await db.prepare(
    "UPDATE vouchers SET redeemed_by = ?, redeemed_at = ? WHERE code = ? AND redeemed_at IS NULL AND voided_at IS NULL AND expires_at > ?",
  ).bind(id, time, code, time).run();
  return result.meta.changes > 0;
}

export async function redeem(request: Request, env: Env, id: string) {
  const body = await request.json<{ code?: unknown }>().catch(() => null);
  const limiter = env.USAGE.get(env.USAGE.idFromName("voucher:" + id));
  const attempt = crypto.randomUUID();
  if (!(await limiter.voucherAttempt(attempt))) return Response.json({ error: "voucher_limit" }, { status: 429 });
  if (!(await claim(env.DB!, id, body?.code))) return Response.json({ error: "invalid_voucher" }, { status: 400 });
  await limiter.voucherSuccess(attempt);
  return Response.json({ bonusSongs: await balance(env.DB!, id) });
}

export async function spend(db: D1Database, id: string) {
  const result = await db.prepare("UPDATE user_credits SET songs = songs - 1 WHERE user_id = ? AND songs > 0").bind(id).run();
  return result.meta.changes > 0;
}

export async function refund(db: D1Database, id: string) {
  await db.prepare("UPDATE user_credits SET songs = songs + 1 WHERE user_id = ?").bind(id).run();
}
