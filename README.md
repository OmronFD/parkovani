# Parkování Dock 3 / Dock 4

Webová aplikace (PWA) pro rezervaci 10 parkovacích míst. Běží na GitHub Pages,
data a přihlášení zajišťuje Firebase (plán Spark zdarma). Celé rozhraní je česky.

- **Místa:** Dock 3 (hlavní budova) 255–259, Dock 4 (vedlejší budova) 378–382.
  Stání 258 a 259 jsou vyhrazená pro manažery: **administrátoři je zapisují vždy** (mají je volná, jen
  lehce fialově odlišená), běžný uživatel je zabere, až když je administrátor na konkrétní den uvolní
  (v **Detaily** na tom stání: „Uvolnit stání pro všechny zaměstnance“).
- **Administrátor zapíše rezervaci na kteréhokoli uživatele** (v **Detaily** vybere „Zapsat na zaměstnance“;
  seznam se bere z kolekce `users`) nebo napíše jméno někoho bez účtu. Uživatel pak rezervaci vidí jako svou
  a může ji zrušit.
- **Rezervace na 2 kliky:** klik na volné políčko, klik na **Odeslat** (pro mě, celý den).
  **Detaily** = zákazník, dopoledne / odpoledne. Vlastní rezervace: **Zrušit** / **Upravit**.
- **Okno pro uživatele:** první 3 pracovní dny od dneška (bez víkendů a státních svátků ČR),
  počítáno v časovém pásmu Europe/Prague. Administrátor může zapisovat na jakýkoli den.
- **Mimořádné rezervace:** dál než běžné okno (pracovní dny až 90 dní dopředu) může uživatel žádat
  s povinným **popisem**; schvaluje je administrátor (ve Správě mají **!** a popis). Nejvýš **3 současně
  otevřené** na uživatele (počítají se i zákazníci, proběhlé ne). Dny za oknem se na hlavní obrazovce
  listují šipkou ›.
- **Jedna rezervace „pro mě“ na den:** na jeden den si uživatel nevezme dvě místa pro sebe;
  zákazníků může mít víc.
- **Stavy:** uživatel zapisuje jako „čeká“, administrátor rovnou „potvrzeno“.
  Úprava vlastní rezervace stav nemění.

## Struktura

| Soubor | Účel |
|---|---|
| `index.html`, `css/styl.css` | Rozhraní (mobil první, vše na jedné obrazovce) |
| `js/app.js` | Logika obrazovek |
| `js/data.js` | Čtení a zápis ve Firestore (transakce) |
| `js/datum.js`, `js/svatky.js` | Pražské datum, pracovní dny, svátky |
| `js/mista.js` | Místa a docky |
| `js/firebase.js` | Načtení Firebase SDK z CDN (verze 13.5.1) |
| `js/firebase-config.js` | **Konfigurace projektu – doplníte vy** |
| `firestore.rules` | Pravidla Firestore – vynucují vše na serveru |
| `tests/pravidla.test.mjs` | Testy pravidel v emulátoru |
| `manifest.json`, `sw.js`, `icons/` | Instalace na plochu, offline spuštění |

Aplikace nemá build krok: na GitHub Pages se nahrávají soubory tak, jak jsou.

## Datový model (Cloud Firestore)

- `users/{uid}` – `role` (`admin` | `user`), `jmeno`. Zakládá jen správce v konzoli; aplikace je měnit nesmí.
- `rezervace/{den}_{misto}_{pulka}` – jedna půlka dne. Pole: `den` (`RRRR-MM-DD`), `misto`, `pul`
  (`dopoledne` | `odpoledne`), `cast` (`dopoledne` | `odpoledne` | `cely_den`), `uid`, `jmeno`,
  `stav` (`ceka` | `potvrzeno`), `vytvoreno`, `typ` (`zamestnanec` | `zakaznik`), `zakaznik`.
  Celý den = dva dokumenty s `cast = 'cely_den'`. Pevné ID dokumentu zaručí, že stejnou půlku
  nejde obsadit dvakrát ani při souběžném zápisu.
- `jedno/{den}_{uid}` – značka „uživatel má na tento den rezervaci pro sebe“ (číslo místa). Zajišťuje, že
  si běžný uživatel nezarezervuje na jeden den dvě místa pro sebe (ani při souběhu); rezervací pro zákazníky
  může mít víc a administrátoři omezení nemají. Značku zapisuje a maže aplikace spolu s rezervací.
- `zvlastni/{uid}_{1|2|3}` – tři „přihrádky“ mimořádných rezervací uživatele (den a místo). Pevné ID zaručí
  nejvýš 3 současně otevřené; přihrádku lze přepsat, až když její den uplynul nebo rezervace zmizela.
  Mimořádná rezervace má v `rezervace` navíc `popis` a `slot` (číslo přihrádky).
- `odblokovano/{den}_{misto}` – uvolněné stání manažera na daný den (zapisuje administrátor).
- `nastaveni/mista` – volitelně popisky vyhrazených stání, např. `vyhrazena: { "258": "<příjmení>", "259": "<příjmení>" }`.

## Ruční kroky (udělejte jednou)

### 1. Projekt Firebase
1. Otevřete <https://console.firebase.google.com> → **Přidat projekt**. Google Analytics není potřeba.
   Plán zůstane **Spark** (zdarma).
2. **Build → Authentication → Začít → Sign-in method → E-mail/heslo → Povolit.**
3. **Authentication → Settings → Authorized domains → Přidat doménu:** `<váš-github-účet>.github.io`.
4. **Build → Firestore Database → Vytvořit databázi** → umístění `eur3 (europe-west)` nebo
   `europe-central2` (Varšava) → **produkční režim**.
5. **Nastavení projektu (⚙) → Obecné → Vaše aplikace → Web (`</>`)** → zaregistrujte aplikaci
   (Firebase Hosting nezaškrtávejte) a hodnoty z „Konfigurace SDK“ zkopírujte do
   `js/firebase-config.js`.

### 2. Pravidla Firestore
Ve **Firestore Database → Pravidla** vložte obsah souboru `firestore.rules` a klikněte **Publikovat**.
(Nebo s Firebase CLI: `npx firebase deploy --only firestore:rules --project <id-projektu>`.)

### 3. Uživatelé a administrátoři
Pro každého z 18 lidí:
1. **Authentication → Users → Přidat uživatele** (e-mail + počáteční heslo). Zkopírujte jeho **User UID**.
2. **Firestore Database → Data → Zahájit kolekci** `users` → **ID dokumentu = User UID** → pole:
   - `role` (string): `admin` pro tři správce (generální ředitel, obchodní ředitel a správce aplikace);
     `user` pro ostatní,
   - `jmeno` (string): příjmení, jak se má zobrazovat v kalendáři.
3. Doporučeno: uživatel si heslo změní přes odkaz **Zapomněli jste heslo?** na přihlašovací obrazovce.

Volitelně dokument `nastaveni/mista` s polem `vyhrazena` (map): `258` → příjmení obchodního ředitele, `259` → příjmení generálního ředitele
(jinak se u stání zobrazí „Vyhrazeno“).

### 4. GitHub Pages
1. Vytvořte na GitHubu repozitář a nahrajte do něj obsah této složky
   (`.gitignore` vynechá Excel, složku `navrh/` a `node_modules/`).
2. Repozitář → **Settings → Pages → Build and deployment → Source: Deploy from a branch** →
   **Branch: `main`**, složka **`/ (root)`** → **Save**.
3. Za 1–2 minuty běží aplikace na `https://<účet>.github.io/<repozitář>/` (HTTPS je automaticky).
   GitHub Pages z **privátního** repozitáře vyžaduje placený plán GitHub; u veřejného repozitáře
   je kód (ne data) veřejně čitelný.
4. Na telefonu otevřete adresu v Chrome (Android) nebo Safari (iPhone) → **Přidat na plochu / Instalovat**.

Po každé změně souborů aplikace zvyšte `VERZE` v `sw.js`, aby si nainstalované aplikace stáhly novou verzi.

### 5. Každý rok: svátky
Seznam státních svátků je v `js/svatky.js` **a** ve `firestore.rules` (funkce `svatkyRoku()`), nyní pro roky
2026–2030. V pravidlech jsou svátky jako čísla dnů od 1. 1. 1970 (kvůli limitu výpočtu v pravidlech).
Při doplnění upravte `js/svatky.js`, funkci pro pravidla vygenerujte příkazem
`node nastroje/svatky-pravidla.mjs`, vložte ji do `firestore.rules` místo staré, spusťte testy
a pravidla znovu publikujte.

## Kvóty Firebase (plán Spark) a velikost dat

Bezplatná kvóta Cloud Firestore podle oficiální dokumentace (firebase.google.com/docs/firestore/quotas):
1 GiB dat, 50 000 čtení, 20 000 zápisů a 20 000 mazání denně, 10 GiB přenosu měsíčně. Odhad pro ~18 lidí
(údaje v dokumentaci jsou přesné, počty použití jsou odhad; skutečnost sledujte ve Firebase konzoli v záložce
**Usage**):

| Položka | Odhad | Limit |
|---|---|---|
| Data za rok (každý pracovní den plně obsazeno, 20 dokumentů × ~3 KB + značky) | ~20 MB | 1 GiB |
| Čtení za den (každý ~10× otevře aplikaci, občas týden a listování; vč. čtení pravidel) | 6 000 – 20 000 | 50 000 |
| Zápisy za den (rezervace + značky + potvrzení) | do ~300 | 20 000 |
| Přenos za měsíc | < 1 GiB | 10 GiB |

Dokumenty se po proběhlém dni nemažou, ale i při plném obsazení to je desítky let. Čtení zvyšují hlavně
administrátoři: odběr „čeká na potvrzení“ čte **všechny** nepotvrzené rezervace i staré, proto proběhlé
nepotvrzené rezervace ve Správě mažte. Žádný dotaz nepotřebuje složený index.

## Testy pravidel (Firebase Emulator)

Potřeba: Node.js 16+ a Java JDK 11+ (požadavky emulátoru podle dokumentace Firebase).

```powershell
npm install
npm test
```

`npm test` spustí emulátor Firestore (`firebase emulators:exec`) a testy v `tests/`.
Testují mimo jiné: zápis do volného místa, odmítnutí obsazeného místa (i souběžného zápisu stejné půlky),
zápis mimo časové okno, mimořádné rezervace (popis, max. 3, dohled 90 dní), jedna rezervace „pro mě“ na den, mazání cizí rezervace, potvrzení administrátorem, víkendy a svátky,
nemožnost změnit roli, zákazníka, celý den a stání manažerů.

## Bezpečnost

- `js/firebase-config.js` obsahuje jen veřejnou konfiguraci webové aplikace; data chrání `firestore.rules`.
- Klíče servisních účtů (`*service-account*.json`, `*-firebase-adminsdk-*.json`) se nikdy nekomitují
  (jsou v `.gitignore`); aplikace je nepotřebuje.
- Do veřejného repozitáře nepatří původní Excel ani návrh se jmény (jsou v `.gitignore`).
