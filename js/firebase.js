// Inicializace Firebase. SDK se načítá jako ES moduly z oficiální CDN
// (bez build kroku). Verze ověřena v dokumentaci:
// https://firebase.google.com/docs/web/alt-setup
// Při změně verze ji změňte i v sw.js (seznam souborů pro offline).
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  connectAuthEmulator,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';
import {
  initializeFirestore, persistentLocalCache, persistentMultipleTabManager, connectFirestoreEmulator,
  collection, doc, query, where, onSnapshot, runTransaction, writeBatch,
  serverTimestamp, getDoc, getDocs, setDoc, deleteDoc,
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

// Konfigurace projektu je v samostatném souboru (viz README).
import { firebaseConfig } from './firebase-config.js';

// Vývoj: na localhostu s parametrem ?emulator se aplikace připojí k lokálním
// emulátorům Firebase (viz README, „Vyzkoušení na počítači“). Na GitHub Pages se to nikdy nestane.
export const EMULATOR = ['localhost', '127.0.0.1'].includes(location.hostname)
  && new URLSearchParams(location.search).has('emulator');

export const app = initializeApp(EMULATOR ? { apiKey: 'demo', projectId: 'demo-parkovani', authDomain: 'localhost' } : firebaseConfig);

// Přihlášení si prohlížeč pamatuje (výchozí trvalé úložiště pro web),
// takže se uživatel přihlašuje jen jednou na zařízení.
export const auth = getAuth(app);
auth.languageCode = 'cs';

// Offline mezipaměť: při výpadku sítě se zobrazí naposledy načtená data.
export const db = initializeFirestore(app, {
  localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
});

if (EMULATOR) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
}

export {
  onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
  collection, doc, query, where, onSnapshot, runTransaction, writeBatch,
  serverTimestamp, getDoc, getDocs, setDoc, deleteDoc,
};
