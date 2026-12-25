import {
  CONFIG,
  resolveAdminLoginEmail,
  ADMIN_UNAUTHORIZED_CODE,
  isAuthorizedAdminUser,
  getAdminUnauthorizedMessage
} from './config.js';

const DEFAULT_SDK_VERSION = '10.14.1';
const DEFAULT_COL = 'screener_snapshot';

let fbAppPromise = null;
let firestoreSdkPromise = null;
let authSdkPromise = null;
let activeSnapUnsub = null;
let activeCfgUnsub = null;
let activeAuthUnsub = null;
let cachedUser = null;

export function getScreenerCollectionName() {
  const raw = String(CONFIG.FIREBASE_SCREENER_COLLECTION || DEFAULT_COL).trim();
  return raw || DEFAULT_COL;
}

export function isScreenerFirebaseConfigured() {
  const c = CONFIG.FIREBASE_CONFIG;
  return Boolean(c && c.apiKey && c.projectId && c.appId);
}

function getSdkVersion() {
  return String(CONFIG.FIREBASE_SDK_VERSION || DEFAULT_SDK_VERSION).trim() || DEFAULT_SDK_VERSION;
}

async function ensureApp() {
  if (!isScreenerFirebaseConfigured()) {
    throw new Error('Konfigurasi Firebase belum lengkap di js/config.js');
  }
  if (!fbAppPromise) {
    const v = getSdkVersion();
    fbAppPromise = import(`https://www.gstatic.com/firebasejs/${v}/firebase-app.js`).then((mod) => {
      const existing = mod.getApps().find((a) => a.name === '[DEFAULT]');
      return existing || mod.initializeApp(CONFIG.FIREBASE_CONFIG);
    });
  }
  return fbAppPromise;
}

async function ensureFirestore() {
  const app = await ensureApp();
  if (!firestoreSdkPromise) {
    const v = getSdkVersion();
    firestoreSdkPromise = import(`https://www.gstatic.com/firebasejs/${v}/firebase-firestore.js`).then((sdk) => ({
      sdk,
      db: sdk.getFirestore(app)
    }));
  }
  return firestoreSdkPromise;
}

async function ensureAuth() {
  const app = await ensureApp();
  if (!authSdkPromise) {
    const v = getSdkVersion();
    authSdkPromise = import(`https://www.gstatic.com/firebasejs/${v}/firebase-auth.js`).then((sdk) => ({
      sdk,
      auth: sdk.getAuth(app)
    }));
  }
  return authSdkPromise;
}

export function getScreenerUser() {
  return isAuthorizedAdminUser(cachedUser) ? cachedUser : null;
}

export async function initScreenerAuth(onChange) {
  if (!isScreenerFirebaseConfigured()) return null;
  const { sdk, auth } = await ensureAuth();
  if (typeof activeAuthUnsub === 'function') {
    try {
      activeAuthUnsub();
    } catch {
      // noop
    }
    activeAuthUnsub = null;
  }
  let rejectingUnauthorized = false;
  return new Promise((resolve) => {
    let resolved = false;
    activeAuthUnsub = sdk.onAuthStateChanged(auth, async (user) => {
      if (user && !isAuthorizedAdminUser(user)) {
        rejectingUnauthorized = true;
        cachedUser = null;
        try {
          await sdk.signOut(auth);
        } catch {
          // Abaikan error signOut paksa
        } finally {
          rejectingUnauthorized = false;
        }
        if (typeof onChange === 'function') {
          onChange(null, { unauthorized: true, message: getAdminUnauthorizedMessage() });
        }
        if (!resolved) {
          resolved = true;
          resolve(null);
        }
        return;
      }
      if (!user && rejectingUnauthorized) {
        return;
      }
      cachedUser = user || null;
      if (typeof onChange === 'function') {
        onChange(cachedUser, { unauthorized: false });
      }
      if (!resolved) {
        resolved = true;
        resolve(cachedUser);
      }
    });
  });
}

export function formatScreenerAuthError(err, fallback = 'Operasi autentikasi gagal.') {
  const code = String(err?.code || '').trim();
  const map = {
    'auth/invalid-credential': 'Email/username atau password salah.',
    'auth/wrong-password': 'Password salah.',
    'auth/user-not-found': 'Akun email Admin tidak ditemukan di Firebase Auth.',
    'auth/invalid-email': 'Format email tidak valid.',
    'auth/missing-email': 'Masukkan email Admin terlebih dahulu.',
    'auth/user-disabled': 'Akun Admin ini telah dinonaktifkan di Firebase Auth.',
    'auth/too-many-requests': 'Terlalu banyak percobaan login. Tunggu sebentar lalu coba lagi.',
    'auth/unauthorized-domain': 'Domain ini belum didaftarkan di Authentication → Settings → Authorized domains.',
    'auth/network-request-failed': 'Koneksi jaringan ke Firebase gagal. Periksa internet Anda.',
    [ADMIN_UNAUTHORIZED_CODE]: getAdminUnauthorizedMessage()
  };
  if (code && map[code]) return map[code];
  return err?.message || fallback;
}

export async function signInScreenerAdmin(email, password, { remember = true } = {}) {
  const rawIdentifier = String(email || '').trim();
  if (!rawIdentifier || !password) {
    throw new Error('Email/username dan password Admin wajib diisi.');
  }
  const resolved = resolveAdminLoginEmail(rawIdentifier);
  if (!resolved.ok) {
    const err = new Error(resolved.error);
    err.code = 'auth/unknown-username';
    throw err;
  }
  const { sdk, auth } = await ensureAuth();
  try {
    const persistence = remember ? sdk.browserLocalPersistence : sdk.browserSessionPersistence;
    if (persistence && typeof sdk.setPersistence === 'function') {
      await sdk.setPersistence(auth, persistence);
    }
  } catch {
    // Tetap lanjut jika browser membatasi persistence
  }
  const cred = await sdk.signInWithEmailAndPassword(auth, resolved.email, password);
  if (!isAuthorizedAdminUser(cred.user)) {
    cachedUser = null;
    try {
      await sdk.signOut(auth);
    } catch {
      // Abaikan error signOut paksa
    }
    const err = new Error(getAdminUnauthorizedMessage());
    err.code = ADMIN_UNAUTHORIZED_CODE;
    throw err;
  }
  cachedUser = cred.user;
  return cred.user;
}

export async function sendScreenerPasswordReset(email) {
  const resolved = resolveAdminLoginEmail(email);
  if (!resolved.ok) {
    const err = new Error(resolved.error);
    err.code = 'auth/unknown-username';
    throw err;
  }
  const { sdk, auth } = await ensureAuth();
  await sdk.sendPasswordResetEmail(auth, resolved.email);
}

export async function signOutScreenerAdmin() {
  const { sdk, auth } = await ensureAuth();
  await sdk.signOut(auth);
  cachedUser = null;
}

export async function subscribeScreenerSnapshot(docId, onData, onError) {
  if (!isScreenerFirebaseConfigured()) return null;
  const { sdk, db } = await ensureFirestore();
  unsubscribeScreenerSnapshot();
  const ref = sdk.doc(db, getScreenerCollectionName(), String(docId));
  activeSnapUnsub = sdk.onSnapshot(
    ref,
    (snap) => {
      onData(snap.exists() ? snap.data() : null);
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
  return activeSnapUnsub;
}

export function unsubscribeScreenerSnapshot() {
  if (typeof activeSnapUnsub === 'function') {
    try {
      activeSnapUnsub();
    } catch {
      // Abaikan error unsubscribe
    }
  }
  activeSnapUnsub = null;
}

export function unsubscribeUniverseConfig() {
  if (typeof activeCfgUnsub === 'function') {
    try {
      activeCfgUnsub();
    } catch {
      // Abaikan error unsubscribe
    }
  }
  activeCfgUnsub = null;
}

export async function subscribeUniverseConfig(onData, onError) {
  if (!isScreenerFirebaseConfigured()) return null;
  const { sdk, db } = await ensureFirestore();
  unsubscribeUniverseConfig();
  const ref = sdk.doc(db, getScreenerCollectionName(), 'universe_config');
  activeCfgUnsub = sdk.onSnapshot(
    ref,
    (snap) => {
      onData(snap.exists() ? snap.data() : null);
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
  return activeCfgUnsub;
}

function stripUndefined(obj) {
  return JSON.parse(JSON.stringify(obj));
}

export async function saveScreenerSnapshot(docId, payload) {
  if (!cachedUser) {
    throw new Error('Login Admin terlebih dahulu untuk menyimpan snapshot.');
  }
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getScreenerCollectionName(), String(docId));
  const cleanPayload = stripUndefined(payload);
  await sdk.setDoc(ref, cleanPayload);
  return cleanPayload;
}

export async function saveUniverseConfig({ lq45, idx80, custom }) {
  if (!cachedUser) {
    throw new Error('Login Admin terlebih dahulu untuk menyimpan daftar emiten.');
  }
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getScreenerCollectionName(), 'universe_config');
  const payload = stripUndefined({
    lq45: Array.isArray(lq45) ? lq45 : [],
    idx80: Array.isArray(idx80) ? idx80 : [],
    custom: Array.isArray(custom) ? custom : [],
    updatedAtMs: Date.now(),
    updatedAtIso: new Date().toISOString(),
    updatedBy: cachedUser.email || cachedUser.uid
  });
  await sdk.setDoc(ref, payload);
  return payload;
}
