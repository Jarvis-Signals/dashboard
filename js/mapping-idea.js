import {
  CONFIG,
  ADMIN_UNAUTHORIZED_CODE,
  isAuthorizedAdminUser,
  getAdminUnauthorizedMessage
} from './config.js';
import { isYahooProxyConfigured, fetchYahooChart } from './api.js';
import { initDisclaimer, isDisclaimerOpen, closeDisclaimerModal } from './disclaimer.js';
import { initTour, isTourOpen, closeTour } from './tour.js';
import { initPWA } from './pwa.js';
import {
  escapeHtml,
  parsePrice,
  calcPct,
  calcRR,
  buildStockbitLogoUrl
} from './utils.js';
import {
  isGlobalFirebaseConfigured,
  initGlobalIdeasAuth,
  signInGlobalIdeasAdmin,
  sendGlobalIdeasPasswordReset,
  signOutGlobalIdeasAdmin,
  formatGlobalAuthError,
  getGlobalIdeasUser,
  subscribeGlobalIdeas,
  unsubscribeGlobalIdeas,
  createGlobalIdea,
  updateGlobalIdea,
  updateGlobalIdeaOutcome,
  deleteGlobalIdea
} from './mapping-idea-firebase.js';

const THEME_KEY = 'dti_theme';
const BOOKMARKS_KEY = 'dti_mi_bookmarks';
const VALID_CATEGORIES = new Set(['All', 'IDX', 'Crypto', 'Forex', 'Komoditas', 'Saved']);
const VALID_BIASES = new Set(['All', 'Bullish', 'Bearish', 'Neutral']);
const VALID_STATUSES = new Set(['All', 'Active', 'Target Hit', 'Stoploss Hit', 'BE', 'Invalid']);
const IDEA_STATUS_LIST = ['Active', 'Target Hit', 'Stoploss Hit', 'BE', 'Invalid'];
const YAHOO_SYMBOL_REGEX = /^[A-Z0-9^._=-]{1,20}$/;

function normalizeIdeaStatus(raw) {
  const s = String(raw || '').trim();
  return IDEA_STATUS_LIST.includes(s) ? s : 'Active';
}

function getStatusMeta(status) {
  const s = normalizeIdeaStatus(status);
  if (s === 'Target Hit') {
    return {
      key: 'tp',
      value: 'Target Hit',
      label: 'Target Hit',
      shortLabel: 'Hit TP',
      badgeText: 'HIT TP',
      iconSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="20 6 9 17 4 12"></polyline></svg>'
    };
  }
  if (s === 'Stoploss Hit') {
    return {
      key: 'sl',
      value: 'Stoploss Hit',
      label: 'Stoploss Hit',
      shortLabel: 'Hit SL',
      badgeText: 'HIT SL',
      iconSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>'
    };
  }
  if (s === 'BE') {
    return {
      key: 'be',
      value: 'BE',
      label: 'BE',
      shortLabel: 'Breakeven',
      badgeText: 'BE',
      iconSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="5" y1="12" x2="19" y2="12"></line></svg>'
    };
  }
  if (s === 'Invalid') {
    return {
      key: 'inv',
      value: 'Invalid',
      label: 'Invalid',
      shortLabel: 'Invalid / Closed',
      badgeText: 'INVALID',
      iconSvg: '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><line x1="5.6" y1="5.6" x2="18.4" y2="18.4"></line></svg>'
    };
  }
  return {
    key: 'active',
    value: 'Active',
    label: 'Active',
    shortLabel: 'Active',
    badgeText: 'ACTIVE',
    iconSvg: '<span class="mi-status-pulse" aria-hidden="true"></span>'
  };
}

function renderStatusBadgeHtml(status, { compact = false, autoTrack = false } = {}) {
  const sm = getStatusMeta(status);
  const cls = compact ? `mi-card-status-pill is-${sm.key}` : `mi-status-badge is-${sm.key}`;
  const text = compact ? sm.badgeText : sm.shortLabel;
  const autoTag = sm.key === 'active' && autoTrack
    ? (compact ? ' <span class="mi-auto-dot" title="Auto-cek harga aktif" aria-label="Auto-cek aktif"></span>' : '')
    : '';
  return `<span class="${cls}" title="Status: ${escapeHtml(sm.shortLabel)}">${sm.iconSvg}<span>${escapeHtml(text)}</span>${autoTag}</span>`;
}

function suggestYahooSymbol(category, ticker) {
  const cat = String(category || '').trim();
  const raw = String(ticker || '').trim().toUpperCase();
  if (!raw) return { symbol: '', hint: '' };

  if (cat === 'IDX') {
    const clean = raw.replace(/[^A-Z0-9.]/g, '');
    if (!clean) return { symbol: '', hint: '' };
    const sym = clean.endsWith('.JK') ? clean : `${clean}.JK`;
    return { symbol: sym, hint: `Saran IDX memakai suffix .JK (${sym}).` };
  }

  if (cat === 'Crypto') {
    let clean = raw.replace(/\s+/g, '');
    if (clean.includes('/')) {
      const parts = clean.split('/').filter(Boolean);
      const base = (parts[0] || '').replace(/[^A-Z0-9]/g, '');
      let quote = (parts[1] || 'USD').replace(/[^A-Z0-9]/g, '');
      if (quote === 'USDT' || quote === 'USDC') quote = 'USD';
      const sym = base && quote ? `${base}-${quote}` : '';
      return { symbol: YAHOO_SYMBOL_REGEX.test(sym) ? sym : '', hint: sym ? `Dipetakan dari ${raw} → ${sym}.` : '' };
    }
    clean = clean.replace(/[^A-Z0-9-]/g, '');
    if (clean.includes('-')) {
      const sym = clean.replace(/-USDT$/, '-USD').replace(/-USDC$/, '-USD');
      return { symbol: YAHOO_SYMBOL_REGEX.test(sym) ? sym : '', hint: '' };
    }
    if (/^[A-Z0-9]{2,10}USDT$/.test(clean)) {
      const sym = `${clean.slice(0, -4)}-USD`;
      return { symbol: sym, hint: `Dipetakan ke pasangan USD (${sym}).` };
    }
    if (/^[A-Z0-9]{2,10}USDC$/.test(clean)) {
      const sym = `${clean.slice(0, -4)}-USD`;
      return { symbol: sym, hint: `Dipetakan ke pasangan USD (${sym}).` };
    }
    if (/^[A-Z0-9]{2,10}USD$/.test(clean) && clean.length > 3) {
      const sym = `${clean.slice(0, -3)}-USD`;
      return { symbol: sym, hint: `Dipetakan ke format Yahoo (${sym}).` };
    }
    if (/^[A-Z0-9]{2,10}$/.test(clean)) {
      const sym = `${clean}-USD`;
      return { symbol: sym, hint: `Saran pasangan Crypto USD (${sym}).` };
    }
    return { symbol: '', hint: 'Masukkan format Yahoo seperti BTC-USD atau ETH-USD.' };
  }

  if (cat === 'Forex') {
    const clean = raw.replace(/[^A-Z0-9=]/g, '');
    if (clean.endsWith('=X') && YAHOO_SYMBOL_REGEX.test(clean)) {
      return { symbol: clean, hint: '' };
    }
    if (/^[A-Z]{6}$/.test(clean)) {
      const sym = `${clean}=X`;
      return { symbol: sym, hint: `Dipetakan ke format Forex Yahoo (${sym}). Cek selisih spread broker.` };
    }
    return { symbol: '', hint: 'Masukkan format Forex Yahoo seperti EURUSD=X atau USDJPY=X.' };
  }

  if (cat === 'Komoditas') {
    const compact = raw.replace(/[^A-Z0-9]/g, '');
    if (/^(XAU|GOLD|EMAS)/.test(compact)) {
      return {
        symbol: '',
        hint: 'Perhatian: Komoditas spot (XAU/USD) berbeda dengan futures Yahoo (GC=F). Isi manual jika tetap ingin memantau futures, atau biarkan OFF.'
      };
    }
    if (/^(XAG|SILVER|PERAK)/.test(compact)) {
      return {
        symbol: '',
        hint: 'Perhatian: Perak spot (XAG/USD) berbeda dengan futures Yahoo (SI=F). Isi manual atau biarkan OFF.'
      };
    }
    if (/^(WTI|USOIL|CL)/.test(compact)) {
      return {
        symbol: '',
        hint: 'Perhatian: Minyak spot berbeda dengan futures Yahoo (CL=F). Isi manual atau biarkan OFF.'
      };
    }
    return {
      symbol: '',
      hint: 'Komoditas tidak diisi otomatis karena harga futures Yahoo bisa berbeda dengan harga spot broker.'
    };
  }

  return { symbol: '', hint: '' };
}

function formatPriceInputClean(num) {
  if (!Number.isFinite(num)) return '';
  if (Math.abs(num) >= 100 && Number.isInteger(num)) return String(num);
  return String(Number(num.toFixed(Math.abs(num) < 1 ? 6 : 4)));
}
const isAdminMode = Boolean(CONFIG.ADMIN_MODE);
const MAX_WIDTH = 1200;
const MAX_HEIGHT = 1200;
const MIN_LONG_EDGE = 480;
const MAX_BASE64_BYTES = 720 * 1024; // Target aman panjang string Base64
const HARD_MAX_BASE64_BYTES = 850 * 1024; // Batas keras sebelum limit 1 MiB Firestore
const JPEG_BG_COLOR = '#ffffff';

const initialParams = new URLSearchParams(window.location.search);
const initialCatRaw = initialParams.get('cat') || 'All';

const state = {
  ideas: [],
  loaded: false,
  loadError: false,
  category: VALID_CATEGORIES.has(initialCatRaw) ? initialCatRaw : 'All',
  status: 'All',
  bias: 'All',
  sort: 'newest',
  search: '',
  activeIdeaId: initialParams.get('idea') || '',
  highlightId: '',
  savedScrollY: 0,
  bookmarks: loadBookmarks(),
  lightboxZoomed: false,
  lastTriggerEl: null,
  // Admin state
  editingId: null,
  imageDataUrl: '',
  imageMeta: null,
  imageDirty: false,
  imageRemoved: false,
  user: null,
  omIdeaId: null,
  omStatus: 'Active',
  omSource: 'manual',
  globalAutoEnabled: loadGlobalAutoCheckEnabled(),
  autoDismissed: loadDismissedAutoHits(),
  autoAlerts: {},
  autoChecking: false,
  autoLastCheckedMs: 0,
  autoErrors: 0
};

const dom = {
  widgetTop: document.getElementById('miWidgetTop'),
  themeBtn: document.getElementById('themeBtn'),
  themeColorMeta: document.getElementById('themeColorMeta'),
  statusStrip: document.getElementById('statusStrip'),
  statusText: document.getElementById('statusText'),
  // Feed
  feedView: document.getElementById('miFeedView'),
  outcomeStats: document.getElementById('miOutcomeStats'),
  biasStats: document.getElementById('miBiasStats'),
  countText: document.getElementById('miCountText'),
  chips: Array.from(document.querySelectorAll('.mi-chip[data-cat]')),
  savedCount: document.getElementById('miSavedCount'),
  searchInput: document.getElementById('miSearchInput'),
  searchClearBtn: document.getElementById('miSearchClearBtn'),
  statusSelect: document.getElementById('miStatusSelect'),
  biasSelect: document.getElementById('miBiasSelect'),
  sortSelect: document.getElementById('miSortSelect'),
  feed: document.getElementById('miFeed'),
  // Detail
  detailView: document.getElementById('miDetailView'),
  detailContent: document.getElementById('miDetailContent'),
  backToFeedBtn: document.getElementById('miBackToFeedBtn'),
  detailTopBookmarkBtn: document.getElementById('miDetailTopBookmarkBtn'),
  detailTopCopyBtn: document.getElementById('miDetailTopCopyBtn'),
  // Lightbox
  lightboxModal: document.getElementById('miLightboxModal'),
  lightboxStage: document.getElementById('miLightboxStage'),
  lightboxImg: document.getElementById('miLightboxImg'),
  lightboxCap: document.getElementById('miLightboxCap'),
  lightboxZoomBtn: document.getElementById('miLightboxZoomBtn'),
  lightboxZoomLabel: document.getElementById('miLightboxZoomLabel'),
  lightboxCloseBtn: document.getElementById('miLightboxCloseBtn'),
  // Admin header buttons
  adminAuthBtn: document.getElementById('miAdminAuthBtn'),
  openComposerBtn: document.getElementById('miOpenComposerBtn'),
  // Composer
  composerModal: document.getElementById('miComposerModal'),
  composerTitle: document.getElementById('miComposerTitle'),
  closeComposerBtn: document.getElementById('miCloseComposerBtn'),
  cancelComposerBtn: document.getElementById('miCancelComposerBtn'),
  composerForm: document.getElementById('miComposerForm'),
  titleInput: document.getElementById('miTitleInput'),
  categoryInput: document.getElementById('miCategoryInput'),
  tickerInput: document.getElementById('miTickerInput'),
  biasInput: document.getElementById('miBiasInput'),
  entryInput: document.getElementById('miEntryInput'),
  tpInput: document.getElementById('miTpInput'),
  slInput: document.getElementById('miSlInput'),
  statusInput: document.getElementById('miStatusInput'),
  outcomePriceField: document.getElementById('miOutcomePriceField'),
  outcomePriceInput: document.getElementById('miOutcomePriceInput'),
  outcomeNoteField: document.getElementById('miOutcomeNoteField'),
  outcomeNoteInput: document.getElementById('miOutcomeNoteInput'),
  autoTrackInput: document.getElementById('miAutoTrackInput'),
  autoTrackFieldsWrap: document.getElementById('miAutoTrackFieldsWrap'),
  yahooSymbolInput: document.getElementById('miYahooSymbolInput'),
  suggestYahooBtn: document.getElementById('miSuggestYahooBtn'),
  yahooHint: document.getElementById('miYahooHint'),
  autoBaselineRow: document.getElementById('miAutoBaselineRow'),
  autoBaselineText: document.getElementById('miAutoBaselineText'),
  resetAutoFromInput: document.getElementById('miResetAutoFromInput'),
  // Auto panel
  autoPanel: document.getElementById('miAutoPanel'),
  globalAutoToggle: document.getElementById('miGlobalAutoToggle'),
  autoStatusMeta: document.getElementById('miAutoStatusMeta'),
  autoCheckNowBtn: document.getElementById('miAutoCheckNowBtn'),
  autoCheckNowLabel: document.getElementById('miAutoCheckNowLabel'),
  autoAlertList: document.getElementById('miAutoAlertList'),
  // Outcome quick modal
  outcomeModal: document.getElementById('miOutcomeModal'),
  outcomeModalSub: document.getElementById('miOutcomeModalSub'),
  closeOutcomeBtn: document.getElementById('miCloseOutcomeBtn'),
  cancelOutcomeBtn: document.getElementById('miCancelOutcomeBtn'),
  outcomeForm: document.getElementById('miOutcomeForm'),
  outcomeStatusBtns: document.getElementById('miOutcomeStatusBtns'),
  omFieldsWrap: document.getElementById('miOmFieldsWrap'),
  omPriceInput: document.getElementById('miOmPriceInput'),
  omNoteInput: document.getElementById('miOmNoteInput'),
  omSourceNote: document.getElementById('miOmSourceNote'),
  saveOutcomeBtn: document.getElementById('miSaveOutcomeBtn'),
  descInput: document.getElementById('miDescInput'),
  toolbar: document.getElementById('miEditorToolbar'),
  dropzone: document.getElementById('miDropzone'),
  fileInput: document.getElementById('miImageInput'),
  previewWrap: document.getElementById('miPreviewWrap'),
  previewImg: document.getElementById('miPreviewImg'),
  previewMeta: document.getElementById('miPreviewMeta'),
  removeImgBtn: document.getElementById('miRemoveImgBtn'),
  publishBtn: document.getElementById('miPublishBtn'),
  // Auth modal
  authModal: document.getElementById('miAuthModal'),
  authTitle: document.getElementById('miAuthTitle'),
  authBackBtn: document.getElementById('miAuthBackBtn'),
  closeAuthBtn: document.getElementById('miCloseAuthBtn'),
  authLoginView: document.getElementById('miAuthLoginView'),
  authResetView: document.getElementById('miAuthResetView'),
  authSessionView: document.getElementById('miAuthSessionView'),
  authAlert: document.getElementById('miAuthAlert'),
  authResetAlert: document.getElementById('miAuthResetAlert'),
  authForm: document.getElementById('miAuthForm'),
  authEmail: document.getElementById('miAuthEmail'),
  authPassword: document.getElementById('miAuthPassword'),
  authTogglePwdBtn: document.getElementById('miAuthTogglePwdBtn'),
  authForgotBtn: document.getElementById('miAuthForgotBtn'),
  authRemember: document.getElementById('miAuthRemember'),
  authSubmitBtn: document.getElementById('miAuthSubmitBtn'),
  authResetForm: document.getElementById('miAuthResetForm'),
  authResetEmail: document.getElementById('miAuthResetEmail'),
  authResetSubmitBtn: document.getElementById('miAuthResetSubmitBtn'),
  authStateText: document.getElementById('miAuthStateText'),
  authAvatar: document.getElementById('miAuthAvatar'),
  authUserEmail: document.getElementById('miAuthUserEmail'),
  authUserUid: document.getElementById('miAuthUserUid'),
  authCopyUidBtn: document.getElementById('miAuthCopyUidBtn'),
  authLogoutBtn: document.getElementById('miAuthLogoutBtn'),
  toast: document.getElementById('toast')
};

// ========================================================
// Utilities: Storage, Theme, Toast, Dates & Bias Meta
// ========================================================
function loadBookmarks() {
  try {
    const raw = localStorage.getItem(BOOKMARKS_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map((id) => String(id))) : new Set();
  } catch {
    return new Set();
  }
}

function saveBookmarks() {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify(Array.from(state.bookmarks)));
  } catch {
    // Abaikan jika penyimpanan browser diblokir (mode privat)
  }
}

function syncSavedCountBadge() {
  if (!dom.savedCount) return;
  const count = state.bookmarks.size;
  dom.savedCount.textContent = String(count);
  dom.savedCount.hidden = count === 0;
}

let toastTimer = null;
function showToast(msg, duration = 2500) {
  if (!dom.toast) return;
  dom.toast.textContent = msg;
  dom.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('show'), duration);
}

const THEME_ICONS = {
  system: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"></rect><path d="M8 21h8M12 17v4"></path></svg>',
  light: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>',
  dark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>'
};

const THEME_MODES = ['system', 'light', 'dark'];
let themeListenersBound = false;

function normalizeThemeMode(raw) {
  return raw === 'light' || raw === 'dark' || raw === 'system' ? raw : 'system';
}

function getSystemTheme() {
  try {
    return window.matchMedia && window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

function getSavedThemeMode() {
  try {
    return normalizeThemeMode(localStorage.getItem(THEME_KEY));
  } catch {
    return 'system';
  }
}

function syncThemeButtonUI(mode, resolved) {
  if (!dom.themeBtn) return;
  dom.themeBtn.setAttribute('data-theme-mode', mode);
  dom.themeBtn.innerHTML = THEME_ICONS[mode] || THEME_ICONS.system;
  const resolvedLabel = resolved === 'light' ? 'Terang' : 'Gelap';
  const meta = {
    system: {
      title: `Tema: Ikuti Perangkat (${resolvedLabel}) — klik untuk Terang`,
      aria: `Tema: Ikuti Perangkat (${resolvedLabel}), klik untuk ganti ke Terang`
    },
    light: {
      title: 'Tema: Terang — klik untuk Gelap',
      aria: 'Tema: Terang, klik untuk ganti ke Gelap'
    },
    dark: {
      title: 'Tema: Gelap — klik untuk Ikuti Perangkat',
      aria: 'Tema: Gelap, klik untuk ganti ke Ikuti Perangkat'
    }
  }[mode];
  dom.themeBtn.setAttribute('title', meta.title);
  dom.themeBtn.setAttribute('aria-label', meta.aria);
}

function initTheme() {
  applyTheme(getSavedThemeMode(), { persist: false, notify: false });
  if (themeListenersBound) return;
  themeListenersBound = true;
  dom.themeBtn?.addEventListener('click', () => {
    const cur = getSavedThemeMode();
    const next = THEME_MODES[(THEME_MODES.indexOf(cur) + 1) % THEME_MODES.length];
    applyTheme(next, { persist: true, notify: true });
  });
  try {
    if (window.matchMedia) {
      const mq = window.matchMedia('(prefers-color-scheme: light)');
      const onSystemChange = () => {
        if (getSavedThemeMode() === 'system') {
          applyTheme('system', { persist: false, notify: false });
        }
      };
      if (typeof mq.addEventListener === 'function') {
        mq.addEventListener('change', onSystemChange);
      } else if (typeof mq.addListener === 'function') {
        mq.addListener(onSystemChange);
      }
    }
  } catch {
    // Abaikan
  }
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY || e.key === null) {
      applyTheme(getSavedThemeMode(), { persist: false, notify: false });
    }
  });
}

function applyTheme(theme, { persist = true, notify = false } = {}) {
  const mode = normalizeThemeMode(theme);
  const t = mode === 'system' ? getSystemTheme() : mode;
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.setAttribute('data-theme-mode', mode);
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {
      // Abaikan
    }
  }
  if (dom.themeColorMeta) {
    dom.themeColorMeta.setAttribute('content', t === 'light' ? '#ffffff' : '#12151b');
  }
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
  syncThemeButtonUI(mode, t);
  if (notify) {
    const label = mode === 'system'
      ? `Tema: Ikuti perangkat (${t === 'light' ? 'Terang' : 'Gelap'})`
      : `Tema: ${mode === 'light' ? 'Terang' : 'Gelap'}`;
    showToast(label, 1800);
  }
}

function syncStickyOffset() {
  if (!dom.widgetTop) return;
  const h = Math.round(dom.widgetTop.getBoundingClientRect().height);
  if (h > 0) {
    document.documentElement.style.setProperty('--mi-sticky-top', `${h + 14}px`);
  }
}

const MONTH_SHORT_ID = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

function formatWibDateTime(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const d = new Date(n + 7 * 3600 * 1000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mon = MONTH_SHORT_ID[d.getUTCMonth()] || '';
  const yyyy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dd} ${mon} ${yyyy}, ${hh}:${min} WIB`;
}

function formatShortWibDate(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const nowWib = new Date(Date.now() + 7 * 3600 * 1000);
  const d = new Date(n + 7 * 3600 * 1000);
  const base = `${d.getUTCDate()} ${MONTH_SHORT_ID[d.getUTCMonth()] || ''}`;
  return d.getUTCFullYear() === nowWib.getUTCFullYear() ? base : `${base} ${d.getUTCFullYear()}`;
}

function formatRelativeTimeId(ms) {
  const n = Number(ms);
  if (!Number.isFinite(n) || n <= 0) return '-';
  const diffSec = Math.floor((Date.now() - n) / 1000);
  if (diffSec < 45) return 'Baru saja';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} mnt lalu`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} jam lalu`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay < 14) return `${diffDay} hari lalu`;
  return formatShortWibDate(n);
}

function isIdeaUpdated(item) {
  return Number.isFinite(Number(item?.updatedAtMs)) &&
    Number.isFinite(Number(item?.createdAtMs)) &&
    Number(item.updatedAtMs) > Number(item.createdAtMs) + 60000;
}

function getEffectiveTimeMeta(item) {
  const updated = isIdeaUpdated(item);
  const ts = updated ? Number(item.updatedAtMs) : Number(item.createdAtMs);
  const verb = updated ? 'Diperbarui' : 'Dipublikasikan';
  return {
    ts,
    updated,
    verb,
    relative: `${verb} ${formatRelativeTimeId(ts)}`,
    shortRelative: formatRelativeTimeId(ts),
    exactWib: formatWibDateTime(ts)
  };
}

function safeHref(url) {
  const s = String(url || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function getBiasMeta(bias) {
  if (bias === 'Bullish') {
    return {
      key: 'bull',
      label: 'Bullish',
      shortLabel: 'Long / Bullish',
      iconSvg: '<svg viewBox="0 0 18 18" width="14" height="14" fill="none" aria-hidden="true"><path fill="currentColor" d="M12 7.414V12h2V4H6v2h4.586L3.293 13.293l1.414 1.414z"></path></svg>'
    };
  }
  if (bias === 'Bearish') {
    return {
      key: 'bear',
      label: 'Bearish',
      shortLabel: 'Short / Bearish',
      iconSvg: '<svg viewBox="0 0 18 18" width="14" height="14" fill="none" aria-hidden="true"><path fill="currentColor" d="M12 10.586V6h2v8H6v-2h4.586L3.293 4.707l1.414-1.414z"></path></svg>'
    };
  }
  return {
    key: 'neut',
    label: 'Neutral',
    shortLabel: 'Neutral / Sideways',
    iconSvg: '<svg viewBox="0 0 18 18" width="14" height="14" fill="none" aria-hidden="true"><path fill="currentColor" d="M11.586 8H3v2h8.586l-3.293 3.293 1.414 1.414L15.414 9 9.707 3.293 8.293 4.707z"></path></svg>'
  };
}

// ========================================================
// Instrument Logo Badges & Stylized Chart Placeholder
// ========================================================
function getTickerBadgeSpec(item) {
  const ticker = String(item?.ticker || '').trim().toUpperCase();
  const cat = String(item?.category || '').trim();
  const cleanAlpha = ticker.replace(/[^A-Z0-9]/g, '');

  if (cat === 'IDX' && ticker) {
    const stockbitUrl = buildStockbitLogoUrl({ Ticker: ticker, Market: 'IDX' });
    return {
      cls: 'is-idx',
      text: cleanAlpha.slice(0, 2) || 'IX',
      imgSrc: stockbitUrl
    };
  }
  if (/^(XAU|GOLD|EMAS)/.test(cleanAlpha)) {
    return { cls: 'is-gold', text: 'Au', imgSrc: '' };
  }
  if (/^(XAG|SILVER|PERAK)/.test(cleanAlpha)) {
    return { cls: 'is-silver', text: 'Ag', imgSrc: '' };
  }
  if (/^(CL|WTI|BRENT|OIL|UKOIL|USOIL)/.test(cleanAlpha)) {
    return { cls: 'is-oil', text: 'OIL', imgSrc: '' };
  }
  if (cleanAlpha.startsWith('BTC')) {
    return { cls: 'is-btc', text: '₿', imgSrc: '' };
  }
  if (cleanAlpha.startsWith('ETH')) {
    return { cls: 'is-eth', text: 'Ξ', imgSrc: '' };
  }
  if (cleanAlpha.startsWith('SOL')) {
    return { cls: 'is-sol', text: 'S', imgSrc: '' };
  }
  if (cat === 'Forex') {
    return { cls: 'is-fx', text: cleanAlpha.slice(0, 2) || 'FX', imgSrc: '' };
  }
  if (cat === 'IDX') {
    return { cls: 'is-idx', text: 'IX', imgSrc: '' };
  }
  const fallback = cleanAlpha.slice(0, 2) || cat.slice(0, 2).toUpperCase() || 'MI';
  return { cls: '', text: fallback, imgSrc: '' };
}

function renderSymbolBadgeHtml(item, sizeClass = '') {
  const spec = getTickerBadgeSpec(item);
  const cls = ['mi-symbol-badge', spec.cls, sizeClass].filter(Boolean).join(' ');
  const label = escapeHtml(item?.ticker || item?.category || 'MI');
  if (spec.imgSrc) {
    return `<span class="${cls}" title="${label}"><img src="${escapeHtml(spec.imgSrc)}" alt="" loading="lazy" data-fallback-text="${escapeHtml(spec.text)}" /></span>`;
  }
  return `<span class="${cls}" title="${label}" aria-hidden="true">${escapeHtml(spec.text)}</span>`;
}

function renderChartPlaceholderHtml(item, extraClass = '') {
  const bm = getBiasMeta(item?.bias);
  const stroke = bm.key === 'bull' ? '#00c875' : bm.key === 'bear' ? '#f04444' : '#f59e0b';
  const fillId = `miGrad_${bm.key}`;
  const pathD = bm.key === 'bull'
    ? 'M0,155 L42,140 L84,148 L130,118 L178,124 L228,90 L276,98 L330,62 L380,48 L400,40'
    : bm.key === 'bear'
      ? 'M0,50 L44,64 L88,54 L138,88 L184,78 L236,114 L286,108 L340,142 L400,158'
      : 'M0,108 L46,94 L94,118 L146,98 L198,112 L252,92 L306,114 L354,96 L400,106';
  const areaD = `${pathD} L400,180 L0,180 Z`;
  const titleText = escapeHtml(item?.ticker || item?.category || 'CHART');
  const subText = escapeHtml(`${item?.category || 'Mapping'} • Analisa Teks`);

  return `
    <div class="mi-tv-placeholder ${extraClass}" aria-hidden="true">
      <svg class="mi-tv-placeholder-svg" viewBox="0 0 400 180" preserveAspectRatio="none">
        <defs>
          <linearGradient id="${fillId}" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${stroke}" stop-opacity="0.28"></stop>
            <stop offset="100%" stop-color="${stroke}" stop-opacity="0.0"></stop>
          </linearGradient>
        </defs>
        <path d="${areaD}" fill="url(#${fillId})"></path>
        <path d="${pathD}" fill="none" stroke="${stroke}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round"></path>
      </svg>
      <span class="mi-tv-placeholder-label">${titleText}</span>
      <span class="mi-tv-placeholder-sub">${subText}</span>
    </div>
  `;
}

// ========================================================
// Markdown Excerpt & Rich Article Renderer (Anti-XSS)
// ========================================================
function toPlainExcerpt(raw) {
  let s = String(raw || '');
  // Hapus tautan markdown, sisakan label
  s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1');
  // Hapus sintaks markdown umum
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1');
  s = s.replace(/~~([^~]+)~~/g, '$1');
  s = s.replace(/`([^`]+)`/g, '$1');
  s = s.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1$2');
  s = s.replace(/^\s*>\s*/gm, '');
  s = s.replace(/^\s*[-*]\s+/gm, '• ');
  // Rapikan baris kosong berlebih
  s = s.replace(/\r?\n[ \t]*\r?\n+/g, '\n').trim();
  return s;
}

function renderRichMarkdown(raw) {
  const escaped = escapeHtml(String(raw || ''));

  const formatInline = (line) => {
    const tokens = [];
    const stash = (html) => {
      const idx = tokens.push(html) - 1;
      return `\u0000T${idx}\u0000`;
    };

    let out = line;

    // Amankan markdown link lebih dulu agar tidak terbentur auto-link URL
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, text, url) => {
      const safe = safeHref(url);
      return safe
        ? stash(`<a href="${safe}" target="_blank" rel="noopener noreferrer">${text}</a>`)
        : text;
    });

    // Amankan inline code
    out = out.replace(/`([^`]+)`/g, (_m, code) => stash(`<code>${code}</code>`));

    // Auto-link URL polos (hanya http/https)
    out = out.replace(/https?:\/\/[^\s<)]+/g, (url) => {
      const safe = safeHref(url);
      if (!safe) return url;
      const cleanLabel = url.length > 48 ? `${url.slice(0, 45)}…` : url;
      return stash(`<a href="${safe}" target="_blank" rel="noopener noreferrer">${cleanLabel}</a>`);
    });

    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
    // Cashtag highlight ($XAUUSD, $BBCA)
    out = out.replace(/(^|[\s(])\$([A-Z]{2,10}(?:\/[A-Z]{2,5})?)\b/g, '$1<span class="mi-cashtag">$$$2</span>');

    return out.replace(/\u0000T(\d+)\u0000/g, (_m, idx) => tokens[Number(idx)] || '');
  };

  const lines = escaped.split(/\r?\n/);
  let html = '';
  let listMode = null;

  const closeList = () => {
    if (listMode) {
      html += listMode === 'ul' ? '</ul>' : '</ol>';
      listMode = null;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    if (trimmed.startsWith('&gt; ')) {
      closeList();
      html += `<blockquote>${formatInline(trimmed.slice(5))}</blockquote>`;
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (listMode !== 'ul') {
        closeList();
        html += '<ul>';
        listMode = 'ul';
      }
      html += `<li>${formatInline(trimmed.replace(/^[-*]\s+/, ''))}</li>`;
    } else if (/^\d+\.\s+/.test(trimmed)) {
      if (listMode !== 'ol') {
        closeList();
        html += '<ol>';
        listMode = 'ol';
      }
      html += `<li>${formatInline(trimmed.replace(/^\d+\.\s+/, ''))}</li>`;
    } else {
      closeList();
      if (/^(?:TP\s*\d*|Take\s*Profit(?:\s*\d+)?)\s*[:\-]\s*/i.test(trimmed)) {
        html += `<p class="mi-desc-level-line is-tp">${formatInline(trimmed)}</p>`;
      } else if (/^(?:SL|Stop\s*Loss)\s*[:\-]\s*/i.test(trimmed)) {
        html += `<p class="mi-desc-level-line is-sl">${formatInline(trimmed)}</p>`;
      } else if (/^(?:Entry|Area\s*Entry|Buy\s*\d*|Sell\s*\d*)\s*[:\-]\s*/i.test(trimmed)) {
        html += `<p class="mi-desc-level-line">${formatInline(trimmed)}</p>`;
      } else {
        html += `<p>${formatInline(trimmed)}</p>`;
      }
    }
  }
  closeList();
  return html;
}

// ========================================================
// Level & Risk/Reward Helpers
// ========================================================
function computeLevelMetrics(item) {
  const entryNum = parsePrice(item?.entry);
  const tpNum = parsePrice(item?.tp);
  const slNum = parsePrice(item?.sl);
  const tpPct = Number.isFinite(entryNum) && Number.isFinite(tpNum) ? calcPct(entryNum, tpNum) : '';
  const slPct = Number.isFinite(entryNum) && Number.isFinite(slNum) ? calcPct(entryNum, slNum) : '';
  const rr = calcRR(entryNum, tpNum, slNum);
  return { tpPct, slPct, rr };
}

function buildIdeaShareUrl(ideaId) {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('idea', ideaId);
  return url.toString();
}

function buildIdeaSummaryText(item) {
  const lines = [];
  const sm = getStatusMeta(item.status);
  const head = [item.category, item.ticker, item.bias, sm.shortLabel].filter(Boolean).join(' • ');
  lines.push(`📊 ${item.title}`);
  if (head) lines.push(head);
  if (item.entry || item.tp || item.sl) {
    const lvls = [];
    if (item.entry) lvls.push(`Entry: ${item.entry}`);
    if (item.tp) lvls.push(`TP: ${item.tp}`);
    if (item.sl) lvls.push(`SL: ${item.sl}`);
    const { rr } = computeLevelMetrics(item);
    if (rr) lvls.push(rr);
    lines.push(lvls.join(' | '));
  }
  if (sm.key !== 'active') {
    const resParts = [`Status: ${sm.shortLabel}`];
    if (item.outcomePrice) resParts.push(`Harga kena: ${item.outcomePrice}`);
    lines.push(resParts.join(' | '));
    if (item.outcomeNote) lines.push(`Evaluasi: ${item.outcomeNote.trim()}`);
  }
  const excerpt = toPlainExcerpt(item.description);
  if (excerpt) {
    lines.push('');
    lines.push(excerpt.length > 320 ? `${excerpt.slice(0, 317)}…` : excerpt);
  }
  lines.push('');
  lines.push(buildIdeaShareUrl(item.id));
  return lines.join('\n');
}

// ========================================================
// Filtering, Sorting & Related Publications
// ========================================================
function getCategoryScopedIdeas() {
  return state.ideas.filter((item) => {
    if (state.category === 'Saved') return state.bookmarks.has(item.id);
    if (state.category !== 'All' && item.category !== state.category) return false;
    return true;
  });
}

function getFilteredIdeas() {
  const q = state.search.trim().toLowerCase();
  const base = getCategoryScopedIdeas().filter((item) => {
    const itemStatus = normalizeIdeaStatus(item.status);
    if (state.status !== 'All' && itemStatus !== state.status) return false;
    if (state.bias !== 'All' && item.bias !== state.bias) return false;
    if (q) {
      const hay = `${item.title} ${item.ticker} ${item.category} ${item.bias} ${itemStatus} ${item.outcomeNote || ''} ${item.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  base.sort((a, b) => {
    if (state.sort === 'updated') {
      return Number(b.updatedAtMs || b.createdAtMs || 0) - Number(a.updatedAtMs || a.createdAtMs || 0);
    }
    return Number(b.createdAtMs || 0) - Number(a.createdAtMs || 0);
  });
  return base;
}

function getRelatedIdeas(current, limit = 4) {
  const curTicker = String(current.ticker || '').toUpperCase();
  const others = state.ideas.filter((x) => x.id !== current.id);
  const scored = others.map((x) => {
    let score = 0;
    if (curTicker && String(x.ticker || '').toUpperCase() === curTicker) score += 10;
    if (x.category === current.category) score += 4;
    if (x.bias === current.bias) score += 1;
    return { item: x, score, ts: Number(x.updatedAtMs || x.createdAtMs || 0) };
  });
  scored.sort((a, b) => b.score - a.score || b.ts - a.ts);
  return scored.slice(0, limit).map((x) => x.item);
}

// ========================================================
// Admin Helpers: Auth, Composer, Image Compression & Modals
// ========================================================
let miDisclaimerStarted = false;
let miTourStarted = false;
let miIdeasSubscribed = false;
let miLastGateNotice = '';

function isAdminAuthed() {
  return isAdminMode && isAuthorizedAdminUser(state.user || getGlobalIdeasUser());
}

function isAdminGateEnforced() {
  return isAdminMode && isGlobalFirebaseConfigured();
}

function isAdminGateLocked() {
  return isAdminGateEnforced() && !isAdminAuthed();
}

function setAdminGateChecking(checking) {
  document.documentElement.classList.toggle('admin-gate-checking', Boolean(checking));
  if (checking) {
    document.querySelector('main.widget')?.setAttribute('inert', '');
  }
}

async function startGlobalIdeasSubscription() {
  if (isAdminGateLocked()) return;
  try {
    if (dom.statusText) dom.statusText.textContent = 'Menghubungkan ke Firestore...';
    await subscribeGlobalIdeas(
      (rows) => {
        if (isAdminGateLocked()) return;
        state.ideas = rows;
        state.loaded = true;
        state.loadError = false;
        dom.statusStrip?.classList.remove('offline', 'demo', 'sheet-warn');
        if (dom.statusText) dom.statusText.textContent = `Live • ${rows.length} Mapping Idea`;
        renderAutoPanel();
        renderView();
        if (isAdminAuthed()) void runAutoChecks({ force: false });
      },
      (err) => {
        console.warn('Snapshot global_ideas error:', err);
        state.loadError = true;
        dom.statusStrip?.classList.add('sheet-warn');
        if (dom.statusText) dom.statusText.textContent = 'Gagal memuat global_ideas — periksa koneksi atau Firestore Rules';
        renderView();
      }
    );
  } catch (err) {
    console.error(err);
    miIdeasSubscribed = false;
    state.loadError = true;
    dom.statusStrip?.classList.add('offline');
    if (dom.statusText) dom.statusText.textContent = 'Tidak dapat terhubung ke Firestore';
    renderView();
  }
}

function lockAdminGate(initialMsg = '', tone = 'error') {
  if (!isAdminGateEnforced()) return;
  document.documentElement.classList.remove('admin-gate-checking');
  document.documentElement.classList.add('admin-gate-locked');
  document.querySelector('main.widget')?.setAttribute('inert', '');
  unsubscribeGlobalIdeas();
  miIdeasSubscribed = false;
  state.user = null;
  state.ideas = [];
  state.loaded = false;
  state.loadError = false;
  state.autoAlerts = {};
  state.activeIdeaId = '';
  if (isDisclaimerOpen()) {
    closeDisclaimerModal({ persistChoice: false, acknowledgeSession: true });
  }
  if (isTourOpen()) {
    closeTour({ markDone: false, restoreFocus: false });
  }
  if (dom.lightboxModal?.classList.contains('open')) closeLightbox();
  if (dom.outcomeModal?.classList.contains('open')) closeOutcomeModal();
  if (dom.composerModal?.classList.contains('open')) closeComposer();
  syncAdminUI();
  renderAutoPanel();
  renderView();
  openAuthModal(initialMsg, initialMsg ? (tone || 'error') : 'info');
}

function unlockAdminGateAndStart() {
  document.documentElement.classList.remove('admin-gate-checking', 'admin-gate-locked');
  document.querySelector('main.widget')?.removeAttribute('inert');
  miLastGateNotice = '';
  syncAdminUI();
  if (!miDisclaimerStarted) {
    miDisclaimerStarted = true;
    initDisclaimer({ onModalChange: syncModalOpenClass, bindEscape: false });
  }
  if (!miTourStarted) {
    miTourStarted = true;
    initTour({ mode: 'admin', page: 'mappingidea', auto: false, onModalChange: syncModalOpenClass });
  }
  if (!miIdeasSubscribed) {
    miIdeasSubscribed = true;
    void startGlobalIdeasSubscription();
  }
}

function syncModalOpenClass() {
  const anyOpen = Boolean(
    dom.lightboxModal?.classList.contains('open') ||
    dom.composerModal?.classList.contains('open') ||
    dom.outcomeModal?.classList.contains('open') ||
    dom.authModal?.classList.contains('open') ||
    isDisclaimerOpen()
  );
  document.body.classList.toggle('modal-open', anyOpen);
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

async function compressImageToDataUrl(file) {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (PNG, JPG, WebP).');
  }
  const origSize = file.size;
  const img = await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => {
      URL.revokeObjectURL(url);
      resolve(el);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gagal membaca gambar.'));
    };
    el.src = url;
  });

  const origW = img.naturalWidth || img.width;
  const origH = img.naturalHeight || img.height;
  if (!origW || !origH) {
    throw new Error('Dimensi gambar tidak valid.');
  }

  // Cek lebar & tinggi sekaligus agar gambar portrait tinggi langsung diperkecil
  const initScale = Math.min(1, MAX_WIDTH / origW, MAX_HEIGHT / origH);
  // Gunakan satu skala seragam agar rasio aspek tidak pernah terdistorsi
  const minScale = Math.min(initScale, MIN_LONG_EDGE / Math.max(origW, origH));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Browser tidak mendukung Canvas 2D.');

  const supportsWebp = canvas.toDataURL('image/webp').startsWith('data:image/webp');
  const mime = supportsWebp ? 'image/webp' : 'image/jpeg';

  let best = null;
  let prevScale = -1;
  let prevQuality = -1;

  try {
    for (let attempt = 0; attempt < 6; attempt++) {
      const shrinkSteps = attempt >= 2 ? attempt - 1 : 0;
      const scale = Math.max(minScale, initScale * Math.pow(0.82, shrinkSteps));
      const quality = Math.max(0.42, 0.78 - attempt * 0.09);

      if (scale === prevScale && quality === prevQuality) break;
      prevScale = scale;
      prevQuality = quality;

      const w = Math.max(1, Math.round(origW * scale));
      const h = Math.max(1, Math.round(origH * scale));

      canvas.width = w;
      canvas.height = h;
      if (mime === 'image/jpeg') {
        ctx.fillStyle = JPEG_BG_COLOR;
        ctx.fillRect(0, 0, w, h);
      } else {
        ctx.clearRect(0, 0, w, h);
      }
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, w, h);

      const dataUrl = canvas.toDataURL(mime, quality);
      const commaIdx = dataUrl.indexOf(',');
      const base64Part = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
      const padding = base64Part.endsWith('==') ? 2 : (base64Part.endsWith('=') ? 1 : 0);
      const binaryBytes = Math.max(0, Math.floor((base64Part.length * 3) / 4) - padding);

      const candidate = {
        dataUrl,
        meta: {
          origBytes: origSize,
          compressedBytes: binaryBytes,
          storedBytes: dataUrl.length,
          width: w,
          height: h,
          format: mime === 'image/webp' ? 'WebP' : 'JPEG'
        }
      };

      if (!best || dataUrl.length < best.dataUrl.length) {
        best = candidate;
      }
      if (dataUrl.length <= MAX_BASE64_BYTES) break;
    }
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }

  if (!best || best.dataUrl.length > HARD_MAX_BASE64_BYTES) {
    const kb = best ? Math.round(best.dataUrl.length / 1024) : 0;
    throw new Error(`Ukuran gambar masih terlalu besar (~${kb} KB Base64, maks ~850 KB). Crop area chart lalu unggah ulang.`);
  }

  return best;
}

function setComposerImage(dataUrl, meta = null) {
  state.imageDataUrl = dataUrl || '';
  state.imageMeta = meta;
  if (!dom.previewImg || !dom.previewWrap || !dom.dropzone || !dom.previewMeta) return;
  if (state.imageDataUrl) {
    dom.previewImg.src = state.imageDataUrl;
    dom.previewWrap.hidden = false;
    dom.dropzone.hidden = true;
    dom.previewMeta.textContent = meta
      ? `${formatBytes(meta.origBytes)} → ${formatBytes(meta.storedBytes || meta.compressedBytes)} Base64 (${meta.format}, ${meta.width}×${meta.height})`
      : 'Gambar terlampir';
  } else {
    dom.previewImg.removeAttribute('src');
    dom.previewWrap.hidden = true;
    dom.dropzone.hidden = false;
    dom.previewMeta.textContent = '';
  }
}

async function handleImageFile(file) {
  try {
    if (dom.publishBtn) dom.publishBtn.disabled = true;
    showToast('Mengompres gambar...');
    const result = await compressImageToDataUrl(file);
    setComposerImage(result.dataUrl, result.meta);
    showToast(`Gambar siap (${formatBytes(result.meta.compressedBytes)} ${result.meta.format})`);
  } catch (err) {
    showToast(err.message || 'Gagal memproses gambar', 3400);
  } finally {
    if (dom.publishBtn) dom.publishBtn.disabled = false;
  }
}

function insertToolbarSyntax(action) {
  const ta = dom.descInput;
  if (!ta) return;
  if (action === 'image') {
    dom.fileInput?.click();
    return;
  }
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  const sel = ta.value.slice(start, end);

  const tickerFallback = dom.tickerInput?.value.trim().toUpperCase() || 'BTCUSD';
  const map = {
    bold: [`**${sel || 'teks tebal'}**`, 2, (sel || 'teks tebal').length + 2],
    italic: [`*${sel || 'teks miring'}*`, 1, (sel || 'teks miring').length + 1],
    strike: [`~~${sel || 'coret'}~~`, 2, (sel || 'coret').length + 2],
    code: [`\`${sel || 'kode'}\``, 1, (sel || 'kode').length + 1],
    ol: [`\n1. ${sel || 'poin pertama'}`, 4, (sel || 'poin pertama').length + 4],
    ul: [`\n- ${sel || 'poin'}`, 3, (sel || 'poin').length + 3],
    quote: [`\n> ${sel || 'catatan penting'}`, 3, (sel || 'catatan penting').length + 3],
    link: [`[${sel || 'judul'}](https://)`, 1, (sel || 'judul').length + 1],
    symbol: [`$${sel || tickerFallback}`, 1, (sel || tickerFallback).length + 1]
  };
  const entry = map[action];
  if (!entry) return;
  const [replacement, selStartOff, selEndOff] = entry;
  ta.focus();
  ta.setRangeText(replacement, start, end, 'end');
  ta.setSelectionRange(start + selStartOff, start + selEndOff);
}

function applyAdminMode() {
  if (isAdminMode) {
    document.body.classList.add('role-admin');
    dom.adminAuthBtn?.removeAttribute('hidden');
    dom.openComposerBtn?.removeAttribute('hidden');
    return;
  }

  document.body.classList.remove('role-admin');
  document.querySelectorAll('.admin-only').forEach((el) => el.remove());
  dom.composerModal?.remove();
  dom.outcomeModal?.remove();
  dom.autoPanel?.remove();
  dom.authModal?.remove();
  dom.adminAuthBtn = null;
  dom.openComposerBtn = null;
  dom.composerModal = null;
  dom.outcomeModal = null;
  dom.autoPanel = null;
  dom.authModal = null;
}

function syncAdminUI() {
  if (!isAdminMode) return;
  const isAuthed = isAdminAuthed();
  const activeUser = state.user || getGlobalIdeasUser();
  if (dom.adminAuthBtn) {
    dom.adminAuthBtn.removeAttribute('hidden');
    dom.adminAuthBtn.hidden = false;
    dom.adminAuthBtn.classList.toggle('is-authed', isAuthed);
    dom.adminAuthBtn.title = isAuthed
      ? `Admin Login: ${activeUser?.email || ''}`
      : 'Login Admin Firebase';
  }
  if (dom.openComposerBtn) {
    dom.openComposerBtn.removeAttribute('hidden');
    dom.openComposerBtn.hidden = false;
  }
  if (dom.authStateText) {
    dom.authStateText.textContent = 'Panel Admin • Mapping Idea';
  }
  if (isAuthed) {
    if (dom.authBackBtn) dom.authBackBtn.hidden = true;
    if (dom.authLoginView) dom.authLoginView.hidden = true;
    if (dom.authResetView) dom.authResetView.hidden = true;
    if (dom.authSessionView) dom.authSessionView.hidden = false;
    const email = String(activeUser?.email || 'Admin');
    if (dom.authUserEmail) dom.authUserEmail.textContent = email;
    if (dom.authUserUid) dom.authUserUid.textContent = String(activeUser?.uid || '-');
    if (dom.authAvatar) dom.authAvatar.textContent = email.trim().charAt(0).toUpperCase() || 'A';
  } else {
    if (dom.authSessionView) dom.authSessionView.hidden = true;
    const inReset = Boolean(dom.authResetView && !dom.authResetView.hidden);
    if (dom.authLoginView) dom.authLoginView.hidden = inReset;
    if (dom.authBackBtn) dom.authBackBtn.hidden = !inReset;
  }
}

function setAuthAlert(el, msg = '', tone = 'error') {
  if (!el) return;
  el.classList.remove('is-error', 'is-success', 'is-info');
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  const cls = tone === 'success' ? 'is-success' : tone === 'info' ? 'is-info' : 'is-error';
  el.classList.add(cls);
  el.textContent = msg;
  el.hidden = false;
}

function setAuthSubmitLoading(btn, loading, idleLabel, busyLabel) {
  if (!btn) return;
  btn.disabled = Boolean(loading);
  btn.classList.toggle('is-loading', Boolean(loading));
  const label = btn.querySelector('.tv-auth-submit-label');
  if (label) label.textContent = loading ? busyLabel : idleLabel;
}

function setAuthPasswordVisible(visible) {
  if (!dom.authPassword || !dom.authTogglePwdBtn) return;
  const show = Boolean(visible);
  dom.authPassword.type = show ? 'text' : 'password';
  dom.authTogglePwdBtn.classList.toggle('is-visible', show);
  dom.authTogglePwdBtn.setAttribute('aria-checked', String(show));
  const label = show ? 'Sembunyikan password' : 'Tampilkan password';
  dom.authTogglePwdBtn.setAttribute('aria-label', label);
  dom.authTogglePwdBtn.setAttribute('title', label);
}

function setAuthSubview(view = 'login') {
  if (!dom.authModal) return;
  setAuthAlert(dom.authAlert, '');
  setAuthAlert(dom.authResetAlert, '');
  if (isAdminAuthed()) {
    syncAdminUI();
    return;
  }
  const showReset = view === 'reset';
  if (dom.authLoginView) dom.authLoginView.hidden = showReset;
  if (dom.authResetView) dom.authResetView.hidden = !showReset;
  if (dom.authSessionView) dom.authSessionView.hidden = true;
  if (dom.authBackBtn) dom.authBackBtn.hidden = !showReset;
  if (showReset && dom.authResetEmail) {
    if (!dom.authResetEmail.value.trim() && dom.authEmail?.value.trim()) {
      dom.authResetEmail.value = dom.authEmail.value.trim();
    }
    setTimeout(() => dom.authResetEmail?.focus(), 30);
  } else if (!showReset && dom.authEmail) {
    setTimeout(() => dom.authEmail?.focus(), 30);
  }
}

function openComposer(item = null) {
  if (!isAdminMode || !dom.composerModal) return;
  if (!isAdminAuthed()) {
    openAuthModal();
    showToast('Silakan login Admin terlebih dahulu.');
    return;
  }
  state.editingId = item?.id || null;
  if (dom.composerTitle) dom.composerTitle.textContent = item ? 'Edit Ide' : 'Publikasikan Ide';
  if (dom.publishBtn) {
    dom.publishBtn.textContent = item ? 'Simpan Perubahan' : 'Publikasikan';
    dom.publishBtn.disabled = false;
  }
  if (dom.titleInput) dom.titleInput.value = item?.title || '';
  if (dom.categoryInput) {
    const validFormCats = new Set(['IDX', 'Crypto', 'Forex', 'Komoditas']);
    dom.categoryInput.value = item?.category && validFormCats.has(item.category)
      ? item.category
      : (validFormCats.has(state.category) ? state.category : 'Crypto');
  }
  if (dom.tickerInput) dom.tickerInput.value = item?.ticker || '';
  if (dom.biasInput) dom.biasInput.value = item?.bias || 'Bullish';
  if (dom.entryInput) dom.entryInput.value = item?.entry || '';
  if (dom.tpInput) dom.tpInput.value = item?.tp || '';
  if (dom.slInput) dom.slInput.value = item?.sl || '';
  if (dom.statusInput) dom.statusInput.value = normalizeIdeaStatus(item?.status);
  if (dom.outcomePriceInput) dom.outcomePriceInput.value = item?.outcomePrice || '';
  if (dom.outcomeNoteInput) dom.outcomeNoteInput.value = item?.outcomeNote || '';
  if (dom.autoTrackInput) dom.autoTrackInput.checked = Boolean(item?.autoTrack) && (item?.bias || 'Bullish') !== 'Neutral';
  if (dom.yahooSymbolInput) dom.yahooSymbolInput.value = item?.yahooSymbol || '';
  if (dom.resetAutoFromInput) dom.resetAutoFromInput.checked = false;
  if (dom.autoBaselineRow && dom.autoBaselineText) {
    const showBase = Boolean(item?.id && item?.autoTrack && item?.autoCheckFromMs);
    dom.autoBaselineRow.hidden = !showBase;
    if (showBase) {
      dom.autoBaselineText.textContent = `Evaluasi candle sejak: ${formatWibDateTime(item.autoCheckFromMs)}`;
    }
  }
  syncComposerStatusUI();
  syncComposerAutoTrackUI({ refreshHint: true });
  if (dom.descInput) dom.descInput.value = item?.description || '';
  const levelsDetails = dom.composerModal.querySelector('.mi-levels-details');
  if (levelsDetails) {
    levelsDetails.open = Boolean(
      item?.entry || item?.tp || item?.sl ||
      item?.autoTrack ||
      (item?.status && normalizeIdeaStatus(item.status) !== 'Active')
    );
  }
  setComposerImage(item?.imageDataUrl || '', item?.imageMeta || null);
  dom.composerModal.hidden = false;
  dom.composerModal.classList.add('open');
  syncModalOpenClass();
  dom.titleInput?.focus();
}

function closeComposer() {
  if (!dom.composerModal) return;
  state.editingId = null;
  dom.composerModal.classList.remove('open');
  dom.composerModal.hidden = true;
  syncModalOpenClass();
}

function openAuthModal(initialMsg = '', tone = 'info') {
  if (!dom.authModal) return;
  setAuthPasswordVisible(false);
  if (dom.authResetView) dom.authResetView.hidden = true;
  syncAdminUI();
  setAuthAlert(dom.authAlert, initialMsg, tone);
  setAuthAlert(dom.authResetAlert, '');
  dom.authModal.hidden = false;
  dom.authModal.classList.add('open');
  syncModalOpenClass();
  if (!isAdminAuthed()) setTimeout(() => dom.authEmail?.focus(), 40);
}

function closeAuthModal() {
  if (!dom.authModal || isAdminGateLocked()) return;
  setAuthPasswordVisible(false);
  setAuthAlert(dom.authAlert, '');
  setAuthAlert(dom.authResetAlert, '');
  if (dom.authResetView) dom.authResetView.hidden = true;
  dom.authModal.classList.remove('open');
  dom.authModal.hidden = true;
  syncModalOpenClass();
}


// ========================================================
// Admin Auto-Cek TP/SL Engine (Yahoo Finance, Mode Konfirmasi)
// ========================================================
const AUTO_CHECK_GLOBAL_KEY = 'dti_mi_auto_check_enabled';
const AUTO_CHECK_DISMISSED_KEY = 'dti_mi_auto_check_dismissed';
const AUTO_CHECK_MIN_INTERVAL_MS = 60 * 1000;

function loadGlobalAutoCheckEnabled() {
  try {
    const raw = localStorage.getItem(AUTO_CHECK_GLOBAL_KEY);
    if (raw === null) return true; // default siap memantau ide yang autoTrack=true
    return raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

function saveGlobalAutoCheckEnabled(enabled) {
  try {
    localStorage.setItem(AUTO_CHECK_GLOBAL_KEY, enabled ? '1' : '0');
  } catch {
    // Abaikan jika storage diblokir
  }
}

function loadDismissedAutoHits() {
  try {
    const raw = sessionStorage.getItem(AUTO_CHECK_DISMISSED_KEY);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function saveDismissedAutoHits() {
  try {
    sessionStorage.setItem(AUTO_CHECK_DISMISSED_KEY, JSON.stringify(Array.from(state.autoDismissed)));
  } catch {
    // Abaikan
  }
}

function getEligibleAutoTrackIdeas() {
  return state.ideas.filter((item) => {
    if (normalizeIdeaStatus(item.status) !== 'Active') return false;
    if (!item.autoTrack) return false;
    if (item.bias !== 'Bullish' && item.bias !== 'Bearish') return false;
    const sym = String(item.yahooSymbol || '').trim().toUpperCase();
    if (!YAHOO_SYMBOL_REGEX.test(sym)) return false;
    const tpNum = parsePrice(item.tp);
    const slNum = parsePrice(item.sl);
    return (Number.isFinite(tpNum) && tpNum > 0) || (Number.isFinite(slNum) && slNum > 0);
  });
}

function evaluateIdeaAutoHit(item, chartData) {
  if (!item || !chartData) return null;
  if (normalizeIdeaStatus(item.status) !== 'Active' || !item.autoTrack) return null;
  const isBull = item.bias === 'Bullish';
  const isBear = item.bias === 'Bearish';
  if (!isBull && !isBear) return null;

  const tpNum = parsePrice(item.tp);
  const slNum = parsePrice(item.sl);
  const hasTp = Number.isFinite(tpNum) && tpNum > 0;
  const hasSl = Number.isFinite(slNum) && slNum > 0;
  if (!hasTp && !hasSl) return null;

  const baselineMs = Number.isFinite(Number(item.autoCheckFromMs)) && Number(item.autoCheckFromMs) > 0
    ? Number(item.autoCheckFromMs)
    : (Number(item.createdAtMs) || 0);
  const baselineSec = Math.floor(baselineMs / 1000);
  const isIntraday = Boolean(chartData.quote?.rawCandlesIsIntraday);
  const candles = Array.isArray(chartData.rawCandles) ? chartData.rawCandles : [];
  const quote = chartData.quote || null;
  const livePrice = Number.isFinite(quote?.price) ? quote.price : NaN;
  const marketTimeMs = Number.isFinite(quote?.marketTime) ? quote.marketTime : 0;

  // Cek candle kronologis sejak titik awal evaluasi
  for (const c of candles) {
    if (!c || !Number.isFinite(c.ts)) continue;
    const validTs = isIntraday
      ? c.ts >= baselineSec
      : (c.ts + 86400) >= baselineSec;
    if (!validTs) continue;

    const tpHit = hasTp && (isBull ? c.high >= tpNum : c.low <= tpNum);
    const slHit = hasSl && (isBull ? c.low <= slNum : c.high >= slNum);
    const candleTsMs = c.ts * 1000;

    if (tpHit && slHit) {
      const sig = `${item.id}|AMBIG|${candleTsMs}|${tpNum}|${slNum}`;
      return {
        ideaId: item.id,
        sig,
        kind: 'ambiguous',
        suggestedStatus: '',
        symbol: item.yahooSymbol,
        tpNum: hasTp ? tpNum : null,
        slNum: hasSl ? slNum : null,
        detectedPrice: Number.isFinite(livePrice) ? formatPriceInputClean(livePrice) : '',
        livePrice: Number.isFinite(livePrice) ? formatPriceInputClean(livePrice) : '',
        candleTsMs,
        candleHigh: formatPriceInputClean(c.high),
        candleLow: formatPriceInputClean(c.low),
        checkedAtMs: Date.now()
      };
    }

    if (tpHit) {
      const sig = `${item.id}|Target Hit|${candleTsMs}|${tpNum}`;
      return {
        ideaId: item.id,
        sig,
        kind: 'hit',
        suggestedStatus: 'Target Hit',
        symbol: item.yahooSymbol,
        tpNum: hasTp ? tpNum : null,
        slNum: hasSl ? slNum : null,
        detectedPrice: formatPriceInputClean(tpNum),
        touchExtreme: formatPriceInputClean(isBull ? c.high : c.low),
        livePrice: Number.isFinite(livePrice) ? formatPriceInputClean(livePrice) : '',
        candleTsMs,
        checkedAtMs: Date.now()
      };
    }

    if (slHit) {
      const sig = `${item.id}|Stoploss Hit|${candleTsMs}|${slNum}`;
      return {
        ideaId: item.id,
        sig,
        kind: 'hit',
        suggestedStatus: 'Stoploss Hit',
        symbol: item.yahooSymbol,
        tpNum: hasTp ? tpNum : null,
        slNum: hasSl ? slNum : null,
        detectedPrice: formatPriceInputClean(slNum),
        touchExtreme: formatPriceInputClean(isBull ? c.low : c.high),
        livePrice: Number.isFinite(livePrice) ? formatPriceInputClean(livePrice) : '',
        candleTsMs,
        checkedAtMs: Date.now()
      };
    }
  }

  // Fallback harga live bila candle terbaru belum tertutup
  if (Number.isFinite(livePrice) && marketTimeMs >= baselineMs) {
    const tpHitLive = hasTp && (isBull ? livePrice >= tpNum : livePrice <= tpNum);
    const slHitLive = hasSl && (isBull ? livePrice <= slNum : livePrice >= slNum);
    if (tpHitLive && slHitLive) {
      return {
        ideaId: item.id,
        sig: `${item.id}|AMBIG_LIVE|${Math.floor(marketTimeMs / 60000)}`,
        kind: 'ambiguous',
        suggestedStatus: '',
        symbol: item.yahooSymbol,
        tpNum: hasTp ? tpNum : null,
        slNum: hasSl ? slNum : null,
        detectedPrice: formatPriceInputClean(livePrice),
        livePrice: formatPriceInputClean(livePrice),
        candleTsMs: marketTimeMs,
        checkedAtMs: Date.now()
      };
    }
    if (tpHitLive) {
      return {
        ideaId: item.id,
        sig: `${item.id}|Target Hit|LIVE|${tpNum}`,
        kind: 'hit',
        suggestedStatus: 'Target Hit',
        symbol: item.yahooSymbol,
        tpNum: hasTp ? tpNum : null,
        slNum: hasSl ? slNum : null,
        detectedPrice: formatPriceInputClean(livePrice),
        touchExtreme: formatPriceInputClean(livePrice),
        livePrice: formatPriceInputClean(livePrice),
        candleTsMs: marketTimeMs,
        checkedAtMs: Date.now()
      };
    }
    if (slHitLive) {
      return {
        ideaId: item.id,
        sig: `${item.id}|Stoploss Hit|LIVE|${slNum}`,
        kind: 'hit',
        suggestedStatus: 'Stoploss Hit',
        symbol: item.yahooSymbol,
        tpNum: hasTp ? tpNum : null,
        slNum: hasSl ? slNum : null,
        detectedPrice: formatPriceInputClean(livePrice),
        touchExtreme: formatPriceInputClean(livePrice),
        livePrice: formatPriceInputClean(livePrice),
        candleTsMs: marketTimeMs,
        checkedAtMs: Date.now()
      };
    }
  }

  return null;
}

function getPendingAlertForIdea(ideaId) {
  const alert = state.autoAlerts[ideaId];
  if (!alert) return null;
  if (state.autoDismissed.has(alert.sig)) return null;
  const item = state.ideas.find((x) => x.id === ideaId);
  if (!item || normalizeIdeaStatus(item.status) !== 'Active' || !item.autoTrack) return null;
  return alert;
}

function getVisibleAutoAlerts() {
  return Object.values(state.autoAlerts).filter((alert) => {
    if (!alert || state.autoDismissed.has(alert.sig)) return false;
    const item = state.ideas.find((x) => x.id === alert.ideaId);
    return Boolean(item && normalizeIdeaStatus(item.status) === 'Active' && item.autoTrack);
  });
}

function renderAutoPanel() {
  if (!isAdminMode || !dom.autoPanel) return;
  const authed = isAdminAuthed();
  const eligible = getEligibleAutoTrackIdeas();
  const proxyReady = isYahooProxyConfigured();

  if (!authed) {
    dom.autoPanel.hidden = true;
    return;
  }

  dom.autoPanel.hidden = false;
  if (dom.globalAutoToggle) {
    dom.globalAutoToggle.checked = state.globalAutoEnabled;
    dom.globalAutoToggle.disabled = !proxyReady;
  }
  if (dom.autoCheckNowBtn) {
    dom.autoCheckNowBtn.disabled = state.autoChecking || !proxyReady || eligible.length === 0;
  }
  if (dom.autoCheckNowLabel) {
    dom.autoCheckNowLabel.textContent = state.autoChecking ? 'Memeriksa...' : 'Cek Sekarang';
  }

  if (dom.autoStatusMeta) {
    if (!proxyReady) {
      dom.autoStatusMeta.textContent = 'YAHOO_PROXY_URL belum dikonfigurasi di js/config.js';
    } else if (!state.globalAutoEnabled) {
      dom.autoStatusMeta.textContent = `Dijeda sementara • ${eligible.length} ide auto-cek tersimpan`;
    } else if (state.autoChecking) {
      dom.autoStatusMeta.textContent = `Memeriksa ${eligible.length} ide via Yahoo Finance...`;
    } else if (eligible.length === 0) {
      dom.autoStatusMeta.textContent = 'Belum ada ide aktif dengan toggle Auto-Cek ON';
    } else {
      const checkedNote = state.autoLastCheckedMs
        ? ` • Terakhir cek ${formatRelativeTimeId(state.autoLastCheckedMs)}`
        : '';
      const errNote = state.autoErrors > 0 ? ` • ${state.autoErrors} gagal dimuat` : '';
      dom.autoStatusMeta.textContent = `Siap • ${eligible.length} ide dipantau${checkedNote}${errNote}`;
    }
  }

  if (!dom.autoAlertList) return;
  const alerts = getVisibleAutoAlerts();
  if (alerts.length === 0) {
    dom.autoAlertList.hidden = true;
    dom.autoAlertList.innerHTML = '';
    return;
  }

  dom.autoAlertList.hidden = false;
  dom.autoAlertList.innerHTML = alerts.map((a) => {
    const item = state.ideas.find((x) => x.id === a.ideaId);
    if (!item) return '';
    const isAmbig = a.kind === 'ambiguous';
    const isTp = a.suggestedStatus === 'Target Hit';
    const toneCls = isAmbig ? 'is-ambig' : isTp ? 'is-tp' : 'is-sl';
    const heading = isAmbig
      ? 'TP & SL sama-sama tersentuh — pilih manual'
      : isTp
        ? `Terindikasi Target Hit (TP ${escapeHtml(item.tp)})`
        : `Terindikasi Stoploss Hit (SL ${escapeHtml(item.sl)})`;
    const priceBits = [
      a.livePrice ? `Live: ${escapeHtml(a.livePrice)}` : '',
      !isAmbig && a.touchExtreme ? `Ekstrem candle: ${escapeHtml(a.touchExtreme)}` : '',
      isAmbig && a.candleHigh && a.candleLow ? `High ${escapeHtml(a.candleHigh)} / Low ${escapeHtml(a.candleLow)}` : '',
      a.candleTsMs ? formatWibDateTime(a.candleTsMs) : ''
    ].filter(Boolean).join(' · ');

    return `
      <div class="mi-auto-alert-item ${toneCls}" data-alert-idea-id="${escapeHtml(item.id)}">
        <div class="mi-auto-alert-info">
          <div class="mi-auto-alert-title">
            <span class="mi-auto-alert-tag">${escapeHtml(heading)}</span>
            <button type="button" class="mi-auto-alert-link" data-open-alert-idea="${escapeHtml(item.id)}">${escapeHtml(item.ticker || item.category)} — ${escapeHtml(item.title)}</button>
          </div>
          <div class="mi-auto-alert-meta">${escapeHtml(a.symbol)} · ${priceBits}</div>
        </div>
        <div class="mi-auto-alert-actions">
          ${!isAmbig ? `
            <button type="button" class="mi-auto-btn-confirm ${isTp ? 'is-tp' : 'is-sl'}" data-confirm-alert="${escapeHtml(item.id)}">
              Konfirmasi ${isTp ? 'Hit TP' : 'Hit SL'}
            </button>
          ` : ''}
          <button type="button" class="mi-action-btn" data-manual-alert="${escapeHtml(item.id)}">Ubah Manual</button>
          <button type="button" class="mi-action-btn" data-dismiss-alert="${escapeHtml(item.id)}">Abaikan</button>
        </div>
      </div>
    `;
  }).join('');
}

async function runAutoChecks({ force = false } = {}) {
  if (!isAdminMode || !isAdminAuthed()) return;
  if (!isYahooProxyConfigured()) {
    renderAutoPanel();
    return;
  }
  if (!state.globalAutoEnabled && !force) {
    renderAutoPanel();
    return;
  }
  if (state.autoChecking) return;

  const eligible = getEligibleAutoTrackIdeas();
  if (eligible.length === 0) {
    state.autoAlerts = {};
    state.autoErrors = 0;
    renderAutoPanel();
    return;
  }

  const nowMs = Date.now();
  if (!force && state.autoLastCheckedMs > 0 && (nowMs - state.autoLastCheckedMs) < AUTO_CHECK_MIN_INTERVAL_MS) {
    renderAutoPanel();
    return;
  }

  state.autoChecking = true;
  state.autoErrors = 0;
  renderAutoPanel();

  // Kelompokkan berdasarkan simbol Yahoo agar hemat kuota proxy
  const bySymbol = new Map();
  for (const item of eligible) {
    const sym = String(item.yahooSymbol || '').trim().toUpperCase();
    if (!bySymbol.has(sym)) bySymbol.set(sym, []);
    bySymbol.get(sym).push(item);
  }

  const nextAlerts = {};
  const nowSec = Math.floor(nowMs / 1000);

  for (const [sym, items] of bySymbol.entries()) {
    const baselines = items.map((it) => (
      Number.isFinite(Number(it.autoCheckFromMs)) && Number(it.autoCheckFromMs) > 0
        ? Number(it.autoCheckFromMs)
        : (Number(it.createdAtMs) || nowMs)
    ));
    const minBaselineMs = Math.min(...baselines);
    const minBaselineSec = Math.max(0, Math.floor(minBaselineMs / 1000));
    const ageDays = Math.max(0, (nowMs - minBaselineMs) / 86400000);

    const interval = ageDays <= 5 ? '15m' : ageDays <= 55 ? '1h' : '1d';
    const period1 = interval === '1d' ? Math.max(0, minBaselineSec - 86400) : minBaselineSec;
    const period2 = nowSec + 300;

    try {
      const chartData = await fetchYahooChart(sym, { interval, period1, period2 });
      for (const it of items) {
        const hit = evaluateIdeaAutoHit(it, chartData);
        if (hit) nextAlerts[it.id] = hit;
      }
    } catch (err) {
      console.warn(`Auto-cek gagal untuk ${sym}:`, err);
      state.autoErrors++;
    }
  }

  state.autoAlerts = nextAlerts;
  state.autoLastCheckedMs = Date.now();
  state.autoChecking = false;

  const visibleCount = getVisibleAutoAlerts().length;
  renderAutoPanel();
  renderView();
  if (force) {
    if (visibleCount > 0) {
      showToast(`Ditemukan ${visibleCount} ide yang perlu konfirmasi TP/SL.`);
    } else if (state.autoErrors > 0) {
      showToast(`Pengecekan selesai dengan ${state.autoErrors} simbol gagal dimuat.`, 3400);
    } else {
      showToast('Semua ide auto-cek masih Active (belum menyentuh TP/SL).');
    }
  }
}

async function confirmAutoAlert(ideaId) {
  const alert = getPendingAlertForIdea(ideaId);
  const item = state.ideas.find((x) => x.id === ideaId);
  if (!alert || !item || alert.kind !== 'hit' || !isAdminAuthed()) return;
  const noteTime = alert.candleTsMs ? formatWibDateTime(alert.candleTsMs) : formatWibDateTime(Date.now());
  const autoNote = alert.suggestedStatus === 'Target Hit'
    ? `TP tersentuh (${alert.symbol}) · dikonfirmasi dari auto-cek pada ${noteTime}.`
    : `SL tersentuh (${alert.symbol}) · dikonfirmasi dari auto-cek pada ${noteTime}.`;
  try {
    await updateGlobalIdeaOutcome(item.id, {
      status: alert.suggestedStatus,
      outcomePrice: alert.detectedPrice || '',
      outcomeNote: autoNote,
      outcomeSource: 'auto_confirmed',
      closedAtMs: alert.candleTsMs || Date.now()
    });
    delete state.autoAlerts[item.id];
    renderAutoPanel();
    showToast(`Status "${item.title}" dikonfirmasi: ${alert.suggestedStatus}.`);
  } catch (err) {
    console.error(err);
    showToast(err.message || 'Gagal mengonfirmasi status ke Firestore.', 3600);
  }
}

function dismissAutoAlert(ideaId) {
  const alert = getPendingAlertForIdea(ideaId);
  if (!alert) return;
  state.autoDismissed.add(alert.sig);
  saveDismissedAutoHits();
  renderAutoPanel();
  renderView();
  showToast('Peringatan diabaikan untuk sesi ini.');
}

// ========================================================
// Admin Quick Outcome Modal
// ========================================================
function setOutcomeModalStatus(statusVal) {
  const norm = normalizeIdeaStatus(statusVal);
  state.omStatus = norm;
  if (dom.outcomeStatusBtns) {
    dom.outcomeStatusBtns.querySelectorAll('[data-om-status]').forEach((btn) => {
      btn.classList.toggle('is-selected', btn.dataset.omStatus === norm);
    });
  }
  const showFields = norm !== 'Active';
  if (dom.omFieldsWrap) dom.omFieldsWrap.hidden = !showFields;
  if (dom.omSourceNote) {
    if (!showFields) {
      dom.omSourceNote.textContent = 'Mengembalikan ide ke Active akan menghapus catatan hasil lama.';
    } else if (state.omSource === 'auto_confirmed') {
      dom.omSourceNote.textContent = 'Sumber status: Auto-cek (disesuaikan & dikonfirmasi Admin).';
    } else {
      dom.omSourceNote.textContent = 'Sumber status: Manual Admin (pengecekan otomatis otomatis berhenti).';
    }
  }
}

function openOutcomeModal(item, { prefillStatus = '', prefillPrice = '', prefillNote = '', source = 'manual' } = {}) {
  if (!isAdminMode || !dom.outcomeModal || !item) return;
  if (!isAdminAuthed()) {
    openAuthModal();
    showToast('Silakan login Admin terlebih dahulu.');
    return;
  }
  state.omIdeaId = item.id;
  state.omSource = source === 'auto_confirmed' ? 'auto_confirmed' : 'manual';
  if (dom.outcomeModalSub) {
    dom.outcomeModalSub.textContent = `${item.ticker || item.category} — ${item.title}`;
  }
  const targetStatus = prefillStatus ? normalizeIdeaStatus(prefillStatus) : normalizeIdeaStatus(item.status);
  if (dom.omPriceInput) dom.omPriceInput.value = prefillPrice !== '' ? prefillPrice : (item.outcomePrice || '');
  if (dom.omNoteInput) dom.omNoteInput.value = prefillNote !== '' ? prefillNote : (item.outcomeNote || '');
  if (dom.saveOutcomeBtn) dom.saveOutcomeBtn.disabled = false;
  setOutcomeModalStatus(targetStatus);
  dom.outcomeModal.hidden = false;
  dom.outcomeModal.classList.add('open');
  syncModalOpenClass();
}

function closeOutcomeModal() {
  if (!dom.outcomeModal) return;
  state.omIdeaId = null;
  state.omSource = 'manual';
  dom.outcomeModal.classList.remove('open');
  dom.outcomeModal.hidden = true;
  syncModalOpenClass();
}

function syncComposerStatusUI() {
  if (!dom.statusInput) return;
  const st = normalizeIdeaStatus(dom.statusInput.value);
  const show = st !== 'Active';
  if (dom.outcomePriceField) dom.outcomePriceField.hidden = !show;
  if (dom.outcomeNoteField) dom.outcomeNoteField.hidden = !show;
}

function syncComposerAutoTrackUI({ refreshHint = true } = {}) {
  if (!dom.autoTrackInput) return;
  const biasVal = dom.biasInput?.value || 'Bullish';
  const isNeutral = biasVal === 'Neutral';
  if (isNeutral) {
    dom.autoTrackInput.checked = false;
    dom.autoTrackInput.disabled = true;
  } else {
    dom.autoTrackInput.disabled = false;
  }
  const on = Boolean(dom.autoTrackInput.checked) && !isNeutral;
  if (dom.autoTrackFieldsWrap) dom.autoTrackFieldsWrap.hidden = !on;
  if (dom.yahooHint && refreshHint) {
    if (isNeutral) {
      dom.yahooHint.textContent = 'Auto-cek dinonaktifkan otomatis karena bias Neutral tidak memiliki arah target tunggal.';
      dom.yahooHint.classList.add('is-warn');
    } else {
      const cat = dom.categoryInput?.value || 'Crypto';
      const ticker = dom.tickerInput?.value || '';
      const suggestion = suggestYahooSymbol(cat, ticker);
      dom.yahooHint.textContent = suggestion.hint || 'Gunakan simbol valid Yahoo Finance tanpa garis miring (contoh: BBCA.JK, BTC-USD, EURUSD=X).';
      dom.yahooHint.classList.toggle('is-warn', cat === 'Komoditas');
    }
  }
}

async function handleDeleteIdea(item, { closeDetail = false } = {}) {
  if (!item || !isAdminAuthed()) return;
  if (!window.confirm(`Hapus ide "${item.title}"?`)) return;
  try {
    await deleteGlobalIdea(item.id);
    showToast('Ide dihapus.');
    if (closeDetail && state.activeIdeaId === item.id) {
      closeIdeaDetail({ pushHistory: true });
    }
  } catch (err) {
    showToast(err.message || 'Gagal menghapus ide.', 3600);
  }
}

// ========================================================
// URL Routing (Feed <-> Publication Detail View)
// ========================================================
function syncUrl({ ideaId = '', category = state.category, replace = false } = {}) {
  const url = new URL(window.location.href);
  url.search = '';
  if (ideaId) {
    url.searchParams.set('idea', ideaId);
  } else if (category && category !== 'All' && category !== 'Saved') {
    url.searchParams.set('cat', category);
  }
  const method = replace ? 'replaceState' : 'pushState';
  window.history[method]({ ideaId, category }, '', url.toString());
}

function openIdeaDetail(ideaId, { pushHistory = true } = {}) {
  if (!ideaId) return;
  if (!state.activeIdeaId) {
    state.savedScrollY = window.scrollY;
  }
  state.activeIdeaId = ideaId;
  state.highlightId = ideaId;
  if (pushHistory) {
    syncUrl({ ideaId, replace: false });
  }
  renderView();
  window.scrollTo({ top: 0, behavior: 'auto' });
}

function closeIdeaDetail({ pushHistory = true } = {}) {
  state.activeIdeaId = '';
  if (pushHistory) {
    syncUrl({ ideaId: '', category: state.category, replace: false });
  }
  renderView();
  window.scrollTo({ top: state.savedScrollY || 0, behavior: 'auto' });
}

function syncFilterControlsUI() {
  dom.chips.forEach((btn) => {
    const active = (btn.dataset.cat || 'All') === state.category;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', active ? 'true' : 'false');
  });
  if (dom.statusSelect) dom.statusSelect.value = state.status;
  if (dom.biasSelect) dom.biasSelect.value = state.bias;
  if (dom.sortSelect) dom.sortSelect.value = state.sort;
  if (dom.searchInput && dom.searchInput.value !== state.search) {
    dom.searchInput.value = state.search;
  }
  if (dom.searchClearBtn) dom.searchClearBtn.hidden = !state.search;
  syncSavedCountBadge();
}

// ========================================================
// Renderers: Skeleton, Bias Summary, Feed & Detail View
// ========================================================
function renderSkeletonCards(count = 6) {
  return Array.from({ length: count }, () => `
    <div class="mi-skeleton-card" aria-hidden="true">
      <div class="mi-skel mi-skel--title"></div>
      <div class="mi-skel mi-skel--line"></div>
      <div class="mi-skel mi-skel--line short"></div>
      <div class="mi-skel mi-skel--media"></div>
      <div class="mi-skel mi-skel--foot"></div>
    </div>
  `).join('');
}

function renderOutcomeStats() {
  if (!dom.outcomeStats) return;
  const scoped = getCategoryScopedIdeas();
  if (!state.loaded || scoped.length === 0) {
    dom.outcomeStats.innerHTML = '';
    return;
  }
  let tp = 0;
  let sl = 0;
  let be = 0;
  for (const it of scoped) {
    const st = normalizeIdeaStatus(it.status);
    if (st === 'Target Hit') tp++;
    else if (st === 'Stoploss Hit') sl++;
    else if (st === 'BE') be++;
  }
  const decided = tp + sl;
  if (decided === 0 && be === 0) {
    dom.outcomeStats.innerHTML = '';
    return;
  }
  const parts = [];
  if (tp > 0) {
    parts.push(`<button type="button" class="mi-outcome-pill is-tp${state.status === 'Target Hit' ? ' is-active' : ''}" data-status-pill="Target Hit" title="Filter Target Hit">TP ${tp}</button>`);
  }
  if (sl > 0) {
    parts.push(`<button type="button" class="mi-outcome-pill is-sl${state.status === 'Stoploss Hit' ? ' is-active' : ''}" data-status-pill="Stoploss Hit" title="Filter Stoploss Hit">SL ${sl}</button>`);
  }
  if (be > 0) {
    parts.push(`<button type="button" class="mi-outcome-pill is-be${state.status === 'BE' ? ' is-active' : ''}" data-status-pill="BE" title="Filter Breakeven">BE ${be}</button>`);
  }
  if (decided > 0) {
    const wr = ((tp / decided) * 100).toFixed(1).replace(/\.0$/, '');
    parts.push(`<span class="mi-outcome-wr" title="Winrate dihitung dari TP / (TP + SL)">WR ${wr}%</span>`);
  }
  dom.outcomeStats.innerHTML = parts.join('');
}

function renderBiasStats() {
  if (!dom.biasStats) return;
  const scoped = getCategoryScopedIdeas();
  if (!state.loaded || scoped.length === 0) {
    dom.biasStats.innerHTML = '';
    return;
  }
  let bull = 0;
  let bear = 0;
  let neut = 0;
  for (const it of scoped) {
    if (it.bias === 'Bullish') bull++;
    else if (it.bias === 'Bearish') bear++;
    else neut++;
  }
  const pills = [
    { key: 'Bullish', cls: 'is-bull', label: 'Bullish', count: bull },
    { key: 'Bearish', cls: 'is-bear', label: 'Bearish', count: bear },
    { key: 'Neutral', cls: 'is-neut', label: 'Neutral', count: neut }
  ].filter((p) => p.count > 0);

  dom.biasStats.innerHTML = pills.map((p) => {
    const active = state.bias === p.key ? ' is-active' : '';
    return `<button type="button" class="mi-stat-pill ${p.cls}${active}" data-bias-pill="${p.key}" title="Filter ${p.label}">${p.label} ${p.count}</button>`;
  }).join('');
}

function renderFeed() {
  if (!dom.feed) return;
  syncFilterControlsUI();
  renderOutcomeStats();
  renderBiasStats();

  if (!state.loaded && !state.loadError && isGlobalFirebaseConfigured()) {
    if (dom.countText) dom.countText.textContent = 'Memuat...';
    dom.feed.innerHTML = renderSkeletonCards(6);
    return;
  }

  const rows = getFilteredIdeas();
  const canEdit = isAdminAuthed();
  if (dom.countText) dom.countText.textContent = `${rows.length} Ide`;

  if (rows.length === 0) {
    const hasFilter = state.category !== 'All' || state.status !== 'All' || state.bias !== 'All' || state.search.trim() !== '';
    const emptyTitle = state.category === 'Saved'
      ? 'Belum ada ide tersimpan'
      : hasFilter
        ? 'Tidak ada ide yang cocok'
        : 'Belum ada Mapping Idea';
    const emptyMsg = state.category === 'Saved'
      ? 'Klik ikon bookmark pada kartu ide untuk menyimpannya di perangkat ini.'
      : hasFilter
        ? 'Coba ubah kata kunci pencarian, kategori, atau filter bias.'
        : isAdminMode
          ? 'Klik tombol + di header untuk mempublikasikan ide pertama Anda.'
          : 'Pantau kembali nanti untuk update analisa IDX, Crypto, Forex, dan Komoditas.';
    dom.feed.innerHTML = `
      <div class="mi-empty">
        <div class="mi-empty-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M3 3v18h18"></path>
            <path d="m19 9-5 5-4-4-3 3"></path>
          </svg>
        </div>
        <strong>${escapeHtml(emptyTitle)}</strong>
        <span>${escapeHtml(emptyMsg)}</span>
        ${hasFilter ? '<button type="button" class="mi-reset-btn" data-reset-filters>Reset Semua Filter</button>' : ''}
      </div>
    `;
    return;
  }

  dom.feed.innerHTML = rows.map((item) => {
    const bm = getBiasMeta(item.bias);
    const sm = getStatusMeta(item.status);
    const timeMeta = getEffectiveTimeMeta(item);
    const excerpt = toPlainExcerpt(item.description);
    const isBookmarked = state.bookmarks.has(item.id);
    const detailHref = `?idea=${encodeURIComponent(item.id)}`;
    const hlClass = state.highlightId === item.id ? ' is-highlighted' : '';
    const pendingAlert = isAdminAuthed() ? getPendingAlertForIdea(item.id) : null;
    const alertCls = pendingAlert ? ' is-alert-pending' : '';
    const hasLevels = Boolean(item.entry || item.tp || item.sl || (sm.key !== 'active' && item.outcomePrice));
    const { rr } = hasLevels ? computeLevelMetrics(item) : { rr: '' };
    const hitChipHtml = sm.key !== 'active' && item.outcomePrice
      ? `<span class="mi-tv-hit-chip is-${sm.key}">Kena ${escapeHtml(item.outcomePrice)}</span>`
      : '';

    const levelsHtml = hasLevels ? `
      <div class="mi-tv-levels">
        <div class="mi-tv-level-items">
          ${item.entry ? `<span class="mi-tv-lvl"><small>Entry</small>${escapeHtml(item.entry)}</span>` : ''}
          ${item.tp ? `<span class="mi-tv-lvl is-tp"><small>TP</small>${escapeHtml(item.tp)}</span>` : ''}
          ${item.sl ? `<span class="mi-tv-lvl is-sl"><small>SL</small>${escapeHtml(item.sl)}</span>` : ''}
        </div>
        <div class="mi-tv-levels-right">
          ${hitChipHtml}
          ${rr ? `<span class="mi-tv-rr">${escapeHtml(rr)}</span>` : ''}
        </div>
      </div>
    ` : '';

    const mediaInner = item.imageDataUrl
      ? `<img class="mi-tv-preview-img" src="${escapeHtml(item.imageDataUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" /><span class="mi-tv-preview-scrim" aria-hidden="true"></span>`
      : renderChartPlaceholderHtml(item);

    const zoomBtnHtml = item.imageDataUrl ? `
      <button type="button" class="mi-preview-zoom-btn" data-zoom-id="${escapeHtml(item.id)}" title="Perbesar chart" aria-label="Perbesar chart ${escapeHtml(item.title)}">
        <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="15 3 21 3 21 9"></polyline>
          <polyline points="9 21 3 21 3 15"></polyline>
          <line x1="21" y1="3" x2="14" y2="10"></line>
          <line x1="3" y1="21" x2="10" y2="14"></line>
        </svg>
      </button>
    ` : '';

    return `
      <article class="mi-tv-card${hlClass}${alertCls}" data-idea-id="${escapeHtml(item.id)}">
        <div class="mi-tv-text">
          <a href="${detailHref}" class="mi-tv-title-link" data-open-id="${escapeHtml(item.id)}">
            <h3 class="mi-tv-title">${escapeHtml(item.title)}</h3>
          </a>
          <a href="${detailHref}" class="mi-tv-excerpt-link" data-open-id="${escapeHtml(item.id)}" tabindex="-1">
            ${escapeHtml(excerpt)}
          </a>
        </div>

        <div class="mi-tv-media-group">
          <div class="mi-tv-preview">
            <a href="${detailHref}" class="mi-tv-preview-link" data-open-id="${escapeHtml(item.id)}" aria-label="Buka analisa ${escapeHtml(item.title)}">
              ${mediaInner}
            </a>
            <div class="mi-tv-corner-tl">
              ${renderStatusBadgeHtml(item.status, { compact: true, autoTrack: Boolean(item.autoTrack) })}
              ${pendingAlert ? `<span class="mi-card-alert-pill" title="Terindikasi hit TP/SL — perlu konfirmasi Admin">Cek Hit</span>` : ''}
            </div>
            <div class="mi-tv-corner-tr">
              ${zoomBtnHtml}
              <span class="mi-preview-cat-pill${item.category === 'IDX' ? ' is-idx' : ''}">${escapeHtml(item.category)}</span>
            </div>
            <div class="mi-tv-corner-bl">
              ${renderSymbolBadgeHtml(item)}
              <span class="mi-strategy-pill is-${bm.key}" title="${escapeHtml(bm.shortLabel)}" aria-label="${escapeHtml(bm.shortLabel)}">${bm.iconSvg}</span>
              ${item.ticker ? `<span class="mi-preview-ticker-pill">${escapeHtml(item.ticker)}</span>` : ''}
            </div>
          </div>

          ${levelsHtml}

          <div class="mi-tv-foot">
            <div class="mi-tv-author-wrap">
              <span class="mi-tv-author">oleh Folk Trader</span>
              <time class="mi-tv-time" datetime="${new Date(timeMeta.ts).toISOString()}" title="${escapeHtml(timeMeta.exactWib)}">${escapeHtml(timeMeta.relative)}</time>
            </div>
            <div class="mi-tv-card-btns">
              <button type="button" class="mi-icon-action${isBookmarked ? ' is-bookmarked' : ''}" data-bookmark-id="${escapeHtml(item.id)}" title="${isBookmarked ? 'Hapus dari Tersimpan' : 'Simpan ide'}" aria-label="${isBookmarked ? 'Hapus dari Tersimpan' : 'Simpan ide'}" aria-pressed="${isBookmarked ? 'true' : 'false'}">
                <svg class="mi-bm-hollow" viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
                </svg>
                <svg class="mi-bm-filled" viewBox="0 0 24 24" width="17" height="17" fill="currentColor" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
                </svg>
              </button>
              <button type="button" class="mi-icon-action" data-copy-id="${escapeHtml(item.id)}" title="Salin tautan ide" aria-label="Salin tautan ide">
                <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
                  <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
                </svg>
              </button>
              ${canEdit ? `
                <button type="button" class="mi-icon-action mi-icon-action--outcome" data-outcome-id="${escapeHtml(item.id)}" title="Update status TP/SL" aria-label="Update status ${escapeHtml(item.title)}">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M9 11l3 3L22 4"></path>
                    <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
                  </svg>
                </button>
                <button type="button" class="mi-icon-action" data-edit-id="${escapeHtml(item.id)}" title="Edit ide" aria-label="Edit ide ${escapeHtml(item.title)}">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="M12 20h9"></path>
                    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
                  </svg>
                </button>
                <button type="button" class="mi-icon-action mi-icon-action--danger" data-del-id="${escapeHtml(item.id)}" title="Hapus ide" aria-label="Hapus ide ${escapeHtml(item.title)}">
                  <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <polyline points="3 6 5 6 21 6"></polyline>
                    <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
                    <path d="M10 11v6M14 11v6"></path>
                    <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
                  </svg>
                </button>
              ` : ''}
            </div>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function renderDetailView() {
  if (!dom.detailContent) return;
  const item = state.ideas.find((x) => x.id === state.activeIdeaId);

  if (!state.loaded && !state.loadError && isGlobalFirebaseConfigured()) {
    dom.detailContent.innerHTML = `
      <div class="mi-skel mi-skel--title" style="max-width:60%;height:28px;"></div>
      <div class="mi-skel mi-skel--media" style="max-height:420px;"></div>
      <div class="mi-skel mi-skel--line"></div>
      <div class="mi-skel mi-skel--line short"></div>
    `;
    return;
  }

  if (!item) {
    dom.detailContent.innerHTML = `
      <div class="mi-detail-empty">
        <strong>Publikasi tidak ditemukan</strong>
        <span>Ide ini mungkin telah dihapus atau tautan tidak lagi valid.</span>
        <button type="button" class="mi-reset-btn" data-back-feed>Lihat Semua Mapping Idea</button>
      </div>
    `;
    if (dom.detailTopBookmarkBtn) dom.detailTopBookmarkBtn.hidden = true;
    if (dom.detailTopCopyBtn) dom.detailTopCopyBtn.hidden = true;
    return;
  }

  const isBookmarked = state.bookmarks.has(item.id);
  if (dom.detailTopBookmarkBtn) {
    dom.detailTopBookmarkBtn.hidden = false;
    dom.detailTopBookmarkBtn.classList.toggle('is-bookmarked', isBookmarked);
    dom.detailTopBookmarkBtn.setAttribute('aria-pressed', isBookmarked ? 'true' : 'false');
    dom.detailTopBookmarkBtn.title = isBookmarked ? 'Hapus dari Tersimpan' : 'Simpan ide';
  }
  if (dom.detailTopCopyBtn) dom.detailTopCopyBtn.hidden = false;

  const bm = getBiasMeta(item.bias);
  const sm = getStatusMeta(item.status);
  const timeMeta = getEffectiveTimeMeta(item);
  const updated = isIdeaUpdated(item);
  const hasLevels = Boolean(item.entry || item.tp || item.sl);
  const { tpPct, slPct, rr } = hasLevels ? computeLevelMetrics(item) : { tpPct: '', slPct: '', rr: '' };
  const related = getRelatedIdeas(item, 4);

  const planHtml = hasLevels ? `
    <div class="mi-plan-card" aria-label="Level Trading">
      ${item.entry ? `<div class="mi-plan-item is-entry"><span class="mi-plan-lbl">Entry</span><span class="mi-plan-val">${escapeHtml(item.entry)}</span><span class="mi-plan-sub">Area masuk</span></div>` : ''}
      ${item.tp ? `<div class="mi-plan-item is-tp"><span class="mi-plan-lbl">Take Profit</span><span class="mi-plan-val">${escapeHtml(item.tp)}</span>${tpPct ? `<span class="mi-plan-sub">${escapeHtml(tpPct)} dari Entry</span>` : ''}</div>` : ''}
      ${item.sl ? `<div class="mi-plan-item is-sl"><span class="mi-plan-lbl">Stop Loss</span><span class="mi-plan-val">${escapeHtml(item.sl)}</span>${slPct ? `<span class="mi-plan-sub">${escapeHtml(slPct)} dari Entry</span>` : ''}</div>` : ''}
      ${rr ? `<div class="mi-plan-item is-rr"><span class="mi-plan-lbl">Risk : Reward</span><span class="mi-plan-val">${escapeHtml(rr.replace(/^R:R\s*/i, ''))}</span><span class="mi-plan-sub">Rasio estimasi</span></div>` : ''}
    </div>
  ` : '';

  const mediaStageHtml = item.imageDataUrl
    ? `<div class="mi-detail-chart-stage" data-detail-zoom title="Klik untuk memperbesar chart">
         <img src="${escapeHtml(item.imageDataUrl)}" alt="${escapeHtml(item.title)}" />
       </div>`
    : `<div class="mi-detail-chart-stage mi-detail-noimg">
         ${renderChartPlaceholderHtml(item)}
       </div>`;

  const outcomeNodeHtml = sm.key !== 'active' ? `
    <div class="mi-tl-item">
      <div class="mi-tl-rail"><span class="mi-tl-dot is-${sm.key}" aria-hidden="true"></span></div>
      <div class="mi-tl-body">
        <div class="mi-tl-head">
          <span class="mi-tl-label is-${sm.key}">Hasil: ${escapeHtml(sm.shortLabel)}</span>
          <span class="mi-tl-source-pill">${item.outcomeSource === 'auto_confirmed' ? 'Auto • Dikonfirmasi' : 'Manual'}</span>
          ${item.closedAtMs ? `<time class="mi-tl-time" datetime="${new Date(Number(item.closedAtMs)).toISOString()}" title="${escapeHtml(formatWibDateTime(item.closedAtMs))}">${escapeHtml(formatWibDateTime(item.closedAtMs))}</time>` : ''}
        </div>
        <div class="mi-tl-outcome-card is-${sm.key}">
          ${item.outcomePrice ? `<div class="mi-tl-outcome-price">Harga kena: <strong>${escapeHtml(item.outcomePrice)}</strong></div>` : ''}
          ${item.outcomeNote ? `<div class="mi-tl-outcome-note">${escapeHtml(item.outcomeNote).replace(/\n/g, '<br />')}</div>` : (!item.outcomePrice ? `<div class="mi-tl-outcome-note">Status ditandai sebagai ${escapeHtml(sm.shortLabel)} oleh Folk Trader.</div>` : '')}
        </div>
      </div>
    </div>
  ` : '';

  const updateNodeHtml = updated ? `
    <div class="mi-tl-item">
      <div class="mi-tl-rail"><span class="mi-tl-dot is-update" aria-hidden="true"></span></div>
      <div class="mi-tl-body">
        <div class="mi-tl-head">
          <span class="mi-tl-label is-update">Diperbarui</span>
          <time class="mi-tl-time" datetime="${new Date(Number(item.updatedAtMs)).toISOString()}" title="${escapeHtml(formatWibDateTime(item.updatedAtMs))}">
            ${escapeHtml(formatRelativeTimeId(item.updatedAtMs))} · ${escapeHtml(formatWibDateTime(item.updatedAtMs))}
          </time>
        </div>
        <div class="mi-tl-update-note">Publikasi dan chart di atas terakhir diperbarui oleh Folk Trader pada ${escapeHtml(formatWibDateTime(item.updatedAtMs))}.</div>
      </div>
    </div>
  ` : '';

  const tags = [
    { label: item.category, filterType: 'cat', filterVal: item.category },
    { label: bm.label, filterType: 'bias', filterVal: item.bias },
    { label: sm.shortLabel, filterType: 'status', filterVal: sm.value }
  ];
  if (item.ticker) tags.push({ label: `$${item.ticker}`, filterType: 'search', filterVal: item.ticker });
  if (hasLevels) tags.push({ label: 'Rencana Entry / TP / SL', filterType: 'none', filterVal: '' });

  const relatedHtml = related.length > 0 ? `
    <section class="mi-side-card" aria-label="Publikasi terkait">
      <h2 class="mi-side-heading">Publikasi terkait</h2>
      <div class="mi-related-list">
        ${related.map((r) => {
          const rbm = getBiasMeta(r.bias);
          const rTime = getEffectiveTimeMeta(r);
          return `
            <button type="button" class="mi-related-item" data-open-related="${escapeHtml(r.id)}">
              <span class="mi-related-title">${escapeHtml(r.title)}</span>
              <span class="mi-related-meta">
                <span class="mi-related-bias-dot is-${rbm.key}" aria-hidden="true"></span>
                <span>${escapeHtml(r.ticker || r.category)}</span>
                ${normalizeIdeaStatus(r.status) !== 'Active' ? `<span>·</span><span class="mi-related-status is-${getStatusMeta(r.status).key}">${escapeHtml(getStatusMeta(r.status).badgeText)}</span>` : ''}
                <span>·</span>
                <span>${escapeHtml(rTime.shortRelative)}</span>
              </span>
            </button>
          `;
        }).join('')}
      </div>
    </section>
  ` : '';

  const canShare = typeof navigator.share === 'function';
  const canEdit = isAdminAuthed();

  dom.detailContent.innerHTML = `
    <header class="mi-detail-header">
      <div class="mi-detail-meta">
        <span class="mi-detail-instrument">
          ${renderSymbolBadgeHtml(item, 'mi-symbol-badge--md')}
          <span>${escapeHtml(item.ticker || item.category)}</span>
        </span>
        <span class="mi-detail-cat-label${item.category === 'IDX' ? ' is-idx' : ''}">${escapeHtml(item.category)}</span>
        <span class="mi-bias-badge is-${bm.key}">${bm.iconSvg}<span>${escapeHtml(bm.shortLabel)}</span></span>
        ${renderStatusBadgeHtml(item.status)}
        ${sm.key === 'active' && item.autoTrack ? `<span class="mi-auto-indicator" title="${escapeHtml(item.yahooSymbol ? `Auto-cek aktif (${item.yahooSymbol})` : 'Auto-cek harga aktif')}">Auto-cek aktif${item.yahooSymbol ? ` · ${escapeHtml(item.yahooSymbol)}` : ''}</span>` : ''}
        <time class="mi-detail-time" datetime="${new Date(timeMeta.ts).toISOString()}" title="${escapeHtml(timeMeta.exactWib)}">${escapeHtml(timeMeta.relative)}</time>
      </div>
      <h1 class="mi-detail-title">${escapeHtml(item.title)}</h1>
    </header>

    <div class="mi-detail-media">
      <div class="mi-detail-chart-bar">
        <div class="mi-detail-chart-legend">
          ${renderSymbolBadgeHtml(item, 'mi-symbol-badge--sm')}
          <span>${escapeHtml(item.ticker || item.category)}</span>
          <span class="muted">• ${escapeHtml(item.category)} • ${escapeHtml(bm.label)}</span>
        </div>
        ${item.imageDataUrl ? `
          <button type="button" class="mi-detail-chart-zoom-btn" data-detail-zoom>
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <polyline points="15 3 21 3 21 9"></polyline>
              <polyline points="9 21 3 21 3 15"></polyline>
              <line x1="21" y1="3" x2="14" y2="10"></line>
              <line x1="3" y1="21" x2="10" y2="14"></line>
            </svg>
            <span>Perbesar Chart</span>
          </button>
        ` : ''}
      </div>
      ${mediaStageHtml}
    </div>

    <div class="mi-detail-actions">
      <button type="button" class="mi-detail-action-btn${isBookmarked ? ' is-bookmarked' : ''}" data-detail-bookmark aria-pressed="${isBookmarked ? 'true' : 'false'}">
        <svg class="mi-bm-hollow" viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
        </svg>
        <svg class="mi-bm-filled" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path>
        </svg>
        <span>${isBookmarked ? 'Tersimpan' : 'Simpan'}</span>
      </button>
      <button type="button" class="mi-detail-action-btn" data-detail-copy-link>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path>
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path>
        </svg>
        <span>Salin Tautan</span>
      </button>
      <button type="button" class="mi-detail-action-btn" data-detail-copy-summary>
        <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <rect width="14" height="14" x="8" y="8" rx="2" ry="2"></rect>
          <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"></path>
        </svg>
        <span>Salin Ringkasan</span>
      </button>
      ${canShare ? `
        <button type="button" class="mi-detail-action-btn" data-detail-share>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <circle cx="18" cy="5" r="3"></circle>
            <circle cx="6" cy="12" r="3"></circle>
            <circle cx="18" cy="19" r="3"></circle>
            <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"></line>
            <line x1="15.41" y1="6.51" x2="8.59" y2="10.49"></line>
          </svg>
          <span>Bagikan</span>
        </button>
      ` : ''}
      ${canEdit ? `
        <button type="button" class="mi-detail-action-btn mi-detail-action-btn--outcome" data-detail-outcome>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M9 11l3 3L22 4"></path>
            <path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"></path>
          </svg>
          <span>Update Status</span>
        </button>
        <button type="button" class="mi-detail-action-btn" data-detail-edit>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 20h9"></path>
            <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4Z"></path>
          </svg>
          <span>Edit</span>
        </button>
        <button type="button" class="mi-detail-action-btn mi-detail-action-btn--danger" data-detail-delete>
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <polyline points="3 6 5 6 21 6"></polyline>
            <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"></path>
            <path d="M10 11v6M14 11v6"></path>
            <path d="M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"></path>
          </svg>
          <span>Hapus</span>
        </button>
      ` : ''}
    </div>

    ${(() => {
      const dAlert = canEdit ? getPendingAlertForIdea(item.id) : null;
      if (!dAlert) return '';
      const isAmbig = dAlert.kind === 'ambiguous';
      const isTp = dAlert.suggestedStatus === 'Target Hit';
      const heading = isAmbig
        ? 'TP & SL sama-sama tersentuh — silakan pilih manual'
        : isTp
          ? `Terindikasi Target Hit (TP ${escapeHtml(item.tp)})`
          : `Terindikasi Stoploss Hit (SL ${escapeHtml(item.sl)})`;
      return `
        <div class="mi-auto-alert-item mi-detail-auto-alert ${isAmbig ? 'is-ambig' : isTp ? 'is-tp' : 'is-sl'}">
          <div class="mi-auto-alert-info">
            <div class="mi-auto-alert-title"><span class="mi-auto-alert-tag">${heading}</span></div>
            <div class="mi-auto-alert-meta">${escapeHtml(dAlert.symbol)}${dAlert.livePrice ? ` · Live: ${escapeHtml(dAlert.livePrice)}` : ''}${dAlert.candleTsMs ? ` · ${escapeHtml(formatWibDateTime(dAlert.candleTsMs))}` : ''}</div>
          </div>
          <div class="mi-auto-alert-actions">
            ${!isAmbig ? `<button type="button" class="mi-auto-btn-confirm ${isTp ? 'is-tp' : 'is-sl'}" data-confirm-alert="${escapeHtml(item.id)}">Konfirmasi ${isTp ? 'Hit TP' : 'Hit SL'}</button>` : ''}
            <button type="button" class="mi-action-btn" data-manual-alert="${escapeHtml(item.id)}">Ubah Manual</button>
            <button type="button" class="mi-action-btn" data-dismiss-alert="${escapeHtml(item.id)}">Abaikan</button>
          </div>
        </div>
      `;
    })()}
    <div class="mi-detail-grid">
      <div class="mi-detail-main">
        ${planHtml}
        <div class="mi-timeline" aria-label="Riwayat analisa">
          <div class="mi-tl-item">
            <div class="mi-tl-rail"><span class="mi-tl-dot" aria-hidden="true"></span></div>
            <div class="mi-tl-body">
              <div class="mi-tl-head">
                <span class="mi-tl-label">Analisa Utama</span>
                <time class="mi-tl-time" datetime="${new Date(Number(item.createdAtMs)).toISOString()}" title="${escapeHtml(formatWibDateTime(item.createdAtMs))}">
                  ${escapeHtml(formatWibDateTime(item.createdAtMs))}
                </time>
              </div>
              <div class="mi-article-body">${renderRichMarkdown(item.description)}</div>
            </div>
          </div>
          ${outcomeNodeHtml}
          ${updateNodeHtml}
        </div>
      </div>

      <aside class="mi-detail-sidebar" aria-label="Informasi publikasi">
        <section class="mi-side-card">
          <div class="mi-author-row">
            <img src="./assets/logo.png" alt="Folk Trader" class="mi-author-avatar" width="40" height="40" />
            <div class="mi-author-info">
              <span class="mi-author-name">
                Folk Trader
                <svg class="mi-verified-icon" viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-label="Resmi">
                  <path d="M12 2l2.39 1.69 2.91-.3 1.04 2.74 2.66 1.24-.42 2.9 1.38 2.59-1.89 2.24-.22 2.92-2.85.69-1.69 2.39-2.91-.78-2.91.78-1.69-2.39-2.85-.69-.22-2.92-1.89-2.24 1.38-2.59-.42-2.9 2.66-1.24 1.04-2.74 2.91.3L12 2zm-1.15 13.78l5.55-5.56-1.41-1.41-4.14 4.14-2.12-2.12-1.41 1.41 3.53 3.54z"></path>
                </svg>
              </span>
              <span class="mi-author-role">Publikasi Mapping Idea Resmi</span>
            </div>
          </div>
          <hr class="mi-author-divider" />
          <p class="mi-author-bio">Pemetaan struktur harga, zona penting, dan skenario trading harian untuk IDX, Crypto, Forex, serta Komoditas.</p>
          <div class="mi-author-links">
            <a href="./" class="mi-author-cta">Sinyal Saham</a>
            <a href="./kalkulator" class="mi-author-cta">Kalkulator</a>
          </div>
        </section>

        <section class="mi-side-card" aria-label="Tag publikasi">
          <h2 class="mi-side-heading">Tag</h2>
          <div class="mi-tags-wrap">
            ${tags.map((t) => t.filterType === 'none'
              ? `<span class="mi-tag-btn" style="cursor:default;">${escapeHtml(t.label)}</span>`
              : `<button type="button" class="mi-tag-btn" data-tag-type="${t.filterType}" data-tag-val="${escapeHtml(t.filterVal)}">${escapeHtml(t.label)}</button>`
            ).join('')}
          </div>
        </section>

        ${relatedHtml}

        <div class="mi-disclaimer-card">
          <h3>Disclaimer</h3>
          <p>Informasi dan publikasi di halaman ini disusun untuk tujuan edukasi serta pemetaan teknikal, bukan saran atau rekomendasi investasi. Selalu sesuaikan risiko dan lakukan analisa mandiri sebelum mengambil keputusan transaksi.</p>
        </div>
      </aside>
    </div>
  `;
}

function renderView() {
  const isDetail = Boolean(state.activeIdeaId);
  if (dom.feedView) dom.feedView.hidden = isDetail;
  if (dom.detailView) dom.detailView.hidden = !isDetail;
  if (isDetail) {
    renderDetailView();
    const cur = state.ideas.find((x) => x.id === state.activeIdeaId);
    document.title = cur ? `${cur.title} — Mapping Idea Folk Trader` : 'Mapping Idea — Folk Trader';
  } else {
    document.title = 'Mapping Idea — Folk Trader';
    renderFeed();
  }
  syncStickyOffset();
}

// ========================================================
// Lightbox Interactive Zoom Viewer
// ========================================================
function setLightboxZoom(zoomed) {
  state.lightboxZoomed = Boolean(zoomed);
  dom.lightboxStage?.classList.toggle('is-zoomed', state.lightboxZoomed);
  if (dom.lightboxZoomBtn) {
    dom.lightboxZoomBtn.setAttribute('aria-pressed', state.lightboxZoomed ? 'true' : 'false');
  }
  if (dom.lightboxZoomLabel) {
    dom.lightboxZoomLabel.textContent = state.lightboxZoomed ? 'Perkecil' : 'Zoom 2×';
  }
}

function openLightbox(src, caption = '', triggerEl = null) {
  if (!dom.lightboxModal || !dom.lightboxImg) return;
  state.lastTriggerEl = triggerEl || document.activeElement;
  dom.lightboxImg.src = src;
  if (dom.lightboxCap) dom.lightboxCap.textContent = caption || 'Chart';
  setLightboxZoom(false);
  dom.lightboxModal.hidden = false;
  dom.lightboxModal.classList.add('open');
  syncModalOpenClass();
  dom.lightboxCloseBtn?.focus();
}

function closeLightbox() {
  if (!dom.lightboxModal) return;
  dom.lightboxModal.classList.remove('open');
  dom.lightboxModal.hidden = true;
  dom.lightboxImg?.removeAttribute('src');
  setLightboxZoom(false);
  syncModalOpenClass();
  if (state.lastTriggerEl && typeof state.lastTriggerEl.focus === 'function') {
    state.lastTriggerEl.focus();
  }
  state.lastTriggerEl = null;
}

// ========================================================
// Actions: Bookmark, Copy, Share
// ========================================================
function toggleBookmark(ideaId) {
  if (!ideaId) return;
  if (state.bookmarks.has(ideaId)) {
    state.bookmarks.delete(ideaId);
    showToast('Dihapus dari Tersimpan');
  } else {
    state.bookmarks.add(ideaId);
    showToast('Disimpan ke Tersimpan');
  }
  saveBookmarks();
  syncSavedCountBadge();
  renderView();
}

async function copyText(text, successMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(successMsg);
  } catch {
    showToast(text, 3400);
  }
}

async function shareIdea(item) {
  const url = buildIdeaShareUrl(item.id);
  if (typeof navigator.share === 'function') {
    try {
      await navigator.share({
        title: item.title,
        text: `${item.category}${item.ticker ? ` • ${item.ticker}` : ''} (${item.bias}) — ${item.title}`,
        url
      });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') return;
    }
  }
  await copyText(url, 'Tautan publikasi disalin!');
}

// ========================================================
// Event Bindings
// ========================================================
function bindEvents() {
  // Fallback logo emiten jika CDN Stockbit gagal dimuat (tanpa inline onerror)
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement)) return;
    const fallback = img.dataset.fallbackText;
    if (!fallback) return;
    const parent = img.parentElement;
    if (parent) {
      parent.textContent = fallback;
    }
  }, true);

  // Filter chips
  dom.chips.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.cat || 'All';
      syncUrl({ ideaId: '', category: state.category, replace: true });
      renderFeed();
    });
  });

  // Outcome summary pills (TP / SL / BE) di hero
  dom.outcomeStats?.addEventListener('click', (e) => {
    const pill = e.target.closest('button[data-status-pill]');
    if (!pill) return;
    const clicked = pill.dataset.statusPill || 'All';
    state.status = state.status === clicked ? 'All' : clicked;
    renderFeed();
  });

  // Bias summary pills di hero
  dom.biasStats?.addEventListener('click', (e) => {
    const pill = e.target.closest('button[data-bias-pill]');
    if (!pill) return;
    const clicked = pill.dataset.biasPill || 'All';
    state.bias = state.bias === clicked ? 'All' : clicked;
    renderFeed();
  });

  dom.statusSelect?.addEventListener('change', () => {
    state.status = VALID_STATUSES.has(dom.statusSelect.value) ? dom.statusSelect.value : 'All';
    renderFeed();
  });

  dom.biasSelect?.addEventListener('change', () => {
    state.bias = VALID_BIASES.has(dom.biasSelect.value) ? dom.biasSelect.value : 'All';
    renderFeed();
  });

  dom.sortSelect?.addEventListener('change', () => {
    state.sort = dom.sortSelect.value === 'updated' ? 'updated' : 'newest';
    renderFeed();
  });

  dom.searchInput?.addEventListener('input', () => {
    state.search = dom.searchInput.value;
    if (dom.searchClearBtn) dom.searchClearBtn.hidden = !state.search;
    renderFeed();
  });

  dom.searchClearBtn?.addEventListener('click', () => {
    state.search = '';
    if (dom.searchInput) {
      dom.searchInput.value = '';
      dom.searchInput.focus();
    }
    dom.searchClearBtn.hidden = true;
    renderFeed();
  });

  // Feed delegation
  dom.feed?.addEventListener('click', (e) => {
    const resetBtn = e.target.closest('[data-reset-filters]');
    if (resetBtn) {
      state.category = 'All';
      state.status = 'All';
      state.bias = 'All';
      state.search = '';
      state.sort = 'newest';
      syncUrl({ ideaId: '', category: 'All', replace: true });
      renderFeed();
      return;
    }

    const zoomBtn = e.target.closest('[data-zoom-id]');
    if (zoomBtn) {
      e.preventDefault();
      e.stopPropagation();
      const item = state.ideas.find((x) => x.id === zoomBtn.dataset.zoomId);
      if (item?.imageDataUrl) openLightbox(item.imageDataUrl, item.title, zoomBtn);
      return;
    }

    const bmBtn = e.target.closest('[data-bookmark-id]');
    if (bmBtn) {
      e.preventDefault();
      e.stopPropagation();
      toggleBookmark(bmBtn.dataset.bookmarkId);
      return;
    }

    const copyBtn = e.target.closest('[data-copy-id]');
    if (copyBtn) {
      e.preventDefault();
      e.stopPropagation();
      void copyText(buildIdeaShareUrl(copyBtn.dataset.copyId), 'Tautan ide disalin!');
      return;
    }

    const outcomeBtn = e.target.closest('[data-outcome-id]');
    if (outcomeBtn) {
      e.preventDefault();
      e.stopPropagation();
      const item = state.ideas.find((x) => x.id === outcomeBtn.dataset.outcomeId);
      if (item) openOutcomeModal(item);
      return;
    }

    const editBtn = e.target.closest('[data-edit-id]');
    if (editBtn) {
      e.preventDefault();
      e.stopPropagation();
      const item = state.ideas.find((x) => x.id === editBtn.dataset.editId);
      if (item) openComposer(item);
      return;
    }

    const delBtn = e.target.closest('[data-del-id]');
    if (delBtn) {
      e.preventDefault();
      e.stopPropagation();
      const item = state.ideas.find((x) => x.id === delBtn.dataset.delId);
      if (item) void handleDeleteIdea(item);
      return;
    }

    const openLink = e.target.closest('[data-open-id]');
    if (openLink) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
      e.preventDefault();
      openIdeaDetail(openLink.dataset.openId, { pushHistory: true });
    }
  });

  // Detail top bar
  dom.backToFeedBtn?.addEventListener('click', () => closeIdeaDetail({ pushHistory: true }));
  dom.detailTopBookmarkBtn?.addEventListener('click', () => {
    if (state.activeIdeaId) toggleBookmark(state.activeIdeaId);
  });
  dom.detailTopCopyBtn?.addEventListener('click', () => {
    if (state.activeIdeaId) void copyText(buildIdeaShareUrl(state.activeIdeaId), 'Tautan publikasi disalin!');
  });

  // Detail delegation
  dom.detailContent?.addEventListener('click', (e) => {
    const backBtn = e.target.closest('[data-back-feed]');
    if (backBtn) {
      closeIdeaDetail({ pushHistory: true });
      return;
    }

    const item = state.ideas.find((x) => x.id === state.activeIdeaId);
    if (!item) return;

    const zoomEl = e.target.closest('[data-detail-zoom]');
    if (zoomEl && item.imageDataUrl) {
      openLightbox(item.imageDataUrl, item.title, zoomEl);
      return;
    }

    if (e.target.closest('[data-detail-bookmark]')) {
      toggleBookmark(item.id);
      return;
    }
    if (e.target.closest('[data-detail-copy-link]')) {
      void copyText(buildIdeaShareUrl(item.id), 'Tautan publikasi disalin!');
      return;
    }
    if (e.target.closest('[data-detail-copy-summary]')) {
      void copyText(buildIdeaSummaryText(item), 'Ringkasan analisa disalin!');
      return;
    }
    if (e.target.closest('[data-detail-share]')) {
      void shareIdea(item);
      return;
    }
    const confirmBtn = e.target.closest('[data-confirm-alert]');
    if (confirmBtn) {
      void confirmAutoAlert(confirmBtn.dataset.confirmAlert);
      return;
    }
    const manualBtn = e.target.closest('[data-manual-alert]');
    if (manualBtn) {
      const target = state.ideas.find((x) => x.id === manualBtn.dataset.manualAlert);
      const alert = getPendingAlertForIdea(manualBtn.dataset.manualAlert);
      if (target) {
        openOutcomeModal(target, {
          prefillStatus: alert?.kind === 'hit' ? alert.suggestedStatus : 'Target Hit',
          prefillPrice: alert?.detectedPrice || '',
          prefillNote: '',
          source: alert?.kind === 'hit' ? 'auto_confirmed' : 'manual'
        });
      }
      return;
    }
    const dismissBtn = e.target.closest('[data-dismiss-alert]');
    if (dismissBtn) {
      dismissAutoAlert(dismissBtn.dataset.dismissAlert);
      return;
    }
    if (e.target.closest('[data-detail-outcome]')) {
      openOutcomeModal(item);
      return;
    }
    if (e.target.closest('[data-detail-edit]')) {
      openComposer(item);
      return;
    }
    if (e.target.closest('[data-detail-delete]')) {
      void handleDeleteIdea(item, { closeDetail: true });
      return;
    }

    const relBtn = e.target.closest('[data-open-related]');
    if (relBtn) {
      openIdeaDetail(relBtn.dataset.openRelated, { pushHistory: true });
      return;
    }

    const tagBtn = e.target.closest('button[data-tag-type]');
    if (tagBtn) {
      const tType = tagBtn.dataset.tagType;
      const tVal = tagBtn.dataset.tagVal || '';
      if (tType === 'cat' && VALID_CATEGORIES.has(tVal)) {
        state.category = tVal;
        state.status = 'All';
        state.bias = 'All';
        state.search = '';
      } else if (tType === 'status' && VALID_STATUSES.has(tVal)) {
        state.category = 'All';
        state.status = tVal;
        state.bias = 'All';
        state.search = '';
      } else if (tType === 'bias' && VALID_BIASES.has(tVal)) {
        state.category = 'All';
        state.status = 'All';
        state.bias = tVal;
        state.search = '';
      } else if (tType === 'search') {
        state.category = 'All';
        state.status = 'All';
        state.bias = 'All';
        state.search = tVal;
      }
      state.savedScrollY = 0;
      closeIdeaDetail({ pushHistory: true });
    }
  });

  // Lightbox controls
  dom.lightboxCloseBtn?.addEventListener('click', closeLightbox);
  dom.lightboxZoomBtn?.addEventListener('click', () => setLightboxZoom(!state.lightboxZoomed));
  dom.lightboxStage?.addEventListener('click', (e) => {
    if (e.target === dom.lightboxImg) {
      setLightboxZoom(!state.lightboxZoomed);
    }
  });
  dom.lightboxModal?.addEventListener('click', (e) => {
    if (e.target === dom.lightboxModal) closeLightbox();
  });

  // Admin Composer & Auth modal controls
  dom.openComposerBtn?.addEventListener('click', () => openComposer(null));
  dom.closeComposerBtn?.addEventListener('click', closeComposer);
  dom.cancelComposerBtn?.addEventListener('click', closeComposer);
  dom.composerModal?.addEventListener('click', (e) => {
    if (e.target === dom.composerModal) closeComposer();
  });

  dom.toolbar?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-fmt]');
    if (!btn) return;
    insertToolbarSyntax(btn.dataset.fmt);
  });

  // Upload foto: click, drag & drop, paste
  dom.dropzone?.addEventListener('click', () => dom.fileInput?.click());
  dom.dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      dom.fileInput?.click();
    }
  });
  dom.fileInput?.addEventListener('change', () => {
    const file = dom.fileInput.files?.[0];
    if (file) void handleImageFile(file);
    dom.fileInput.value = '';
  });
  dom.removeImgBtn?.addEventListener('click', () => setComposerImage('', null));

  // Status & Auto-Cek controls di Composer
  dom.statusInput?.addEventListener('change', syncComposerStatusUI);
  dom.biasInput?.addEventListener('change', () => syncComposerAutoTrackUI({ refreshHint: true }));
  dom.categoryInput?.addEventListener('change', () => syncComposerAutoTrackUI({ refreshHint: true }));
  dom.tickerInput?.addEventListener('input', () => syncComposerAutoTrackUI({ refreshHint: true }));
  dom.autoTrackInput?.addEventListener('change', () => {
    if (dom.autoTrackInput.checked && dom.yahooSymbolInput && !dom.yahooSymbolInput.value.trim()) {
      const s = suggestYahooSymbol(dom.categoryInput?.value || 'Crypto', dom.tickerInput?.value || '');
      if (s.symbol) dom.yahooSymbolInput.value = s.symbol;
    }
    syncComposerAutoTrackUI({ refreshHint: true });
  });
  dom.suggestYahooBtn?.addEventListener('click', () => {
    const s = suggestYahooSymbol(dom.categoryInput?.value || 'Crypto', dom.tickerInput?.value || '');
    if (s.symbol && dom.yahooSymbolInput) {
      dom.yahooSymbolInput.value = s.symbol;
      showToast(`Saran simbol diisi: ${s.symbol}`);
    } else {
      showToast(s.hint || 'Tidak ada saran otomatis untuk ticker ini.', 3400);
    }
    syncComposerAutoTrackUI({ refreshHint: true });
  });

  // Panel Auto-Cek global & banner alert list
  dom.globalAutoToggle?.addEventListener('change', () => {
    state.globalAutoEnabled = Boolean(dom.globalAutoToggle.checked);
    saveGlobalAutoCheckEnabled(state.globalAutoEnabled);
    renderAutoPanel();
    if (state.globalAutoEnabled) {
      void runAutoChecks({ force: true });
    } else {
      showToast('Auto-Cek TP/SL dijeda sementara.');
    }
  });
  dom.autoCheckNowBtn?.addEventListener('click', () => void runAutoChecks({ force: true }));
  dom.autoAlertList?.addEventListener('click', (e) => {
    const openBtn = e.target.closest('[data-open-alert-idea]');
    if (openBtn) {
      openIdeaDetail(openBtn.dataset.openAlertIdea, { pushHistory: true });
      return;
    }
    const confirmBtn = e.target.closest('[data-confirm-alert]');
    if (confirmBtn) {
      void confirmAutoAlert(confirmBtn.dataset.confirmAlert);
      return;
    }
    const manualBtn = e.target.closest('[data-manual-alert]');
    if (manualBtn) {
      const target = state.ideas.find((x) => x.id === manualBtn.dataset.manualAlert);
      const alert = getPendingAlertForIdea(manualBtn.dataset.manualAlert);
      if (target) {
        openOutcomeModal(target, {
          prefillStatus: alert?.kind === 'hit' ? alert.suggestedStatus : 'Target Hit',
          prefillPrice: alert?.detectedPrice || '',
          prefillNote: '',
          source: alert?.kind === 'hit' ? 'auto_confirmed' : 'manual'
        });
      }
      return;
    }
    const dismissBtn = e.target.closest('[data-dismiss-alert]');
    if (dismissBtn) {
      dismissAutoAlert(dismissBtn.dataset.dismissAlert);
    }
  });

  // Quick Outcome Modal controls
  dom.closeOutcomeBtn?.addEventListener('click', closeOutcomeModal);
  dom.cancelOutcomeBtn?.addEventListener('click', closeOutcomeModal);
  dom.outcomeModal?.addEventListener('click', (e) => {
    if (e.target === dom.outcomeModal) closeOutcomeModal();
  });
  dom.outcomeStatusBtns?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-om-status]');
    if (!btn) return;
    setOutcomeModalStatus(btn.dataset.omStatus);
  });
  dom.outcomeForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isAdminAuthed() || !state.omIdeaId) return;
    const item = state.ideas.find((x) => x.id === state.omIdeaId);
    if (!item) {
      closeOutcomeModal();
      return;
    }
    if (dom.saveOutcomeBtn) dom.saveOutcomeBtn.disabled = true;
    try {
      const st = normalizeIdeaStatus(state.omStatus);
      await updateGlobalIdeaOutcome(item.id, {
        status: st,
        outcomePrice: st !== 'Active' ? (dom.omPriceInput?.value.trim() || '') : '',
        outcomeNote: st !== 'Active' ? (dom.omNoteInput?.value.trim() || '') : '',
        outcomeSource: st !== 'Active' ? state.omSource : '',
        closedAtMs: st !== 'Active'
          ? (normalizeIdeaStatus(item.status) === st && item.closedAtMs ? item.closedAtMs : Date.now())
          : null
      });
      if (st !== 'Active') {
        delete state.autoAlerts[item.id];
      }
      renderAutoPanel();
      closeOutcomeModal();
      showToast(`Status diperbarui ke ${st}.`);
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Gagal menyimpan status ke Firestore.', 3600);
    } finally {
      if (dom.saveOutcomeBtn) dom.saveOutcomeBtn.disabled = false;
    }
  });

  ['dragenter', 'dragover'].forEach((evt) => {
    dom.dropzone?.addEventListener(evt, (e) => {
      e.preventDefault();
      dom.dropzone.classList.add('is-dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dom.dropzone?.addEventListener(evt, (e) => {
      e.preventDefault();
      dom.dropzone.classList.remove('is-dragover');
    });
  });
  dom.dropzone?.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleImageFile(file);
  });

  document.addEventListener('paste', (e) => {
    if (!dom.composerModal?.classList.contains('open')) return;
    const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'));
    if (item) {
      const file = item.getAsFile();
      if (file) void handleImageFile(file);
    }
  });

  // Submit composer
  dom.composerForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    if (!isAdminAuthed()) {
      openAuthModal();
      showToast('Silakan login Admin terlebih dahulu.');
      return;
    }
    const title = dom.titleInput?.value.trim() || '';
    const description = dom.descInput?.value.trim() || '';
    if (!title || !description) {
      showToast('Judul dan deskripsi wajib diisi.');
      return;
    }
    const category = dom.categoryInput?.value || 'Crypto';
    const ticker = dom.tickerInput?.value.trim().toUpperCase() || '';
    const bias = dom.biasInput?.value || 'Bullish';
    const entry = dom.entryInput?.value.trim() || '';
    const tp = dom.tpInput?.value.trim() || '';
    const sl = dom.slInput?.value.trim() || '';
    const status = normalizeIdeaStatus(dom.statusInput?.value);
    const autoTrackReq = Boolean(dom.autoTrackInput?.checked);
    const yahooSymbol = dom.yahooSymbolInput?.value.trim().toUpperCase() || '';

    if (autoTrackReq) {
      if (bias === 'Neutral') {
        showToast('Auto-Cek tidak bisa diaktifkan untuk bias Neutral.', 3400);
        return;
      }
      if (!YAHOO_SYMBOL_REGEX.test(yahooSymbol)) {
        showToast('Simbol Yahoo tidak valid (tanpa garis miring /, contoh: BBCA.JK atau BTC-USD).', 3800);
        dom.yahooSymbolInput?.focus();
        return;
      }
      const tpNum = parsePrice(tp);
      const slNum = parsePrice(sl);
      if (!(Number.isFinite(tpNum) && tpNum > 0) && !(Number.isFinite(slNum) && slNum > 0)) {
        showToast('Isi minimal salah satu harga Take Profit atau Stop Loss untuk Auto-Cek.', 3800);
        dom.tpInput?.focus();
        return;
      }
    }

    const existing = state.editingId ? state.ideas.find((x) => x.id === state.editingId) : null;
    const isClosed = status !== 'Active';
    const closedAtMs = isClosed
      ? (existing && normalizeIdeaStatus(existing.status) === status && existing.closedAtMs
        ? existing.closedAtMs
        : Date.now())
      : null;

    const resetAutoFrom = Boolean(dom.resetAutoFromInput?.checked);
    const levelOrSymChanged = existing
      ? (existing.yahooSymbol !== yahooSymbol || existing.tp !== tp || existing.sl !== sl || existing.bias !== bias || !existing.autoTrack)
      : true;
    const autoCheckFromMs = autoTrackReq
      ? (existing && !resetAutoFrom && !levelOrSymChanged && existing.autoCheckFromMs
        ? existing.autoCheckFromMs
        : Date.now())
      : null;

    const payload = {
      title,
      description,
      category,
      ticker,
      bias,
      entry,
      tp,
      sl,
      status,
      outcomePrice: isClosed ? (dom.outcomePriceInput?.value.trim() || '') : '',
      outcomeNote: isClosed ? (dom.outcomeNoteInput?.value.trim() || '') : '',
      outcomeSource: isClosed ? (existing?.outcomeSource && normalizeIdeaStatus(existing.status) === status ? existing.outcomeSource : 'manual') : '',
      closedAtMs,
      autoTrack: autoTrackReq,
      yahooSymbol: autoTrackReq ? yahooSymbol : yahooSymbol,
      autoCheckFromMs,
      imageDataUrl: state.imageDataUrl,
      imageMeta: state.imageMeta
    };
    if (dom.publishBtn) dom.publishBtn.disabled = true;
    try {
      if (state.editingId) {
        await updateGlobalIdea(state.editingId, payload, {
          imageChanged: Boolean(state.imageDirty && state.imageDataUrl),
          removeImage: Boolean(state.imageRemoved)
        });
        showToast('Ide berhasil diperbarui.');
      } else {
        await createGlobalIdea(payload);
        showToast('Ide berhasil dipublikasikan.');
      }
      closeComposer();
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Gagal menyimpan ke Firestore. Pastikan Rules global_ideas sudah di-publish.', 4200);
    } finally {
      if (dom.publishBtn) dom.publishBtn.disabled = false;
    }
  });

  // Auth modal
  dom.adminAuthBtn?.addEventListener('click', () => openAuthModal());
  dom.closeAuthBtn?.addEventListener('click', closeAuthModal);
  dom.authBackBtn?.addEventListener('click', () => setAuthSubview('login'));
  dom.authForgotBtn?.addEventListener('click', () => setAuthSubview('reset'));
  dom.authTogglePwdBtn?.addEventListener('click', () => {
    const isText = dom.authPassword?.type === 'text';
    setAuthPasswordVisible(!isText);
    dom.authPassword?.focus();
  });
  dom.authModal?.addEventListener('click', (e) => {
    if (e.target === dom.authModal && !isAdminGateLocked()) closeAuthModal();
  });
  dom.authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = dom.authEmail?.value.trim() || '';
    const password = dom.authPassword?.value || '';
    if (!email || !password) {
      setAuthAlert(dom.authAlert, 'Email/username dan password wajib diisi.', 'error');
      return;
    }
    miLastGateNotice = '';
    setAuthAlert(dom.authAlert, '');
    setAuthSubmitLoading(dom.authSubmitBtn, true, 'Masuk', 'Memproses...');
    try {
      const user = await signInGlobalIdeasAdmin(email, password, {
        remember: Boolean(dom.authRemember?.checked)
      });
      state.user = user;
      if (dom.authPassword) dom.authPassword.value = '';
      setAuthPasswordVisible(false);
      unlockAdminGateAndStart();
      renderAutoPanel();
      renderView();
      closeAuthModal();
      showToast('Login Admin berhasil.');
      if (state.loaded) void runAutoChecks({ force: false });
    } catch (err) {
      const msg = formatGlobalAuthError(err, 'Gagal login Admin.');
      if (err?.code === ADMIN_UNAUTHORIZED_CODE) miLastGateNotice = msg;
      setAuthAlert(dom.authAlert, msg, 'error');
    } finally {
      setAuthSubmitLoading(dom.authSubmitBtn, false, 'Masuk', 'Memproses...');
    }
  });
  dom.authResetForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = dom.authResetEmail?.value.trim() || '';
    if (!email) {
      setAuthAlert(dom.authResetAlert, 'Masukkan email atau username Admin terlebih dahulu.', 'error');
      return;
    }
    setAuthAlert(dom.authResetAlert, '');
    setAuthSubmitLoading(dom.authResetSubmitBtn, true, 'Kirim Tautan Reset', 'Mengirim...');
    try {
      await sendGlobalIdeasPasswordReset(email);
      setAuthAlert(
        dom.authResetAlert,
        'Tautan reset password telah dikirim jika email terdaftar di Firebase Auth. Silakan cek inbox atau folder spam.',
        'success'
      );
    } catch (err) {
      setAuthAlert(dom.authResetAlert, formatGlobalAuthError(err, 'Gagal mengirim tautan reset password.'), 'error');
    } finally {
      setAuthSubmitLoading(dom.authResetSubmitBtn, false, 'Kirim Tautan Reset', 'Mengirim...');
    }
  });
  dom.authCopyUidBtn?.addEventListener('click', () => {
    const uid = (state.user || getGlobalIdeasUser())?.uid || '';
    if (!uid) return;
    void copyText(uid, 'User UID disalin!');
  });
  dom.authLogoutBtn?.addEventListener('click', async () => {
    miLastGateNotice = '';
    await signOutGlobalIdeasAdmin();
    if (dom.authResetView) dom.authResetView.hidden = true;
    if (isAdminGateEnforced()) {
      lockAdminGate('', 'info');
    } else {
      state.user = null;
      state.autoAlerts = {};
      syncAdminUI();
      renderAutoPanel();
      renderView();
    }
    showToast('Logout Admin berhasil.');
  });

  // Keyboard shortcuts
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isAdminGateLocked()) return;
      if (isDisclaimerOpen()) {
        closeDisclaimerModal({ persistChoice: false, acknowledgeSession: true });
      } else if (isTourOpen()) {
        closeTour({ markDone: false });
      } else if (dom.lightboxModal?.classList.contains('open')) {
        closeLightbox();
      } else if (dom.outcomeModal?.classList.contains('open')) {
        closeOutcomeModal();
      } else if (dom.composerModal?.classList.contains('open')) {
        closeComposer();
      } else if (dom.authModal?.classList.contains('open')) {
        closeAuthModal();
      } else if (state.activeIdeaId) {
        closeIdeaDetail({ pushHistory: true });
      }
    }
  });

  // Browser back/forward navigation
  window.addEventListener('popstate', () => {
    const params = new URLSearchParams(window.location.search);
    const ideaParam = params.get('idea') || '';
    const catParam = params.get('cat') || 'All';
    state.activeIdeaId = ideaParam;
    if (!ideaParam && VALID_CATEGORIES.has(catParam)) {
      state.category = catParam;
    }
    renderView();
  });

  window.addEventListener('resize', syncStickyOffset, { passive: true });
  if (typeof ResizeObserver === 'function' && dom.widgetTop) {
    const ro = new ResizeObserver(syncStickyOffset);
    ro.observe(dom.widgetTop);
  }
}

// ========================================================
// Bootstrap
// ========================================================
function applyAppVersion() {
  const label = `v${String(CONFIG.APP_VERSION || '1.0.0').replace(/^v/i, '')}`;
  document.querySelectorAll('[data-app-version]').forEach((el) => {
    el.textContent = label;
  });
}

async function init() {
  initTheme();
  applyAppVersion();
  applyAdminMode();
  bindEvents();
  initPWA({
    showToast,
    onModalChange: syncModalOpenClass,
    onBannerChange: syncStickyOffset
  });
  syncAdminUI();
  syncStickyOffset();

  if (!isGlobalFirebaseConfigured()) {
    document.documentElement.classList.remove('admin-gate-checking', 'admin-gate-locked');
    document.querySelector('main.widget')?.removeAttribute('inert');
    if (!miDisclaimerStarted) {
      miDisclaimerStarted = true;
      initDisclaimer({ onModalChange: syncModalOpenClass, bindEscape: false });
    }
    if (!miTourStarted) {
      miTourStarted = true;
      initTour({ mode: 'admin', page: 'mappingidea', auto: false, onModalChange: syncModalOpenClass });
    }
    state.loadError = true;
    dom.statusStrip?.classList.add('demo');
    if (dom.statusText) dom.statusText.textContent = 'Firebase belum dikonfigurasi di js/config.js';
    renderView();
    return;
  }

  if (isAdminGateEnforced()) {
    setAdminGateChecking(true);
    try {
      await initGlobalIdeasAuth((user, meta = {}) => {
        if (user && isAuthorizedAdminUser(user)) {
          state.user = user;
          unlockAdminGateAndStart();
          renderAutoPanel();
          renderView();
          if (state.loaded) void runAutoChecks({ force: false });
        } else {
          state.user = null;
          if (meta?.unauthorized) {
            miLastGateNotice = meta.message || getAdminUnauthorizedMessage();
            lockAdminGate(miLastGateNotice, 'error');
          } else {
            lockAdminGate(miLastGateNotice, miLastGateNotice ? 'error' : 'info');
          }
        }
      });
    } catch (err) {
      console.warn('Auth init gagal:', err);
      miLastGateNotice = 'Gagal memverifikasi sesi Admin Firebase. Periksa koneksi internet lalu muat ulang atau masuk kembali.';
      lockAdminGate(miLastGateNotice, 'error');
    }
    return;
  }

  document.documentElement.classList.remove('admin-gate-checking', 'admin-gate-locked');
  document.querySelector('main.widget')?.removeAttribute('inert');
  unlockAdminGateAndStart();
}

init();
