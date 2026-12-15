// Naplní lokální emulátory (Auth + Firestore) smyšlenými účty a rezervacemi,
// aby šla aplikace vyzkoušet na počítači bez skutečného projektu Firebase.
// Spouští `npm run emulator` (viz README). Na skutečný projekt se nepřipojuje.
import { dnesPraha, oknoUzivatele } from '../js/datum.js';

const PROJEKT = 'demo-parkovani';
const AUTH = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo';
const FS = `http://127.0.0.1:8080/v1/projects/${PROJEKT}/databases/(default)/documents`;
const HESLO = 'test1234'; // jen pro lokální emulátor

const UCTY = [
  { email: 'admin@test.local', role: 'admin', jmeno: 'Admin Test' },
  { email: 'novak@test.local', role: 'user', jmeno: 'Novák' },
  { email: 'svoboda@test.local', role: 'user', jmeno: 'Svoboda' },
];

// Převod JS hodnot na formát REST API Firestore
function hodnota(v) {
  if (typeof v === 'number') return { integerValue: String(v) };
  if (v instanceof Date) return { timestampValue: v.toISOString() };
  return { stringValue: String(v) };
}
async function zapis(cesta, data) {
  const fields = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, hodnota(v)]));
  // „Bearer owner“ = zápis v emulátoru bez kontroly pravidel
  const r = await fetch(`${FS}/${cesta}`, {
    method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer owner' },
    body: JSON.stringify({ fields }),
  });
  if (!r.ok) throw new Error(`${cesta}: ${r.status} ${await r.text()}`);
}

const uid = {};
for (const u of UCTY) {
  const r = await fetch(AUTH, { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: u.email, password: HESLO, returnSecureToken: true }) });
  const j = await r.json();
  if (!j.localId) throw new Error(`${u.email}: ${JSON.stringify(j)}`);
  uid[u.jmeno] = j.localId;
  await zapis(`users/${j.localId}`, { role: u.role, jmeno: u.jmeno });
}
await zapis('nastaveni/mista', {}); // prázdné = u stání se zobrazí „Vyhrazeno“

const [d0, d1, d2] = oknoUzivatele(dnesPraha());
// Rezervace „pro mě“ má jako v aplikaci i značku jedno/{den}_{uid} (jedna rezervace na den).
const rez = async (den, misto, pul, cast, kdo, stav, typ = 'zamestnanec', zakaznik = '') => {
  await zapis(`rezervace/${den}_${misto}_${pul}`, { den, misto, pul, cast, uid: uid[kdo], jmeno: kdo, stav, vytvoreno: new Date(), typ, zakaznik });
  if (typ === 'zamestnanec') await zapis(`jedno/${den}_${uid[kdo]}`, { den, uid: uid[kdo], misto });
};

await rez(d0, 255, 'dopoledne', 'cely_den', 'Svoboda', 'potvrzeno');
await rez(d0, 255, 'odpoledne', 'cely_den', 'Svoboda', 'potvrzeno');
await rez(d1, 256, 'dopoledne', 'dopoledne', 'Svoboda', 'ceka');
await rez(d1, 378, 'dopoledne', 'cely_den', 'Svoboda', 'ceka', 'zakaznik', 'ACME s.r.o.');
await rez(d1, 378, 'odpoledne', 'cely_den', 'Svoboda', 'ceka', 'zakaznik', 'ACME s.r.o.');
await rez(d2, 381, 'odpoledne', 'odpoledne', 'Novák', 'potvrzeno');

console.log(`Hotovo. Účty: ${UCTY.map((u) => u.email).join(', ')} (heslo: ${HESLO}).`);
