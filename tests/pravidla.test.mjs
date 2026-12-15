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

// Celý den = obě půlky v jednom zápisu (batch)
function celyDen(db, den, misto, o = {}) {
  const b = writeBatch(db);
  for (const p of ['dopoledne', 'odpoledne']) b.set(doc(db, id(den, misto, p)), pul(den, misto, p, { ...o, cast: 'cely_den' }));
  return b.commit();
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
    await assertSucceeds(setDoc(doc(db, id(DEN, 257, 'odpoledne')), pul(DEN, 257, 'odpoledne')));
  });

  test('uživatel nezapíše do obsazeného místa', async () => {
    await pripravRez(DEN, 256, 'dopoledne', { uid: 'u1' });
    const db = kontext('u2');
    // přepsání cizí půlky
    await assertFails(setDoc(doc(db, id(DEN, 256, 'dopoledne')), pul(DEN, 256, 'dopoledne', { uid: 'u2', jmeno: 'Uživatel Dva' })));
    // celý den, když je dopoledne obsazené
    await assertFails(celyDen(db, DEN, 256, { uid: 'u2', jmeno: 'Uživatel Dva' }));
    // volné odpoledne vedle obsazeného dopoledne jde
    await assertSucceeds(setDoc(doc(db, id(DEN, 256, 'odpoledne')), pul(DEN, 256, 'odpoledne', { uid: 'u2', jmeno: 'Uživatel Dva' })));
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
      const zapis = setDoc(doc(db, id(den, 382, 'dopoledne')), pul(den, 382, 'dopoledne'));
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
    const zPravidel = (blok[1].match(/\b\d{5}\b/g) || []).map(Number);
    // v pravidlech jsou čísla dnů od 1. 1. 1970, v aplikaci RRRRMMDD
    const zAplikace = SVATKY.map((k) => Date.UTC(Math.floor(k / 10000), Math.floor(k / 100) % 100 - 1, k % 100) / 86400000);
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
    await assertFails(setDoc(doc(kontext('u1'), id(DEN, 255, 'dopoledne')), pul(DEN, 255, 'dopoledne', { stav: 'potvrzeno' })));
  });

  test('uživatel nezmění stav ani cizí rezervaci', async () => {
    await pripravRez(DEN, 255, 'dopoledne', { uid: 'u1' });
    await assertFails(updateDoc(doc(kontext('u1'), id(DEN, 255, 'dopoledne')), { stav: 'potvrzeno' }));
    await assertFails(updateDoc(doc(kontext('u2'), id(DEN, 255, 'dopoledne')), { typ: 'zakaznik', zakaznik: 'X' }));
  });

  test('uživatel nezapíše za jiného (cizí uid nebo jméno)', async () => {
    const db = kontext('u1');
    await assertFails(setDoc(doc(db, id(DEN, 255, 'dopoledne')), pul(DEN, 255, 'dopoledne', { uid: 'u2', jmeno: 'Uživatel Dva' })));
    await assertFails(setDoc(doc(db, id(DEN, 255, 'dopoledne')), pul(DEN, 255, 'dopoledne', { jmeno: 'Někdo jiný' })));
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
    const db = kontext('u1');
    const b = writeBatch(db);
    b.delete(doc(db, id(DEN, 380, 'dopoledne')));
    b.set(doc(db, id(DEN, 380, 'odpoledne')), pul(DEN, 380, 'odpoledne', { stav: 'potvrzeno' }));
    await assertSucceeds(b.commit());
  });

  test('cizí potvrzená půlka nedovolí vytvořit potvrzenou druhou půlku', async () => {
    await pripravRez(DEN, 381, 'dopoledne', { uid: 'u2', jmeno: 'Uživatel Dva', stav: 'potvrzeno' });
    await assertFails(setDoc(doc(kontext('u1'), id(DEN, 381, 'odpoledne')), pul(DEN, 381, 'odpoledne', { stav: 'potvrzeno' })));
  });
});

describe('Stání manažerů 258 a 259', () => {
  test('uživatel je nezabere, dokud je administrátor neuvolní', async () => {
    const db = kontext('u1');
    await assertFails(setDoc(doc(db, id(DEN, 258, 'dopoledne')), pul(DEN, 258, 'dopoledne')));
    await assertFails(setDoc(doc(db, `odblokovano/${DEN}_258`), { den: DEN, misto: 258 }));
    await assertSucceeds(setDoc(doc(kontext('admin1'), `odblokovano/${DEN}_258`), { den: DEN, misto: 258, kdo: 'Admin Test' }));
    await assertSucceeds(setDoc(doc(db, id(DEN, 258, 'dopoledne')), pul(DEN, 258, 'dopoledne')));
    // 259 zůstává blokované
    await assertFails(setDoc(doc(db, id(DEN, 259, 'dopoledne')), pul(DEN, 259, 'dopoledne')));
  });
});
