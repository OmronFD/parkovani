// Service worker: umožní instalaci na plochu a spuštění aplikace i bez sítě.
// Data rezervací sem nepatří – ta drží offline mezipaměť Firestore.
// Při změně souborů aplikace zvyšte VERZE, aby si telefony stáhly novou verzi.
const VERZE = 'parkovani-v8';
const FB = 'https://www.gstatic.com/firebasejs/13.5.1/';

const SOUBORY = [
  './', './index.html', './manifest.json', './css/styl.css',
  './js/app.js', './js/data.js', './js/datum.js', './js/firebase.js', './js/firebase-config.js',
  './js/mista.js', './js/svatky.js',
  './icons/icon-192.png', './icons/icon-512.png', './icons/icon-maskable-512.png', './icons/apple-touch-icon.png',
  FB + 'firebase-app.js', FB + 'firebase-auth.js', FB + 'firebase-firestore.js',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERZE).then((c) => Promise.all(SOUBORY.map((u) => c.add(new Request(u, { cache: 'reload' }))))).then(() => self.skipWaiting()));
});

// Smazání starých verzí mezipaměti.
self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      .then((klice) => Promise.all(klice.filter((k) => k !== VERZE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const vlastni = url.origin === self.location.origin;
  const sdk = req.url.startsWith(FB);
  if (!vlastni && !sdk) return; // Firestore a přihlášení jdou vždy přímo na server

  if (sdk) {
    // Verzované soubory SDK se nemění: nejdřív mezipaměť.
    e.respondWith(caches.match(req).then((r) => r || fetch(req)));
    return;
  }
  // Soubory aplikace: nejdřív síť (aby se projevila nová verze), bez sítě mezipaměť.
  e.respondWith(
    // cache: 'no-cache' = vždy ověřit na serveru; GitHub Pages jinak dovolí prohlížeči držet starý soubor až 10 minut
    fetch(req.url, { cache: 'no-cache' })
      .then((res) => {
        if (res.ok) { const kopie = res.clone(); caches.open(VERZE).then((c) => c.put(req, kopie)); }
        return res;
      })
      .catch(() => caches.match(req, { ignoreSearch: true })
        .then((r) => r || (req.mode === 'navigate' ? caches.match('./index.html') : undefined))
        .then((r) => r || new Response('Bez připojení k internetu.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
});
