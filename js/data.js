// Čtení a zápis rezervací ve Firestore.
// Zápisy běží v transakcích: transakce si přečte dotčené půlky a zapíše jen
// tehdy, když se mezitím nezměnily. Na serveru to navíc hlídá firestore.rules.
import {
  collection, doc, query, where, onSnapshot, runTransaction, writeBatch,
  serverTimestamp, getDoc, setDoc, deleteDoc,
} from './firebase.js';
import { db } from './firebase.js';
import { PULKY, pulkyCasti } from './mista.js';

export class ObsazenoError extends Error {
  constructor() { super('Místo je už obsazené.'); this.name = 'ObsazenoError'; }
}

export const idRezervace = (den, misto, pul) => `${den}_${misto}_${pul}`;
const refRez = (den, misto, pul) => doc(db, 'rezervace', idRezervace(den, misto, pul));

// Profil přihlášeného uživatele (role, jméno). null = účet nemá v aplikaci roli.
export async function nactiProfil(uid) {
  const s = await getDoc(doc(db, 'users', uid));
  return s.exists() ? s.data() : null;
}

// Průběžné sledování rezervací a uvolněných stání v rozsahu dnů (včetně).
// cb dostane { rez: Map(id → data), odblok: Set('den_misto'), zCache: bool }.
export function sleduj(od, doDne, cb, chyba) {
  let rez = new Map(), odblok = new Set(), zCacheR = true, zCacheO = true;
  const posli = () => cb({ rez, odblok, zCache: zCacheR || zCacheO });
  const opt = { includeMetadataChanges: true };
  const u1 = onSnapshot(
    query(collection(db, 'rezervace'), where('den', '>=', od), where('den', '<=', doDne)), opt,
    (s) => { rez = new Map(s.docs.map((d) => [d.id, d.data()])); zCacheR = s.metadata.fromCache; posli(); },
    chyba);
  const u2 = onSnapshot(
    query(collection(db, 'odblokovano'), where('den', '>=', od), where('den', '<=', doDne)), opt,
    (s) => { odblok = new Set(s.docs.map((d) => d.id)); zCacheO = s.metadata.fromCache; posli(); },
    chyba);
  return () => { u1(); u2(); };
}

export async function nactiNastaveni() {
  try {
    const s = await getDoc(doc(db, 'nastaveni', 'mista'));
    return s.exists() ? s.data() : {};
  } catch { return {}; }
}

// Nová rezervace. kdo = { uid, jmeno }, admin => rovnou „potvrzeno“.
export async function vytvor({ den, misto, cast, typ, zakaznik }, kdo, admin) {
  const pulky = pulkyCasti(cast);
  await runTransaction(db, async (tx) => {
    // Nejdřív čtení (transakce vyžaduje čtení před zápisy).
    const snimky = await Promise.all(pulky.map((p) => tx.get(refRez(den, misto, p))));
    if (snimky.some((s) => s.exists())) throw new ObsazenoError();
    for (const p of pulky) {
      tx.set(refRez(den, misto, p), {
        den, misto, pul: p, cast,
        uid: kdo.uid, jmeno: kdo.jmeno,
        stav: admin ? 'potvrzeno' : 'ceka',
        vytvoreno: serverTimestamp(),
        typ, zakaznik: typ === 'zakaznik' ? zakaznik : '',
      });
    }
  });
}

// Úprava existující rezervace (část dne, zákazník, u admina i jméno).
// puvodni = data jedné z půlek upravované rezervace.
// Půlky, které zůstávají, se upraví; nové se vytvoří se stejným stavem;
// půlky, které odpadnou, se smažou. Stav se úpravou nemění.
export async function uprav(puvodni, { cast, typ, zakaznik, jmeno }) {
  const { den, misto } = puvodni;
  const stare = pulkyCasti(puvodni.cast);
  const nove = pulkyCasti(cast);
  await runTransaction(db, async (tx) => {
    const snimky = {};
    for (const p of PULKY) snimky[p] = await tx.get(refRez(den, misto, p));
    // nová půlka nesmí být obsazená někým jiným
    for (const p of nove) {
      const s = snimky[p];
      if (s.exists() && !stare.includes(p)) throw new ObsazenoError();
    }
    const zaklad = {
      cast, typ, zakaznik: typ === 'zakaznik' ? zakaznik : '',
      jmeno: jmeno ?? puvodni.jmeno,
    };
    for (const p of stare) {
      if (!nove.includes(p)) tx.delete(refRez(den, misto, p));
    }
    for (const p of nove) {
      if (stare.includes(p)) {
        tx.update(refRez(den, misto, p), zaklad);
      } else {
        tx.set(refRez(den, misto, p), {
          den, misto, pul: p, uid: puvodni.uid, stav: puvodni.stav,
          vytvoreno: serverTimestamp(), ...zaklad,
        });
      }
    }
  });
}

// Smazání celé rezervace (u celého dne obě půlky najednou).
export async function smaz(r) {
  const b = writeBatch(db);
  for (const p of pulkyCasti(r.cast)) b.delete(refRez(r.den, r.misto, p));
  await b.commit();
}

// Potvrzení administrátorem.
export async function potvrd(r) {
  const b = writeBatch(db);
  for (const p of pulkyCasti(r.cast)) b.update(refRez(r.den, r.misto, p), { stav: 'potvrzeno' });
  await b.commit();
}

// Uvolnění / znovuzablokování stání manažera na daný den.
export async function odblokuj(den, misto, kdo) {
  await setDoc(doc(db, 'odblokovano', `${den}_${misto}`), { den, misto, kdo, kdy: serverTimestamp() });
}
export async function zablokuj(den, misto) {
  await deleteDoc(doc(db, 'odblokovano', `${den}_${misto}`));
}

// Seskupení půlek do „rezervací“: celý den = jedna rezervace ze dvou půlek.
// Vrací pole { id, den, misto, cast, uid, jmeno, stav, typ, zakaznik, vytvoreno }.
export function seskup(rez) {
  const vystup = new Map();
  for (const r of rez.values()) {
    const klic = r.cast === 'cely_den' ? `${r.den}_${r.misto}_cely` : `${r.den}_${r.misto}_${r.pul}`;
    if (!vystup.has(klic)) vystup.set(klic, { ...r, id: klic });
  }
  return [...vystup.values()];
}
