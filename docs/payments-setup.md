# Zapnutí plateb

Platby jsou vypnuté (`PAYMENTS_ENABLED = "false"`). Účty, e-maily i databáze už běží, tady jde jen o prodej. Nejdřív všechno vyzkoušej s testovacím Stripe a oddělenou testovací databází. Do Gitu ani do proměnných Vite nedávej tajné hodnoty.

1. V adresáři `worker` spusť `npx wrangler d1 migrations apply zahraj-ucty --remote`. Přidá k účtům sloupce pro platby (`0002_billing.sql`). Dokud jsou platby vypnuté, Worker je nečte, takže na pořadí nasazení nezáleží.
2. Ve Stripe vytvoř tři ceny v CZK podle [společné konfigurace](../worker/src/pricing.ts). Balíček je jednorázový, Učitelka měsíční a Celá MŠ roční. Při změně cen aktualizuj i ID ve Stripe. V portálu povol zrušení na konci období, změnu karty a doklady. Zapni odesílání účtenek a omezení na jedno předplatné na zákazníka. Nastav údaje pro faktury.
3. Přidej [podepsaný webhook](https://docs.stripe.com/webhooks/signature) na `https://api.zahrajnoty.cz/api/billing/webhook`, verze [2025-03-31.basil](https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end). Vyber `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` a `invoice.payment_failed`.
4. V `worker` nastav postupně:

   ```sh
   npx wrangler secret put STRIPE_SECRET_KEY
   npx wrangler secret put STRIPE_WEBHOOK_SECRET
   npx wrangler secret put STRIPE_PRICE_PACK_20
   npx wrangler secret put STRIPE_PRICE_SUB_MONTHLY
   npx wrangler secret put STRIPE_PRICE_SUB_SCHOOL_YEARLY
   ```

5. Zkontroluj, že se ceny vyplatí. Jedno čtení stojí podle měření 0,03–0,08 USD (viz `worker/wrangler.toml`). Balíček to s rezervou pokryje, ale předplatné při plném využití ne: Učitelka může přečíst až 300 stránek měsíčně, Celá MŠ až 10 950 ročně.
6. Zvyš rozpočet OpenRouteru a celkové limity `TOTAL_DAILY_LIMIT` a `TOTAL_MONTHLY_LIMIT`. Výchozích 30 čtení denně a 125 měsíčně platí pro všechny dohromady, jediná školka by je vyčerpala.
7. Přepni `PAYMENTS_ENABLED` v sekci vars na `"true"` a nasaď Worker. Pak nastav v GitHub Actions proměnnou `VITE_PAYMENTS_ENABLED=true` a sestav web. Náhled s atrapami služeb:

   ```sh
   export VITE_AUTH_ENABLED=true VITE_PAYMENTS_ENABLED=true VITE_AI_API_URL=https://ai.invalid
   npm run build
   npm run test:e2e -- e2e/payments.spec.ts --project chromium
   ```

8. Před ostrým spuštěním vyzkoušej tři nákupy, opakování webhooku, fakturu MŠ, selhání čtení, neúspěšnou obnovu a zrušení přes portál. Zkontroluj doručení e-mailů. Neúspěšné odeslání potvrzení vyžaduje ruční kontrolu. Refundace balíčku, vypořádání kreditů a zrušení účtu řeší provozovatel ručně. Po prvním prodeji nevypínej zpracování webhooků ani přístup platícím uživatelům.

## Podklady k návrhu podmínek

Autor implementace porovnal identifikaci a prohlášení o DPH s `pohadky/src/config/app.ts`, strukturu s `pohadky/src/app/podminky/page.tsx` a popis služby s kódem této větve. Údaje z rejstříků, smlouvy se zpracovateli ani nastavení externích služeb neověřil. Spotřebitelská část vychází z [průvodce ČOI](https://coi.gov.cz/pro-spotrebitele/spotrebitelsky-pruvodce/) a [postupu ADR](https://coi.gov.cz/informace-o-adr/casto-kladene-otazky-adr/). Plná refundace do 14 dnů i po zahájení čtení, sdílená školní schránka a oznámení změn 30 dnů předem jsou návrhy obchodních pravidel. Před prodejem potvrď tyto závazky, aktuální verzi podmínek, předání smlouvy na trvalém nosiči, postup online odstoupení a pravidla uchování a předávání osobních údajů s právníkem.
