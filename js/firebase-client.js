import {
  CONFIG,
  resolveAdminLoginEmail,
  ADMIN_UNAUTHORIZED_CODE,
  isAuthorizedAdminUser,
  getAdminUnauthorizedMessage
} from './config.js';
import {
  normalizeSignalStatus,
  parsePrice,
  resolveTickerLogo,
  parseCSV,
  hasSignalHeader,
  normalizeSheetHeader,
  normalizeRows
} from './utils.js';

const DEFAULT_SDK_VERSION = '10.14.1';
const DEFAULT_SIGNALS_COL = 'signals';
const DEFAULT_RECAP_COL = 'recap';
const BATCH_CHUNK_LIMIT = 400; // batas Firestore 500 ops/batch

let fbAppPromise = null;
let firestoreSdkPromise = null;
let authSdkPromise = null;
let activeSnapshotUnsub = null;
let activeAuthUnsub = null;
let cachedAuthUser = null;

export const SIGNAL_CSV_COLUMNS = [
  'id', 'Tab', 'Ticker', 'YahooSymbol', 'Market',
  'Entry', 'Buy1Label', 'Buy2', 'Buy2Label', 'Buy3', 'Buy3Label',
  'TP', 'TP1Label', 'TP2', 'TP2Label', 'TP3', 'TP3Label',
  'SL', 'StartDate', 'Period', 'Status', 'StatusLocked', 'AutoBEP',
  'EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt',
  'LogoURL', 'Analysis', 'ActionURL', 'createdAt', 'updatedAt'
];

export const RECAP_CSV_COLUMNS = [
  'id', 'Status', 'Ticker', 'YahooSymbol', 'Market',
  'Entry', 'Buy2', 'Buy3', 'EffectiveAvg',
  'TP', 'TP2', 'TP3', 'SL', 'AutoBEP',
  'TargetLevel', 'HitTargetLabel', 'HitPrice', 'ReturnPct', 'HitReason',
  'StartDate', 'Period', 'HitAt', 'HitAtWIB', 'Analysis', 'updatedAt'
];

function getSdkVersion() {
  return String(CONFIG.FIREBASE_SDK_VERSION || DEFAULT_SDK_VERSION).trim() || DEFAULT_SDK_VERSION;
}

export function getSignalsCollectionName() {
  return String(CONFIG.FIREBASE_SIGNALS_COLLECTION || DEFAULT_SIGNALS_COL).trim() || DEFAULT_SIGNALS_COL;
}

export function getRecapCollectionName() {
  return String(CONFIG.FIREBASE_RECAP_COLLECTION || DEFAULT_RECAP_COL).trim() || DEFAULT_RECAP_COL;
}

export function isFirebaseConfigComplete() {
  const cfg = CONFIG.FIREBASE_CONFIG;
  if (!cfg || typeof cfg !== 'object') return false;
  const required = ['apiKey', 'authDomain', 'projectId', 'appId'];
  return required.every((key) => {
    const val = String(cfg[key] || '').trim();
    return Boolean(val) && !/GANTI_|PASTE_|ISI_/i.test(val);
  });
}

export function isFirebaseBackendActive() {
  return String(CONFIG.DATA_BACKEND || 'sheet').trim().toLowerCase() === 'firebase' && isFirebaseConfigComplete();
}

export function sanitizeFirestoreDocId(rawId) {
  let s = String(rawId || '')
    .trim()
    .replace(/\//g, '_')
    .replace(/\s+/g, '_')
    .replace(/^\.+$/, 'doc');
  if (/^__.*__$/.test(s)) {
    s = `id_${s}`;
  }
  if (!s) return `sig_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  return s.slice(0, 700);
}

function getFirebaseErrorMessage(err, fallback = 'Operasi Firebase gagal') {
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
    [ADMIN_UNAUTHORIZED_CODE]: getAdminUnauthorizedMessage(),
    'permission-denied': 'Akses ditolak (permission-denied). Pastikan User UID Admin cocok di firestore.rules dan sudah klik Publish.',
    'unavailable': 'Server Firestore sedang tidak tersedia. Coba beberapa saat lagi.'
  };
  if (code && map[code]) return map[code];
  return err?.message || fallback;
}

async function ensureFirebaseApp() {
  if (!isFirebaseConfigComplete()) {
    throw new Error('FIREBASE_CONFIG di js/config.js belum lengkap');
  }
  if (!fbAppPromise) {
    fbAppPromise = (async () => {
      const ver = getSdkVersion();
      const appMod = await import(`https://www.gstatic.com/firebasejs/${ver}/firebase-app.js`);
      const apps = typeof appMod.getApps === 'function' ? appMod.getApps() : [];
      return apps.length > 0 ? appMod.getApp() : appMod.initializeApp(CONFIG.FIREBASE_CONFIG);
    })().catch((err) => {
      fbAppPromise = null;
      throw err;
    });
  }
  return fbAppPromise;
}

async function loadFirestoreSdk() {
  if (!firestoreSdkPromise) {
    firestoreSdkPromise = (async () => {
      const ver = getSdkVersion();
      const [app, fs] = await Promise.all([
        ensureFirebaseApp(),
        import(`https://www.gstatic.com/firebasejs/${ver}/firebase-firestore.js`)
      ]);
      const db = fs.getFirestore(app);
      return { db, fs };
    })().catch((err) => {
      firestoreSdkPromise = null;
      throw err;
    });
  }
  return firestoreSdkPromise;
}

async function loadAuthSdk() {
  if (!authSdkPromise) {
    authSdkPromise = (async () => {
      const ver = getSdkVersion();
      const [app, authMod] = await Promise.all([
        ensureFirebaseApp(),
        import(`https://www.gstatic.com/firebasejs/${ver}/firebase-auth.js`)
      ]);
      const auth = authMod.getAuth(app);
      return { auth, authMod };
    })().catch((err) => {
      authSdkPromise = null;
      throw err;
    });
  }
  return authSdkPromise;
}

function toStringOrEmpty(v) {
  return v === null || v === undefined ? '' : String(v);
}

function toNumOrNull(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function formatHitAtWib(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '';
  try {
    return (
      new Intl.DateTimeFormat('sv-SE', {
        timeZone: 'Asia/Jakarta',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: false
      }).format(new Date(n)) + ' WIB'
    );
  } catch {
    return new Date(n).toISOString();
  }
}

function normalizeClosedTab(status, tabRaw) {
  const st = normalizeSignalStatus(status);
  if (st === 'Target Archived') return 'Archived';
  if (st === 'Hit Stoploss') return 'Stoploss';
  const tb = String(tabRaw || '').trim().toLowerCase();
  if (tb === 'archived') return 'Archived';
  if (tb === 'stoploss' || tb === 'history' || tb === 'history / sl') return 'Stoploss';
  return String(tabRaw || 'Active').trim() || 'Active';
}

function computeReturnPct(entry, tp, effectiveAvg, targetLevel, status, hitReason = '') {
  if (String(hitReason || '').trim().toUpperCase() === 'BEP') return 0;
  const avg = parsePrice(effectiveAvg || entry);
  const tgt = parsePrice(targetLevel);
  if (!Number.isFinite(avg) || avg <= 0 || !Number.isFinite(tgt) || tgt <= 0) return null;
  const e = parsePrice(entry);
  const t = parsePrice(tp);
  const isLong = Number.isFinite(e) && Number.isFinite(t) && t !== e ? t > e : status !== 'Hit Stoploss' ? tgt >= avg : tgt <= avg;
  const pct = isLong ? ((tgt - avg) / avg) * 100 : ((avg - tgt) / avg) * 100;
  return Number.isFinite(pct) ? Number(pct.toFixed(2)) : null;
}

function toSignalDoc(raw, existing = null) {
  const base = existing ? { ...existing, ...raw } : { ...raw };
  const status = normalizeSignalStatus(base.Status);
  const tab = normalizeClosedTab(status, base.Tab);
  const ticker = String(base.Ticker || '')
    .trim()
    .toUpperCase() || String(base.YahooSymbol || '').replace(/\.JK$/i, '').replace(/^IDX:/i, '').trim().toUpperCase();
  const yahooSymbol = String(base.YahooSymbol || '').trim().toUpperCase();
  const market = String(base.Market || '').trim();
  const rawLogo = String(base.LogoURL || '').trim();
  const resolvedLogo = rawLogo || resolveTickerLogo({ Ticker: ticker, YahooSymbol: yahooSymbol, Market: market }).src;

  const doc = {
    id: sanitizeFirestoreDocId(base.id || existing?.id),
    Tab: tab,
    Ticker: ticker,
    YahooSymbol: yahooSymbol,
    Market: market,
    Entry: toStringOrEmpty(base.Entry).trim(),
    Buy1Label: toStringOrEmpty(base.Buy1Label).trim(),
    Buy2: toStringOrEmpty(base.Buy2).trim(),
    Buy2Label: toStringOrEmpty(base.Buy2Label).trim(),
    Buy3: toStringOrEmpty(base.Buy3).trim(),
    Buy3Label: toStringOrEmpty(base.Buy3Label).trim(),
    TP: toStringOrEmpty(base.TP).trim(),
    TP1Label: toStringOrEmpty(base.TP1Label).trim(),
    TP2: toStringOrEmpty(base.TP2).trim(),
    TP2Label: toStringOrEmpty(base.TP2Label).trim(),
    TP3: toStringOrEmpty(base.TP3).trim(),
    TP3Label: toStringOrEmpty(base.TP3Label).trim(),
    SL: toStringOrEmpty(base.SL).trim(),
    StartDate: toStringOrEmpty(base.StartDate).trim(),
    Period: toStringOrEmpty(base.Period).trim(),
    Status: status,
    StatusLocked: Boolean(base.StatusLocked),
    AutoBEP: Boolean(base.AutoBEP),
    HitReason: isClosedStatus(status) ? toStringOrEmpty(base.HitReason).trim() : '',
    HitTargetLabel: isClosedStatus(status) ? toStringOrEmpty(base.HitTargetLabel).trim() : '',
    TargetLevel: isClosedStatus(status) ? toStringOrEmpty(base.TargetLevel).trim() : '',
    HitPrice: isClosedStatus(status) ? toStringOrEmpty(base.HitPrice).trim() : '',
    EffectiveAvg: isClosedStatus(status) ? toStringOrEmpty(base.EffectiveAvg).trim() : '',
    HitAt: isClosedStatus(status) ? (toNumOrNull(base.HitAt) || null) : null,
    LogoURL: resolvedLogo,
    // Pertahankan teks Analysis apa adanya (termasuk newline & awalan simbol)
    Analysis: base.Analysis === null || base.Analysis === undefined ? '' : String(base.Analysis),
    PostTradeNote: base.PostTradeNote === null || base.PostTradeNote === undefined ? '' : String(base.PostTradeNote),
    ActionURL: toStringOrEmpty(base.ActionURL).trim(),
    auditLog: Array.isArray(base.auditLog) ? base.auditLog.slice(-MAX_AUDIT_LOG_ENTRIES) : [],
    updatedAt: Date.now()
  };

  // PENTING: hanya simpan createdAt jika memang ada nilai valid (mis. sinyal baru dari form Admin).
  // Baris migrasi Google Sheets tanpa createdAt harus dibiarkan kosong agar evaluasi StartDate tetap akurat.
  const createdMs = toNumOrNull(raw.createdAt) ?? toNumOrNull(existing?.createdAt);
  if (createdMs !== null) {
    doc.createdAt = createdMs;
  }

  return doc;
}

function toRecapDoc(sigDoc, meta = {}) {
  const status = normalizeSignalStatus(sigDoc.Status);
  const entry = sigDoc.Entry || '';
  const tp = sigDoc.TP || '';
  const sl = sigDoc.SL || '';
  const hitReason = toStringOrEmpty(meta.HitReason || (status === 'Hit Stoploss' ? 'SL' : 'TP')).trim();
  const isBepHit = status === 'Hit Stoploss' && hitReason.toUpperCase() === 'BEP';
  const effectiveAvg = toStringOrEmpty(meta.EffectiveAvg || entry).trim() || entry;
  const fallbackTarget = status === 'Hit Stoploss' ? (isBepHit ? effectiveAvg : sl) : (sigDoc.TP3 || sigDoc.TP2 || tp);
  const targetLevel = toStringOrEmpty(meta.TargetLevel || fallbackTarget).trim();
  const hitTargetLabel = toStringOrEmpty(meta.HitTargetLabel || (isBepHit ? 'BEP' : (status === 'Hit Stoploss' ? 'SL' : 'TP'))).trim();
  const hitPrice = toStringOrEmpty(meta.HitPrice).trim();
  const hitAtMs = toNumOrNull(meta.HitAt) || null;
  const retPct = computeReturnPct(entry, tp, effectiveAvg, targetLevel, status, hitReason);

  return {
    id: sigDoc.id,
    Status: status,
    Ticker: sigDoc.Ticker,
    YahooSymbol: sigDoc.YahooSymbol,
    Market: sigDoc.Market,
    Entry: entry,
    Buy2: sigDoc.Buy2 || '',
    Buy3: sigDoc.Buy3 || '',
    EffectiveAvg: effectiveAvg,
    TP: tp,
    TP2: sigDoc.TP2 || '',
    TP3: sigDoc.TP3 || '',
    SL: sl,
    AutoBEP: Boolean(sigDoc.AutoBEP),
    TargetLevel: targetLevel,
    HitTargetLabel: hitTargetLabel,
    HitPrice: hitPrice,
    ReturnPct: retPct,
    HitReason: hitReason,
    StartDate: sigDoc.StartDate || '',
    Period: sigDoc.Period || '',
    HitAt: hitAtMs,
    HitAtWIB: hitAtMs ? formatHitAtWib(hitAtMs) : '',
    Analysis: sigDoc.Analysis || '',
    updatedAt: Date.now()
  };
}

function mapDocToAppSignal(docId, rawData) {
  const d = rawData || {};
  const ticker = String(d.Ticker || '').trim().toUpperCase();
  const yahooSymbol = String(d.YahooSymbol || '').trim().toUpperCase();
  const market = String(d.Market || '').trim();
  const status = normalizeSignalStatus(d.Status);
  const tab = normalizeClosedTab(status, d.Tab);
  const rawLogo = String(d.LogoURL || '').trim();
  const resolvedLogo = rawLogo || resolveTickerLogo({ Ticker: ticker, YahooSymbol: yahooSymbol, Market: market }).src;
  const createdMs = toNumOrNull(d.createdAt);

  const row = {
    id: String(d.id || docId),
    isFromSheet: true,
    isFromFirestore: true,
    isCustom: false,
    Tab: tab,
    Ticker: ticker,
    YahooSymbol: yahooSymbol,
    Market: market,
    Entry: toStringOrEmpty(d.Entry),
    Buy1Label: toStringOrEmpty(d.Buy1Label),
    Buy2: toStringOrEmpty(d.Buy2),
    Buy2Label: toStringOrEmpty(d.Buy2Label),
    Buy3: toStringOrEmpty(d.Buy3),
    Buy3Label: toStringOrEmpty(d.Buy3Label),
    TP: toStringOrEmpty(d.TP),
    TP1Label: toStringOrEmpty(d.TP1Label),
    TP2: toStringOrEmpty(d.TP2),
    TP2Label: toStringOrEmpty(d.TP2Label),
    TP3: toStringOrEmpty(d.TP3),
    TP3Label: toStringOrEmpty(d.TP3Label),
    SL: toStringOrEmpty(d.SL),
    StartDate: toStringOrEmpty(d.StartDate),
    Period: toStringOrEmpty(d.Period),
    Status: status,
    StatusLocked: Boolean(d.StatusLocked),
    AutoBEP: Boolean(d.AutoBEP),
    HitReason: toStringOrEmpty(d.HitReason).trim(),
    HitTargetLabel: toStringOrEmpty(d.HitTargetLabel).trim(),
    TargetLevel: toStringOrEmpty(d.TargetLevel).trim(),
    HitPrice: toStringOrEmpty(d.HitPrice).trim(),
    EffectiveAvg: toStringOrEmpty(d.EffectiveAvg).trim(),
    HitAt: toNumOrNull(d.HitAt),
    LogoURL: resolvedLogo,
    Analysis: d.Analysis === null || d.Analysis === undefined ? '' : String(d.Analysis),
    PostTradeNote: d.PostTradeNote === null || d.PostTradeNote === undefined ? '' : String(d.PostTradeNote),
    ActionURL: toStringOrEmpty(d.ActionURL),
    auditLog: Array.isArray(d.auditLog) ? d.auditLog : [],
    updatedAt: toNumOrNull(d.updatedAt)
  };

  if (createdMs !== null) {
    row.createdAt = createdMs;
  }

  return row;
}

function sortSignalRows(rows) {
  return rows.slice().sort((a, b) => {
    const tA = toNumOrNull(a.createdAt) || Date.parse(`${a.StartDate || ''}T00:00:00+07:00`) || toNumOrNull(a.updatedAt) || 0;
    const tB = toNumOrNull(b.createdAt) || Date.parse(`${b.StartDate || ''}T00:00:00+07:00`) || toNumOrNull(b.updatedAt) || 0;
    if (tB !== tA) return tB - tA;
    return String(a.Ticker || '').localeCompare(String(b.Ticker || ''));
  });
}

async function commitBatchOps(db, fs, ops) {
  for (let i = 0; i < ops.length; i += BATCH_CHUNK_LIMIT) {
    const chunk = ops.slice(i, i + BATCH_CHUNK_LIMIT);
    const batch = fs.writeBatch(db);
    for (const op of chunk) {
      if (op.type === 'set') {
        if (op.opts) batch.set(op.ref, op.data, op.opts);
        else batch.set(op.ref, op.data);
      } else if (op.type === 'delete') {
        batch.delete(op.ref);
      }
    }
    await batch.commit();
  }
}

export async function fetchFirestoreSignals() {
  const { db, fs } = await loadFirestoreSdk();
  const snap = await fs.getDocs(fs.collection(db, getSignalsCollectionName()));
  const rows = [];
  snap.forEach((docSnap) => {
    rows.push(mapDocToAppSignal(docSnap.id, docSnap.data()));
  });
  return sortSignalRows(rows);
}

export async function subscribeFirestoreSignals(onRows, onError) {
  unsubscribeFirestoreSignals();
  const { db, fs } = await loadFirestoreSdk();
  const colRef = fs.collection(db, getSignalsCollectionName());
  activeSnapshotUnsub = fs.onSnapshot(
    colRef,
    (snap) => {
      const rows = [];
      snap.forEach((docSnap) => {
        rows.push(mapDocToAppSignal(docSnap.id, docSnap.data()));
      });
      if (typeof onRows === 'function') onRows(sortSignalRows(rows));
    },
    (err) => {
      if (typeof onError === 'function') {
        onError(new Error(getFirebaseErrorMessage(err, 'Gagal membaca listener Firestore')));
      }
    }
  );
  return activeSnapshotUnsub;
}

export function unsubscribeFirestoreSignals() {
  if (typeof activeSnapshotUnsub === 'function') {
    try {
      activeSnapshotUnsub();
    } catch {
      // Abaikan error unsubscribe
    }
  }
  activeSnapshotUnsub = null;
}

export function getCurrentFirebaseUser() {
  return isAuthorizedAdminUser(cachedAuthUser) ? cachedAuthUser : null;
}

export async function initFirebaseAuthListener(onChange) {
  const { auth, authMod } = await loadAuthSdk();
  if (typeof activeAuthUnsub === 'function') {
    try {
      activeAuthUnsub();
    } catch {
      // noop
    }
  }
  let rejectingUnauthorized = false;
  return new Promise((resolve) => {
    let resolved = false;
    activeAuthUnsub = authMod.onAuthStateChanged(auth, async (user) => {
      if (user && !isAuthorizedAdminUser(user)) {
        rejectingUnauthorized = true;
        cachedAuthUser = null;
        try {
          await authMod.signOut(auth);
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
      cachedAuthUser = user || null;
      if (typeof onChange === 'function') {
        onChange(cachedAuthUser, { unauthorized: false });
      }
      if (!resolved) {
        resolved = true;
        resolve(cachedAuthUser);
      }
    });
  });
}

export async function signInFirebaseAdmin(email, password, { remember = true } = {}) {
  const rawIdentifier = String(email || '').trim();
  if (!rawIdentifier || !password) {
    return { ok: false, error: 'Email/username dan password wajib diisi.' };
  }
  const resolved = resolveAdminLoginEmail(rawIdentifier);
  if (!resolved.ok) {
    return { ok: false, code: 'auth/unknown-username', error: resolved.error };
  }
  try {
    const { auth, authMod } = await loadAuthSdk();
    try {
      const persistence = remember
        ? authMod.browserLocalPersistence
        : authMod.browserSessionPersistence;
      if (persistence && typeof authMod.setPersistence === 'function') {
        await authMod.setPersistence(auth, persistence);
      }
    } catch (persistErr) {
      console.warn('setPersistence gagal, lanjut dengan mode default:', persistErr);
    }
    const cred = await authMod.signInWithEmailAndPassword(auth, resolved.email, password);
    if (!isAuthorizedAdminUser(cred.user)) {
      cachedAuthUser = null;
      try {
        await authMod.signOut(auth);
      } catch {
        // Abaikan error signOut paksa
      }
      return {
        ok: false,
        code: ADMIN_UNAUTHORIZED_CODE,
        error: getAdminUnauthorizedMessage()
      };
    }
    cachedAuthUser = cred.user;
    return { ok: true, user: cachedAuthUser };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || '',
      error: getFirebaseErrorMessage(err, 'Gagal login Admin Firebase')
    };
  }
}

export async function sendFirebaseAdminPasswordReset(email) {
  const resolved = resolveAdminLoginEmail(email);
  if (!resolved.ok) {
    return { ok: false, code: 'auth/unknown-username', error: resolved.error };
  }
  try {
    const { auth, authMod } = await loadAuthSdk();
    await authMod.sendPasswordResetEmail(auth, resolved.email);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || '',
      error: getFirebaseErrorMessage(err, 'Gagal mengirim tautan reset password.')
    };
  }
}

export async function signOutFirebaseAdmin() {
  try {
    const { auth, authMod } = await loadAuthSdk();
    await authMod.signOut(auth);
    cachedAuthUser = null;
    return { ok: true };
  } catch (err) {
    return { ok: false, error: getFirebaseErrorMessage(err, 'Gagal logout Firebase') };
  }
}

const MAX_AUDIT_LOG_ENTRIES = 25;
const AUDIT_TRACKED_FIELDS = [
  'Entry', 'Buy2', 'Buy3', 'TP', 'TP2', 'TP3', 'SL',
  'Status', 'Tab', 'StatusLocked', 'AutoBEP', 'Period',
  'Analysis', 'PostTradeNote'
];

function maskEmailForAudit(email) {
  const raw = String(email || '').trim();
  if (!raw || !raw.includes('@')) return raw || 'admin';
  const [local, domain] = raw.split('@');
  const visible = local.slice(0, Math.min(2, local.length));
  return `${visible}***@${domain}`;
}

function normalizeAuditVal(v) {
  if (typeof v === 'boolean') return v;
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function diffSignalFields(prevDoc, nextDoc) {
  const prev = prevDoc || {};
  const next = nextDoc || {};
  const changes = [];
  for (const field of AUDIT_TRACKED_FIELDS) {
    const a = normalizeAuditVal(prev[field]);
    const b = normalizeAuditVal(next[field]);
    if (a !== b) {
      changes.push({ field, from: a, to: b });
    }
  }
  return changes;
}

function buildAuditEntry({ action, user, changes = [], clonedFrom = '', at = Date.now() }) {
  const entry = {
    at,
    byUid: user?.uid || '',
    by: maskEmailForAudit(user?.email),
    action: String(action || 'update'),
    changes: Array.isArray(changes) ? changes : []
  };
  if (clonedFrom) entry.clonedFrom = String(clonedFrom);
  return entry;
}

function appendAuditLog(existingLog, entry) {
  const list = Array.isArray(existingLog) ? existingLog.slice() : [];
  if (entry) list.push(entry);
  if (list.length > MAX_AUDIT_LOG_ENTRIES) {
    return list.slice(list.length - MAX_AUDIT_LOG_ENTRIES);
  }
  return list;
}

function isClosedStatus(status) {
  const s = normalizeSignalStatus(status);
  return s === 'Target Archived' || s === 'Hit Stoploss';
}

export async function postFirestoreAction(payload) {
  if (!isFirebaseBackendActive()) {
    return { ok: false, error: 'Backend Firebase belum aktif.' };
  }
  const user = getCurrentFirebaseUser();
  if (!user) {
    return {
      ok: false,
      authRequired: true,
      error: 'Silakan login Admin Firebase terlebih dahulu untuk menyimpan perubahan.'
    };
  }

  const action = String(payload?.action || '').trim().toLowerCase();
  const sigCol = getSignalsCollectionName();
  const recapCol = getRecapCollectionName();

  try {
    const { db, fs } = await loadFirestoreSdk();

    if (action === 'add') {
      const docId = sanitizeFirestoreDocId(payload.id);
      const sigDoc = toSignalDoc({ ...payload, id: docId });
      const clonedFrom = toStringOrEmpty(payload.clonedFrom).trim();
      const createEntry = buildAuditEntry({
        action: clonedFrom ? 'clone' : 'create',
        user,
        changes: [],
        clonedFrom
      });
      sigDoc.auditLog = appendAuditLog([], createEntry);
      const ops = [{ type: 'set', ref: fs.doc(db, sigCol, docId), data: sigDoc }];
      let recapAction = '';
      if (isClosedStatus(sigDoc.Status)) {
        ops.push({ type: 'set', ref: fs.doc(db, recapCol, docId), data: toRecapDoc(sigDoc, payload) });
        recapAction = 'inserted';
      }
      await commitBatchOps(db, fs, ops);
      return {
        ok: true,
        data: {
          id: docId,
          recapSheet: recapCol,
          recapRow: recapAction ? docId : null,
          recapAction
        }
      };
    }

    if (action === 'update') {
      const docId = sanitizeFirestoreDocId(payload.id);
      const sigRef = fs.doc(db, sigCol, docId);
      const recapRef = fs.doc(db, recapCol, docId);
      const [snap, recapSnap] = await Promise.all([fs.getDoc(sigRef), fs.getDoc(recapRef)]);
      const existing = snap.exists() ? snap.data() : null;
      const existingRecap = recapSnap.exists() ? recapSnap.data() : {};
      const sigDoc = toSignalDoc({ ...payload, id: docId }, existing);
      if (payload.clearPeriod) {
        sigDoc.Period = '';
      }
      const changes = diffSignalFields(existing, sigDoc);
      sigDoc.auditLog = changes.length > 0
        ? appendAuditLog(existing?.auditLog, buildAuditEntry({ action: 'update', user, changes }))
        : appendAuditLog(existing?.auditLog, null);
      const ops = [{ type: 'set', ref: sigRef, data: sigDoc }];
      let recapAction = '';
      if (isClosedStatus(sigDoc.Status)) {
        ops.push({ type: 'set', ref: recapRef, data: toRecapDoc(sigDoc, { ...existingRecap, ...payload }) });
        recapAction = recapSnap.exists() ? 'updated' : 'inserted';
      } else {
        ops.push({ type: 'delete', ref: recapRef });
        recapAction = recapSnap.exists() ? 'deleted' : '';
      }
      await commitBatchOps(db, fs, ops);
      return {
        ok: true,
        data: {
          id: docId,
          recapSheet: recapCol,
          savedPeriod: sigDoc.Period,
          recapAction
        }
      };
    }

    if (action === 'delete') {
      const docId = sanitizeFirestoreDocId(payload.id);
      await commitBatchOps(db, fs, [
        { type: 'delete', ref: fs.doc(db, sigCol, docId) },
        { type: 'delete', ref: fs.doc(db, recapCol, docId) }
      ]);
      return {
        ok: true,
        data: { id: docId, recapAction: 'deleted', recapSheet: recapCol }
      };
    }

    if (action === 'reopen') {
      const docId = sanitizeFirestoreDocId(payload.id);
      const sigRef = fs.doc(db, sigCol, docId);
      const snap = await fs.getDoc(sigRef);
      const existing = snap.exists() ? snap.data() : null;
      const nextPatch = {
        Tab: 'Active',
        Status: 'Ongoing',
        HitReason: '',
        HitTargetLabel: '',
        TargetLevel: '',
        HitPrice: '',
        EffectiveAvg: '',
        HitAt: null,
        updatedAt: Date.now()
      };
      const changes = diffSignalFields(existing, { ...(existing || {}), ...nextPatch });
      nextPatch.auditLog = appendAuditLog(
        existing?.auditLog,
        buildAuditEntry({
          action: 'reopen',
          user,
          changes: changes.length > 0 ? changes : [{ field: 'Status', from: existing?.Status || '', to: 'Ongoing' }]
        })
      );
      await commitBatchOps(db, fs, [
        {
          type: 'set',
          ref: sigRef,
          data: nextPatch,
          opts: { merge: true }
        },
        { type: 'delete', ref: fs.doc(db, recapCol, docId) }
      ]);
      return {
        ok: true,
        data: { id: docId, recapAction: 'deleted', recapSheet: recapCol }
      };
    }

    if (action === 'sync_hits_batch' || action === 'sync_hit') {
      const items = action === 'sync_hits_batch'
        ? (Array.isArray(payload.items) ? payload.items : [])
        : [payload];
      const ops = [];
      const results = [];

      for (const item of items) {
        const docId = sanitizeFirestoreDocId(item.id);
        if (!docId) {
          results.push({ ok: false, error: 'ID kosong' });
          continue;
        }
        const sigRef = fs.doc(db, sigCol, docId);
        const snap = await fs.getDoc(sigRef);
        if (!snap.exists()) {
          results.push({ ok: false, skipped: true, error: 'Dokumen tidak ditemukan' });
          continue;
        }
        const existing = snap.data();
        if (existing.StatusLocked) {
          results.push({ ok: false, skipped: true, error: 'Status dikunci' });
          continue;
        }
        const nextStatus = normalizeSignalStatus(item.Status);
        const nextTab = normalizeClosedTab(nextStatus, item.Tab);
        const hitReasonVal = toStringOrEmpty(item.HitReason || (nextStatus === 'Hit Stoploss' ? 'SL' : 'TP')).trim();
        const isBepSync = nextStatus === 'Hit Stoploss' && hitReasonVal.toUpperCase() === 'BEP';
        const hitTargetLabelVal = toStringOrEmpty(item.HitTargetLabel || (isBepSync ? 'BEP' : (nextStatus === 'Hit Stoploss' ? 'SL' : 'TP'))).trim();
        const targetLevelVal = toStringOrEmpty(item.TargetLevel).trim();
        const hitPriceVal = toStringOrEmpty(item.HitPrice).trim();
        const effectiveAvgVal = toStringOrEmpty(item.EffectiveAvg).trim();
        const hitAtMs = toNumOrNull(item.HitAt) || null;
        const existingRawTab = String(existing.Tab || '').trim().toLowerCase();
        const alreadyClosedSame =
          normalizeSignalStatus(existing.Status) === nextStatus &&
          existingRawTab === nextTab.toLowerCase() &&
          toStringOrEmpty(existing.HitReason).trim().toUpperCase() === hitReasonVal.toUpperCase() &&
          toStringOrEmpty(existing.TargetLevel).trim() === targetLevelVal;
        const mergedForRecap = {
          ...existing,
          id: docId,
          Status: nextStatus,
          Tab: nextTab,
          HitReason: hitReasonVal,
          HitTargetLabel: hitTargetLabelVal,
          TargetLevel: targetLevelVal,
          HitPrice: hitPriceVal,
          EffectiveAvg: effectiveAvgVal,
          HitAt: hitAtMs
        };
        if (!alreadyClosedSame) {
          const hitChanges = diffSignalFields(existing, mergedForRecap);
          const nextAuditLog = appendAuditLog(
            existing?.auditLog,
            buildAuditEntry({ action: 'auto_hit', user, changes: hitChanges })
          );
          ops.push({
            type: 'set',
            ref: sigRef,
            data: {
              Tab: nextTab,
              Status: nextStatus,
              HitReason: hitReasonVal,
              HitTargetLabel: hitTargetLabelVal,
              TargetLevel: targetLevelVal,
              HitPrice: hitPriceVal,
              EffectiveAvg: effectiveAvgVal,
              HitAt: hitAtMs,
              auditLog: nextAuditLog,
              updatedAt: Date.now()
            },
            opts: { merge: true }
          });
        }
        if (isClosedStatus(nextStatus)) {
          ops.push({
            type: 'set',
            ref: fs.doc(db, recapCol, docId),
            data: toRecapDoc(mergedForRecap, item)
          });
        }
        results.push({ ok: true, id: docId, recapRow: docId, signalUpdated: !alreadyClosedSame });
      }

      if (ops.length > 0) {
        await commitBatchOps(db, fs, ops);
      }

      return {
        ok: true,
        data: {
          recapSheet: recapCol,
          results
        }
      };
    }

    if (action === 'sync_recap') {
      const [sigSnap, existingRecapSnap] = await Promise.all([
        fs.getDocs(fs.collection(db, sigCol)),
        fs.getDocs(fs.collection(db, recapCol))
      ]);
      const existingRecapMap = new Map();
      existingRecapSnap.forEach((d) => existingRecapMap.set(d.id, d.data()));

      const closedIds = new Set();
      const ops = [];
      let totalClosed = 0;

      sigSnap.forEach((d) => {
        const sigData = d.data();
        const sigDoc = toSignalDoc({ ...sigData, id: d.id }, sigData);
        if (isClosedStatus(sigDoc.Status)) {
          totalClosed++;
          closedIds.add(d.id);
          const prevRecap = existingRecapMap.get(d.id) || {};
          const mergedMeta = { ...prevRecap };
          for (const key of ['EffectiveAvg', 'TargetLevel', 'HitTargetLabel', 'HitPrice', 'HitReason', 'HitAt']) {
            const val = sigData[key];
            if (val !== undefined && val !== null && String(val).trim() !== '') {
              mergedMeta[key] = val;
            }
          }
          ops.push({
            type: 'set',
            ref: fs.doc(db, recapCol, d.id),
            data: toRecapDoc(sigDoc, mergedMeta)
          });
        }
      });

      // Bersihkan recap yatim yang sudah tidak closed / sudah dihapus dari signals
      for (const oldId of existingRecapMap.keys()) {
        if (!closedIds.has(oldId)) {
          ops.push({ type: 'delete', ref: fs.doc(db, recapCol, oldId) });
        }
      }

      if (ops.length > 0) {
        await commitBatchOps(db, fs, ops);
      }

      return {
        ok: true,
        data: {
          recapSheet: recapCol,
          totalClosed,
          recapCount: totalClosed
        }
      };
    }

    return { ok: false, error: `Aksi Firestore tidak dikenal: ${action}` };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || '',
      permissionDenied: err?.code === 'permission-denied',
      error: getFirebaseErrorMessage(err, 'Gagal menulis ke Cloud Firestore')
    };
  }
}

export async function migrateRowsToFirestore(sheetRows) {
  if (!isFirebaseBackendActive()) {
    return { ok: false, error: 'Backend Firebase belum aktif.' };
  }
  if (!getCurrentFirebaseUser()) {
    return { ok: false, authRequired: true, error: 'Login Admin Firebase terlebih dahulu.' };
  }
  if (!Array.isArray(sheetRows) || sheetRows.length === 0) {
    return { ok: false, error: 'Tidak ada baris sinyal Google Sheets untuk diimpor.' };
  }

  const sigCol = getSignalsCollectionName();
  const recapCol = getRecapCollectionName();

  try {
    const { db, fs } = await loadFirestoreSdk();
    const ops = [];
    let signalsCount = 0;
    let recapCount = 0;

    for (const row of sheetRows) {
      if (!row || (!row.Ticker && !row.YahooSymbol)) continue;
      const docId = sanitizeFirestoreDocId(row.id);
      const sigDoc = toSignalDoc({ ...row, id: docId });
      ops.push({ type: 'set', ref: fs.doc(db, sigCol, docId), data: sigDoc });
      signalsCount++;

      if (isClosedStatus(sigDoc.Status)) {
        ops.push({ type: 'set', ref: fs.doc(db, recapCol, docId), data: toRecapDoc(sigDoc, row) });
        recapCount++;
      }
    }

    await commitBatchOps(db, fs, ops);
    return { ok: true, signalsCount, recapCount, signalsCol: sigCol, recapCol };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || '',
      error: getFirebaseErrorMessage(err, 'Gagal migrasi data ke Cloud Firestore')
    };
  }
}

export async function fetchRecapDocsFromFirestore() {
  if (!isFirebaseBackendActive()) return [];
  const { db, fs } = await loadFirestoreSdk();
  const snap = await fs.getDocs(fs.collection(db, getRecapCollectionName()));
  const rows = [];
  snap.forEach((docSnap) => {
    rows.push({ id: docSnap.id, ...docSnap.data() });
  });
  return rows.sort((a, b) => (toNumOrNull(b.HitAt) || toNumOrNull(b.updatedAt) || 0) - (toNumOrNull(a.HitAt) || toNumOrNull(a.updatedAt) || 0));
}

function escapeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function downloadRowsAsCsv(rows, columns, filename) {
  const safeRows = Array.isArray(rows) ? rows : [];
  const lines = [columns.map(escapeCsvCell).join(',')];
  for (const row of safeRows) {
    lines.push(columns.map((col) => escapeCsvCell(row?.[col])).join(','));
  }
  // UTF-8 BOM agar Excel/Google Sheets membaca karakter Indonesia & baris baru Analysis dengan benar
  const csvContent = `\uFEFF${lines.join('\r\n')}`;
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'export.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return safeRows.length;
}

const BACKUP_FORMAT_VERSION = 'v33';

function stripClientSignalFlags(row) {
  if (!row || typeof row !== 'object') return row;
  const copy = { ...row };
  delete copy.isFromSheet;
  delete copy.isFromFirestore;
  delete copy.isCustom;
  delete copy._sheetOrig;
  return copy;
}

function resolveAuditActor(actor, fallbackUser) {
  if (actor && typeof actor === 'object') {
    return {
      uid: String(actor.uid || fallbackUser?.uid || ''),
      email: String(actor.email || fallbackUser?.email || '')
    };
  }
  const actorStr = typeof actor === 'string' ? actor.trim() : '';
  return {
    uid: String(fallbackUser?.uid || ''),
    email: actorStr || String(fallbackUser?.email || '')
  };
}

function buildDeterministicImportId(row, idx = 0) {
  const explicit = toStringOrEmpty(row?.id).trim();
  if (explicit) return sanitizeFirestoreDocId(explicit);
  const sym = (toStringOrEmpty(row?.YahooSymbol) || toStringOrEmpty(row?.Ticker)).trim().toUpperCase().replace(/\s+/g, '');
  const entry = toStringOrEmpty(row?.Entry).trim();
  const tp = toStringOrEmpty(row?.TP).trim();
  const sl = toStringOrEmpty(row?.SL).trim();
  const sd = toStringOrEmpty(row?.StartDate).trim();
  return sanitizeFirestoreDocId(`import_${sym || 'SIG'}|${entry}|${tp}|${sl}|${sd}|${idx}`);
}

export function parseSignalsCsvForImport(csvText) {
  const rawText = String(csvText ?? '').replace(/^\uFEFF/, '');
  if (!rawText.trim()) {
    return { ok: false, error: 'File CSV kosong.', signals: [], invalidRows: [], warnings: [], totalDataRows: 0 };
  }

  const parsedRows = parseCSV(rawText);
  if (parsedRows.length === 0 || !hasSignalHeader(parsedRows[0])) {
    return {
      ok: false,
      error: 'Header CSV tidak dikenali. Wajib memiliki kolom Ticker/YahooSymbol serta minimal Entry/TP/SL/Status.',
      signals: [],
      invalidRows: [],
      warnings: [],
      totalDataRows: Math.max(0, parsedRows.length - 1)
    };
  }

  const headerRow = parsedRows[0];
  const headers = headerRow.map(normalizeSheetHeader);
  const getColVal = (arr, aliases) => {
    for (const name of aliases) {
      const idx = headers.indexOf(name);
      if (idx !== -1 && arr[idx] !== undefined) return String(arr[idx]).trim();
    }
    return '';
  };

  const validRawRows = [];
  const invalidRows = [];
  const warnings = [];
  const seenExplicitIds = new Set();

  for (let i = 1; i < parsedRows.length; i++) {
    const cols = parsedRows[i];
    const rowNum = i + 1; // 1-indexed baris data CSV (header = baris 1)
    if (!Array.isArray(cols) || !cols.some((c) => String(c || '').trim() !== '')) continue;

    const ticker = getColVal(cols, ['ticker', 'emiten', 'kode', 'kode saham', 'stock']);
    const yahoo = getColVal(cols, ['yahoosymbol', 'yahoo_symbol', 'yahoo symbol', 'symbol', 'simbol', 'tvsymbol']);
    if (!ticker && !yahoo) {
      invalidRows.push({ row: rowNum, reason: 'Ticker dan YahooSymbol kosong' });
      continue;
    }

    const entryRaw = getColVal(cols, ['entry', 'buy', 'buy1', 'buy 1', 'buy_1', 'entry1', 'entry 1', 'entry price', 'entry_price', 'harga beli', 'buy area']);
    const tpRaw = getColVal(cols, ['tp', 'take profit', 'takeprofit', 'take_profit', 'target', 'target price', 'target_price', 'tp1', 'tp 1', 'target 1']);
    const slRaw = getColVal(cols, ['sl', 'stop loss', 'stoploss', 'stop_loss', 'cut loss', 'cutloss']);

    if (entryRaw && !Number.isFinite(parsePrice(entryRaw))) {
      invalidRows.push({ row: rowNum, reason: `Nilai Entry tidak valid ("${entryRaw}")` });
      continue;
    }
    if (tpRaw && !Number.isFinite(parsePrice(tpRaw))) {
      invalidRows.push({ row: rowNum, reason: `Nilai TP tidak valid ("${tpRaw}")` });
      continue;
    }
    if (slRaw && !Number.isFinite(parsePrice(slRaw))) {
      invalidRows.push({ row: rowNum, reason: `Nilai SL tidak valid ("${slRaw}")` });
      continue;
    }

    const explicitId = getColVal(cols, ['id', 'signal_id', 'signal id', 'signalid', 'kode sinyal']);
    if (explicitId) {
      const sanId = sanitizeFirestoreDocId(explicitId);
      if (seenExplicitIds.has(sanId)) {
        warnings.push(`Baris ${rowNum}: ID duplikat "${explicitId}" akan diberi akhiran #n`);
      } else {
        seenExplicitIds.add(sanId);
      }
    }

    validRawRows.push(cols);
  }

  if (validRawRows.length === 0) {
    return {
      ok: false,
      error: 'Tidak ada baris sinyal valid di dalam file CSV.',
      signals: [],
      invalidRows,
      warnings,
      totalDataRows: parsedRows.length - 1
    };
  }

  const normalized = normalizeRows([headerRow, ...validRawRows], { preserveIds: true }).map((item, idx) => ({
    ...stripClientSignalFlags(item),
    id: buildDeterministicImportId(item, idx)
  }));

  return {
    ok: true,
    signals: normalized,
    invalidRows,
    warnings,
    totalDataRows: parsedRows.length - 1
  };
}

export function validateJsonBackupForImport(parsed) {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'Struktur JSON tidak valid (harus berupa objek dengan array "signals").' };
  }
  if (!Array.isArray(parsed.signals)) {
    return { ok: false, error: 'File JSON tidak memiliki array "signals" yang valid.' };
  }
  if (parsed.recap !== undefined && !Array.isArray(parsed.recap)) {
    return { ok: false, error: 'Properti "recap" pada file JSON harus berupa array.' };
  }

  const validSignals = [];
  const invalidRows = [];
  const warnings = [];
  const seenSigIds = new Set();

  for (let i = 0; i < parsed.signals.length; i++) {
    const raw = parsed.signals[i];
    const rowNum = i + 1;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      invalidRows.push({ row: rowNum, reason: 'Entri signals bukan objek' });
      continue;
    }
    const ticker = toStringOrEmpty(raw.Ticker).trim();
    const yahoo = toStringOrEmpty(raw.YahooSymbol).trim();
    if (!ticker && !yahoo) {
      invalidRows.push({ row: rowNum, reason: 'Ticker dan YahooSymbol kosong' });
      continue;
    }
    const entryRaw = toStringOrEmpty(raw.Entry).trim();
    const tpRaw = toStringOrEmpty(raw.TP).trim();
    const slRaw = toStringOrEmpty(raw.SL).trim();
    if (entryRaw && !Number.isFinite(parsePrice(entryRaw))) {
      invalidRows.push({ row: rowNum, reason: `Nilai Entry tidak valid ("${entryRaw}")` });
      continue;
    }
    if (tpRaw && !Number.isFinite(parsePrice(tpRaw))) {
      invalidRows.push({ row: rowNum, reason: `Nilai TP tidak valid ("${tpRaw}")` });
      continue;
    }
    if (slRaw && !Number.isFinite(parsePrice(slRaw))) {
      invalidRows.push({ row: rowNum, reason: `Nilai SL tidak valid ("${slRaw}")` });
      continue;
    }

    const docId = buildDeterministicImportId(raw, i);
    if (seenSigIds.has(docId)) {
      warnings.push(`signals[${i}]: ID duplikat "${docId}" (data terakhir akan dipakai)`);
    }
    seenSigIds.add(docId);

    validSignals.push({
      ...stripClientSignalFlags(raw),
      id: docId
    });
  }

  if (validSignals.length === 0) {
    return {
      ok: false,
      error: 'Tidak ada dokumen valid di dalam array "signals".',
      signals: [],
      recap: null,
      invalidRows,
      warnings
    };
  }

  let validRecap = null;
  if (Array.isArray(parsed.recap)) {
    validRecap = [];
    for (let i = 0; i < parsed.recap.length; i++) {
      const r = parsed.recap[i];
      if (!r || typeof r !== 'object' || Array.isArray(r)) {
        warnings.push(`recap[${i}]: dilewati karena bukan objek`);
        continue;
      }
      const rid = toStringOrEmpty(r.id).trim();
      const rt = toStringOrEmpty(r.Ticker).trim();
      const ry = toStringOrEmpty(r.YahooSymbol).trim();
      if (!rid && !rt && !ry) {
        warnings.push(`recap[${i}]: dilewati karena id/Ticker kosong`);
        continue;
      }
      validRecap.push({
        ...stripClientSignalFlags(r),
        id: buildDeterministicImportId(r, i)
      });
    }
  }

  return {
    ok: true,
    meta: parsed.meta && typeof parsed.meta === 'object' ? parsed.meta : null,
    signals: validSignals,
    recap: validRecap,
    hasExplicitRecap: Array.isArray(parsed.recap),
    invalidRows,
    warnings
  };
}

export function downloadJsonBackup(signalsRows, recapRows, filename) {
  const safeSignals = Array.isArray(signalsRows) ? signalsRows.map(stripClientSignalFlags) : [];
  const safeRecap = Array.isArray(recapRows) ? recapRows.map(stripClientSignalFlags) : [];
  const payload = {
    meta: {
      version: BACKUP_FORMAT_VERSION,
      exportedAt: new Date().toISOString(),
      projectId: String(CONFIG.FIREBASE_CONFIG?.projectId || '').trim(),
      signalsCol: getSignalsCollectionName(),
      recapCol: getRecapCollectionName(),
      signalsCount: safeSignals.length,
      recapCount: safeRecap.length
    },
    signals: safeSignals,
    recap: safeRecap
  };

  const jsonContent = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'dti-backup.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return {
    signalsCount: safeSignals.length,
    recapCount: safeRecap.length,
    meta: payload.meta
  };
}

export async function previewRestorePayload(incomingSignals, incomingRecap = null) {
  if (!isFirebaseBackendActive()) {
    return { ok: false, error: 'Backend Firebase belum aktif.' };
  }
  if (!getCurrentFirebaseUser()) {
    return { ok: false, authRequired: true, error: 'Silakan login Admin Firebase terlebih dahulu.' };
  }
  if (!Array.isArray(incomingSignals) || incomingSignals.length === 0) {
    return { ok: false, error: 'Tidak ada dokumen signals untuk dipratinjau.' };
  }

  const sigCol = getSignalsCollectionName();
  const recapCol = getRecapCollectionName();

  try {
    const { db, fs } = await loadFirestoreSdk();
    const [existingSigSnap, existingRecapSnap] = await Promise.all([
      fs.getDocs(fs.collection(db, sigCol)),
      fs.getDocs(fs.collection(db, recapCol))
    ]);

    const existingSigIds = new Set();
    existingSigSnap.forEach((d) => existingSigIds.add(d.id));

    const existingRecapIds = new Set();
    existingRecapSnap.forEach((d) => existingRecapIds.add(d.id));

    const incomingSigIds = new Set();
    const derivedClosedIds = new Set();
    for (let i = 0; i < incomingSignals.length; i++) {
      const row = incomingSignals[i];
      if (!row || (!row.Ticker && !row.YahooSymbol)) continue;
      const id = buildDeterministicImportId(row, i);
      incomingSigIds.add(id);
      if (isClosedStatus(row.Status)) {
        derivedClosedIds.add(id);
      }
    }

    let newCount = 0;
    let updateCount = 0;
    for (const id of incomingSigIds) {
      if (existingSigIds.has(id)) updateCount++;
      else newCount++;
    }

    let deleteCount = 0;
    for (const id of existingSigIds) {
      if (!incomingSigIds.has(id)) deleteCount++;
    }

    const hasExplicitRecap = Array.isArray(incomingRecap);
    const targetRecapIds = new Set();
    if (hasExplicitRecap) {
      for (let i = 0; i < incomingRecap.length; i++) {
        const r = incomingRecap[i];
        if (!r || (!r.id && !r.Ticker && !r.YahooSymbol)) continue;
        targetRecapIds.add(buildDeterministicImportId(r, i));
      }
    } else {
      for (const id of derivedClosedIds) targetRecapIds.add(id);
    }

    let recapNewCount = 0;
    let recapUpdateCount = 0;
    for (const id of targetRecapIds) {
      if (existingRecapIds.has(id)) recapUpdateCount++;
      else recapNewCount++;
    }

    let recapDeleteCount = 0;
    for (const id of existingRecapIds) {
      if (!targetRecapIds.has(id)) recapDeleteCount++;
    }

    return {
      ok: true,
      signalsCol: sigCol,
      recapCol,
      existingSignalsCount: existingSigIds.size,
      existingRecapCount: existingRecapIds.size,
      incomingSignalsCount: incomingSigIds.size,
      incomingRecapCount: targetRecapIds.size,
      hasExplicitRecap,
      newCount,
      updateCount,
      deleteCount,
      recapNewCount,
      recapUpdateCount,
      recapDeleteCount
    };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || '',
      error: getFirebaseErrorMessage(err, 'Gagal membaca dokumen Firestore untuk pratinjau')
    };
  }
}

export async function commitRestoreBatch({ signals, recap = null, mode = 'merge', actor = null } = {}) {
  if (!isFirebaseBackendActive()) {
    return { ok: false, error: 'Backend Firebase belum aktif.' };
  }
  const user = getCurrentFirebaseUser();
  if (!user) {
    return { ok: false, authRequired: true, error: 'Silakan login Admin Firebase terlebih dahulu.' };
  }
  if (!Array.isArray(signals) || signals.length === 0) {
    return { ok: false, error: 'Data signals kosong; import dibatalkan demi keamanan.' };
  }

  const writeMode = String(mode || 'merge').trim().toLowerCase() === 'replace' ? 'replace' : 'merge';
  const sigCol = getSignalsCollectionName();
  const recapCol = getRecapCollectionName();
  const auditUser = resolveAuditActor(actor, user);
  const nowMs = Date.now();
  const hasExplicitRecap = Array.isArray(recap);

  try {
    const { db, fs } = await loadFirestoreSdk();
    const [existingSigSnap, existingRecapSnap] = await Promise.all([
      fs.getDocs(fs.collection(db, sigCol)),
      fs.getDocs(fs.collection(db, recapCol))
    ]);

    const existingSigMap = new Map();
    existingSigSnap.forEach((d) => existingSigMap.set(d.id, d.data()));

    const existingRecapMap = new Map();
    existingRecapSnap.forEach((d) => existingRecapMap.set(d.id, d.data()));

    // Deduplikasi berdasarkan docId (entri terakhir menang)
    const incomingSigMap = new Map();
    for (let i = 0; i < signals.length; i++) {
      const row = signals[i];
      if (!row || (!row.Ticker && !row.YahooSymbol)) continue;
      const docId = buildDeterministicImportId(row, i);
      incomingSigMap.set(docId, row);
    }

    if (incomingSigMap.size === 0) {
      return { ok: false, error: 'Tidak ada dokumen signals valid untuk ditulis.' };
    }

    const ops = [];
    const writtenSigDocs = new Map();
    const derivedClosedIds = new Set();
    let signalsCreated = 0;
    let signalsUpdated = 0;
    let signalsDeleted = 0;
    let recapWritten = 0;
    let recapDeleted = 0;

    for (const [docId, rawRow] of incomingSigMap.entries()) {
      const existing = existingSigMap.get(docId) || null;
      const sigDoc = toSignalDoc({ ...rawRow, id: docId }, existing);
      const baseAuditLog = Array.isArray(rawRow.auditLog) && rawRow.auditLog.length > 0
        ? rawRow.auditLog
        : existing?.auditLog;
      const changes = existing ? diffSignalFields(existing, sigDoc) : [];
      sigDoc.auditLog = appendAuditLog(
        baseAuditLog,
        buildAuditEntry({ action: 'import_restore', user: auditUser, changes, at: nowMs })
      );
      sigDoc.updatedAt = nowMs;

      ops.push({ type: 'set', ref: fs.doc(db, sigCol, docId), data: sigDoc });
      writtenSigDocs.set(docId, { sigDoc, rawRow });

      if (existing) signalsUpdated++;
      else signalsCreated++;

      if (isClosedStatus(sigDoc.Status)) {
        derivedClosedIds.add(docId);
      }
    }

    const targetRecapIds = new Set();
    if (hasExplicitRecap) {
      const incomingRecapMap = new Map();
      for (let i = 0; i < recap.length; i++) {
        const r = recap[i];
        if (!r || (!r.id && !r.Ticker && !r.YahooSymbol)) continue;
        const docId = buildDeterministicImportId(r, i);
        incomingRecapMap.set(docId, r);
      }

      for (const [docId, rawRecap] of incomingRecapMap.entries()) {
        const existingRecap = existingRecapMap.get(docId) || null;
        const baseRecapLog = Array.isArray(rawRecap.auditLog) && rawRecap.auditLog.length > 0
          ? rawRecap.auditLog
          : existingRecap?.auditLog;
        const recapDoc = {
          ...stripClientSignalFlags(rawRecap),
          id: docId,
          updatedAt: nowMs,
          auditLog: appendAuditLog(
            baseRecapLog,
            buildAuditEntry({ action: 'import_restore', user: auditUser, changes: [], at: nowMs })
          )
        };
        ops.push({ type: 'set', ref: fs.doc(db, recapCol, docId), data: recapDoc });
        targetRecapIds.add(docId);
        recapWritten++;
      }
    } else {
      for (const [docId, { sigDoc, rawRow }] of writtenSigDocs.entries()) {
        if (isClosedStatus(sigDoc.Status)) {
          const existingRecap = existingRecapMap.get(docId) || null;
          const recapDoc = toRecapDoc(sigDoc, { ...(existingRecap || {}), ...rawRow });
          recapDoc.updatedAt = nowMs;
          recapDoc.auditLog = appendAuditLog(
            existingRecap?.auditLog,
            buildAuditEntry({ action: 'import_restore', user: auditUser, changes: [], at: nowMs })
          );
          ops.push({ type: 'set', ref: fs.doc(db, recapCol, docId), data: recapDoc });
          targetRecapIds.add(docId);
          recapWritten++;
        } else if (existingRecapMap.has(docId)) {
          // Jika sinyal di-import ulang menjadi Ongoing/Hold, bersihkan recap lamanya
          ops.push({ type: 'delete', ref: fs.doc(db, recapCol, docId) });
          recapDeleted++;
        }
      }
    }

    if (writeMode === 'replace') {
      for (const oldSigId of existingSigMap.keys()) {
        if (!incomingSigMap.has(oldSigId)) {
          ops.push({ type: 'delete', ref: fs.doc(db, sigCol, oldSigId) });
          signalsDeleted++;
        }
      }
      for (const oldRecapId of existingRecapMap.keys()) {
        if (!targetRecapIds.has(oldRecapId)) {
          ops.push({ type: 'delete', ref: fs.doc(db, recapCol, oldRecapId) });
          recapDeleted++;
        }
      }
    }

    await commitBatchOps(db, fs, ops);

    return {
      ok: true,
      mode: writeMode,
      signalsCol: sigCol,
      recapCol,
      signalsWritten: incomingSigMap.size,
      signalsCreated,
      signalsUpdated,
      signalsDeleted,
      recapWritten,
      recapDeleted,
      totalOps: ops.length,
      chunks: Math.ceil(ops.length / BATCH_CHUNK_LIMIT)
    };
  } catch (err) {
    return {
      ok: false,
      code: err?.code || '',
      permissionDenied: err?.code === 'permission-denied',
      error: getFirebaseErrorMessage(err, 'Gagal melakukan restore batch ke Cloud Firestore')
    };
  }
}
