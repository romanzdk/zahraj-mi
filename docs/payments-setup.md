# Zapnutí plateb

Platby jsou vypnuté (`PAYMENTS_ENABLED = "false"`). Účty, e-maily i databáze už běží, tady jde jen o prodej. Nejdřív všechno vyzkoušej s testovacím Stripe a oddělenou testovací databází. Do Gitu ani do proměnných Vite nedávej tajné hodnoty.

1. V adresáři `worker` spusť `npx wrangler d1 migrations apply zahraj-ucty --remote`. Přidá sloupce k účtům a tabulky objednávek, odstoupení a rezervací (`0004_billing.sql`). Migrace navazuje na bezplatné poukazy z `0003_vouchers.sql`. Spusť ji před nasazením Workeru i při vypnutých platbách, protože uplatnění kontroluje zneplatnění kódu.
2. Ve Stripe vytvoř čtyři ceny v CZK podle [společné konfigurace](../worker/src/pricing.ts). Balíček i Dárkový poukaz mají každý vlastní jednorázovou cenu 89 Kč za 20 písniček, Učitelka měsíční a Celá MŠ roční. Při změně cen aktualizuj i ID ve Stripe. V portálu povol zrušení na konci období, změnu karty a doklady. Zapni odesílání účtenek a omezení na jedno předplatné na zákazníka. Vyplň údaje prodávajícího (jméno, sídlo, IČO, kontakt); patička faktury s IČO a údaje školky se posílají z aplikace.
3. Přidej [podepsaný webhook](https://docs.stripe.com/webhooks/signature) na `https://api.zahrajnoty.cz/api/billing/webhook`, verze [2025-03-31.basil](https://docs.stripe.com/changelog/basil/2025-03-31/deprecate-subscription-current-period-start-and-end). Vyber `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, `invoice.payment_failed` a `charge.refunded`.
4. V `worker` nastav postupně:

   ```sh
   npx wrangler secret put STRIPE_SECRET_KEY
   npx wrangler secret put STRIPE_WEBHOOK_SECRET
   npx wrangler secret put STRIPE_PRICE_PACK_20
   npx wrangler secret put STRIPE_PRICE_GIFT_20
   npx wrangler secret put STRIPE_PRICE_SUB_MONTHLY
   npx wrangler secret put STRIPE_PRICE_SUB_SCHOOL_YEARLY
   ```

5. Zkontroluj, že se ceny vyplatí. Jedno čtení stojí podle měření 0,03–0,08 USD (viz `worker/wrangler.toml`). Balíček to s rezervou pokryje. Předplatné Učitelka i Celá MŠ má 60 stránek za měsíc, při plném využití tedy nejvýš asi 4,80 USD měsíčně. Limity jsou v `worker/src/pricing.ts`.
6. Platící mají vlastní limity `PAID_DAILY_LIMIT` (100) a `PAID_MONTHLY_LIMIT` (1000 čtení dohromady, nejvýš asi 80 USD), oddělené od 30 čtení denně a 125 měsíčně pro ostatní. Zvyš podle nich měsíční limit klíče u OpenRouteru. Když se limit naplní, přijde ti e-mail.
7. Přepni `PAYMENTS_ENABLED` v sekci vars na `"true"` a nasaď Worker. Pak nastav v GitHub Actions proměnnou `VITE_PAYMENTS_ENABLED=true` a sestav web. Náhled s atrapami služeb:

   ```sh
   export VITE_AUTH_ENABLED=true VITE_PAYMENTS_ENABLED=true VITE_AI_API_URL=https://ai.invalid
   npm run build
   npm run test:e2e -- e2e/payments.spec.ts --project chromium
   ```

8. Před ostrým spuštěním vyzkoušej s testovacím Stripe:
   - čtyři nákupy, u školky zkontroluj na faktuře název, sídlo, IČO a patičku, i na faktuře za další období,
   - smlouvu v e-mailu: přijde před zapnutím nákupu, a když odeslání selže (třeba s neplatným `RESEND_API_KEY`), nákup čeká a po opravě ho do hodiny zapne `crons` z `wrangler.toml`,
   - odstoupení u balíčku i předplatného: peníze se vrátí, předplatné hned skončí a přijde potvrzení,
   - opakování webhooku, selhání čtení, neúspěšnou obnovu a zrušení přes portál.

   Po prvním prodeji nevypínej zpracování webhooků ani přístup platícím.

## Co zůstává na ruční vyřízení

O všem z prvních dvou bodů ti přijde e-mail.

- Odstoupení, které nejde vyřídit samo: organizace, neznámá objednávka, jiný e-mail než u nákupu nebo víc než 20 dní od zaplacení (14 dnů ze zákona a rezerva na víkendy a svátky). Přijetí se zákazníkovi potvrdí hned, výsledek mu napiš.
- Smlouva, potvrzení nebo vrácení peněz, které se opakovaně nedaří. Server to zkouší každou hodinu.
- Dárkový poukaz platí 6 kalendářních měsíců od zaplacení. Kupující dostane se smlouvou odkaz, kód a PDF. Při chybě odeslání hodinová úloha použije stejný kód. Ověř v testu uplatnění na jiném účtu, 20 čtení bez expirace a odmítnutí druhého pokusu.
- Odstoupení s automatickým vrácením zneplatní nepoužitý poukaz hned, i když Stripe platbu vrátí až při opakovaném pokusu. Totéž udělá webhook po úplném vrácení ve Stripe. U uplatněného poukazu ověř oznámení na `ADMIN_EMAIL` (jinak e-mail prodávajícího). Vyřiď odstoupení ručně ve lhůtě podle podmínek, zkontroluj čtení a před vrácením ověř, zda už platba nebyla vrácena ve Stripe.
- Peníze vrácené ručně ve Stripe: balíček se zavře sám, předplatné musíš ve Stripe také zrušit.
- Zrušení účtu a mazání zaplacených objednávek a odstoupení 3 roky po konci smlouvy. Samy se mažou jen nezaplacené objednávky po 30 dnech.

## Podklady k návrhu podmínek

Autor implementace porovnal identifikaci a prohlášení o DPH s `pohadky/src/config/app.ts`, strukturu s `pohadky/src/app/podminky/page.tsx` a popis služby s kódem této větve. Údaje z rejstříků, smlouvy se zpracovateli ani nastavení externích služeb neověřil. Spotřebitelská část vychází z [průvodce ČOI](https://coi.gov.cz/pro-spotrebitele/spotrebitelsky-pruvodce/) a [postupu ADR](https://coi.gov.cz/informace-o-adr/casto-kladene-otazky-adr/). Plná refundace do 14 dnů i po zahájení čtení, sdílená školní schránka a oznámení změn 30 dnů předem jsou návrhy obchodních pravidel. Před prodejem potvrď tyto závazky, aktuální verzi podmínek, podobu smlouvy v e-mailu a stránky pro odstoupení a pravidla uchování a předávání osobních údajů s právníkem.
