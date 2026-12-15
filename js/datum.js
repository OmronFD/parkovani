// Práce s kalendářními dny v časovém pásmu Europe/Prague.
// Den se v aplikaci i v databázi ukládá jako text 'RRRR-MM-DD' (pražské datum),
// takže nezáleží na časovém pásmu telefonu. Počítání s dny probíhá v UTC,
// kde nevzniká problém s přechodem na letní čas.
import { SVATKY } from './svatky.js';

const PRAHA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Prague', year: 'numeric', month: '2-digit', day: '2-digit',
});

// Dnešní datum v Praze jako 'RRRR-MM-DD'. Parametr ted slouží pro testy.
export function dnesPraha(ted = new Date()) {
  return PRAHA.format(ted); // formát en-CA je přímo RRRR-MM-DD
}

// Převod 'RRRR-MM-DD' na Date o půlnoci UTC (jen pro počítání dnů).
function naUtc(den) {
  const [r, m, d] = den.split('-').map(Number);
  return new Date(Date.UTC(r, m - 1, d));
}

function zUtc(datum) {
  return datum.toISOString().slice(0, 10);
}

// Posun o n kalendářních dnů.
export function pridejDny(den, n) {
  const d = naUtc(den);
  d.setUTCDate(d.getUTCDate() + n);
  return zUtc(d);
}

// Den v týdnu: 0 = neděle, 1 = pondělí … 6 = sobota.
export function denVTydnu(den) {
  return naUtc(den).getUTCDay();
}

export function jeSvatek(den) {
  return SVATKY.includes(Number(den.replaceAll('-', '')));
}

// Pracovní den = ne sobota, ne neděle, ne státní svátek.
export function jePracovni(den) {
  const dt = denVTydnu(den);
  return dt !== 0 && dt !== 6 && !jeSvatek(den);
}

// Okno pro běžného uživatele: první 3 pracovní dny počínaje dneškem.
// (Dnes se počítá, jen když je pracovní.) Stejnou logiku vynucuje firestore.rules.
export function oknoUzivatele(dnes = dnesPraha(), pocet = 3) {
  const dny = [];
  let den = dnes;
  for (let i = 0; i < 15 && dny.length < pocet; i++) {
    if (jePracovni(den)) dny.push(den);
    den = pridejDny(den, 1);
  }
  return dny;
}

// Pondělí týdne, do kterého den patří.
export function pondeli(den) {
  const dt = denVTydnu(den);
  return pridejDny(den, dt === 0 ? -6 : 1 - dt);
}

// Číslo týdne podle ISO 8601.
export function cisloTydne(den) {
  const d = naUtc(den);
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));
  const zacatekRoku = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  return Math.ceil(((d - zacatekRoku) / 86400000 + 1) / 7);
}

const ZKRATKY = ['Ne', 'Po', 'Út', 'St', 'Čt', 'Pá', 'So'];
const NAZVY = ['neděle', 'pondělí', 'úterý', 'středa', 'čtvrtek', 'pátek', 'sobota'];

export function zkratkaDne(den) { return ZKRATKY[denVTydnu(den)]; }
export function nazevDne(den) { return NAZVY[denVTydnu(den)]; }

// '2026-12-15' → '15. 12.'
export function kratkeDatum(den) {
  const [, m, d] = den.split('-').map(Number);
  return `${d}. ${m}.`;
}

// Popisek dne vzhledem k dnešku: 'Dnes', 'Zítra', jinak zkratka dne.
export function popisekDne(den, dnes = dnesPraha()) {
  if (den === dnes) return 'Dnes';
  if (den === pridejDny(dnes, 1)) return 'Zítra';
  return NAZVY[denVTydnu(den)].replace(/^./, (c) => c.toUpperCase());
}
