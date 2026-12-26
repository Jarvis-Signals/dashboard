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


export const IMAGE_CONFIG = {
  MAX_WIDTH: 1200,
  MAX_HEIGHT: 1200,
  MIN_LONG_EDGE: 480,
  TARGET_DATA_URL_BYTES: 720 * 1024,
  HARD_MAX_DATA_URL_BYTES: 850 * 1024,
  LEGACY_MAX_DATA_URL_BYTES: 960 * 1024,
  MAX_DOC_BYTES: 980 * 1024,
  INITIAL_QUALITY: 0.78,
  MIN_QUALITY: 0.42,
  QUALITY_STEP: 0.09,
  MAX_ATTEMPTS: 6,
  SCALE_FACTOR: 0.82,
  JPEG_BG_COLOR: '#ffffff'
};

const DATA_URL_PREFIX_RE = /^data:image\/(webp|jpeg|png);base64,/;
const INVALID_BASE64_CHAR_RE = /[^A-Za-z0-9+/=]/;
const utf8Encoder = new TextEncoder();

export function sanitizeIdeaImageUrl(raw, { isWrite = false } = {}) {
  if (typeof raw !== 'string') return '';
  const value = raw.trim();
  if (!value) return '';

  if (value.startsWith('https://')) {
    if (value.length > 2048) return '';
    try {
      const parsed = new URL(value);
      return parsed.protocol === 'https:' ? parsed.toString() : '';
    } catch {
      return '';
    }
  }

  const maxLen = isWrite
    ? IMAGE_CONFIG.HARD_MAX_DATA_URL_BYTES
    : IMAGE_CONFIG.LEGACY_MAX_DATA_URL_BYTES;

  if (value.length > maxLen) return '';
  if (!DATA_URL_PREFIX_RE.test(value)) return '';

  const commaIdx = value.indexOf(',');
  const payload = value.slice(commaIdx + 1);
  if (!payload) return '';
  if (isWrite && payload.length % 4 !== 0) return '';
  if (INVALID_BASE64_CHAR_RE.test(payload)) return '';

  const eqIdx = payload.indexOf('=');
  if (eqIdx !== -1) {
    const pad = payload.slice(eqIdx);
    if (pad !== '=' && pad !== '==') return '';
  }

  return value;
}

export function estimateUtf8Bytes(value) {
  const seen = new WeakSet();
  const measure = (v) => {
    if (v === null || v === undefined) return 1;
    const t = typeof v;
    if (t === 'string') return utf8Encoder.encode(v).length + 1;
    if (t === 'number' || t === 'boolean') return 8;
    if (v instanceof Date) return 8;
    if (Array.isArray(v)) return v.reduce((sum, item) => sum + measure(item), 0);
    if (t === 'object') {
      if (seen.has(v)) return 0;
      seen.add(v);
      return Object.entries(v).reduce(
        (sum, [k, val]) => sum + utf8Encoder.encode(k).length + 1 + measure(val),
        0
      );
    }
    return 0;
  };
  return measure(value);
}

function assertDocWithinLimit(docData) {
  const approxBytes = estimateUtf8Bytes(docData);
  if (approxBytes > IMAGE_CONFIG.MAX_DOC_BYTES) {
    const kb = Math.round(approxBytes / 1024);
    throw new Error(
      `Ukuran total ide (~${kb} KB) mendekati batas 1 MiB Firestore. Kurangi panjang teks atau pakai gambar yang lebih ringan.`
    );
  }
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
    imageDataUrl: sanitizeIdeaImageUrl(d.imageDataUrl, { isWrite: false }),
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
    imageDataUrl: payload.imageDataUrl ? sanitizeIdeaImageUrl(payload.imageDataUrl, { isWrite: true }) : '',
    imageMeta: payload.imageDataUrl ? (payload.imageMeta || null) : null,
    createdAtMs: now,
    updatedAtMs: now,
    authorEmail: cachedUser?.email || ''
  };
  if (payload.imageDataUrl && !docData.imageDataUrl) {
    throw new Error('Format gambar tidak valid (hanya WebP/JPEG/PNG Base64 atau HTTPS, maks ~850 KB).');
  }
  assertDocWithinLimit(docData);
  const ref = await sdk.addDoc(colRef, docData);
  return { id: ref.id, ...docData };
}

export async function updateGlobalIdea(id, payload, options = {}) {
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
    updatedAtMs: now
  };
  const imageChanged = Boolean(options.imageChanged);
  const removeImage = Boolean(options.removeImage);
  if (removeImage) {
    docData.imageDataUrl = typeof sdk.deleteField === 'function' ? sdk.deleteField() : '';
    docData.imageMeta = typeof sdk.deleteField === 'function' ? sdk.deleteField() : null;
  } else if (imageChanged || options.forceImageWrite) {
    const safeUrl = payload.imageDataUrl ? sanitizeIdeaImageUrl(payload.imageDataUrl, { isWrite: true }) : '';
    if (payload.imageDataUrl && !safeUrl) {
      throw new Error('Format gambar tidak valid (hanya WebP/JPEG/PNG Base64 atau HTTPS, maks ~850 KB).');
    }
    docData.imageDataUrl = safeUrl;
    docData.imageMeta = safeUrl ? (payload.imageMeta || null) : null;
  }
  assertDocWithinLimit(docData);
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
