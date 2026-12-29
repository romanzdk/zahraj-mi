import { commitment, cost, label, tiers, type Plan } from "./pricing.ts";

export const SITE = "https://zahrajnoty.cz/";
export const SELLER = {
  name: "Roman Žydyk",
  ico: "09680357",
  address: "č. p. 380, 257 24 Chocerady",
  email: "romanzdk@gmail.com",
  phone: "+420 773 585 878",
};

export const details = (plan: Plan): string =>
  plan === "free"
    ? `${tiers.free.songs} písničky bez registrace a další ${tiers.free.songs}, když se přihlásíš. Bez platební karty.`
    : commitment(plan) + (plan === "sub_school_yearly" ? " Faktura pro MŠ." : "");

const tariffs = () =>
  (Object.keys(tiers) as Plan[]).map((p) => `<li><strong>${label(p)} · ${cost(p)}</strong> — ${details(p)}</li>`).join("");

/** The terms as HTML: podminky.html shows them and the contract sent to the buyer repeats them in full. */
export const terms = (): string => `<h2>1. Kdo službu provozuje</h2>
<p>Jsem ${SELLER.name}, IČO ${SELLER.ico}, sídlo ${SELLER.address}. Nejsem plátce DPH.
Napiš mi na <a href="mailto:${SELLER.email}">${SELLER.email}</a> nebo volej na <a href="tel:+420773585878">+420 773 585 878</a>.
Na tuto adresu nebo e-mail můžeš poslat i reklamaci či odstoupení.</p>
<h2>2. Co aplikace umí</h2>
<p>Z fotky nebo PDF přečte umělá inteligence noty. Můžeš si přehrát melodii s doprovodem, vybrat lidovou písničku nebo uložit MP3. Potřebuješ aktuální prohlížeč se zvukem a pro čtení not připojení k internetu na vlastní náklady. AI může splést tón, rytmus nebo text. Výsledek před použitím zkontroluj. Tím nejsou omezená tvá práva při vadě.</p>
<p>Nahrávej jen noty, které smíš takto použít. Musíš mít právo pořídit jejich kopii a nechat ji zpracovat touto službou včetně zapojených poskytovatelů AI. Koupě zpěvníku ani výuka ve školce samy o sobě takové právo nezaručují. Před sdílením odkazu, MP3 nebo veřejným použitím si ověř i práva k úpravě a textu. Export sám o sobě nedává licenci k cizím dílům.</p>
<h2>3. Účet</h2>
<p>Pro placené čtení se přihlas jednorázovým odkazem z e-mailu nebo přes Google. Používej vlastní údaje, chraň přístup do schránky, nepředávej přihlašovací odkazy a neobcházej limity ani neautomatizuj čtení. Školka může použít společnou školní schránku s oprávněným přístupem pro své učitele. Každý, kdo se do účtu dostane, vidí i doklady a může spravovat platby, proto přístup dej jen pověřeným osobám. Když někdo odejde, odeber mu přístup do schránky a v účtu zvol „Odhlásit všude“. Při podezření na zneužití mi ihned napiš. Podrobnosti najdeš v <a href="${SITE}privacy.html">ochraně údajů</a>.</p>
<h2>4. Ceny a tarify</h2>
<p>Všechny ceny jsou konečné v českých korunách. Jedno čtení znamená jednu úspěšně přečtenou stránku, i když je v PDF více stránek. PDF může mít nejvýše 4 strany. Když další strana selže, předchozí úspěšné strany se počítají. Pokud ti čtení odečtu a výsledek nedostaneš, napiš mi a čtení ti vrátím.</p>
<ul>${tariffs()}</ul>
<h2>5. Objednávka, platba a doklady</h2>
<p>V účtu vyber tarif, před potvrzením ve Stripe zkontroluj cenu, období a fakturační údaje. Chyby oprav nebo se vrať zpět. Potvrzením platby objednáváš s povinností zaplatit. Smlouvu v češtině uzavíráme přijetím platby. Hned potom ti e-mailem pošlu potvrzení s celým zněním smlouvy a těchto podmínek a teprve pak se nákup zapne. Doklad pošle Stripe. Když nakupuješ za školku nebo jinou organizaci, vyplň v účtu její název, sídlo a IČO, budou na faktuře. Objednat za ni smí jen ten, kdo ji může zastupovat. Údaje z karty zpracovává Stripe. Podmínky si můžeš vytisknout nebo uložit jako PDF, kopii sjednané verze ti na požádání pošlu.</p>
<h2>6. Předplatné</h2>
<p>Předplatné sjednáváme na dobu neurčitou. Měsíční a roční předplatné se automaticky obnovuje za sjednanou cenu na další měsíc nebo rok a Stripe strhne platbu z uložené karty. Před další platbou můžeš kdykoli v účtu zvolit „Správa plateb a předplatného“ a ve Stripe obnovu zrušit. Zaplacené období doběhne a konec obnovy ti potvrdím e-mailem. Při nezaplacení se placený přístup pozastaví. Denní limit se obnovuje o půlnoci UTC a nepřevádí se.</p>
<h2>7. Balíček, poukaz a kredity</h2>
<p>Kredity nevyprší. Kredit se odečte až po úspěšném čtení. Při chybě se rezervace uvolní. Přehrávání, doprovod, export ani zpěvník nic neodečítají. Máš-li víc balíčků, čerpá se nejdřív z nejstaršího. Po dobu aktivního předplatného kredity zůstávají stranou, a to i při vyčerpání měsíčního limitu. Měsíční limit předplatného se počítá po měsících předplatného, ne podle kalendáře, a nevyčerpaná čtení se do dalšího měsíce nepřevádějí. Když předplatné skončí nebo se kvůli neuhrazené platbě pozastaví, použijí se nejdřív zbylá čtení zdarma a potom kredity z balíčku a nakonec čtení z poukazu.</p>
<p>Dárkový poukaz pošlu kupujícímu e-mailem jako kód, odkaz a PDF k vytištění. Platí 6 měsíců od zaplacení do okamžiku uvedeného v e-mailu. Předej obdarovanému jen poukaz, smlouvu si nech. Kód může jednou uplatnit první přihlášený uživatel, který jej zadá nebo otevře odkaz a uplatnění potvrdí. Po uplynutí platnosti kód nelze použít. Připsaná čtení nevyprší.</p>
<h2>8. Dodání a odstoupení do 14 dnů</h2>
<p>Na tvou výslovnou žádost zpřístupním digitální službu v účtu hned, jak ti po zaplacení odejde e-mail se smlouvou. Pokud se tak nestane, napiš mi, abych přístup zajistil. Spotřebitel může bez udání důvodu odstoupit do 14 dnů od uzavření smlouvy, i když už začal číst. Po úplném poskytnutí služby na tvou výslovnou žádost zákonné právo odstoupit zaniká. I tehdy ti ale ve stejné lhůtě vrátím celou cenu, třeba i po využití všech čtení z balíčku. Zákon při odstoupení po zahájení služby počítá s poměrnou úhradou za už poskytnutou část, té se vzdávám. Nejrychlejší je tlačítko <a href="${SITE}odstoupeni.html">Odstoupit od smlouvy</a> v patičce webu nebo v účtu u nákupu. Přijetí ti hned potvrdím e-mailem včetně obsahu, data a času. Stačí ale i jakékoli jednoznačné oznámení odeslané ve lhůtě e-mailem nebo poštou. Formulář níže je dobrovolný. Přístup z dané objednávky ukončím, zastavím její další platby a bez zbytečného odkladu, nejpozději do 14 dnů od odstoupení vrátím celou platbu stejným způsobem bez poplatku, pokud se nedohodneme jinak. Ostatní nákupy ti zůstanou. Delší zákonné lhůty tím nejsou dotčené. Školka jako právnická osoba není spotřebitelem a právo odstoupit bez důvodu nemá.</p>
<p>Při odstoupení kupujícího nebo vrácení celé platby dosud neuplatněný poukaz zneplatním. Pokud už někdo poukaz uplatnil, vyřídím vrácení peněz a připsaná čtení individuálně. Tím se nemění práva ani lhůty uvedené výše.</p>
<h3>Vzorový formulář pro odstoupení</h3>
<blockquote>Adresát ${SELLER.name}, ${SELLER.address}, ${SELLER.email}<br>
Oznamuji, že odstupuji od smlouvy o poskytnutí služby Zahraj noty.<br>
Tarif …<br>Datum objednání …<br>
Jméno a příjmení …<br>Adresa …<br>Datum …<br>Podpis (jen při zaslání na papíře) …<br>
Číslo objednávky a e-mail účtu (nepovinné, usnadní dohledání) …</blockquote>
<h2>9. Vady, reklamace a řešení sporů</h2>
<p>Odpovídám za to, že služba funguje podle smlouvy, a zajistím potřebné aktualizace včetně bezpečnostních. U průběžné služby odpovídám za vady po celou dobu poskytování, u jednorázového digitálního plnění může spotřebitel vytknout vadu projevenou do dvou let od zpřístupnění. U balíčku se tato doba počítá pro každé čtení zvlášť. Když službu nezpřístupním bez zbytečného odkladu ani po tvé výzvě, můžeš odstoupit.</p>
<p>Napiš mi, co nefunguje, kdy k tomu došlo, jak tě kontaktovat a jaké řešení žádáš. Přijetí i výsledek písemně potvrdím. Vadu zdarma odstraním v přiměřené době bez značných obtíží. Pokud oprava není možná, nepomůže, vada se opakuje nebo je závažná, můžeš za zákonných podmínek žádat přiměřenou slevu nebo u významné vady odstoupit. Účelně vynaložené náklady oprávněné reklamace ti nahradím.</p>
<p>Pokud se spolu nedohodneme, může spotřebitel do jednoho roku od prvního uplatnění nároku u mě podat návrh na <a href="https://coi.gov.cz/informace-o-adr/">mimosoudní řešení sporu u České obchodní inspekce</a>. České obchodní inspekci můžeš poslat i podnět ke kontrole, ten ale sám nevyřeší tvůj nárok na peníze. Právo obrátit se na soud zůstává.</p>
<h2>10. Zrušení účtu a změny</h2>
<p>O zrušení účtu požádej ze své přihlášené adresy. Ověřím žádost, zastavím další obnovování a před smazáním se domluvíme na vypořádání zbylých kreditů a zaplaceného období. Bez dohody ti zaplacené nároky neodeberu. Kredity nepropadnou kvůli neaktivitě. Písně uložené v prohlížeči smažeš přímo na zařízení. Při zneužití mohu přístup dočasně omezit a vysvětlím ti důvod.</p>
<p>Podmínky mohu upravit kvůli změnám služby, cen nebo zákona. Změny pro běžící předplatné oznámím alespoň 30 dnů předem e-mailem. Novou cenu nebo podmínky u běžící smlouvy uplatním jen po tvém výslovném souhlasu, mlčení není souhlas. Výjimkou je změna, kterou přímo vyžaduje zákon. Bez souhlasu novou částku nestrhnu a předplatné můžeš bezplatně ukončit. Již zaplacené nároky a povinná práva spotřebitele zůstávají zachována. Smlouva se řídí českým právem.</p>`;
