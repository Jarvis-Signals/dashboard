import {
  CONFIG,
  resolveAdminLoginEmail,
  ADMIN_UNAUTHORIZED_CODE,
  isAuthorizedAdminUser,
  getAdminUnauthorizedMessage
} from './config.js';

const DEFAULT_SDK_VERSION = '10.14.1';
const DEFAULT_COL = 'global_ideas';

let fbAppPromise = null;
let firestoreSdkPromise = null;
let authSdkPromise = null;
let activeUnsub = null;
let activeAuthUnsub = null;
let cachedUser = null;

export function getGlobalIdeasCollectionName() {
  const raw = String(CONFIG.FIREBASE_GLOBAL_IDEAS_COLLECTION || DEFAULT_COL).trim();
  return raw || DEFAULT_COL;
}

export function isGlobalFirebaseConfigured() {
  const c = CONFIG.FIREBASE_CONFIG;
  return Boolean(c && c.apiKey && c.projectId && c.appId);
}

function getSdkVersion() {
  return String(CONFIG.FIREBASE_SDK_VERSION || DEFAULT_SDK_VERSION).trim() || DEFAULT_SDK_VERSION;
}

async function ensureApp() {
  if (!isGlobalFirebaseConfigured()) {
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

export function getGlobalIdeasUser() {
  return isAuthorizedAdminUser(cachedUser) ? cachedUser : null;
}

export async function initGlobalIdeasAuth(onChange) {
  if (!isGlobalFirebaseConfigured()) return null;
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

export function formatGlobalAuthError(err, fallback = 'Operasi autentikasi gagal.') {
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

export async function signInGlobalIdeasAdmin(email, password, { remember = true } = {}) {
  const rawIdentifier = String(email || '').trim();
  if (!rawIdentifier || !password) {
    throw new Error('Email/username dan password wajib diisi.');
  }
  const resolved = resolveAdminLoginEmail(rawIdentifier);
  if (!resolved.ok) {
    const err = new Error(resolved.error);
    err.code = 'auth/unknown-username';
    throw err;
  }
  const { sdk, auth } = await ensureAuth();
  try {
    const persistence = remember
      ? sdk.browserLocalPersistence
      : sdk.browserSessionPersistence;
    if (persistence && typeof sdk.setPersistence === 'function') {
      await sdk.setPersistence(auth, persistence);
    }
  } catch (persistErr) {
    console.warn('setPersistence gagal, lanjut dengan mode default:', persistErr);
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
  return cachedUser;
}

export async function sendGlobalIdeasPasswordReset(email) {
  const resolved = resolveAdminLoginEmail(email);
  if (!resolved.ok) {
    const err = new Error(resolved.error);
    err.code = 'auth/unknown-username';
    throw err;
  }
  const { sdk, auth } = await ensureAuth();
  await sdk.sendPasswordResetEmail(auth, resolved.email);
}

export async function signOutGlobalIdeasAdmin() {
  const { sdk, auth } = await ensureAuth();
  await sdk.signOut(auth);
  cachedUser = null;
}

const VALID_IDEA_STATUSES = new Set(['Active', 'Target Hit', 'Stoploss Hit', 'BE', 'Invalid']);

export function normalizeIdeaStatus(raw) {
  const s = String(raw || '').trim();
  return VALID_IDEA_STATUSES.has(s) ? s : 'Active';
}

function normalizeNullableMs(val) {
  if (val === null || val === undefined || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function mapDocToIdea(docSnap) {
  const d = docSnap.data() || {};
  const status = normalizeIdeaStatus(d.status);
  return {
    id: docSnap.id,
    title: String(d.title || '').trim(),
    description: String(d.description || ''),
    category: String(d.category || 'Crypto'),
    ticker: String(d.ticker || '').trim().toUpperCase(),
    bias: String(d.bias || 'Neutral'),
    entry: d.entry !== undefined && d.entry !== null ? String(d.entry).trim() : '',
    tp: d.tp !== undefined && d.tp !== null ? String(d.tp).trim() : '',
    sl: d.sl !== undefined && d.sl !== null ? String(d.sl).trim() : '',
    status,
    outcomePrice: d.outcomePrice !== undefined && d.outcomePrice !== null ? String(d.outcomePrice).trim() : '',
    outcomeNote: d.outcomeNote !== undefined && d.outcomeNote !== null ? String(d.outcomeNote) : '',
    outcomeSource: d.outcomeSource === 'auto_confirmed' || d.outcomeSource === 'manual' ? d.outcomeSource : '',
    closedAtMs: normalizeNullableMs(d.closedAtMs),
    autoTrack: Boolean(d.autoTrack),
    yahooSymbol: String(d.yahooSymbol || '').trim().toUpperCase(),
    autoCheckFromMs: normalizeNullableMs(d.autoCheckFromMs),
    imageDataUrl: typeof d.imageDataUrl === 'string' ? d.imageDataUrl : '',
    imageMeta: d.imageMeta || null,
    createdAtMs: Number.isFinite(Number(d.createdAtMs)) ? Number(d.createdAtMs) : Date.now(),
    updatedAtMs: Number.isFinite(Number(d.updatedAtMs)) ? Number(d.updatedAtMs) : Number(d.createdAtMs) || Date.now(),
    authorEmail: String(d.authorEmail || '')
  };
}

export async function fetchGlobalIdeas() {
  const { sdk, db } = await ensureFirestore();
  const colRef = sdk.collection(db, getGlobalIdeasCollectionName());
  const q = sdk.query(colRef, sdk.orderBy('createdAtMs', 'desc'));
  const snap = await sdk.getDocs(q);
  return snap.docs.map(mapDocToIdea);
}

export async function subscribeGlobalIdeas(onRows, onError) {
  const { sdk, db } = await ensureFirestore();
  unsubscribeGlobalIdeas();
  const colRef = sdk.collection(db, getGlobalIdeasCollectionName());
  const q = sdk.query(colRef, sdk.orderBy('createdAtMs', 'desc'));
  activeUnsub = sdk.onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map(mapDocToIdea);
      if (typeof onRows === 'function') onRows(rows);
    },
    (err) => {
      if (typeof onError === 'function') onError(err);
    }
  );
  return activeUnsub;
}

export function unsubscribeGlobalIdeas() {
  if (typeof activeUnsub === 'function') {
    activeUnsub();
    activeUnsub = null;
  }
}

export async function createGlobalIdea(payload) {
  const { sdk, db } = await ensureFirestore();
  const now = Date.now();
  const colRef = sdk.collection(db, getGlobalIdeasCollectionName());
  const status = normalizeIdeaStatus(payload.status);
  const isClosed = status !== 'Active';
  const autoTrack = Boolean(payload.autoTrack) && String(payload.bias || 'Neutral') !== 'Neutral';
  const yahooSymbol = String(payload.yahooSymbol || '').trim().toUpperCase();
  const docData = {
    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    category: String(payload.category || 'Crypto'),
    ticker: String(payload.ticker || '').trim().toUpperCase(),
    bias: String(payload.bias || 'Neutral'),
    entry: String(payload.entry || '').trim(),
    tp: String(payload.tp || '').trim(),
    sl: String(payload.sl || '').trim(),
    status,
    outcomePrice: isClosed ? String(payload.outcomePrice || '').trim() : '',
    outcomeNote: isClosed ? String(payload.outcomeNote || '').trim() : '',
    outcomeSource: isClosed
      ? (payload.outcomeSource === 'auto_confirmed' ? 'auto_confirmed' : 'manual')
      : '',
    closedAtMs: isClosed ? (normalizeNullableMs(payload.closedAtMs) || now) : null,
    autoTrack,
    yahooSymbol,
    autoCheckFromMs: autoTrack ? (normalizeNullableMs(payload.autoCheckFromMs) || now) : null,
    imageDataUrl: typeof payload.imageDataUrl === 'string' ? payload.imageDataUrl : '',
    imageMeta: payload.imageMeta || null,
    createdAtMs: now,
    updatedAtMs: now,
    authorEmail: cachedUser?.email || ''
  };
  const ref = await sdk.addDoc(colRef, docData);
  return { id: ref.id, ...docData };
}

export async function updateGlobalIdea(id, payload) {
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getGlobalIdeasCollectionName(), String(id));
  const now = Date.now();
  const status = normalizeIdeaStatus(payload.status);
  const isClosed = status !== 'Active';
  const autoTrack = Boolean(payload.autoTrack) && String(payload.bias || 'Neutral') !== 'Neutral';
  const yahooSymbol = String(payload.yahooSymbol || '').trim().toUpperCase();
  const docData = {
    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    category: String(payload.category || 'Crypto'),
    ticker: String(payload.ticker || '').trim().toUpperCase(),
    bias: String(payload.bias || 'Neutral'),
    entry: String(payload.entry || '').trim(),
    tp: String(payload.tp || '').trim(),
    sl: String(payload.sl || '').trim(),
    status,
    outcomePrice: isClosed ? String(payload.outcomePrice || '').trim() : '',
    outcomeNote: isClosed ? String(payload.outcomeNote || '').trim() : '',
    outcomeSource: isClosed
      ? (payload.outcomeSource === 'auto_confirmed' ? 'auto_confirmed' : 'manual')
      : '',
    closedAtMs: isClosed ? (normalizeNullableMs(payload.closedAtMs) || now) : null,
    autoTrack,
    yahooSymbol,
    autoCheckFromMs: autoTrack ? (normalizeNullableMs(payload.autoCheckFromMs) || now) : null,
    imageDataUrl: typeof payload.imageDataUrl === 'string' ? payload.imageDataUrl : '',
    imageMeta: payload.imageMeta || null,
    updatedAtMs: now
  };
  await sdk.updateDoc(ref, docData);
  return { id: String(id), ...docData };
}

export async function updateGlobalIdeaOutcome(id, patch = {}) {
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getGlobalIdeasCollectionName(), String(id));
  const now = Date.now();
  const status = normalizeIdeaStatus(patch.status);
  const isClosed = status !== 'Active';
  const docData = {
    status,
    outcomePrice: isClosed ? String(patch.outcomePrice || '').trim() : '',
    outcomeNote: isClosed ? String(patch.outcomeNote || '').trim() : '',
    outcomeSource: isClosed
      ? (patch.outcomeSource === 'auto_confirmed' ? 'auto_confirmed' : 'manual')
      : '',
    closedAtMs: isClosed ? (normalizeNullableMs(patch.closedAtMs) || now) : null,
    updatedAtMs: now
  };
  await sdk.updateDoc(ref, docData);
  return { id: String(id), ...docData };
}

export async function deleteGlobalIdea(id) {
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getGlobalIdeasCollectionName(), String(id));
  await sdk.deleteDoc(ref);
}
