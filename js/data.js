// Čtení a zápis rezervací ve Firestore.
// Zápisy běží v transakcích: transakce si přečte dotčené půlky a zapíše jen
// tehdy, když se mezitím nezměnily. Na serveru to navíc hlídá firestore.rules.
import {
  collection, doc, query, where, onSnapshot, runTransaction, writeBatch,
  serverTimestamp, getDoc, getDocs, setDoc, deleteDoc,
} from './firebase.js';
import { db, auth } from './firebase.js';
import { PULKY, pulkyCasti } from './mista.js';
import { dnesPraha, oknoUzivatele } from './datum.js';

// Mimořádné rezervace (dny mimo běžné okno): nejdál DOHLED_DNI dní dopředu (totéž v firestore.rules),
// nejvýš MAX_ZVLASTNICH současně otevřených na uživatele, povinný popis, schvaluje administrátor.
export const DOHLED_DNI = 90;
export const MAX_ZVLASTNICH = 3;
export const jeMimoOkno = (den, dnes = dnesPraha()) => !oknoUzivatele(dnes).includes(den);

export class ObsazenoError extends Error {
  constructor() { super('Místo je už obsazené.'); this.name = 'ObsazenoError'; }
}

// Uživatel už má na ten den rezervaci „pro mě“ na jiném místě.
export class ZvlastniError extends Error {
  constructor() { super(`Máte už ${MAX_ZVLASTNICH} mimořádné rezervace.`); this.name = 'ZvlastniError'; }
}
export class DenError extends Error {
  constructor() { super('Na tento den už máte rezervaci pro sebe.'); this.name = 'DenError'; }
}

export const idRezervace = (den, misto, pul) => `${den}_${misto}_${pul}`;
const refRez = (den, misto, pul) => doc(db, 'rezervace', idRezervace(den, misto, pul));

// Značka „uživatel má na tento den rezervaci pro sebe“ (viz firestore.rules, jedno/{den}_{uid}).
// Pevné ID zaručí, že druhou značku téhož dne nejde vytvořit ani při souběžném zápisu.
const refJedno = (den, uid) => doc(db, 'jedno', `${den}_${uid}`);

const jeMoje = (r, uid) => r.uid === uid && r.typ === 'zamestnanec';

// Přihrádka mimořádné rezervace (viz firestore.rules, zvlastni/{uid}_{1|2|3}).
const refSlot = (uid, slot) => doc(db, 'zvlastni', `${uid}_${slot}`);

// Čtení před zápisem mimořádné rezervace: najde přihrádku, kterou lze použít.
// Přihrádka je volná, když neexistuje, její den uplynul nebo ji nic nedrží.
// Už drží totéž místo a den (druhá půlka téhož místa)? Pak se jen použije.
// Vyhodí ZvlastniError, když jsou všechny tři obsazené.
async function planSlotu(tx, den, uid, misto, dnes) {
  const snimky = await Promise.all([1, 2, 3].map((n) => tx.get(refSlot(uid, n))));
  for (const [i, s] of snimky.entries()) {
    if (s.exists() && s.data().den === den && s.data().misto === misto) return { slot: i + 1, akce: 'zadna' };
  }
  for (const [i, s] of snimky.entries()) {
    const slot = i + 1, data = { den, misto, uid, slot };
    if (!s.exists()) return { slot, data, akce: 'vytvor' };
    const m = s.data();
    if (m.den < dnes) return { slot, data, akce: 'prepis' };
    // zbytek po smazané rezervaci: žádná půlka jejího místa už neexistuje
    const pulky = await Promise.all(PULKY.map((p) => tx.get(refRez(m.den, m.misto, p))));
    if (!pulky.some((r) => r.exists() && r.data().uid === uid)) return { slot, data, akce: 'prepis' };
  }
  throw new ZvlastniError();
}

// Počet současně otevřených mimořádných rezervací (přihrádky, jejichž den ještě neuplynul).
export function sledujZvlastni(uid, cb, chyba) {
  return onSnapshot(query(collection(db, 'zvlastni'), where('uid', '==', uid)),
    (s) => cb(s.docs.map((d) => d.data())), chyba);
}

// Čtení před zápisem rezervace „pro mě“ běžného uživatele: zjistí, co se má se značkou udělat.
// Vyhodí DenError, když uživatel má ten den rezervaci pro sebe jinde.
async function planZnacky(tx, den, uid, misto) {
  const ref = refJedno(den, uid);
  const s = await tx.get(ref);
  const data = { den, uid, misto };
  if (!s.exists()) return { ref, data, akce: 'vytvor' };
  const m = s.data();
  if (m.misto === misto) return { akce: 'zadna' };
  // Značka ukazuje jinam. Platí jen, když tam uživatel pořád má rezervaci pro sebe;
  // jinak je zbytkem po smazané rezervaci a přepíše se.
  for (const p of PULKY) {
    const r = await tx.get(refRez(den, m.misto, p));
    if (r.exists() && jeMoje(r.data(), uid)) throw new DenError();
  }
  return { ref, data, akce: 'prepis' };
}

// Administrátor zapisuje rezervaci „pro mě“ za jiného uživatele: omezení jedné rezervace na den
// pro něj neplatí, ale značka se založí (když ještě není), aby si ten uživatel sám nevzal
// druhé místo. Existující značku nechá být.
async function planZnackyAdmin(tx, den, uid, misto) {
  const ref = refJedno(den, uid);
  const s = await tx.get(ref);
  return s.exists() ? { akce: 'zadna' } : { ref, data: { den, uid, misto }, akce: 'vytvor' };
}

function zapisZnacku(tx, plan) {
  if (plan?.akce === 'vytvor' || plan?.akce === 'prepis') tx.set(plan.ref, plan.data);
}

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

// Všichni uživatelé s rolí (jen administrátor je smí číst): pro zápis rezervace za jiného.
export async function nactiUzivatele() {
  const s = await getDocs(collection(db, 'users'));
  return s.docs.map((d) => ({ uid: d.id, ...d.data() }))
    .filter((u) => ['admin', 'user'].includes(u.role) && u.jmeno)
    .sort((a, b) => a.jmeno.localeCompare(b.jmeno, 'cs'));
}

export async function nactiNastaveni() {
  try {
    const s = await getDoc(doc(db, 'nastaveni', 'mista'));
    return s.exists() ? s.data() : {};
  } catch { return {}; }
}

// Nová rezervace. kdo = { uid, jmeno }, admin => rovnou „potvrzeno“.
export async function vytvor({ den, misto, cast, typ, zakaznik, popis = '' }, kdo, admin) {
  const pulky = pulkyCasti(cast);
  const dnes = dnesPraha();
  // Mimo běžné okno smí běžný uživatel jen mimořádně: s popisem a do přihrádky.
  const mimo = !admin && jeMimoOkno(den, dnes);
  if (mimo && !popis.trim()) throw new Error('Chybí popis mimořádné žádosti.');
  await runTransaction(db, async (tx) => {
    // Nejdřív čtení (transakce vyžaduje čtení před zápisy).
    const snimky = await Promise.all(pulky.map((p) => tx.get(refRez(den, misto, p))));
    if (snimky.some((s) => s.exists())) throw new ObsazenoError();
    // Běžný uživatel smí mít na den jen jednu rezervaci pro sebe (zákazníků může víc).
    const zaJineho = admin && typ === 'zamestnanec' && kdo.uid !== auth.currentUser?.uid;
    const znacka = typ !== 'zamestnanec' ? null
      : admin ? (zaJineho ? await planZnackyAdmin(tx, den, kdo.uid, misto) : null)
      : await planZnacky(tx, den, kdo.uid, misto);
    const plan = mimo ? await planSlotu(tx, den, kdo.uid, misto, dnes) : null;
    zapisZnacku(tx, znacka);
    if (plan && plan.akce !== 'zadna') tx.set(refSlot(kdo.uid, plan.slot), plan.data);
    for (const p of pulky) {
      tx.set(refRez(den, misto, p), {
        den, misto, pul: p, cast,
        uid: kdo.uid, jmeno: kdo.jmeno,
        stav: admin ? 'potvrzeno' : 'ceka',
        vytvoreno: serverTimestamp(),
        typ, zakaznik: typ === 'zakaznik' ? zakaznik : '',
        ...(plan ? { popis: popis.trim(), slot: plan.slot } : {}),
      });
    }
  });
}

// Úprava existující rezervace (část dne, zákazník, u admina i jméno).
// puvodni = data jedné z půlek upravované rezervace.
// Půlky, které zůstávají, se upraví; nové se vytvoří se stejným stavem;
// půlky, které odpadnou, se smažou. Stav se úpravou nemění.
export async function uprav(puvodni, { cast, typ, zakaznik, jmeno }, admin = false) {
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
    // Značka „jedna rezervace pro mě na den“ (jen běžný uživatel a rezervace pro sebe).
    const znacka = !admin && typ === 'zamestnanec' ? await planZnacky(tx, den, puvodni.uid, misto) : null;
    // Přestala být rezervace „pro mě“? Pak se značka uvolní, pokud ji nedrží jiná půlka téhož místa.
    let smazZnacku = null;
    if (puvodni.typ === 'zamestnanec') {
      const zbyva = PULKY.some((p) => (nove.includes(p) ? typ === 'zamestnanec'
        : !stare.includes(p) && snimky[p].exists() && jeMoje(snimky[p].data(), puvodni.uid)));
      if (!zbyva) {
        const ref = refJedno(den, puvodni.uid);
        const s = await tx.get(ref);
        if (s.exists() && s.data().misto === misto) smazZnacku = ref;
      }
    }
    zapisZnacku(tx, znacka);
    if (smazZnacku) tx.delete(smazZnacku);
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
          // mimořádná rezervace si nese popis a přihrádku i na nové půlce
          ...(puvodni.slot ? { popis: puvodni.popis, slot: puvodni.slot } : {}),
        });
      }
    }
  });
}

// Smazání celé rezervace (u celého dne obě půlky najednou).
// Spolu s rezervací „pro mě“ se uvolní i značka jedné rezervace na den.
export async function smaz(r) {
  const smazane = pulkyCasti(r.cast);
  await runTransaction(db, async (tx) => {
    // zbylé půlky téhož místa a dne (u celého dne žádné)
    const zbyle = await Promise.all(PULKY.filter((p) => !smazane.includes(p)).map((p) => tx.get(refRez(r.den, r.misto, p))));
    const zbyleData = zbyle.filter((z) => z.exists()).map((z) => z.data());
    let refJ = null, refS = null;
    if (r.typ === 'zamestnanec') {
      const s = await tx.get(refJedno(r.den, r.uid));
      // značka zůstane, když stejné místo drží ještě jiná půlka téhož uživatele
      if (s.exists() && s.data().misto === r.misto && !zbyleData.some((z) => jeMoje(z, r.uid))) refJ = refJedno(r.den, r.uid);
    }
    if (r.slot) {
      const s = await tx.get(refSlot(r.uid, r.slot));
      // přihrádka mimořádné rezervace se uvolní, když ji nedrží jiná půlka téhož místa
      if (s.exists() && s.data().den === r.den && s.data().misto === r.misto
        && !zbyleData.some((z) => z.uid === r.uid && z.slot === r.slot)) refS = refSlot(r.uid, r.slot);
    }
    for (const p of smazane) tx.delete(refRez(r.den, r.misto, p));
    if (refJ) tx.delete(refJ);
    if (refS) tx.delete(refS);
  });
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
