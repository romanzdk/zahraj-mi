import { now, type AccountEnv } from "./auth.ts";

export class StripeError extends Error {
  constructor(
    readonly status: number,
    readonly code?: string,
  ) {
    super(`Stripe answered ${status} ${code ?? ""}`.trim());
  }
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

export async function stripe<T>(
  env: AccountEnv,
  path: string,
  data?: Record<string, string> | "DELETE",
  idempotency?: string,
): Promise<T> {
  const headers = new Headers({
    Authorization: "Bearer " + env.STRIPE_SECRET_KEY,
    "Stripe-Version": "2025-03-31.basil",
  });
  if (idempotency) headers.set("Idempotency-Key", idempotency);
  const response = await fetch("https://api.stripe.com/v1/" + path, {
    headers,
    method: data === "DELETE" ? data : data ? "POST" : "GET",
    body: typeof data === "object" ? new URLSearchParams(data) : undefined,
    signal: AbortSignal.timeout(10_000),
  });
  if (!response.ok) {
    const answer = await response.json<{ error?: { code?: string } }>().catch(() => null);
    throw new StripeError(response.status, answer?.error?.code);
  }
  return response.json<T>();
}
