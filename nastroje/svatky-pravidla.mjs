// Vypíše funkci svatkyRoku() pro firestore.rules ze seznamu v js/svatky.js.
//
// Pravidla Firestore drží svátky jako čísla dnů od 1. 1. 1970 (UTC), protože
// výpočet s celými čísly je levný (limit 1000 vyhodnocených výrazů na požadavek).
// Po doplnění svátků do js/svatky.js spusťte:
//   node nastroje/svatky-pravidla.mjs
// a vypsanou funkci vložte do firestore.rules místo staré. Shodu hlídá npm test.

import { SVATKY } from '../js/svatky.js';

const poRocich = new Map();
for (const k of SVATKY) {
  const rok = Math.floor(k / 10000);
  const cislo = Date.UTC(rok, Math.floor(k / 100) % 100 - 1, k % 100) / 86400000;
  if (!poRocich.has(rok)) poRocich.set(rok, []);
  poRocich.get(rok).push(cislo);
}

// Za svátky roku přijde jako poslední prvek 1. leden příštího roku (okno přes přelom roku).
const radky = [...poRocich].map(([rok, dny], i) =>
  `${i === 0 ? '        return' : '           :'} rok == ${rok} ? [${[...dny, Date.UTC(rok + 1, 0, 1) / 86400000].join(', ')}]`);

console.log(`    function svatkyRoku(rok) {
${radky.join('\n')}
           : [];
    }`);
