// Hlavní logika aplikace: přihlášení, obrazovky 3 dny / Týden / Správa,
// výběr políčka, spodní lišta a okna Detaily a Potvrzení.
import {
  auth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
} from './firebase.js';
import {
  nactiProfil, sleduj, nactiNastaveni, nactiUzivatele, vytvor, uprav, smaz, potvrd, odblokuj, zablokuj,
  seskup, ObsazenoError, DenError, ZvlastniError, idRezervace, sledujZvlastni,
  DOHLED_DNI, MAX_ZVLASTNICH, jeMimoOkno,
} from './data.js';
import { collection, query, where, onSnapshot } from './firebase.js';
import { db } from './firebase.js';
import { DOCKY, VYHRAZENA, PULKY, NAZEV_CASTI, dockMista, pulkyCasti } from './mista.js';
import {
  dnesPraha, pridejDny, oknoUzivatele, pondeli, cisloTydne, zkratkaDne, kratkeDatum,
  popisekDne, jePracovni,
} from './datum.js';

// Výška aplikace = skutečně viditelná oblast. Na některých telefonech s Androidem (zvlášť
// nainstalovaná aplikace a systémová tlačítka dole) je 100dvh vyšší než viditelná plocha, takže
// se dolní okna a lišta schovala pod systémová tlačítka. Bere se nejmenší ze známých výšek.
function nastavVysku() {
  const v = window.visualViewport;
  const vyska = Math.min(window.innerHeight, v ? v.height : Infinity, document.documentElement.clientHeight || Infinity);
  if (Number.isFinite(vyska) && vyska > 200) document.documentElement.style.setProperty('--vyska', `${Math.round(vyska)}px`);
}
nastavVysku();
window.addEventListener('resize', nastavVysku);
window.addEventListener('orientationchange', nastavVysku);
window.visualViewport?.addEventListener('resize', nastavVysku);

const $ = (id) => document.getElementById(id);
const esc = (t) => String(t).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ---------------- Stav aplikace ----------------
const stav = {
  user: null, profil: null, admin: false,
  dnes: dnesPraha(),
  dny: [],                 // 3 zobrazené dny na hlavní obrazovce
  zacatek: null,           // první zobrazený den při listování (null = dnešek)
  rez: new Map(), odblok: new Set(), // data pro hlavní obrazovku
  tydenStart: null, tydenRez: new Map(), tydenOdblok: new Set(),
  cekajici: [],
  uzivatele: [],           // všichni uživatelé (jen administrátor): pro zápis rezervace za jiného
  zvlastni: [],            // přihrádky mimořádných rezervací přihlášeného uživatele
  nastaveni: {},
  vyber: null,             // { den, misto, cast } nebo { den, misto, rez } pro existující rezervaci
  pohled: 'dny',
  online: navigator.onLine,
  odhlasit: [],            // funkce pro zrušení odběrů
};

// ---------------- Hlášky ----------------
let toastCas;
function zprava(text) {
  const t = $('toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastCas);
  toastCas = setTimeout(() => { t.hidden = true; }, 4500);
}

const ZVLASTNI_ZABRAN = `Máte už ${MAX_ZVLASTNICH} mimořádné rezervace. Zrušte některou, nebo počkejte, až proběhne.`;
const DEN_ZABRAN = 'Na tento den už máte rezervaci pro sebe. Zrušte ji, nebo rezervujte pro zákazníka.';

// Má přihlášený uživatel (ne administrátor) na ten den rezervaci „pro mě“ na jiném místě?
// Server to hlídá také (firestore.rules); tohle jen ušetří cestu na server a dá hned hlášku.
function mamDenJinde(den, misto) {
  if (stav.admin) return false;
  return [...stav.rez.values()].some((r) => r.den === den && r.uid === stav.user.uid
    && r.typ === 'zamestnanec' && r.misto !== misto);
}

// Srozumitelný text chyby ze zápisu.
function textChyby(e) {
  if (e instanceof ObsazenoError) return 'Místo mezitím obsadil někdo jiný. Vyberte jiné.';
  if (e instanceof DenError) return DEN_ZABRAN;
  if (e instanceof ZvlastniError) return ZVLASTNI_ZABRAN;
  const kod = e?.code || '';
  if (!navigator.onLine || kod === 'unavailable') return 'Bez připojení k internetu. Zkuste to znovu po obnovení sítě.';
  if (kod === 'permission-denied') return 'Zápis byl odmítnut: místo je obsazené, den je mimo povolené dny, nebo k tomu nemáte oprávnění.';
  if (kod === 'failed-precondition' || kod === 'aborted') return 'Data se mezitím změnila. Zkuste to prosím znovu.';
  console.error(e);
  return 'Něco se nepovedlo. Zkuste to prosím znovu.';
}

async function proved(akce, hotovo) {
  if (!navigator.onLine) { zprava('Bez připojení k internetu nelze zapisovat.'); return false; }
  try { await akce(); if (hotovo) zprava(hotovo); return true; } catch (e) { zprava(textChyby(e)); return false; }
}

// Potvrzovací dotaz; vrací Promise<boolean>.
function dotaz(nadpis, text, ano = 'OK', cervene = false) {
  return new Promise((res) => {
    $('q-nadpis').textContent = nadpis;
    $('q-text').innerHTML = text;
    const b = $('q-ano');
    b.textContent = ano;
    b.className = 'y' + (cervene ? ' cervena' : ' modra');
    const m = $('m-dotaz');
    m.classList.add('on');
    const konec = (v) => { m.classList.remove('on'); b.onclick = null; $('q-ne').onclick = null; res(v); };
    b.onclick = () => konec(true);
    $('q-ne').onclick = () => konec(false);
  });
}

// ---------------- Přihlášení ----------------
function ukaz(sekce) {
  for (const id of ['s-nacitani', 's-login', 's-bezrole', 's-dny', 's-tyden', 's-sprava']) $(id).hidden = id !== sekce;
  const vAplikaci = ['s-dny', 's-tyden', 's-sprava'].includes(sekce);
  $('nav').hidden = !vAplikaci;
  $('bar').hidden = sekce !== 's-dny';
}

$('f-login').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  $('l-chyba').textContent = '';
  $('l-btn').disabled = true;
  try {
    await signInWithEmailAndPassword(auth, $('l-email').value.trim(), $('l-heslo').value);
  } catch (e) {
    const k = e.code || '';
    $('l-chyba').textContent =
      k === 'auth/invalid-credential' || k === 'auth/wrong-password' || k === 'auth/user-not-found' ? 'Nesprávný e-mail nebo heslo.'
      : k === 'auth/too-many-requests' ? 'Příliš mnoho pokusů. Zkuste to za chvíli.'
      : k === 'auth/network-request-failed' ? 'Bez připojení k internetu.'
      : 'Přihlášení se nepovedlo.';
  } finally {
    $('l-btn').disabled = false;
  }
});

$('l-zapomenute').addEventListener('click', async () => {
  const email = $('l-email').value.trim();
  if (!email) { $('l-chyba').textContent = 'Nejdřív vyplňte e-mail.'; return; }
  try {
    await sendPasswordResetEmail(auth, email);
    $('l-chyba').textContent = 'Pokud účet existuje, poslali jsme na e-mail odkaz pro nové heslo.';
  } catch { $('l-chyba').textContent = 'Odeslání se nepovedlo. Zkontrolujte e-mail a připojení.'; }
});

async function odhlas() {
  if (await dotaz('Odhlásit se?', 'Na tomto zařízení se budete muset znovu přihlásit.', 'Odhlásit')) {
    await signOut(auth);
  }
}
$('uzivatel').addEventListener('click', odhlas);
$('b-odhlasit2').addEventListener('click', () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  zrusOdbery();
  stav.user = user;
  if (!user) {
    $('uzivatel').hidden = true;
    ukaz('s-login');
    return;
  }
  ukaz('s-nacitani');
  let profil = null;
  try {
    profil = await nactiProfil(user.uid);
    if (profil) localStorage.setItem('profil_' + user.uid, JSON.stringify(profil));
  } catch {
    // offline: použije se naposledy známý profil (oprávnění stejně hlídá server)
    profil = JSON.parse(localStorage.getItem('profil_' + user.uid) || 'null');
  }
  if (!profil || !['admin', 'user'].includes(profil.role)) { ukaz('s-bezrole'); return; }
  stav.profil = profil;
  stav.admin = profil.role === 'admin';
  $('uzivatel').textContent = (profil.jmeno || user.email) + (stav.admin ? ' · admin' : '') + ' ▾';
  $('uzivatel').hidden = false;
  $('nav-sprava').hidden = !stav.admin;
  $('leg-v').hidden = !stav.admin;
  $('adminnav').hidden = false;
  stav.nastaveni = await nactiNastaveni();
  stav.zacatek = null;
  stav.tydenStart = pondeli(stav.dnes);
  prepniPohled('dny');
  if (stav.admin) {
    sledujCekajici();
    // seznam uživatelů pro zápis za jiného; při výpadku sítě se zápis za jiného jen nenabídne
    nactiUzivatele().then((u) => { stav.uzivatele = u; }).catch(() => {});
  } else {
    // přihrádky mimořádných rezervací: počet využitých z MAX_ZVLASTNICH
    stav.zvlastni = [];
    stav.odhlasit.push(sledujZvlastni(user.uid, (m) => { stav.zvlastni = m; ukazInfo(); if (stav.vyber) kresliListu(); }, () => {}));
  }
});

function zrusOdbery() {
  stav.odhlasit.forEach((f) => f());
  stav.odhlasit = [];
  stav.vyber = null;
}

// ---------------- Pohledy ----------------
document.querySelectorAll('#nav button').forEach((b) => b.addEventListener('click', () => prepniPohled(b.dataset.v)));

let odberDny = null, odberTyden = null;
function prepniPohled(p) {
  stav.pohled = p;
  document.querySelectorAll('#nav button').forEach((b) => b.classList.toggle('on', b.dataset.v === p));
  ukaz({ dny: 's-dny', tyden: 's-tyden', sprava: 's-sprava' }[p]);
  if (p === 'dny') nastavDny();
  if (p === 'tyden') nastavTyden();
  if (p === 'sprava') kresliSpravu();
}

// Dny hlavní obrazovky: výchozí jsou první 3 pracovní dny od dneška. Listovat dopředu
// mohou všichni (dny mimo běžné okno = mimořádná žádost), dozadu jen administrátor.
function nastavDny() {
  const start = stav.zacatek || stav.dnes;
  stav.dny = oknoUzivatele(start);
  stav.vyber = null;
  odberDny?.();
  odberDny = sleduj(stav.dny[0], stav.dny[2], ({ rez, odblok }) => {
    stav.rez = rez; stav.odblok = odblok;
    // výběr, který mezitím přestal platit, se zruší
    if (stav.vyber && !platnyVyber()) stav.vyber = null;
    kresliDny(); kresliListu();
  }, (e) => zprava(textChyby(e)));
  stav.odhlasit.push(() => odberDny?.());
  kresliDny(); kresliListu(); ukazInfo();
}

// Je den pro přihlášeného běžného uživatele mimo běžné okno (mimořádná žádost)?
const jeMimo = (den) => !stav.admin && jeMimoOkno(den, stav.dnes);
// Kolik mimořádných rezervací má uživatel právě otevřených (den ještě neuplynul).
const otevrenychZvlastnich = () => stav.zvlastni.filter((m) => m.den >= stav.dnes).length;

// Řádek pod listováním: vysvětlení dnů s vykřičníkem a využití přihrádek.
function ukazInfo() {
  const info = $('d-info');
  const mimoDny = !stav.admin && stav.dny.some(jeMimo);
  info.hidden = !mimoDny;
  if (mimoDny) info.innerHTML = `<b>!</b> Mimořádné dny: žádost s popisem, schvaluje administrátor · využito ${otevrenychZvlastnich()} z ${MAX_ZVLASTNICH}`;
}

$('a-vpred').addEventListener('click', () => {
  const dalsi = pridejDny(stav.dny[2], 1);
  if (!stav.admin && dalsi > pridejDny(stav.dnes, DOHLED_DNI)) { zprava(`Rezervovat lze nejvýš ${DOHLED_DNI} dní dopředu.`); return; }
  stav.zacatek = dalsi; nastavDny();
});
$('a-zpet').addEventListener('click', () => {
  // 3 pracovní dny před prvním zobrazeným
  let d = stav.dny[0], n = 0;
  while (n < 3) { d = pridejDny(d, -1); if (jePracovni(d)) n++; }
  // běžný uživatel dozadu nejdál na dnešek
  stav.zacatek = !stav.admin && d <= stav.dnes ? null : d; nastavDny();
});
$('a-dnes').addEventListener('click', () => { stav.zacatek = null; nastavDny(); });

// ---------------- Stav políčka ----------------
// Je rezervace „moje“? Administrátor může zapsat rezervaci na jméno bez účtu (uid zůstává jeho),
// taková se mu nemá zobrazovat jako „Já“: za moji se bere, jen když jméno odpovídá jeho profilu.
const jeMoje = (r) => r.uid === stav.user.uid && (!stav.admin || r.jmeno === stav.profil.jmeno);

// Vrací pro půlku: { tr: třída stavu, text, rez (data půlky nebo null), moje }
function stavPulky(rezMapa, odblok, den, misto, pul) {
  const r = rezMapa.get(idRezervace(den, misto, pul));
  if (!r) {
    if (VYHRAZENA.includes(misto) && !odblok.has(`${den}_${misto}`)) {
      const popisek = stav.nastaveni?.vyhrazena?.[String(misto)] || 'Vyhrazeno';
      // Administrátor stání manažerů zapisuje vždy (bez uvolnění), jen je lehce barevně odlišené.
      if (stav.admin) return { tr: 'f', text: `Volné · ${popisek}`, rez: null, moje: false, vyhr: true };
      return { tr: 'r', text: popisek, rez: null, moje: false, blok: true };
    }
    return { tr: 'f', text: 'Volné', rez: null, moje: false };
  }
  const moje = jeMoje(r);
  if (r.typ === 'zakaznik') {
    return { tr: r.stav === 'potvrzeno' ? 'zo' : 'zw', text: r.zakaznik, rez: r, moje };
  }
  if (moje) return { tr: 'm', text: r.stav === 'potvrzeno' ? 'Já · potvrzeno' : 'Já · čeká', rez: r, moje };
  return { tr: r.stav === 'potvrzeno' ? 'o' : 'w', text: r.jmeno, rez: r, moje };
}

const IKONA = { f: '○', m: '★', w: '⏳', o: '✔', r: '🔒', s: '●', zw: '⏳', zo: '✔' };

function htmlPulky(p, cela, vybrana) {
  let { tr, text } = p;
  if (vybrana) { tr = 's'; text = 'Vybráno'; }
  const z = tr === 'zw' || tr === 'zo' ? '<b class="zb">Z</b>' : '';
  const hvezda = p.moje && (tr === 'zw' || tr === 'zo') ? '★' : '';
  return `<div class="h ${tr}${p.vyhr && tr === 'f' ? ' v' : ''}${cela ? ' full' : ''}" title="${esc(text)}"><i>${IKONA[tr]}</i>${z}${hvezda}<span>${esc(text)}</span></div>`;
}

// ---------------- Hlavní mřížka ----------------
function kresliDny() {
  const v = stav.vyber;
  let h = '<div></div>' + stav.dny.map((d) =>
    `<div class="dh ${d === stav.dnes ? 'on' : ''}${jeMimo(d) ? ' mimo' : ''}">${popisekDne(d, stav.dnes)}<b>${zkratkaDne(d)} ${kratkeDatum(d)}${jeMimo(d) ? ' !' : ''}</b></div>`).join('');
  for (const dock of DOCKY) {
    h += `<div class="dock">${dock.nazev} <span>· ${dock.popis}</span></div>`;
    for (const misto of dock.mista) {
      h += `<div class="pl">${misto}</div>`;
      for (const den of stav.dny) {
        const [a, b] = PULKY.map((p) => stavPulky(stav.rez, stav.odblok, den, misto, p));
        const tady = v && v.den === den && v.misto === misto;
        const novy = tady && !v.rez;
        const va = novy && v.cast !== 'odpoledne', vb = novy && v.cast !== 'dopoledne';
        // Celý den = jedno políčko; liší-li se půlky, zobrazí se pod sebou.
        const stejne = va === vb && a.tr === b.tr && a.text === b.text && (a.rez?.cast === 'cely_den' || !a.rez);
        const obsah = stejne ? htmlPulky(a, true, va) : htmlPulky(a, false, va) + htmlPulky(b, false, vb);
        const popis = `${misto}, ${zkratkaDne(den)} ${kratkeDatum(den)}: dopoledne ${a.text}, odpoledne ${b.text}`;
        h += `<button type="button" class="c ${tady && v.rez ? 'pick' : ''}" data-den="${den}" data-misto="${misto}" aria-label="${esc(popis)}">${obsah}</button>`;
      }
    }
  }
  $('mrizka').innerHTML = h;
}

$('mrizka').addEventListener('click', (ev) => {
  const c = ev.target.closest('.c');
  if (c) klik(c.dataset.den, Number(c.dataset.misto));
});

// 1. klik vybere políčko. Opakovaný klik výběr zruší.
async function klik(den, misto) {
  const [a, b] = PULKY.map((p) => stavPulky(stav.rez, stav.odblok, den, misto, p));
  const v = stav.vyber;
  if (v && v.den === den && v.misto === misto) { stav.vyber = null; kresliDny(); kresliListu(); return; }

  // Stání manažera: běžný uživatel ho nezabere, dokud ho administrátor neuvolní
  // (administrátor ho zapisuje vždy; uvolnění pro zaměstnance je v Detailech).
  if (a.blok) { zprava(`Stání ${misto} je vyhrazené. Uvolnit ho může administrátor.`); return; }
  // Vlastní rezervace (nebo u administrátora jakákoli) → Zrušit / Upravit
  const moje = [a, b].find((p) => p.moje);
  const cizi = [a, b].find((p) => p.rez && !p.moje);
  if (moje) stav.vyber = { den, misto, rez: moje.rez };
  else if (stav.admin && cizi && !(a.tr === 'f' || b.tr === 'f')) stav.vyber = { den, misto, rez: cizi.rez };
  else if (a.tr === 'f' || b.tr === 'f') {
    if (jeMimo(den)) {
      if (den > pridejDny(stav.dnes, DOHLED_DNI)) { zprava(`Rezervovat lze nejvýš ${DOHLED_DNI} dní dopředu.`); return; }
      // všechny přihrádky využité a toto místo v žádné není (druhá půlka téhož místa se počítá k téže)
      if (otevrenychZvlastnich() >= MAX_ZVLASTNICH && !stav.zvlastni.some((m) => m.den === den && m.misto === misto)) {
        zprava(ZVLASTNI_ZABRAN); return;
      }
    }
    stav.vyber = { den, misto, cast: a.tr === 'f' && b.tr === 'f' ? 'cely_den' : (a.tr === 'f' ? 'dopoledne' : 'odpoledne') };
  } else {
    zprava(`Místo ${misto} je obsazené: ${a.text}${a.text !== b.text ? ' / ' + b.text : ''}.`);
    return;
  }
  kresliDny(); kresliListu();
}

function platnyVyber() {
  const v = stav.vyber;
  const pul = PULKY.map((p) => stav.rez.get(idRezervace(v.den, v.misto, p)));
  if (v.rez) return pul.some((r) => r && r.uid === v.rez.uid && r.cast === v.rez.cast);
  return pulkyCasti(v.cast).every((p) => !stav.rez.get(idRezervace(v.den, v.misto, p)));
}

// ---------------- Spodní lišta ----------------
function kresliListu() {
  const bar = $('bar'), v = stav.vyber;
  const off = !stav.online ? ' disabled' : '';
  if (!v) {
    bar.innerHTML = '<button type="button" class="b-off" disabled>Klepněte na volné místo<small>Pak stačí Odeslat</small></button>';
    return;
  }
  const kde = `${v.misto} · ${popisekDne(v.den, stav.dnes).toLowerCase()}`;
  if (v.rez) {
    const r = v.rez, moje = jeMoje(r);
    const kdo = r.typ === 'zakaznik' ? r.zakaznik : (moje ? 'já' : r.jmeno);
    let h = '';
    if (stav.admin && r.stav === 'ceka') h += `<button type="button" class="b-ok" id="b-potvrdit"${off}>✔ Potvrdit<small>${esc(kdo)}</small></button>`;
    h += `<button type="button" class="b-del" id="b-zrusit"${off}>✕ ${moje ? 'Zrušit' : 'Smazat'}<small>${kde} · ${NAZEV_CASTI[r.cast]}</small></button>`;
    h += `<button type="button" class="b-det" id="b-upravit"${off}>✎ Upravit<small>část dne, zákazník</small></button>`;
    bar.innerHTML = h;
    $('b-zrusit').onclick = () => zrusRezervaci(r);
    $('b-upravit').onclick = () => otevriDetaily(r);
    if ($('b-potvrdit')) $('b-potvrdit').onclick = () => proved(() => potvrd(r), 'Rezervace je potvrzená.');
  } else if (jeMimo(v.den)) {
    // mimo běžné dny nejde odeslat jedním klepnutím: je potřeba popis
    bar.innerHTML =
      `<button type="button" class="b-send b-mimo" id="b-odeslat"${off}>! Požádat o schválení<small>${kde} · ${NAZEV_CASTI[v.cast]} · napíšete důvod</small></button>` +
      `<button type="button" class="b-det" id="b-detaily"${off}>Detaily ⋯<small>zákazník, půlden</small></button>`;
    $('b-odeslat').onclick = () => otevriDetaily(null);
    $('b-detaily').onclick = () => otevriDetaily(null);
  } else {
    bar.innerHTML =
      `<button type="button" class="b-send" id="b-odeslat"${off}>Odeslat<small>${kde} · ${NAZEV_CASTI[v.cast]} · pro mě</small></button>` +
      `<button type="button" class="b-det" id="b-detaily"${off}>Detaily ⋯<small>zákazník, půlden</small></button>`;
    $('b-odeslat').onclick = rychleOdeslat;
    $('b-detaily').onclick = () => otevriDetaily(null);
  }
}

async function rychleOdeslat() {
  const v = stav.vyber;
  if (jeMimo(v.den)) { otevriDetaily(null); return; }
  if (mamDenJinde(v.den, v.misto)) { zprava(DEN_ZABRAN); return; }
  const ok = await proved(() => vytvor({ den: v.den, misto: v.misto, cast: v.cast, typ: 'zamestnanec', zakaznik: '' },
    { uid: stav.user.uid, jmeno: stav.profil.jmeno }, stav.admin),
  stav.admin ? 'Rezervace je uložená a potvrzená.' : 'Žádost odeslána, čeká na potvrzení.');
  if (ok) { stav.vyber = null; kresliDny(); kresliListu(); }
}

async function zrusRezervaci(r) {
  const kdo = r.typ === 'zakaznik' ? `zákazník ${esc(r.zakaznik)}` : esc(r.jmeno);
  if (await dotaz('Smazat rezervaci?',
    `Místo <b>${r.misto}</b>, ${zkratkaDne(r.den)} ${kratkeDatum(r.den)}, ${NAZEV_CASTI[r.cast]} (${kdo}). Místo se uvolní pro ostatní.`,
    'Smazat', true)) {
    if (await proved(() => smaz(r), 'Rezervace je smazaná.')) { stav.vyber = null; kresliDny(); kresliListu(); }
  }
}

// ---------------- Okno Detaily / Upravit ----------------
const det = { rez: null, typ: 'zamestnanec', cast: 'cely_den', den: null, misto: null, mimo: false };

function posledniZakaznici() {
  try { return JSON.parse(localStorage.getItem('posledniZakaznici') || '[]'); } catch { return []; }
}
function ulozZakaznika(jmeno) {
  const s = [jmeno, ...posledniZakaznici().filter((x) => x !== jmeno)].slice(0, 5);
  localStorage.setItem('posledniZakaznici', JSON.stringify(s));
}

// rez = null → nová rezervace z výběru; jinak úprava existující
function otevriDetaily(rez) {
  const v = stav.vyber;
  det.rez = rez; det.den = v.den; det.misto = v.misto;
  // nová rezervace mimo běžné dny = mimořádná žádost s povinným popisem
  det.mimo = !rez && jeMimo(v.den);
  $('d-popis-box').hidden = !det.mimo;
  $('d-popis').value = ''; $('d-popis').classList.remove('spatne');
  det.typ = rez ? rez.typ : 'zamestnanec';
  det.cast = rez ? rez.cast : v.cast;
  $('d-nadpis').textContent = rez ? 'Upravit rezervaci' : (det.mimo ? 'Mimořádná žádost' : 'Detaily rezervace');
  $('d-ok').textContent = rez ? 'Uložit' : (det.mimo ? 'Požádat' : 'Odeslat');
  $('d-kde').innerHTML = `<b>${v.misto}</b> · ${dockMista(v.misto).nazev} · <b>${zkratkaDne(v.den)} ${kratkeDatum(v.den)}</b>`;
  $('d-zakaznik').value = rez?.typ === 'zakaznik' ? rez.zakaznik : '';
  $('d-zakaznik').classList.remove('spatne');
  // Administrátor: u nové rezervace vybere uživatele (nebo napíše jiné jméno), u úpravy jen opraví jméno.
  $('d-jmeno').value = rez ? rez.jmeno : stav.profil.jmeno;
  $('d-uzivatel').innerHTML = stav.uzivatele
    .map((u) => `<option value="${esc(u.uid)}">${esc(u.jmeno)}${u.uid === stav.user.uid ? ' (já)' : ''}</option>`).join('')
    + '<option value="__jine">Jiné jméno (bez účtu)…</option>';
  if (stav.uzivatele.some((u) => u.uid === stav.user.uid)) $('d-uzivatel').value = stav.user.uid;
  $('d-kdo').querySelector('[data-v="zamestnanec"]').textContent = stav.admin || (rez && !jeMoje(rez)) ? 'Zaměstnanec' : 'Pro mě';
  $('d-posledni').innerHTML = posledniZakaznici().map((z) => `<button type="button">${esc(z)}</button>`).join('');
  $('d-pozn').textContent = rez ? 'Stav rezervace (čeká / potvrzeno) se úpravou nemění.' + (rez.popis ? ` Popis žádosti: ${rez.popis}` : '')
    : (stav.admin ? 'Zápis administrátora se rovnou uloží jako potvrzený.'
      : det.mimo ? `Mimo běžné dny rezervaci schvaluje administrátor. Využito ${otevrenychZvlastnich()} z ${MAX_ZVLASTNICH} mimořádných.`
      : 'Rezervace počká na potvrzení administrátorem.');
  // Stání manažerů: administrátor je zapisuje vždy; tady je uvolní / znovu zablokuje pro zaměstnance.
  det.uvolneno = stav.odblok.has(`${v.den}_${v.misto}`);
  $('d-zablokovat').hidden = !(stav.admin && !rez && VYHRAZENA.includes(v.misto));
  $('d-zablokovat').textContent = det.uvolneno ? '🔒 Znovu zablokovat stání pro zaměstnance' : '🔓 Uvolnit stání pro všechny zaměstnance (tento den)';
  nastavTyp(det.typ); nastavCast(det.cast);
  $('m-det').classList.add('on');
}

// Které části dne jdou zvolit: volné půlky a půlky upravované rezervace.
function volnePulky() {
  return PULKY.map((p) => {
    const r = stav.rez.get(idRezervace(det.den, det.misto, p));
    return !r || (det.rez && r.uid === det.rez.uid && r.cast === det.rez.cast);
  });
}

function nastavTyp(t) {
  det.typ = t;
  $('d-kdo').querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === t));
  $('d-zak-box').hidden = t !== 'zakaznik';
  ukazJmeno();
}

// Administrátor: u nové rezervace „pro zaměstnance“ výběr uživatele (nebo jiné jméno),
// u úpravy pole se jménem. U zákazníka se zapisuje na účet administrátora.
function ukazJmeno() {
  const nova = !det.rez;
  const sel = $('d-uzivatel');
  $('d-jmeno-box').hidden = !stav.admin || (nova && det.typ === 'zakaznik');
  sel.hidden = !nova || !stav.uzivatele.length;
  $('d-jmeno').hidden = !sel.hidden && sel.value !== '__jine';
  $('d-jmeno-lbl').textContent = nova ? 'Zapsat na zaměstnance' : 'Jméno zaměstnance';
}
$('d-uzivatel').addEventListener('change', ukazJmeno);
function nastavCast(c) {
  const [va, vb] = volnePulky();
  const lze = { cely_den: va && vb, dopoledne: va, odpoledne: vb };
  if (!lze[c]) return;
  det.cast = c;
  $('d-cast').querySelectorAll('button').forEach((b) => {
    b.classList.toggle('on', b.dataset.v === c);
    b.disabled = !lze[b.dataset.v];
  });
}

$('d-kdo').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) nastavTyp(b.dataset.v); });
$('d-cast').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b && !b.disabled) nastavCast(b.dataset.v); });
$('d-posledni').addEventListener('click', (e) => { if (e.target.tagName === 'BUTTON') $('d-zakaznik').value = e.target.textContent; });
$('d-zpet').addEventListener('click', () => $('m-det').classList.remove('on'));
$('d-zablokovat').addEventListener('click', async () => {
  $('m-det').classList.remove('on');
  const ok = det.uvolneno
    ? await proved(() => zablokuj(det.den, det.misto), 'Stání je znovu vyhrazené.')
    : await proved(() => odblokuj(det.den, det.misto, stav.profil.jmeno), 'Stání je uvolněné pro zaměstnance.');
  if (ok) { stav.vyber = null; kresliDny(); kresliListu(); }
});

$('d-ok').addEventListener('click', async () => {
  const zakaznik = $('d-zakaznik').value.trim();
  if (det.typ === 'zakaznik' && !zakaznik) { $('d-zakaznik').classList.add('spatne'); $('d-zakaznik').focus(); return; }
  const jmeno = stav.admin ? ($('d-jmeno').value.trim() || stav.profil.jmeno) : undefined;
  // Na koho se rezervace zapíše: administrátor může zvolit kteréhokoli uživatele.
  let kdo = { uid: stav.user.uid, jmeno: stav.profil.jmeno };
  if (stav.admin && !det.rez && det.typ === 'zamestnanec') {
    const sel = $('d-uzivatel');
    const u = !sel.hidden && sel.value !== '__jine' ? stav.uzivatele.find((x) => x.uid === sel.value) : null;
    kdo = u ? { uid: u.uid, jmeno: u.jmeno } : { uid: stav.user.uid, jmeno }; 
  }
  const popis = $('d-popis').value.trim();
  if (det.mimo && !popis) { $('d-popis').classList.add('spatne'); $('d-popis').focus(); return; }
  if (det.typ === 'zamestnanec' && mamDenJinde(det.den, det.misto)) { zprava(DEN_ZABRAN); return; }
  let ok;
  if (det.rez) {
    ok = await proved(() => uprav(det.rez, { cast: det.cast, typ: det.typ, zakaznik, jmeno }, stav.admin), 'Rezervace je upravená.');
  } else {
    ok = await proved(() => vytvor({ den: det.den, misto: det.misto, cast: det.cast, typ: det.typ, zakaznik, popis: det.mimo ? popis : '' },
      kdo, stav.admin),
    stav.admin ? 'Rezervace je uložená a potvrzená.'
      : det.mimo ? 'Žádost odeslána, čeká na schválení administrátorem.' : 'Žádost odeslána, čeká na potvrzení.');
  }
  if (ok) {
    if (det.typ === 'zakaznik') ulozZakaznika(zakaznik);
    $('m-det').classList.remove('on');
    stav.vyber = null; kresliDny(); kresliListu();
    if (stav.pohled === 'sprava') kresliSpravu();
  }
});

// ---------------- Týden ----------------
function nastavTyden() {
  const od = stav.tydenStart, doDne = pridejDny(od, 6);
  $('t-nadpis').textContent = `Týden ${cisloTydne(od)} · ${kratkeDatum(od)} – ${kratkeDatum(doDne)}`;
  $('t-info').textContent = 'Klepněte na políčko pro podrobnosti';
  odberTyden?.();
  odberTyden = sleduj(od, doDne, ({ rez, odblok }) => {
    stav.tydenRez = rez; stav.tydenOdblok = odblok; kresliTyden();
  }, (e) => zprava(textChyby(e)));
  stav.odhlasit.push(() => odberTyden?.());
  kresliTyden();
}
$('t-zpet').addEventListener('click', () => { stav.tydenStart = pridejDny(stav.tydenStart, -7); nastavTyden(); });
$('t-vpred').addEventListener('click', () => { stav.tydenStart = pridejDny(stav.tydenStart, 7); nastavTyden(); });

function kresliTyden() {
  const dny = [...Array(7)].map((_, i) => pridejDny(stav.tydenStart, i));
  let h = '<div></div>' + dny.map((d) => {
    const vikend = !jePracovni(d);
    return `<div class="dh ${d === stav.dnes ? 'on' : ''} ${vikend && d !== stav.dnes ? 'vikend' : ''}">${zkratkaDne(d)}<b>${Number(d.slice(8))}.</b></div>`;
  }).join('');
  for (const dock of DOCKY) {
    h += `<div class="dock">${dock.nazev} <span>· ${dock.popis}</span></div>`;
    for (const misto of dock.mista) {
      h += `<div class="pl">${misto}</div>`;
      for (const den of dny) {
        const [a, b] = PULKY.map((p) => stavPulky(stav.tydenRez, stav.tydenOdblok, den, misto, p));
        const popis = `${misto}, ${zkratkaDne(den)} ${kratkeDatum(den)}: dopoledne ${a.text}, odpoledne ${b.text}`;
        const z = (p) => (p.tr === 'zw' || p.tr === 'zo' ? '<b class="zb">Z</b>' : '');
        h += a.tr === b.tr && a.text === b.text
          ? `<button type="button" class="mc ${a.tr}${a.vyhr && a.tr === 'f' ? ' v' : ''}" data-den="${den}" data-misto="${misto}" aria-label="${esc(popis)}">${IKONA[a.tr]}${z(a)}</button>`
          : `<button type="button" class="mc split" data-den="${den}" data-misto="${misto}" aria-label="${esc(popis)}"><u class="${a.tr}${a.vyhr && a.tr === 'f' ? ' v' : ''}"></u><u class="${b.tr}${b.vyhr && b.tr === 'f' ? ' v' : ''}"></u></button>`;
      }
    }
  }
  $('tyden').innerHTML = h;
}

$('tyden').addEventListener('click', (ev) => {
  const c = ev.target.closest('.mc');
  if (!c) return;
  const den = c.dataset.den, misto = Number(c.dataset.misto);
  const [a, b] = PULKY.map((p) => stavPulky(stav.tydenRez, stav.tydenOdblok, den, misto, p));
  const txt = (p) => p.text + (p.rez ? (p.rez.stav === 'potvrzeno' ? ' (potvrzeno)' : ' (čeká)') : '');
  $('t-info').innerHTML = `<b>${zkratkaDne(den)} ${kratkeDatum(den)} · ${misto}</b> – ` +
    (a.text === b.text && a.tr === b.tr ? `celý den: ${esc(txt(a))}` : `dopoledne: ${esc(txt(a))}, odpoledne: ${esc(txt(b))}`);
});

// ---------------- Správa (administrátor) ----------------
function sledujCekajici() {
  const u = onSnapshot(query(collection(db, 'rezervace'), where('stav', '==', 'ceka')), (s) => {
    const mapa = new Map(s.docs.map((d) => [d.id, d.data()]));
    // zákazníci přednostně, pak podle dne a místa
    stav.cekajici = seskup(mapa).sort((x, y) =>
      (x.typ === 'zakaznik' ? 0 : 1) - (y.typ === 'zakaznik' ? 0 : 1) || x.den.localeCompare(y.den) || x.misto - y.misto);
    $('pocet').textContent = stav.cekajici.length ? stav.cekajici.length + (stav.cekajici.some((r) => r.popis) ? '!' : '') : '';
    if (stav.pohled === 'sprava') kresliSpravu();
  }, (e) => zprava(textChyby(e)));
  stav.odhlasit.push(u);
}

function kresliSpravu() {
  const z = stav.cekajici.filter((r) => r.typ === 'zakaznik');
  const zam = stav.cekajici.filter((r) => r.typ !== 'zakaznik');
  const karta = (r) => {
    const kde = `${r.misto} · ${dockMista(r.misto).nazev} · ${zkratkaDne(r.den)} ${kratkeDatum(r.den)} · ${NAZEV_CASTI[r.cast]}`;
    const prosle = r.den < stav.dnes ? ' (už proběhlo)' : '';
    const hlava = r.typ === 'zakaznik'
      ? `<div class="who"><span class="tag">ZÁKAZNÍK</span>${esc(r.zakaznik)}</div><div class="by">zadal(a) ${esc(r.jmeno)}</div>`
      : `<div class="who">${esc(r.jmeno)}</div>`;
    // mimořádná žádost (mimo běžné dny): vykřičník a popis od žadatele
    const vyk = r.popis ? '<span class="tag vykr">! MIMOŘÁDNÁ</span>' : '';
    const popis = r.popis ? `<div class="popis"><b>Popis:</b> ${esc(r.popis)}</div>` : '';
    return `<div class="req ${r.typ === 'zakaznik' ? 'cust' : ''}${r.popis ? ' special' : ''}" data-id="${esc(r.id)}">${vyk}${hlava}
      <div class="what">${kde}${prosle}</div>${popis}
      <div class="btns"><button type="button" class="y" data-a="ok">Potvrdit</button><button type="button" data-a="upr">Upravit</button><button type="button" class="d" data-a="del">Smazat</button></div></div>`;
  };
  let h = '';
  if (!stav.cekajici.length) h = '<p class="prazdne">Žádné rezervace nečekají na potvrzení.</p>';
  if (z.length) h += '<div class="sect">Zákazníci – přednostně</div>' + z.map(karta).join('');
  if (zam.length) h += '<div class="sect">Zaměstnanci</div>' + zam.map(karta).join('');
  $('cekajici').innerHTML = h;
}

$('cekajici').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button[data-a]');
  if (!b) return;
  const r = stav.cekajici.find((x) => x.id === b.closest('.req').dataset.id);
  if (!r) return;
  if (b.dataset.a === 'ok') await proved(() => potvrd(r), 'Rezervace je potvrzená.');
  if (b.dataset.a === 'del') await zrusRezervaci(r);
  if (b.dataset.a === 'upr') {
    // Úprava potřebuje znát obsazenost daného dne: načte se do stavu hlavní obrazovky.
    stav.zacatek = r.den; prepniPohled('dny');
    stav.vyber = { den: r.den, misto: r.misto, rez: r };
    kresliDny(); kresliListu();
    setTimeout(() => otevriDetaily(r), 300);
  }
});

// ---------------- Síť a změna dne ----------------
function nastavOnline() {
  stav.online = navigator.onLine;
  $('offline').hidden = stav.online;
  if (stav.user && stav.profil) kresliListu();
}
window.addEventListener('online', nastavOnline);
window.addEventListener('offline', nastavOnline);
nastavOnline();

// O půlnoci (pražský čas) se posune okno dnů.
setInterval(() => {
  const d = dnesPraha();
  if (d !== stav.dnes) {
    stav.dnes = d;
    if (stav.profil && stav.pohled === 'dny' && !stav.zacatek) nastavDny();
  }
}, 60000);

// ---------------- Service worker (instalace na plochu, offline) ----------------
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => navigator.serviceWorker.register('./sw.js').catch(() => {}));
}
