// Testy pravidel Firestore v emulátoru (spouští `npm test`, viz README).
// Data jsou smyšlená; časové okno se počítá stejnou funkcí jako v aplikaci
// (js/datum.js), takže testy platí pro jakýkoli den, kdy se spustí.
import { test, before, after, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  initializeTestEnvironment, assertSucceeds, assertFails,
} from '@firebase/rules-unit-testing';
import {
  doc, setDoc, getDoc, updateDoc, deleteDoc, writeBatch, serverTimestamp,
} from 'firebase/firestore';
import { dnesPraha, oknoUzivatele, pridejDny, jePracovni } from '../js/datum.js';
import { SVATKY } from '../js/svatky.js';

const PRAVIDLA = readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8');
// Pro testy pomocných funkcí se do kopie pravidel přidají dvě zkušební kolekce
// (do Firebase se nasazuje jen firestore.rules bez nich).
const ZKUSEBNI = `
    match /_nedele/{id} {
      allow create: if request.resource.data.ocekavano
        == posledniNedeleMs(request.resource.data.rok, request.resource.data.mesic);
    }
    match /_den/{id} {
      allow create: if request.resource.data.ocekavano
        == denVTydnu(cisloDneZTextu(request.resource.data.den));
    }
    `;
const PRAVIDLA_TEST = PRAVIDLA.replace('match /users/{uid}', ZKUSEBNI + 'match /users/{uid}');
let env;

const DNES = dnesPraha();
const OKNO = oknoUzivatele(DNES);            // 3 povolené pracovní dny
const DEN = OKNO[0];

// Data jedné půlky rezervace
function pul(den, misto, pulka, { cast = pulka, uid = 'u1', jmeno = 'Uživatel Jedna', stav = 'ceka', typ = 'zamestnanec', zakaznik = '' } = {}) {
  return { den, misto, pul: pulka, cast, uid, jmeno, stav, vytvoreno: serverTimestamp(), typ, zakaznik };
}
const id = (den, misto, p) => `rezervace/${den}_${misto}_${p}`;

// Značka „uživatel má na den rezervaci pro sebe“ (jedno/{den}_{uid}); aplikace ji zapisuje
// ve stejné transakci jako rezervaci „pro mě“ běžného uživatele.
const znacka = (db, den, misto, uid) => [doc(db, `jedno/${den}_${uid}`), { den, uid, misto }];
const potrebujeZnacku = (o) => (o.typ ?? 'zamestnanec') === 'zamestnanec' && (o.uid ?? 'u1') !== 'admin1';

// Celý den = obě půlky v jednom zápisu (batch)
function celyDen(db, den, misto, o = {}) {
  const b = writeBatch(db);
  if (potrebujeZnacku(o)) b.set(...znacka(db, den, misto, o.uid ?? 'u1'));
  for (const p of ['dopoledne', 'odpoledne']) b.set(doc(db, id(den, misto, p)), pul(den, misto, p, { ...o, cast: 'cely_den' }));
  return b.commit();
}

// Jedna půlka dne včetně značky (jako ji zapíše aplikace)
function jednaPul(db, den, misto, pulka, o = {}) {
  const b = writeBatch(db);
  if (potrebujeZnacku(o)) b.set(...znacka(db, den, misto, o.uid ?? 'u1'));
  b.set(doc(db, id(den, misto, pulka)), pul(den, misto, pulka, o));
  return b.commit();
}

// Mimořádná rezervace (mimo běžné okno): navíc popis, číslo přihrádky a značka zvlastni/{uid}_{slot}.
// pulky = ['dopoledne'], ['odpoledne'] nebo obě (celý den). znackaSlotu = false vynechá zápis přihrádky.
function mimo(db, den, misto, pulky, { slot = 1, popis = 'Návštěva zákazníka', znackaSlotu = true, znackaDne = true, ...o } = {}) {
  const uid = o.uid ?? 'u1';
  const b = writeBatch(db);
  if (znackaDne && potrebujeZnacku(o)) b.set(...znacka(db, den, misto, uid));
  if (znackaSlotu) b.set(doc(db, `zvlastni/${uid}_${slot}`), { den, misto, uid, slot });
  const cast = pulky.length === 2 ? 'cely_den' : pulky[0];
  for (const p of pulky) b.set(doc(db, id(den, misto, p)), { ...pul(den, misto, p, { ...o, cast }), popis, slot });
  return b.commit();
}
const CELY = ['dopoledne', 'odpoledne'];

// Pracovní den mimo běžné okno, n-tý v pořadí (1 = první po okně)
function mimoDen(n = 1) {
  let d = OKNO[2], i = 0;
  while (i < n) { d = pridejDny(d, 1); if (jePracovni(d)) i++; }
  return d;
}

// Příprava značky bez kontroly pravidel (rezervace vytvořená dřív)
async function pripravZnacku(den, misto, uid = 'u1') {
  await priprav((db) => setDoc(...znacka(db, den, misto, uid)));
}

const kontext = (uid) => env.authenticatedContext(uid).firestore();

// Zápis bez kontroly pravidel (příprava dat)
async function priprav(fn) {
  await env.withSecurityRulesDisabled(async (ctx) => fn(ctx.firestore()));
}
async function pripravRez(den, misto, p, o) {
  await priprav((db) => setDoc(doc(db, id(den, misto, p)), { ...pul(den, misto, p, o), vytvoreno: new Date() }));
}

before(async () => {
  env = await initializeTestEnvironment({
    projectId: 'demo-parkovani',
    firestore: { rules: PRAVIDLA_TEST, host: '127.0.0.1', port: 8080 },
  });
});
after(async () => { await env?.cleanup(); });
beforeEach(async () => {
  await env.clearFirestore();
  await priprav(async (db) => {
    await setDoc(doc(db, 'users/admin1'), { role: 'admin', jmeno: 'Admin Test' });
    await setDoc(doc(db, 'users/u1'), { role: 'user', jmeno: 'Uživatel Jedna' });
    await setDoc(doc(db, 'users/u2'), { role: 'user', jmeno: 'Uživatel Dva' });
  });
});

describe('Povinné scénáře', () => {
  test('uživatel zapíše do volného místa (celý den i půlden)', async () => {
    const db = kontext('u1');
    await assertSucceeds(celyDen(db, DEN, 256));
    await assertSucceeds(jednaPul(db, OKNO[1], 257, 'odpoledne'));
  });

  test('uživatel nezapíše do obsazeného místa', async () => {
    await pripravRez(DEN, 256, 'dopoledne', { uid: 'u1' });
    const db = kontext('u2');
    // přepsání cizí půlky
    await assertFails(jednaPul(db, DEN, 256, 'dopoledne', { uid: 'u2', jmeno: 'Uživatel Dva' }));
    // celý den, když je dopoledne obsazené
    await assertFails(celyDen(db, DEN, 256, { uid: 'u2', jmeno: 'Uživatel Dva' }));
    // volné odpoledne vedle obsazeného dopoledne jde
    await assertSucceeds(jednaPul(db, DEN, 256, 'odpoledne', { uid: 'u2', jmeno: 'Uživatel Dva' }));
  });

  test('uživatel nezapíše mimo časové okno', async () => {
    const db = kontext('u1');
    const ctvrty = oknoUzivatele(DNES, 4)[3];          // 4. pracovní den = už mimo okno
    await assertFails(celyDen(db, ctvrty, 255));
    await assertFails(celyDen(db, pridejDny(DNES, -1), 255)); // včera
    await assertFails(celyDen(db, pridejDny(DNES, 30), 255)); // daleko dopředu
  });

  test('uživatel nesmaže cizí rezervaci, vlastní (i potvrzenou) ano', async () => {
    await pripravRez(DEN, 380, 'dopoledne', { uid: 'u1', stav: 'potvrzeno' });
    await assertFails(deleteDoc(doc(kontext('u2'), id(DEN, 380, 'dopoledne'))));
    await assertSucceeds(deleteDoc(doc(kontext('u1'), id(DEN, 380, 'dopoledne'))));
  });

  test('administrátor může potvrdit', async () => {
    await pripravRez(DEN, 381, 'dopoledne', { uid: 'u1' });
    await assertSucceeds(updateDoc(doc(kontext('admin1'), id(DEN, 381, 'dopoledne')), { stav: 'potvrzeno' }));
    const s = await getDoc(doc(kontext('u1'), id(DEN, 381, 'dopoledne')));
    assert.equal(s.data().stav, 'potvrzeno');
  });
});

describe('Časové okno: pracovní dny a svátky (Europe/Prague)', () => {
  // Pro 14 dní od dneška musí server povolit zápis přesně v těch dnech, které
  // vypočte aplikace. Tím se ověří i víkendy a svátky.
  test('server povolí přesně dny, které ukazuje aplikace', async () => {
    const db = kontext('u1');
    for (let i = 0; i < 14; i++) {
      const den = pridejDny(DNES, i);
      const zapis = jednaPul(db, den, 382, 'dopoledne');
      if (OKNO.includes(den)) await assertSucceeds(zapis, `den ${den} má být povolen`);
      else await assertFails(zapis, `den ${den} má být zakázán`);
    }
  });

  test('aplikace nikdy nenabízí víkend ani svátek', () => {
    for (const d of OKNO) assert.ok(jePracovni(d), d);
  });

  test('seznam svátků je v pravidlech stejný jako v aplikaci', () => {
    const blok = PRAVIDLA.match(/function svatkyRoku\(rok\)\s*\{([\s\S]*?)\n    \}/);
    assert.ok(blok, 'v pravidlech chybí funkce svatkyRoku()');
    // v pravidlech jsou čísla dnů od 1. 1. 1970, v aplikaci RRRRMMDD; za svátky každého
    // roku je navíc 1. leden příštího roku (viz komentář u svatkyRoku v pravidlech)
    const poRocich = new Map();
    for (const k of SVATKY) {
      const rok = Math.floor(k / 10000);
      if (!poRocich.has(rok)) poRocich.set(rok, []);
      poRocich.get(rok).push(Date.UTC(rok, Math.floor(k / 100) % 100 - 1, k % 100) / 86400000);
    }
    const zAplikace = [...poRocich].flatMap(([rok, dny]) => [...dny, Date.UTC(rok + 1, 0, 1) / 86400000]);
    const zPravidel = (blok[1].match(/\b\d{5}\b/g) || []).map(Number);
    assert.deepEqual(zPravidel, zAplikace);
  });
});

describe('Pomocné funkce pravidel (čas Europe/Prague)', () => {
  // Zápis projde jen tehdy, když funkce v pravidlech vrátí očekávanou hodnotu.
  test('poslední neděle v březnu a říjnu 2026–2030 (přechod letního času)', async () => {
    const db = kontext('u1');
    for (let rok = 2026; rok <= 2030; rok++) {
      for (const mesic of [3, 10]) {
        const d31 = new Date(Date.UTC(rok, mesic - 1, 31));
        const ocekavano = Date.UTC(rok, mesic - 1, 31 - d31.getUTCDay()); // getUTCDay: 0 = neděle
        await assertSucceeds(setDoc(doc(db, `_nedele/${rok}_${mesic}`), { rok, mesic, ocekavano }));
        await assertFails(setDoc(doc(db, `_nedele/${rok}_${mesic}_spatne`), { rok, mesic, ocekavano: ocekavano + 86400000 }));
      }
    }
  });

  test('den v týdnu z textu RRRR-MM-DD (0 = pondělí)', async () => {
    const db = kontext('u1');
    for (let i = 0; i < 14; i++) {
      const den = pridejDny('2026-12-14', i * 37);
      const ocekavano = (new Date(den + 'T00:00:00Z').getUTCDay() + 6) % 7;
      await assertSucceeds(setDoc(doc(db, `_den/${den}`), { den, ocekavano }));
    }
  });
});

describe('Stav, role a údaje', () => {
  test('uživatel nevytvoří rezervaci rovnou potvrzenou', async () => {
    await assertFails(jednaPul(kontext('u1'), DEN, 255, 'dopoledne', { stav: 'potvrzeno' }));
  });

  test('uživatel nezmění stav ani cizí rezervaci', async () => {
    await pripravRez(DEN, 255, 'dopoledne', { uid: 'u1' });
    await assertFails(updateDoc(doc(kontext('u1'), id(DEN, 255, 'dopoledne')), { stav: 'potvrzeno' }));
    await assertFails(updateDoc(doc(kontext('u2'), id(DEN, 255, 'dopoledne')), { typ: 'zakaznik', zakaznik: 'X' }));
  });

  test('uživatel nezapíše za jiného (cizí uid nebo jméno)', async () => {
    const db = kontext('u1');
    // značky mají oba uživatelé připravené, takže zápis selže opravdu kvůli uid / jménu
    await pripravZnacku(DEN, 255, 'u1'); await pripravZnacku(DEN, 255, 'u2');
    await assertFails(setDoc(doc(db, id(DEN, 255, 'dopoledne')), pul(DEN, 255, 'dopoledne', { uid: 'u2', jmeno: 'Uživatel Dva' })));
    await assertFails(setDoc(doc(db, id(DEN, 255, 'dopoledne')), pul(DEN, 255, 'dopoledne', { jmeno: 'Někdo jiný' })));
    await assertSucceeds(setDoc(doc(db, id(DEN, 255, 'dopoledne')), pul(DEN, 255, 'dopoledne')));
  });

  test('administrátor zapisuje jen jako potvrzeno, i mimo okno', async () => {
    const db = kontext('admin1');
    const daleko = pridejDny(DNES, 20);
    await assertFails(setDoc(doc(db, id(DEN, 255, 'dopoledne')), pul(DEN, 255, 'dopoledne', { uid: 'admin1', jmeno: 'Admin Test' })));
    await assertSucceeds(setDoc(doc(db, id(daleko, 255, 'dopoledne')),
      pul(daleko, 255, 'dopoledne', { uid: 'admin1', jmeno: 'Admin Test', stav: 'potvrzeno' })));
  });

  test('administrátor smaže a upraví libovolnou rezervaci', async () => {
    await pripravRez(DEN, 379, 'odpoledne', { uid: 'u1' });
    const db = kontext('admin1');
    await assertSucceeds(updateDoc(doc(db, id(DEN, 379, 'odpoledne')), { typ: 'zakaznik', zakaznik: 'Firma s.r.o.' }));
    await assertSucceeds(deleteDoc(doc(db, id(DEN, 379, 'odpoledne'))));
  });

  test('aplikace nemůže měnit role (ani vlastní)', async () => {
    await assertFails(setDoc(doc(kontext('u1'), 'users/u1'), { role: 'admin', jmeno: 'Uživatel Jedna' }));
    await assertFails(updateDoc(doc(kontext('admin1'), 'users/u1'), { role: 'admin' }));
    await assertSucceeds(getDoc(doc(kontext('u1'), 'users/u1')));
    await assertFails(getDoc(doc(kontext('u1'), 'users/u2')));
  });

  test('účet bez role nic nečte ani nezapíše', async () => {
    const db = kontext('cizi');
    await assertFails(getDoc(doc(db, id(DEN, 255, 'dopoledne'))));
    await assertFails(setDoc(doc(db, id(DEN, 255, 'dopoledne')), pul(DEN, 255, 'dopoledne', { uid: 'cizi', jmeno: 'X' })));
    await assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), id(DEN, 255, 'dopoledne'))));
  });
});

describe('Zákazník, celý den a úpravy', () => {
  test('rezervace pro zákazníka vyžaduje jméno zákazníka', async () => {
    const db = kontext('u1');
    await assertFails(setDoc(doc(db, id(DEN, 378, 'dopoledne')), pul(DEN, 378, 'dopoledne', { typ: 'zakaznik', zakaznik: '' })));
    await assertSucceeds(setDoc(doc(db, id(DEN, 378, 'dopoledne')), pul(DEN, 378, 'dopoledne', { typ: 'zakaznik', zakaznik: 'ACME s.r.o.' })));
  });

  test('celý den nejde zapsat jen jednou půlkou', async () => {
    await assertFails(setDoc(doc(kontext('u1'), id(DEN, 378, 'dopoledne')), pul(DEN, 378, 'dopoledne', { cast: 'cely_den' })));
  });

  test('celý den se maže jen celý', async () => {
    await priprav(async (db) => {
      for (const p of ['dopoledne', 'odpoledne']) await setDoc(doc(db, id(DEN, 378, p)), { ...pul(DEN, 378, p, { cast: 'cely_den' }), vytvoreno: new Date() });
    });
    const db = kontext('u1');
    await assertFails(deleteDoc(doc(db, id(DEN, 378, 'dopoledne'))));
    const b = writeBatch(db);
    b.delete(doc(db, id(DEN, 378, 'dopoledne'))); b.delete(doc(db, id(DEN, 378, 'odpoledne')));
    await assertSucceeds(b.commit());
  });

  test('úprava vlastní potvrzené rezervace z celého dne na dopoledne ponechá stav', async () => {
    await priprav(async (db) => {
      for (const p of ['dopoledne', 'odpoledne']) await setDoc(doc(db, id(DEN, 379, p)), { ...pul(DEN, 379, p, { cast: 'cely_den', stav: 'potvrzeno' }), vytvoreno: new Date() });
    });
    const db = kontext('u1');
    const b = writeBatch(db);
    b.delete(doc(db, id(DEN, 379, 'odpoledne')));
    b.update(doc(db, id(DEN, 379, 'dopoledne')), { cast: 'dopoledne' });
    await assertSucceeds(b.commit());
  });

  test('přesun vlastní potvrzené rezervace z dopoledne na odpoledne zachová potvrzení', async () => {
    await pripravRez(DEN, 380, 'dopoledne', { stav: 'potvrzeno' });
    await pripravZnacku(DEN, 380);
    const db = kontext('u1');
    const b = writeBatch(db);
    b.delete(doc(db, id(DEN, 380, 'dopoledne')));
    b.set(doc(db, id(DEN, 380, 'odpoledne')), pul(DEN, 380, 'odpoledne', { stav: 'potvrzeno' }));
    await assertSucceeds(b.commit());
  });

  test('cizí potvrzená půlka nedovolí vytvořit potvrzenou druhou půlku', async () => {
    await pripravRez(DEN, 381, 'dopoledne', { uid: 'u2', jmeno: 'Uživatel Dva', stav: 'potvrzeno' });
    await assertFails(jednaPul(kontext('u1'), DEN, 381, 'odpoledne', { stav: 'potvrzeno' }));
  });
});

describe('Stání manažerů 258 a 259', () => {
  test('uživatel je nezabere, dokud je administrátor neuvolní', async () => {
    const db = kontext('u1');
    await assertFails(jednaPul(db, DEN, 258, 'dopoledne'));
    await assertFails(setDoc(doc(db, `odblokovano/${DEN}_258`), { den: DEN, misto: 258 }));
    await assertSucceeds(setDoc(doc(kontext('admin1'), `odblokovano/${DEN}_258`), { den: DEN, misto: 258, kdo: 'Admin Test' }));
    await assertSucceeds(jednaPul(db, DEN, 258, 'dopoledne'));
    // 259 zůstává blokované (zkouší jiný uživatel, aby nevadilo omezení jedné rezervace na den)
    await assertFails(jednaPul(kontext('u2'), DEN, 259, 'dopoledne', { uid: 'u2', jmeno: 'Uživatel Dva' }));
  });
});

describe('Jedna rezervace „pro mě“ na den', () => {
  // jedna instance Firestore na test (dávka nesmí míchat dokumenty z různých instancí)
  let u1db;
  beforeEach(() => { u1db = kontext('u1'); });
  const U1 = () => u1db;
  const dvojka = { uid: 'u2', jmeno: 'Uživatel Dva' };

  test('druhé místo pro sebe na stejný den nejde, ani půlkou', async () => {
    await assertSucceeds(celyDen(U1(), DEN, 255));
    // rezervace bez značky
    await assertFails(setDoc(doc(U1(), id(DEN, 256, 'dopoledne')), pul(DEN, 256, 'dopoledne')));
    // se značkou, kterou se pokusí přepsat na druhé místo
    await assertFails(jednaPul(U1(), DEN, 256, 'dopoledne'));
    // druhá značka jinde než u rezervace
    const b = writeBatch(U1());
    b.set(doc(U1(), `jedno/${DEN}_u1`), { den: DEN, uid: 'u1', misto: 256 });
    await assertFails(b.commit());
    // stejné místo a druhá půlka (jedno stání) je v pořádku
    await assertSucceeds(jednaPul(U1(), OKNO[1], 257, 'dopoledne'));
  });

  test('zákazníků může mít uživatel kolik chce, i na den s vlastní rezervací', async () => {
    await assertSucceeds(celyDen(U1(), DEN, 255));
    await assertSucceeds(jednaPul(U1(), DEN, 256, 'dopoledne', { typ: 'zakaznik', zakaznik: 'ACME s.r.o.' }));
    await assertSucceeds(jednaPul(U1(), DEN, 257, 'dopoledne', { typ: 'zakaznik', zakaznik: 'ACME s.r.o.' }));
    await assertSucceeds(jednaPul(U1(), DEN, 378, 'odpoledne', { typ: 'zakaznik', zakaznik: 'Jiná firma' }));
  });

  test('jiný den a jiný uživatel nevadí', async () => {
    await assertSucceeds(celyDen(U1(), DEN, 255));
    await assertSucceeds(celyDen(U1(), OKNO[1], 255));
    await assertSucceeds(celyDen(kontext('u2'), DEN, 256, dvojka));
  });

  test('po zrušení první rezervace (i se značkou) jde vzít jiné místo', async () => {
    await assertSucceeds(celyDen(U1(), DEN, 255));
    // smazání rezervace bez smazání značky by značku nechalo viset; smazat ji pravidla dovolí
    const b = writeBatch(U1());
    for (const p of ['dopoledne', 'odpoledne']) b.delete(doc(U1(), id(DEN, 255, p)));
    b.delete(doc(U1(), `jedno/${DEN}_u1`));
    await assertSucceeds(b.commit());
    await assertSucceeds(celyDen(U1(), DEN, 256));
  });

  test('značku nejde smazat, dokud rezervace existuje; cizí značku nikdo', async () => {
    await assertSucceeds(celyDen(U1(), DEN, 255));
    await assertFails(deleteDoc(doc(U1(), `jedno/${DEN}_u1`)));
    await assertFails(deleteDoc(doc(kontext('u2'), `jedno/${DEN}_u1`)));
    await assertFails(setDoc(doc(kontext('u2'), `jedno/${DEN}_u1`), { den: DEN, uid: 'u1', misto: 256 }));
    await assertFails(setDoc(doc(U1(), `jedno/${DEN}_u2`), { den: DEN, uid: 'u2', misto: 256 }));
  });

  test('zbylá značka po smazané rezervaci se přepíše a neblokuje', async () => {
    await pripravZnacku(DEN, 255);                      // značka bez rezervace (např. po zásahu admina)
    await assertSucceeds(celyDen(U1(), DEN, 256));      // aplikace značku přepíše
    await assertFails(jednaPul(U1(), DEN, 257, 'dopoledne')); // a teď už platí pro 256
  });

  test('zákazníka nejde změnit na „pro mě“, když už mám ten den rezervaci pro sebe', async () => {
    await assertSucceeds(celyDen(U1(), DEN, 255));
    await assertSucceeds(jednaPul(U1(), DEN, 256, 'dopoledne', { typ: 'zakaznik', zakaznik: 'ACME' }));
    await assertFails(updateDoc(doc(U1(), id(DEN, 256, 'dopoledne')), { typ: 'zamestnanec', zakaznik: '' }));
  });

  test('administrátor omezení nemá', async () => {
    const adm = { uid: 'admin1', jmeno: 'Admin Test', stav: 'potvrzeno' };
    await assertSucceeds(celyDen(kontext('admin1'), DEN, 255, adm));
    await assertSucceeds(celyDen(kontext('admin1'), DEN, 256, adm));
  });

  test('administrátor smaže značku uživatele (smazání jeho rezervace)', async () => {
    await assertSucceeds(celyDen(U1(), DEN, 255));
    await assertSucceeds(deleteDoc(doc(kontext('admin1'), `jedno/${DEN}_u1`)));
  });
});

describe('Mimořádné rezervace (mimo běžné okno, max 3, popis, schvaluje administrátor)', () => {
  let u1db;
  beforeEach(() => { u1db = kontext('u1'); });
  const U1 = () => u1db;

  test('uživatel mimo okno rezervuje s popisem; počítá se i celý den a zákazník', async () => {
    await assertSucceeds(mimo(U1(), mimoDen(1), 255, CELY));
    await assertSucceeds(mimo(U1(), mimoDen(2), 256, ['dopoledne'], { slot: 2, typ: 'zakaznik', zakaznik: 'ACME s.r.o.' }));
    const s = await getDoc(doc(U1(), id(mimoDen(1), 255, 'dopoledne')));
    assert.equal(s.data().stav, 'ceka', 'mimořádná žádost čeká na schválení');
  });

  test('bez popisu, bez přihrádky nebo s cizí přihrádkou to nejde', async () => {
    const den = mimoDen(1);
    await assertFails(mimo(U1(), den, 255, CELY, { popis: '' }));
    await assertFails(mimo(U1(), den, 255, CELY, { znackaSlotu: false }));
    await assertFails(mimo(U1(), den, 255, CELY, { slot: 4 }));
    // přihrádka jiného místa než rezervace
    const b = writeBatch(U1());
    b.set(...znacka(U1(), den, 255, 'u1'));
    b.set(doc(U1(), 'zvlastni/u1_1'), { den, misto: 256, uid: 'u1', slot: 1 });
    for (const p of CELY) b.set(doc(U1(), id(den, 255, p)), { ...pul(den, 255, p, { cast: 'cely_den' }), popis: 'x', slot: 1 });
    await assertFails(b.commit());
    // rezervace bez popisu a bez přihrádky (jako v okně) mimo okno nejde
    await assertFails(jednaPul(U1(), den, 257, 'dopoledne'));
  });

  test('v běžném okně se popis ani přihrádka nepoužívají', async () => {
    await assertFails(mimo(U1(), OKNO[0], 255, CELY));
  });

  test('čtvrtou současně otevřenou nejde, přihrádku přepsat také ne', async () => {
    await assertSucceeds(mimo(U1(), mimoDen(1), 255, CELY, { slot: 1 }));
    await assertSucceeds(mimo(U1(), mimoDen(2), 255, CELY, { slot: 2 }));
    await assertSucceeds(mimo(U1(), mimoDen(3), 255, CELY, { slot: 3 }));
    await assertFails(mimo(U1(), mimoDen(4), 255, CELY, { slot: 1 }));
    await assertFails(mimo(U1(), mimoDen(4), 255, CELY, { slot: 2 }));
    await assertFails(mimo(U1(), mimoDen(4), 255, CELY, { slot: 4 }));
  });

  test('po zrušení (rezervace i přihrádka) jde zase přidat další', async () => {
    await assertSucceeds(mimo(U1(), mimoDen(1), 255, CELY, { slot: 1 }));
    await assertSucceeds(mimo(U1(), mimoDen(2), 255, CELY, { slot: 2 }));
    await assertSucceeds(mimo(U1(), mimoDen(3), 255, CELY, { slot: 3 }));
    const b = writeBatch(U1());
    for (const p of CELY) b.delete(doc(U1(), id(mimoDen(2), 255, p)));
    b.delete(doc(U1(), `jedno/${mimoDen(2)}_u1`));
    b.delete(doc(U1(), 'zvlastni/u1_2'));
    await assertSucceeds(b.commit());
    await assertSucceeds(mimo(U1(), mimoDen(4), 255, CELY, { slot: 2 }));
  });

  test('přihrádka po uplynulém dnu nebo po smazané rezervaci se přepíše', async () => {
    const vcera = pridejDny(DNES, -1);
    await priprav((db) => setDoc(doc(db, 'zvlastni/u1_1'), { den: vcera, misto: 255, uid: 'u1', slot: 1 }));   // uplynulý den
    await priprav((db) => setDoc(doc(db, 'zvlastni/u1_2'), { den: mimoDen(5), misto: 256, uid: 'u1', slot: 2 })); // bez rezervace
    await priprav((db) => setDoc(doc(db, 'zvlastni/u1_3'), { den: mimoDen(6), misto: 257, uid: 'u1', slot: 3 })); // bez rezervace
    await assertSucceeds(mimo(U1(), mimoDen(1), 255, CELY, { slot: 1 }));
    await assertSucceeds(mimo(U1(), mimoDen(2), 255, CELY, { slot: 2 }));
    await assertSucceeds(mimo(U1(), mimoDen(3), 255, CELY, { slot: 3 }));
  });

  test('přihrádku nejde smazat, dokud rezervace existuje, ani cizí', async () => {
    await assertSucceeds(mimo(U1(), mimoDen(1), 255, CELY));
    await assertFails(deleteDoc(doc(U1(), 'zvlastni/u1_1')));
    await assertFails(deleteDoc(doc(kontext('u2'), 'zvlastni/u1_1')));
    await assertFails(setDoc(doc(kontext('u2'), 'zvlastni/u1_2'), { den: mimoDen(2), misto: 255, uid: 'u1', slot: 2 }));
    await assertSucceeds(deleteDoc(doc(kontext('admin1'), 'zvlastni/u1_1')));   // administrátor ano
  });

  test('dohled: pracovní den do 90 dní ano, dál, víkend a svátek ne', async () => {
    let posledni = pridejDny(DNES, 90);
    while (!jePracovni(posledni)) posledni = pridejDny(posledni, -1);
    let dalsi = pridejDny(posledni, 1);
    while (!jePracovni(dalsi)) dalsi = pridejDny(dalsi, 1);
    let vikend = pridejDny(OKNO[2], 1);
    while (jePracovni(vikend)) vikend = pridejDny(vikend, 1);
    await assertFails(mimo(U1(), dalsi, 255, CELY, { slot: 1 }), `den ${dalsi} je už za dohledem`);
    await assertFails(mimo(U1(), vikend, 255, CELY, { slot: 1 }), `den ${vikend} je víkend`);
    await assertFails(mimo(U1(), pridejDny(DNES, -1), 255, CELY, { slot: 1 }), 'včera');
    await assertSucceeds(mimo(U1(), posledni, 255, CELY, { slot: 1 }), `den ${posledni} je poslední povolený`);
  });

  test('stále platí jedna rezervace „pro mě“ na den, zákazníků může být víc', async () => {
    const den = mimoDen(1);
    await assertSucceeds(mimo(U1(), den, 255, CELY, { slot: 1 }));
    await assertFails(mimo(U1(), den, 256, CELY, { slot: 2 }));
    await assertSucceeds(mimo(U1(), den, 256, CELY, { slot: 2, typ: 'zakaznik', zakaznik: 'Firma' }));
  });

  test('stání manažerů mimo okno zůstává blokované', async () => {
    await assertFails(mimo(U1(), mimoDen(1), 258, CELY));
  });

  test('administrátor rezervuje kamkoli bez popisu, potvrzuje a upravuje cizí žádost', async () => {
    const adm = kontext('admin1');
    await assertSucceeds(celyDen(adm, pridejDny(DNES, 20), 255, { uid: 'admin1', jmeno: 'Admin Test', stav: 'potvrzeno' }));
    await assertSucceeds(mimo(U1(), mimoDen(1), 256, CELY));
    const b = writeBatch(adm);
    for (const p of CELY) b.update(doc(adm, id(mimoDen(1), 256, p)), { stav: 'potvrzeno' });
    await assertSucceeds(b.commit());
  });

  test('uživatel mimořádnou žádost upraví (část dne), ale nezmění popis ani přihrádku', async () => {
    const den = mimoDen(1);
    await assertSucceeds(mimo(U1(), den, 255, CELY));
    await assertFails(updateDoc(doc(U1(), id(den, 255, 'dopoledne')), { popis: 'jiný důvod' }));
    await assertFails(updateDoc(doc(U1(), id(den, 255, 'dopoledne')), { slot: 2 }));
    // celý den -> dopoledne
    const b = writeBatch(U1());
    b.delete(doc(U1(), id(den, 255, 'odpoledne')));
    b.update(doc(U1(), id(den, 255, 'dopoledne')), { cast: 'dopoledne' });
    await assertSucceeds(b.commit());
    // přesun dopoledne -> odpoledne (nová půlka nese popis i přihrádku)
    const c = writeBatch(U1());
    c.delete(doc(U1(), id(den, 255, 'dopoledne')));
    c.set(doc(U1(), id(den, 255, 'odpoledne')), { ...pul(den, 255, 'odpoledne'), popis: 'Návštěva zákazníka', slot: 1 });
    await assertSucceeds(c.commit());
  });

  test('druhá půlka téhož místa a dne používá stejnou přihrádku', async () => {
    const den = mimoDen(1);
    await assertSucceeds(mimo(U1(), den, 255, ['dopoledne'], { slot: 1 }));
    await assertSucceeds(mimo(U1(), den, 255, ['odpoledne'], { slot: 1, znackaSlotu: false, znackaDne: false }));
  });
});

describe('Administrátor zapisuje za jiného uživatele a stání manažerů', () => {
  test('administrátor zapíše rezervaci na jiného uživatele (včetně značky) a uživatel ji může zrušit', async () => {
    const adm = kontext('admin1');
    const b = writeBatch(adm);
    b.set(doc(adm, `jedno/${DEN}_u1`), { den: DEN, uid: 'u1', misto: 256 });
    for (const p of ['dopoledne', 'odpoledne']) b.set(doc(adm, id(DEN, 256, p)), pul(DEN, 256, p, { cast: 'cely_den', uid: 'u1', jmeno: 'Uživatel Jedna', stav: 'potvrzeno' }));
    await assertSucceeds(b.commit());
    // uživatel si na ten den nevezme druhé místo (značka platí i pro rezervaci od administrátora)
    await assertFails(jednaPul(kontext('u1'), DEN, 257, 'dopoledne'));
    // ale svou rezervaci zruší (i se značkou)
    const dbu = kontext('u1');
    const c = writeBatch(dbu);
    for (const p of ['dopoledne', 'odpoledne']) c.delete(doc(dbu, id(DEN, 256, p)));
    c.delete(doc(dbu, `jedno/${DEN}_u1`));
    await assertSucceeds(c.commit());
  });

  test('značku pro jiného zakládá jen administrátor', async () => {
    await assertFails(setDoc(doc(kontext('u2'), `jedno/${DEN}_u1`), { den: DEN, uid: 'u1', misto: 256 }));
    await assertSucceeds(setDoc(doc(kontext('admin1'), `jedno/${DEN}_u1`), { den: DEN, uid: 'u1', misto: 256 }));
  });

  test('administrátor zapíše stání 258 a 259 bez uvolnění, uživatel ne', async () => {
    const adm = kontext('admin1');
    await assertSucceeds(celyDen(adm, DEN, 258, { uid: 'admin1', jmeno: 'Admin Test', stav: 'potvrzeno' }));
    await assertFails(celyDen(kontext('u1'), DEN, 259));
  });
});
