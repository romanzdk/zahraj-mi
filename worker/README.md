# AI note reading

This Cloudflare Worker reads the notes for the web app. It keeps the OpenRouter key, checks for robots and
limits how much is read, because every photo costs money.

```mermaid
flowchart LR
  browser[Browser] -->|photo and robot check, or invite code| worker[Worker]
  worker -->|melody as JSON| browser
  worker -->|zero data retention| model[AI model via OpenRouter]
  worker --> turnstile[Turnstile: is it a person?]
  worker --> kv[(KV: invite codes)]
  worker --> counters[(Durable Objects: counters)]
  worker --> d1[(D1 in the EU: accounts, sessions, daily sums)]
  worker --> resend[Resend: sign-in e-mails]
  worker --> google[Google: sign-in]
  worker <-->|only when payments are on| stripe[Stripe: payments]
  owner[Owner] -->|prehled.html| worker
```

- **Everybody** gets `FREE_LIMIT` songs (3) per browser, without signing up. The browser makes up a random id, so
  clearing the site data gives new songs; that is why there are also the limits below.
- **People with an account** get `ACCOUNT_LIMIT` more songs (3), counted per account.
- **Paying people** (payments are off, see [the setup](../docs/payments-setup.md)) read from their pack or up to 60 pages a month
  of their subscription (`src/pricing.ts`), with their own `PAID_DAILY_LIMIT` (100) and `PAID_MONTHLY_LIMIT` (1000) for all of them together.
- **Invited people** have a code, no robot check and `DAILY_LIMIT` readings (20) a day.
  After 10 failed checks per network (IPv4 address or IPv6 /64) in a UTC hour, all codes return 429 until the next hour.
- **Cost control:** `IP_DAILY_LIMIT` readings (10) a day from one address without a code, and for everybody together,
  invited people included, `TOTAL_DAILY_LIMIT` (30) a day and `TOTAL_MONTHLY_LIMIT` (125) a month, about 10 USD. Counted atomically in Durable
  Objects, so parallel requests cannot slip past. **Set a monthly limit of 10 USD on the OpenRouter key too**; it is the
  hard stop. A failed reading (or one the visitor left, when Cloudflare reports it) is given back to the person,
  but stays in the count of the address and in the total. A photo where at least a third of the measures had to be guessed is given back too, but never two in a row.
- **Model:** `MODEL` and `REASONING_EFFORT` in wrangler.toml, `openai/gpt-6.2-sol` with low effort: $0.03 for a small image, $0.06 measured for a 9 Mpx photo; 12–24 s.
- **What is sent:** the whole photo plus overlapping strips of it, enlarged. The model reads small noteheads
  much better from the enlarged strips.
- **Privacy:** OpenRouter is called with `provider.zdr = true` and `data_collection = "deny"`. The Worker never stores
  or logs the image. IP addresses are stored only as a keyed hash. Counters delete themselves: per browser 365 days after
  the last reading, per address and invite after 3 days.

## Setup (once)

```bash
cd worker
npm ci
npx wrangler login
npx wrangler kv namespace create zahraj-mi-ai   # put the printed id into wrangler.toml
npx wrangler secret put OPENROUTER_API_KEY      # a key with a monthly limit of 10 USD
npx wrangler secret put TURNSTILE_SECRET_KEY    # from the Turnstile widget, see below
npm run deploy                                  # prints https://zahraj-mi-ai.<account>.workers.dev
```

Robot check: in the Cloudflare dashboard add a Turnstile widget (mode *Managed*) for the host name of the site, put its
site key into `TURNSTILE_SITE_KEY` in wrangler.toml and its secret into `TURNSTILE_SECRET_KEY`. Without them only invited
people can read.

Some settings are also written in texts: `FREE_LIMIT` (3) and `ACCOUNT_LIMIT` (3) in `src/i18n.ts`, `index.html` and `public/privacy.html`, and the
maker of `MODEL` in `ai.notice`, `public/privacy.html` and `PROVIDERS` in `src/index.ts`. Change them together.

Then set the repository variable `AI_API_URL` (Settings → Secrets and variables → Actions → Variables)
to the Worker URL and re-run the CI on `main`. Without it the site cannot read photos.

## Overview for the owner

`prehled.html` shows the limits, what the OpenRouter key has cost, readings per day, accounts and invites. It only reads.
Only the account whose e-mail is in `ADMIN_EMAIL` sees it, and gets a link to it in the account dialog:
`npx wrangler secret put ADMIN_EMAIL`. Daily sums are in the table `readings` (`migrations/0002_stats.sql`).

## Accounts

Signing in (a link by e-mail, or Google) is optional and gives `ACCOUNT_LIMIT` more songs. The session is a cookie, so the
Worker must run on the same site as the page: `api.zahrajnoty.cz` in wrangler.toml, created by `npm run deploy`.

```bash
npx wrangler d1 create zahraj-ucty --jurisdiction eu    # once; put the printed id into wrangler.toml
npx wrangler d1 migrations apply zahraj-ucty --remote
openssl rand -base64 48 | npx wrangler secret put SESSION_SECRET   # changing it signs everybody out
npx wrangler secret put RESEND_API_KEY                  # a key that may only send, for zahrajnoty.cz
npx wrangler secret put GOOGLE_CLIENT_ID
npx wrangler secret put GOOGLE_CLIENT_SECRET
```

- **Resend:** add the domain `zahrajnoty.cz` and put the DNS records it shows into Cloudflare.
- **Google:** create an OAuth client (*Web application*) with the redirect
  `https://api.zahrajnoty.cz/api/auth/google/callback` and the scopes `openid` and `email`.
- **Page:** set the repository variables `AI_API_URL=https://api.zahrajnoty.cz` and `VITE_AUTH_ENABLED=true`, then re-run
  the CI on `main`. Without the second one the page does not offer signing in; that is also the way to turn it off.

## Updating

CI does not deploy the Worker, and a merge to `main` publishes the site at once. When a change touches both, run
`npm run deploy` here first and merge after that: the Worker keeps serving the older page. Before deploying a change with a new
file in `migrations/`, run `npx wrangler d1 migrations apply zahraj-ucty --remote`.

## Running locally

Put this into `worker/.dev.vars` (the Turnstile secret is Cloudflare's public test key, which lets everybody through):

```
OPENROUTER_API_KEY=...
TURNSTILE_SECRET_KEY=1x0000000000000000000000000000000AA
TURNSTILE_SITE_KEY=1x00000000000000000000AA
```

Then `npx wrangler dev` serves the Worker on <http://localhost:8787>.

## Inviting people

```bash
npm run invite -- "Jana Nováková"
```

It prints the `wrangler kv key put` command that stores the code, the link to send
(`https://zahrajnoty.cz/#kod=…`, the app stores the code and removes it from the address bar)
and the command that revokes it.

## Results

GPT 6.2 Sol with low effort was picked in December 2026: in a small test it matched every hand transcription, on the blurry
photo too, for less money than Opus.

The older comparison (2026-11-25, 6 Czech songbook photos, private test set), including homr, which the app used before:

Similarity = share of melody pitches matching a hand transcription (edit distance).

| Photo | homr (in the browser) | Opus 5.5, page only | Sonnet 5.5, page + strips* | **Opus 5.5, page + strips** |
|---|---|---|---|---|
| Vánoční (464 px, blurry) | 74 % | 36 % | 45 % | **97 %** |
| U stromečku | 100 % | 100 % | | 100 % |
| Štědrej večer | 100 % | 100 % | | 100 % |
| Zelená se louka | 100 % | 100 % | | 100 % |
| Cost for all 6 photos | $0 | $0.31 | | $0.46 |
| Time per photo | 95–145 s (CI CPU) | 8–32 s | | 9–41 s |

\* Sonnet was only tried on Vánoční, with staff crops cut by hand.

## Measuring a model

```bash
node scripts/eval-images.mjs eval-results/images   # 14 test pictures with known notes
OPENROUTER_API_KEY=... EFFORT=low npm run eval -- eval-results/images openai/gpt-6.2-sol,anthropic/claude-sonnet-5.5
```

The pictures are drawn from folk songs and invented tunes and then tilted, shaded, blurred, shrunk or partly covered.
`<name>.json` next to a picture holds the right notes and the hidden measures. Real photos can have `<name>.txt` with the
expected MIDI pitches instead. The report is `eval-results/summary.md`; `RESCORE=1` recounts saved answers for free.

One run of GPT 6.2 Sol, low effort, 2026-12-29, before and after the prompt learned to admit what it cannot read:

| 14 drawn pictures | Before | After |
|---|---|---|
| Readings that ended with an error | 2 | 0 |
| Pitches right | 98 % (of 12 read) | 100 % |
| Wrong or hidden measures marked as a guess | 3 of 10 | 9 of 9 |
| Right measures marked for nothing | 0 | 12 (all of the very blurry picture) |
| Cost | $0.25 | $0.30 |

On 6 real photos both prompts matched all 4 hand transcriptions, and the new one marked no measure.
