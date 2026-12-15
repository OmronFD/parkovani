// Parkovací místa podle původní rezervační tabulky.
// Dock 3 je hlavní budova (kancelář), proto je první.
export const DOCKY = [
  { cislo: 3, nazev: 'Dock 3', popis: 'hlavní budova', mista: [255, 256, 257, 258, 259] },
  { cislo: 4, nazev: 'Dock 4', popis: 'vedlejší budova', mista: [378, 379, 380, 381, 382] },
];

export const MISTA = DOCKY.flatMap((d) => d.mista);

// Stání předrezervovaná pro manažery. Běžný uživatel je zabere jen tehdy,
// když je administrátor pro daný den uvolní. Seznam je i ve firestore.rules.
export const VYHRAZENA = [258, 259];

export function dockMista(misto) {
  return DOCKY.find((d) => d.mista.includes(misto));
}

// Půlky dne. Rezervace na celý den = dva dokumenty (dopoledne + odpoledne)
// s polem cast = 'cely_den'; díky tomu databáze sama hlídá obsazenost každé půlky.
export const PULKY = ['dopoledne', 'odpoledne'];
export const CASTI = ['cely_den', 'dopoledne', 'odpoledne'];
export const NAZEV_CASTI = { cely_den: 'celý den', dopoledne: 'dopoledne', odpoledne: 'odpoledne' };

export function pulkyCasti(cast) {
  return cast === 'cely_den' ? PULKY : [cast];
}
