import { CONFIG } from './config.js';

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
  return cachedUser;
}

export async function initGlobalIdeasAuth(onChange) {
  if (!isGlobalFirebaseConfigured()) return null;
  const { sdk, auth } = await ensureAuth();
  if (typeof activeAuthUnsub === 'function') {
    activeAuthUnsub();
    activeAuthUnsub = null;
  }
  cachedUser = auth.currentUser || null;
  activeAuthUnsub = sdk.onAuthStateChanged(auth, (user) => {
    cachedUser = user || null;
    if (typeof onChange === 'function') onChange(cachedUser);
  });
  return activeAuthUnsub;
}

export async function signInGlobalIdeasAdmin(email, password) {
  const { sdk, auth } = await ensureAuth();
  const cred = await sdk.signInWithEmailAndPassword(auth, email, password);
  cachedUser = cred.user || null;
  return cachedUser;
}

export async function signOutGlobalIdeasAdmin() {
  const { sdk, auth } = await ensureAuth();
  await sdk.signOut(auth);
  cachedUser = null;
}

function mapDocToIdea(docSnap) {
  const d = docSnap.data() || {};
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
  const docData = {
    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    category: String(payload.category || 'Crypto'),
    ticker: String(payload.ticker || '').trim().toUpperCase(),
    bias: String(payload.bias || 'Neutral'),
    entry: String(payload.entry || '').trim(),
    tp: String(payload.tp || '').trim(),
    sl: String(payload.sl || '').trim(),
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
  const docData = {
    title: String(payload.title || '').trim(),
    description: String(payload.description || '').trim(),
    category: String(payload.category || 'Crypto'),
    ticker: String(payload.ticker || '').trim().toUpperCase(),
    bias: String(payload.bias || 'Neutral'),
    entry: String(payload.entry || '').trim(),
    tp: String(payload.tp || '').trim(),
    sl: String(payload.sl || '').trim(),
    imageDataUrl: typeof payload.imageDataUrl === 'string' ? payload.imageDataUrl : '',
    imageMeta: payload.imageMeta || null,
    updatedAtMs: Date.now()
  };
  await sdk.updateDoc(ref, docData);
  return { id: String(id), ...docData };
}

export async function deleteGlobalIdea(id) {
  const { sdk, db } = await ensureFirestore();
  const ref = sdk.doc(db, getGlobalIdeasCollectionName(), String(id));
  await sdk.deleteDoc(ref);
}
