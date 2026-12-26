import {
  CONFIG,
  DEFAULT_SIGNALS,
  DEMO_QUOTES,
  STORAGE_KEYS,
  ADMIN_UNAUTHORIZED_CODE,
  isAuthorizedAdminUser,
  getAdminUnauthorizedMessage
} from './config.js';
import {
  escapeHtml,
  safeUrl,
  parsePrice,
  formatPrice,
  formatVolume,
  formatSignedPct,
  calcPct,
  calcRR,
  resolveYahooSymbol,
  buildYahooFinanceUrl,
  buildStockbitLogoUrl,
  resolveStockbitLogoCode,
  resolveTickerLogo,
  normalizeSignalStatus,
  getStatusBadgeClass,
  getSignalTargets,
  getHighestTarget,
  getSignalBuys,
  calcAveragePrice,
  getSignalKey,
  getWibDateYmd,
  parseStartTimestampSec,
  getSignalEvalStartInfo,
  isBuyHitAtValidForStart,
  normalizeStartDateKey,
  isArchivedRecordCompatible,
  isBuyHitsRecordCompatible,
  isIntradayInterval,
  evaluateTargetStatus,
  ACTIVE_SORT_MODES,
  sortActiveSignalEntries,
  getSignalMonthKeyWIB,
  formatMonthKeyLabel,
  formatMonthKeyShortLabel,
  DEFAULT_STALE_SIGNAL_DAYS,
  getIdxMarketStatus,
  getIdxSessionScheduleInfo,
  getSignalWaitingDaysInfo,
  collectUniqueMonthKeys,
  calculateWinrateStats,
  buildDemoChartData
} from './utils.js';
import { renderCumulativePerfChart, invalidateIhsgCache, getPerfCalcMode } from './perf-chart.js';
import {
  isYahooProxyConfigured,
  buildStockbitLogoProxyUrl,
  isSheetConfigured,
  isSheetWebAppConfigured,
  getLastSheetMeta,
  postSheetAction,
  fetchYahooChart,
  fetchYahooQuote,
  fetchSheetSignals,
  ensureLightweightCharts
} from './api.js';
import { initPWA } from './pwa.js';
import { initDisclaimer, isDisclaimerOpen, closeDisclaimerModal } from './disclaimer.js';
import { initTour, isTourOpen, closeTour } from './tour.js';
import {
  isFirebaseBackendActive,
  getSignalsCollectionName,
  getRecapCollectionName,
  fetchFirestoreSignals,
  subscribeFirestoreSignals,
  unsubscribeFirestoreSignals,
  initFirebaseAuthListener,
  getCurrentFirebaseUser,
  signInFirebaseAdmin,
  sendFirebaseAdminPasswordReset,
  signOutFirebaseAdmin,
  postFirestoreAction,
  migrateRowsToFirestore,
  fetchRecapDocsFromFirestore,
  downloadRowsAsCsv,
  downloadJsonBackup,
  parseSignalsCsvForImport,
  validateJsonBackupForImport,
  previewRestorePayload,
  commitRestoreBatch,
  SIGNAL_CSV_COLUMNS,
  RECAP_CSV_COLUMNS
} from './firebase-client.js';

// ========================================================
// Safe LocalStorage Helpers
// ========================================================
function readJSON(key, fallback) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : fallback;
  } catch {
    return fallback;
  }
}

function writeJSON(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Abaikan jika storage diblokir
  }
}

function loadWatchlist() {
  const arr = readJSON(STORAGE_KEYS.watchlist, []);
  return new Set(Array.isArray(arr) ? arr : []);
}

function loadCustomSignals() {
  const arr = readJSON(STORAGE_KEYS.customSignals, []);
  return Array.isArray(arr) ? arr : [];
}

function loadSignalOverrides() {
  const obj = readJSON(STORAGE_KEYS.signalOverrides, {});
  return obj && typeof obj === 'object' ? obj : {};
}

function loadArchivedMap() {
  const obj = readJSON(STORAGE_KEYS.archivedState, {});
  return obj && typeof obj === 'object' ? obj : {};
}

function loadBuyHitsMap() {
  const key = STORAGE_KEYS.buyHitsState || 'dti_buy_hits_yf';
  const obj = readJSON(key, {});
  return obj && typeof obj === 'object' ? obj : {};
}

function persistBuyHitsMap() {
  const key = STORAGE_KEYS.buyHitsState || 'dti_buy_hits_yf';
  writeJSON(key, state.buyHitsMap);
}

function loadRecapSyncMap() {
  const key = STORAGE_KEYS.recapSyncState || 'dti_recap_sync_state_yf';
  const obj = readJSON(key, {});
  return obj && typeof obj === 'object' ? obj : {};
}

function persistRecapSyncMap() {
  const key = STORAGE_KEYS.recapSyncState || 'dti_recap_sync_state_yf';
  writeJSON(key, state.recapSyncMap);
}

function loadActiveSort() {
  const key = STORAGE_KEYS.activeSort || 'dti_active_sort_yf';
  try {
    const saved = localStorage.getItem(key);
    return ACTIVE_SORT_MODES.includes(saved) ? saved : 'newest';
  } catch {
    return 'newest';
  }
}

function persistActiveSort(mode) {
  const key = STORAGE_KEYS.activeSort || 'dti_active_sort_yf';
  try {
    localStorage.setItem(key, mode);
  } catch {
    // Abaikan jika storage diblokir
  }
}

function loadShareChartIndicators() {
  const key = STORAGE_KEYS.shareChartIndicators || 'dti_share_chart_indicators';
  try {
    const saved = localStorage.getItem(key);
    return saved === null ? true : saved === '1';
  } catch {
    return true;
  }
}

function persistShareChartIndicators(enabled) {
  const key = STORAGE_KEYS.shareChartIndicators || 'dti_share_chart_indicators';
  try {
    localStorage.setItem(key, enabled ? '1' : '0');
  } catch {
    // Abaikan jika storage diblokir
  }
}

let recapSyncInFlight = false;
const pendingRecapQueue = new Map();
let recapBootstrapInFlight = false;
let recapBootstrapDone = false;
let lastCardsMarkup = '';

function loadQuotesCache() {
  const obj = readJSON(STORAGE_KEYS.quotesCache, {});
  return obj && typeof obj === 'object' ? obj : {};
}

function persistQuotesCache() {
  const slimCache = {};
  for (const [sym, q] of Object.entries(state.quotes)) {
    if (q && !q.isDemo) {
      const { rawCandles, ...rest } = q;
      slimCache[sym] = rest;
    }
  }
  writeJSON(STORAGE_KEYS.quotesCache, slimCache);
}

function formatSavedTime(timestamp) {
  if (!Number.isFinite(timestamp)) return '-';
  return new Date(timestamp).toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit'
  });
}

function formatShortSignedPct(val) {
  if (!Number.isFinite(val)) return '-';
  return `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
}

// ========================================================
// App State & DOM References
// ========================================================
const state = {
  signals: [],            // Gabungan DEFAULT_SIGNALS / Google Sheet + customSignals
  quotes: loadQuotesCache(),
  archivedMap: loadArchivedMap(),
  buyHitsMap: loadBuyHitsMap(),
  recapSyncMap: loadRecapSyncMap(),
  watchlist: loadWatchlist(),
  currentTab: 'Active',
  activeSubFilter: 'all',
  activeSort: loadActiveSort(),
  searchQuery: '',
  monthFilter: 'all',
  shareChartIndicators: loadShareChartIndicators(),
  editingSignalId: null,
  clonedFromId: null,
  pendingImport: null,
  onlyWatchlist: false,
  demoMode: !isYahooProxyConfigured(),
  loading: false,
  lastRefreshAt: 0,
  sheetStatus: {
    configured: isFirebaseBackendActive() || isSheetConfigured(),
    ok: true,
    source: 'default',
    count: 0,
    error: '',
    recapMeta: null
  },
  firebaseUser: null,
  firestoreSnapshotRows: null,
  firestoreLiveConnected: false,
  firestoreSubStarting: null,
  activeChartSignal: null,
  activeRange: '1mo',
  activeInterval: '1d',
  chartInstance: null,
  chartRequestId: 0,
  activeChartSnapshot: null
};

const dom = {
  themeColorMeta: document.getElementById('themeColorMeta'),
  winratePanel: document.getElementById('winratePanel'),
  perfChartPanel: document.getElementById('perfChartPanel'),
  cardsContainer: document.getElementById('cardsContainer'),
  firebaseAdminBtn: document.getElementById('firebaseAdminBtn'),
  firebaseAdminModal: document.getElementById('firebaseAdminModal'),
  closeFirebaseAdminBtn: document.getElementById('closeFirebaseAdminBtn'),
  fbProjectIdText: document.getElementById('fbProjectIdText'),
  fbBackendModeText: document.getElementById('fbBackendModeText'),
  fbAuthStateBadge: document.getElementById('fbAuthStateBadge'),
  fbAuthedUserRow: document.getElementById('fbAuthedUserRow'),
  fbUserEmailText: document.getElementById('fbUserEmailText'),
  fbUserUidText: document.getElementById('fbUserUidText'),
  fbCopyUidBtn: document.getElementById('fbCopyUidBtn'),
  fbModalDialog: document.querySelector('#firebaseAdminModal .fb-modal'),
  fbAuthShell: document.getElementById('fbAuthShell'),
  fbAuthBackBtn: document.getElementById('fbAuthBackBtn'),
  fbAuthCloseBtn: document.getElementById('fbAuthCloseBtn'),
  fbAuthLoginView: document.getElementById('fbAuthLoginView'),
  fbAuthResetView: document.getElementById('fbAuthResetView'),
  fbAuthAlert: document.getElementById('fbAuthAlert'),
  fbResetAlert: document.getElementById('fbResetAlert'),
  fbLoginForm: document.getElementById('fbLoginForm'),
  fbEmailInput: document.getElementById('fbEmailInput'),
  fbPasswordInput: document.getElementById('fbPasswordInput'),
  fbTogglePwdBtn: document.getElementById('fbTogglePwdBtn'),
  fbForgotPwdBtn: document.getElementById('fbForgotPwdBtn'),
  fbRememberCheck: document.getElementById('fbRememberCheck'),
  fbLoginSubmitBtn: document.getElementById('fbLoginSubmitBtn'),
  fbResetForm: document.getElementById('fbResetForm'),
  fbResetEmailInput: document.getElementById('fbResetEmailInput'),
  fbResetSubmitBtn: document.getElementById('fbResetSubmitBtn'),
  fbActionsPanel: document.getElementById('fbActionsPanel'),
  fbMigrateSheetBtn: document.getElementById('fbMigrateSheetBtn'),
  fbSyncRecapBtn: document.getElementById('fbSyncRecapBtn'),
  fbExportSignalsCsvBtn: document.getElementById('fbExportSignalsCsvBtn'),
  fbExportRecapCsvBtn: document.getElementById('fbExportRecapCsvBtn'),
  fbExportBackupJsonBtn: document.getElementById('fbExportBackupJsonBtn'),
  fbImportSignalsCsvBtn: document.getElementById('fbImportSignalsCsvBtn'),
  fbRestoreBackupJsonBtn: document.getElementById('fbRestoreBackupJsonBtn'),
  fbImportCsvFile: document.getElementById('fbImportCsvFile'),
  fbRestoreJsonFile: document.getElementById('fbRestoreJsonFile'),
  fbImportPreview: document.getElementById('fbImportPreview'),
  fbImportPreviewTitle: document.getElementById('fbImportPreviewTitle'),
  fbImportPreviewFile: document.getElementById('fbImportPreviewFile'),
  fbPreviewValidCount: document.getElementById('fbPreviewValidCount'),
  fbPreviewNewCount: document.getElementById('fbPreviewNewCount'),
  fbPreviewUpdateCount: document.getElementById('fbPreviewUpdateCount'),
  fbPreviewDeleteStat: document.getElementById('fbPreviewDeleteStat'),
  fbPreviewDeleteCount: document.getElementById('fbPreviewDeleteCount'),
  fbPreviewRecapInfo: document.getElementById('fbPreviewRecapInfo'),
  fbPreviewInvalidInfo: document.getElementById('fbPreviewInvalidInfo'),
  fbReplaceConfirmWrap: document.getElementById('fbReplaceConfirmWrap'),
  fbReplaceConfirmCheck: document.getElementById('fbReplaceConfirmCheck'),
  fbConfirmImportBtn: document.getElementById('fbConfirmImportBtn'),
  fbCancelImportBtn: document.getElementById('fbCancelImportBtn'),
  fbLogoutBtn: document.getElementById('fbLogoutBtn'),
  fbAdminLog: document.getElementById('fbAdminLog'),
  addSignalBtn: document.getElementById('addSignalBtn'),
  addSignalModal: document.getElementById('addSignalModal'),
  closeAddSignalBtn: document.getElementById('closeAddSignalBtn'),
  cancelAddSignalBtn: document.getElementById('cancelAddSignalBtn'),
  addSignalForm: document.getElementById('addSignalForm'),
  refreshBtn: document.getElementById('refreshBtn'),
  statusStrip: document.getElementById('statusStrip'),
  statusText: document.getElementById('statusText'),
  idxMarketBadge: document.getElementById('idxMarketBadge'),
  idxMarketLabel: document.getElementById('idxMarketLabel'),
  lastUpdated: document.getElementById('lastUpdated'),
  marketSocketDot: document.getElementById('marketSocketDot'),
  idxSessionModal: document.getElementById('idxSessionModal'),
  closeIdxSessionBtn: document.getElementById('closeIdxSessionBtn'),
  idxSessionStatusPill: document.getElementById('idxSessionStatusPill'),
  idxSessionClockText: document.getElementById('idxSessionClockText'),
  idxSessionDateText: document.getElementById('idxSessionDateText'),
  idxSessionDetailText: document.getElementById('idxSessionDetailText'),
  idxSessionCountdown: document.getElementById('idxSessionCountdown'),
  idxScheduleDayTag: document.getElementById('idxScheduleDayTag'),
  idxSchedS1Time: document.getElementById('idxSchedS1Time'),
  idxSchedBreakTime: document.getElementById('idxSchedBreakTime'),
  idxSchedS2Time: document.getElementById('idxSchedS2Time'),
  idxScheduleList: document.getElementById('idxScheduleList'),
  idxSessionConnText: document.getElementById('idxSessionConnText'),
  idxSessionLastSync: document.getElementById('idxSessionLastSync'),
  idxSessionDisclaimer: document.getElementById('idxSessionDisclaimer'),
  countActive: document.getElementById('countActive'),
  countArchived: document.getElementById('countArchived'),
  countStoploss: document.getElementById('countStoploss'),
  activeSubfilter: document.getElementById('activeSubfilter'),
  activeStatusChips: document.getElementById('activeStatusChips'),
  tickerSearchInput: document.getElementById('tickerSearchInput'),
  clearTickerSearchBtn: document.getElementById('clearTickerSearchBtn'),
  userLocalStatsWrap: document.getElementById('userLocalStatsWrap'),
  includeLocalInStatsToggle: document.getElementById('includeLocalInStatsToggle'),
  exportUserLocalJsonBtn: document.getElementById('exportUserLocalJsonBtn'),
  importUserLocalJsonBtn: document.getElementById('importUserLocalJsonBtn'),
  importUserLocalJsonInput: document.getElementById('importUserLocalJsonInput'),
  monthFilterWrap: document.getElementById('monthFilterWrap'),
  monthFilterSelect: document.getElementById('monthFilterSelect'),
  subCountAll: document.getElementById('subCountAll'),
  subCountOngoing: document.getElementById('subCountOngoing'),
  subCountHold: document.getElementById('subCountHold'),
  activeSortSelect: document.getElementById('activeSortSelect'),
  addSignalTitle: document.getElementById('addSignalTitle'),
  addSignalSub: document.getElementById('addSignalSub'),
  submitSignalBtn: document.getElementById('submitSignalBtn'),
  auditLogPanel: document.getElementById('auditLogPanel'),
  auditLogCount: document.getElementById('auditLogCount'),
  auditLogList: document.getElementById('auditLogList'),
  resetOverrideBtn: document.getElementById('resetOverrideBtn'),
  starFilterBtn: document.getElementById('starFilterBtn'),
  themeBtn: document.getElementById('themeBtn'),
  chartModal: document.getElementById('chartModal'),
  chartModalTitle: document.getElementById('chartModalTitle'),
  chartSymbolBadge: document.getElementById('chartSymbolBadge'),
  chartLivePrice: document.getElementById('chartLivePrice'),
  chartLevels: document.getElementById('chartLevels'),
  chartOhlcReadout: document.getElementById('chartOhlcReadout'),
  chartMount: document.getElementById('chartMount'),
  chartSourceNote: document.getElementById('chartSourceNote'),
  chartExtLink: document.getElementById('chartExtLink'),
  shareChartBtn: document.getElementById('shareChartBtn'),
  shareChartModal: document.getElementById('shareChartModal'),
  shareChartDialog: document.getElementById('shareChartDialog'),
  closeShareChartBtn: document.getElementById('closeShareChartBtn'),
  shareChartCanvas: document.getElementById('shareChartCanvas'),
  shareChartLoading: document.getElementById('shareChartLoading'),
  shareChartIndicatorsToggle: document.getElementById('shareChartIndicatorsToggle'),
  shareChartSaveBtn: document.getElementById('shareChartSaveBtn'),
  shareChartCopyBtn: document.getElementById('shareChartCopyBtn'),
  shareChartNativeBtn: document.getElementById('shareChartNativeBtn'),
  closeChartBtn: document.getElementById('closeChartBtn'),
  tfButtons: document.querySelectorAll('.tf-btn'),
  toast: document.getElementById('toast'),
  tabButtons: document.querySelectorAll('.tab-btn')
};

const isAdminMode = Boolean(CONFIG.ADMIN_MODE);
const canManageLocalUserSignals = !isAdminMode && Boolean(CONFIG.ALLOW_USER_LOCAL_CUSTOM_SIGNALS);
const canUseAddSignalModal = isAdminMode || canManageLocalUserSignals;
const USER_LOCAL_SIGNALS_STORAGE_KEY = 'dti_user_custom_signals_v1';
const USER_INCLUDE_LOCAL_STATS_KEY = 'dti_user_include_local_stats_v1';

function readIncludeLocalInStats() {
  try {
    return localStorage.getItem(USER_INCLUDE_LOCAL_STATS_KEY) === '1';
  } catch {
    return false;
  }
}

function writeIncludeLocalInStats(enabled) {
  try {
    localStorage.setItem(USER_INCLUDE_LOCAL_STATS_KEY, enabled ? '1' : '0');
  } catch {
    // Abaikan jika localStorage diblokir
  }
}

function loadUserLocalSignals() {
  if (!canManageLocalUserSignals) return [];
  const arr = readJSON(USER_LOCAL_SIGNALS_STORAGE_KEY, []);
  return Array.isArray(arr) ? arr : [];
}


function normalizeImportedUserLocalSignal(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const rawTicker = String(raw.Ticker || raw.ticker || raw.YahooSymbol || '').trim().toUpperCase();
  if (!rawTicker) return null;
  const market = String(raw.Market || raw.market || 'IDX').trim() || 'IDX';
  const entryNum = parsePrice(raw.Entry ?? raw.entry);
  const tpNum = parsePrice(raw.TP ?? raw.tp);
  if (!Number.isFinite(entryNum) || entryNum <= 0 || !Number.isFinite(tpNum) || tpNum <= 0) {
    return null;
  }
  const tempItem = { Ticker: rawTicker, Market: market };
  const yahooSymbol = String(raw.YahooSymbol || '').trim() || resolveYahooSymbol(tempItem, CONFIG.DEFAULT_SUFFIX);
  if (!yahooSymbol) return null;

  const nowMs = Date.now();
  const safeId = String(raw.id || '').trim() || `userlocal-${nowMs}-${index}-${Math.random().toString(36).slice(2, 6)}`;
  const slNum = parsePrice(raw.SL ?? raw.sl);
  const buy2Num = parsePrice(raw.Buy2 ?? raw.buy2);
  const buy3Num = parsePrice(raw.Buy3 ?? raw.buy3);
  const tp2Num = parsePrice(raw.TP2 ?? raw.tp2);
  const tp3Num = parsePrice(raw.TP3 ?? raw.tp3);

  return {
    id: safeId,
    Ticker: rawTicker.replace(/\.JK$/i, ''),
    YahooSymbol: yahooSymbol,
    Market: market,
    Entry: String(entryNum),
    Buy2: Number.isFinite(buy2Num) && buy2Num > 0 ? String(buy2Num) : '',
    Buy2Label: String(raw.Buy2Label || '').trim(),
    Buy3: Number.isFinite(buy3Num) && buy3Num > 0 ? String(buy3Num) : '',
    Buy3Label: String(raw.Buy3Label || '').trim(),
    TP: String(tpNum),
    TP1Label: String(raw.TP1Label || '').trim(),
    TP2: Number.isFinite(tp2Num) && tp2Num > 0 ? String(tp2Num) : '',
    TP2Label: String(raw.TP2Label || '').trim(),
    TP3: Number.isFinite(tp3Num) && tp3Num > 0 ? String(tp3Num) : '',
    TP3Label: String(raw.TP3Label || '').trim(),
    SL: Number.isFinite(slNum) && slNum > 0 ? String(slNum) : '',
    Status: normalizeSignalStatus(raw.Status || 'Ongoing'),
    StatusLocked: Boolean(raw.StatusLocked),
    AutoBEP: Boolean(raw.AutoBEP),
    Period: String(raw.Period || '').trim(),
    StartDate: String(raw.StartDate || '').trim() || getWibDateYmd(),
    Analysis: String(raw.Analysis || '').trim(),
    ActionURL: String(raw.ActionURL || '').trim(),
    createdAt: Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : nowMs,
    updatedAt: Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : nowMs,
    isCustom: true,
    isUserLocal: true
  };
}

function exportUserLocalSignalsJson() {
  if (!canManageLocalUserSignals) return;
  const list = loadUserLocalSignals();
  if (!list.length) {
    showToast('Belum ada sinyal pribadi untuk di-export.');
    return;
  }
  const payload = {
    app: 'Daily Trading Ideas',
    version: `v${String(CONFIG.APP_VERSION || '1.0.0').replace(/^v/i, '')}`,
    type: 'user_local_signals_backup',
    exportedAt: new Date().toISOString(),
    count: list.length,
    signals: list
  };
  const jsonStr = JSON.stringify(payload, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const ymd = getWibDateYmd() || 'backup';
  const a = document.createElement('a');
  a.href = url;
  a.download = `dti-sinyal-pribadi-${ymd}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  showToast(`Export ${list.length} sinyal pribadi (JSON) berhasil.`);
}

async function importUserLocalSignalsJsonFile(file) {
  if (!canManageLocalUserSignals || !file) return;
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const rawList = Array.isArray(parsed)
      ? parsed
      : (Array.isArray(parsed?.signals) ? parsed.signals : null);
    if (!rawList) {
      showToast('Format JSON tidak valid (diharapkan array sinyal atau objek { signals: [] }).', 3800);
      return;
    }

    const normalized = rawList
      .map((item, idx) => normalizeImportedUserLocalSignal(item, idx))
      .filter(Boolean);
    if (!normalized.length) {
      showToast('Tidak ada sinyal pribadi yang valid ditemukan di file JSON.', 3600);
      return;
    }

    const existing = loadUserLocalSignals();
    const byId = new Map(existing.map((item) => [String(item.id), item]));
    let added = 0;
    let updated = 0;
    for (const item of normalized) {
      const idKey = String(item.id);
      if (byId.has(idKey)) updated++;
      else added++;
      byId.set(idKey, item);
    }

    const merged = Array.from(byId.values()).sort((a, b) => (Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)));
    saveUserLocalSignals(merged);

    const nonLocalSignals = state.signals.filter((s) => !s?.isUserLocal);
    state.signals = [...merged, ...nonLocalSignals];
    lastCardsMarkup = '';
    renderIdeas();
    showToast(`Import selesai: ${added} baru, ${updated} diperbarui (total ${merged.length} pribadi).`, 3800);
  } catch (err) {
    console.warn('Import JSON sinyal pribadi gagal:', err);
    showToast('Gagal membaca file JSON. Pastikan formatnya valid.', 3800);
  }
}

function saveUserLocalSignals(list) {
  if (!canManageLocalUserSignals) return;
  writeJSON(USER_LOCAL_SIGNALS_STORAGE_KEY, Array.isArray(list) ? list : []);
}
let toastTimer = null;
let searchDebounceTimer = null;
let copyPopoverEl = null;
let copyPopoverTrigger = null;
let copyPopoverIdx = -1;
let brandLogoPromise = null;
const tickerLogoCache = new Map();
let shareChartCopyResetTimer = null;
let shareChartSession = null;
let shareChartRenderSeq = 0;

// ========================================================
// Theme, Scroll Lock & Helpers
// ========================================================
const THEME_ICONS = {
  system: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"></rect><path d="M8 21h8M12 17v4"></path></svg>',
  light: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>',
  dark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>'
};

const THEME_MODES = ['system', 'light', 'dark'];
let themeMediaQuery = null;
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
    return normalizeThemeMode(localStorage.getItem(STORAGE_KEYS.theme));
  } catch {
    return 'system';
  }
}

function getCurrentTheme() {
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

function syncThemeColor(theme) {
  dom.themeColorMeta?.setAttribute('content', theme === 'light' ? '#ffffff' : '#12151b');
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', theme === 'light' ? 'light' : 'dark');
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

function refreshThemeDependents() {
  if (dom.chartModal?.classList.contains('open') && state.activeChartSignal) {
    renderYahooChart();
  }
}

function applyThemeMode(mode, { persist = false, notify = false, repaint = false } = {}) {
  const pref = normalizeThemeMode(mode);
  const resolved = pref === 'system' ? getSystemTheme() : pref;
  document.documentElement.setAttribute('data-theme', resolved);
  document.documentElement.setAttribute('data-theme-mode', pref);
  syncThemeColor(resolved);
  syncThemeButtonUI(pref, resolved);
  if (persist) {
    try {
      localStorage.setItem(STORAGE_KEYS.theme, pref);
    } catch {
      // Abaikan
    }
  }
  if (repaint) {
    refreshThemeDependents();
  }
  if (notify) {
    const label = pref === 'system'
      ? `Tema: Ikuti perangkat (${resolved === 'light' ? 'Terang' : 'Gelap'})`
      : `Tema: ${pref === 'light' ? 'Terang' : 'Gelap'}`;
    showToast(label, 1800);
  }
  return resolved;
}

function initTheme() {
  const saved = getSavedThemeMode();
  applyThemeMode(saved, { persist: false, notify: false, repaint: false });
  if (!themeListenersBound) {
    themeListenersBound = true;
    try {
      if (window.matchMedia) {
        themeMediaQuery = window.matchMedia('(prefers-color-scheme: light)');
        const onSystemChange = () => {
          if (getSavedThemeMode() === 'system') {
            applyThemeMode('system', { persist: false, notify: false, repaint: true });
          }
        };
        if (typeof themeMediaQuery.addEventListener === 'function') {
          themeMediaQuery.addEventListener('change', onSystemChange);
        } else if (typeof themeMediaQuery.addListener === 'function') {
          themeMediaQuery.addListener(onSystemChange);
        }
      }
    } catch {
      // Abaikan
    }
    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEYS.theme || e.key === null) {
        applyThemeMode(getSavedThemeMode(), { persist: false, notify: false, repaint: true });
      }
    });
  }
}

function syncBodyScrollLock() {
  const hasOpenModal = Boolean(document.querySelector('.modal-backdrop.open'));
  document.body.classList.toggle('modal-open', hasOpenModal);
}

function showToast(msg, duration = 2600) {
  dom.toast.textContent = msg;
  dom.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('show'), duration);
}

let lastDataUpdateTs = null;
let lastIdxBadgeMinuteKey = null;
let liveClockTimer = null;

function formatWibTimeHms(nowMs = Date.now()) {
  const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const wib = new Date(ts + 7 * 3600 * 1000);
  const hh = String(wib.getUTCHours()).padStart(2, '0');
  const mm = String(wib.getUTCMinutes()).padStart(2, '0');
  const ss = String(wib.getUTCSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function getMarketSocketInfo() {
  const isOffline = !navigator.onLine || Boolean(dom.statusStrip?.classList.contains('offline'));
  if (isOffline) {
    return { tone: 'offline', label: 'Offline • menampilkan data tersimpan' };
  }
  const hasSheetWarn = Boolean(dom.statusStrip?.classList.contains('sheet-warn'));
  if (hasSheetWarn) {
    return { tone: 'warn', label: 'Sinkronisasi backend terganggu (pakai cache/default)' };
  }
  const isDemo = Boolean(dom.statusStrip?.classList.contains('demo'));
  if (isDemo) {
    return { tone: 'warn', label: 'Mode Demo (proxy Yahoo Finance belum aktif)' };
  }
  const statusTxt = (dom.statusText?.textContent || '').trim();
  if (statusTxt.startsWith('Memuat')) {
    return { tone: 'connecting', label: 'Menghubungkan ke data pasar...' };
  }
  if (isAdminMode) {
    const user = state.firebaseUser || getCurrentFirebaseUser();
    if (user) {
      return { tone: 'live', label: `Terhubung • Login Admin (${user.email || user.uid})` };
    }
    return { tone: 'live', label: isFirebaseBackendActive() ? 'Terhubung • Admin (Belum Login)' : 'Terhubung • Mode Admin' };
  }
  return { tone: 'live', label: 'Terhubung • Data Live' };
}

function syncMarketSocketDot() {
  const info = getMarketSocketInfo();
  if (dom.marketSocketDot) {
    dom.marketSocketDot.className = `market-socket-dot is-${info.tone}`;
    dom.marketSocketDot.setAttribute('aria-label', `Status koneksi: ${info.label}`);
    dom.marketSocketDot.title = `Status koneksi: ${info.label}`;
  }
  if (dom.idxSessionConnText) {
    dom.idxSessionConnText.textContent = info.label;
  }
}

function updateIdxMarketBadge(nowMs = Date.now()) {
  if (!dom.idxMarketBadge) return;
  const status = getIdxMarketStatus(nowMs);
  if (dom.idxMarketLabel) {
    dom.idxMarketLabel.textContent = status.shortLabel;
  } else {
    dom.idxMarketBadge.textContent = status.shortLabel;
  }
  dom.idxMarketBadge.className = `idx-market-badge btn-session-market is-${status.tone}`;
  const tooltip = `${status.label} (${status.dayName}, ${status.timeWib})\n${status.detail}\nKlik untuk lihat jadwal sesi BEI.`;
  dom.idxMarketBadge.title = tooltip;
  dom.idxMarketBadge.setAttribute('aria-label', `${status.label}. Klik untuk lihat jadwal sesi BEI.`);
  dom.idxMarketBadge.hidden = false;
}

function renderIdxSessionModal(nowMs = Date.now()) {
  if (!dom.idxSessionModal) return;
  const info = getIdxSessionScheduleInfo(nowMs);
  const { status } = info;
  if (dom.idxSessionStatusPill) {
    dom.idxSessionStatusPill.textContent = status.shortLabel;
    dom.idxSessionStatusPill.className = `idx-session-pill is-${status.tone}`;
  }
  if (dom.idxSessionClockText) dom.idxSessionClockText.textContent = info.clockWib;
  if (dom.idxSessionDateText) dom.idxSessionDateText.textContent = info.dateLabelId;
  if (dom.idxSessionDetailText) dom.idxSessionDetailText.textContent = status.detail;
  if (dom.idxSessionCountdown) {
    if (info.nextEvent) {
      dom.idxSessionCountdown.textContent = `${info.nextEvent.label} (${info.nextEvent.atLabel}) • ${info.nextEvent.countdownText}`;
      dom.idxSessionCountdown.hidden = false;
    } else {
      dom.idxSessionCountdown.hidden = true;
    }
  }
  if (dom.idxScheduleDayTag) dom.idxScheduleDayTag.textContent = info.scheduleDayTag;
  const s1Row = info.scheduleRows.find((r) => r.code === 'session-1');
  const breakRow = info.scheduleRows.find((r) => r.code === 'break');
  const s2Row = info.scheduleRows.find((r) => r.code === 'session-2');
  if (dom.idxSchedS1Time && s1Row) dom.idxSchedS1Time.textContent = s1Row.time;
  if (dom.idxSchedBreakTime && breakRow) dom.idxSchedBreakTime.textContent = breakRow.time;
  if (dom.idxSchedS2Time && s2Row) dom.idxSchedS2Time.textContent = s2Row.time;
  if (dom.idxScheduleList) {
    dom.idxScheduleList.querySelectorAll('li[data-session-code]').forEach((li) => {
      const isActive = li.dataset.sessionCode === status.code;
      li.classList.toggle('is-active', isActive);
      li.classList.remove('tone-open', 'tone-warn', 'tone-closed');
      if (isActive) li.classList.add(`tone-${status.tone}`);
    });
  }
  if (dom.idxSessionLastSync) {
    dom.idxSessionLastSync.textContent = lastDataUpdateTs !== null
      ? `${formatWibTimeHms(lastDataUpdateTs)} WIB`
      : 'Belum ada data';
  }
  if (dom.idxSessionDisclaimer) dom.idxSessionDisclaimer.textContent = status.disclaimer;
  syncMarketSocketDot();
}

function updateLiveClock(forceBadge = false) {
  const nowMs = Date.now();
  const hms = formatWibTimeHms(nowMs);
  if (dom.lastUpdated) {
    dom.lastUpdated.textContent = hms;
    const syncLabel = lastDataUpdateTs !== null
      ? `Update data terakhir: ${formatWibTimeHms(lastDataUpdateTs)} WIB`
      : 'Belum ada pembaruan data';
    dom.lastUpdated.title = `Waktu Jakarta: ${hms} WIB\n${syncLabel}`;
    dom.lastUpdated.setAttribute('aria-label', `Jam ${hms} WIB`);
  }
  const minuteKey = Math.floor((nowMs + 7 * 3600 * 1000) / 60000);
  if (forceBadge || minuteKey !== lastIdxBadgeMinuteKey) {
    lastIdxBadgeMinuteKey = minuteKey;
    updateIdxMarketBadge(nowMs);
  }
  if (dom.idxSessionModal?.classList.contains('open')) {
    renderIdxSessionModal(nowMs);
  }
}

function stopLiveClock() {
  if (liveClockTimer !== null) {
    clearInterval(liveClockTimer);
    liveClockTimer = null;
  }
}

function startLiveClock() {
  stopLiveClock();
  updateLiveClock(true);
  liveClockTimer = setInterval(() => updateLiveClock(false), 1000);
}

function openIdxSessionModal() {
  if (!dom.idxSessionModal) return;
  renderIdxSessionModal(Date.now());
  dom.idxSessionModal.hidden = false;
  dom.idxSessionModal.classList.add('open');
  dom.idxMarketBadge?.setAttribute('aria-expanded', 'true');
  syncBodyScrollLock();
  dom.closeIdxSessionBtn?.focus();
}

function closeIdxSessionModal({ returnFocus = false } = {}) {
  if (!dom.idxSessionModal) return;
  dom.idxSessionModal.classList.remove('open');
  dom.idxSessionModal.hidden = true;
  dom.idxMarketBadge?.setAttribute('aria-expanded', 'false');
  syncBodyScrollLock();
  if (returnFocus) dom.idxMarketBadge?.focus();
}

function updateTimestamp(ts = Date.now()) {
  lastDataUpdateTs = Number.isFinite(Number(ts)) ? Number(ts) : Date.now();
  updateLiveClock(true);
  syncMarketSocketDot();
}

function setActiveTab(nextTab) {
  if (!['Active', 'Archived', 'Stoploss'].includes(nextTab)) return;
  state.currentTab = nextTab;
  dom.tabButtons.forEach((t) => t.classList.toggle('active', t.dataset.tab === nextTab));
  if (dom.activeSubfilter) dom.activeSubfilter.hidden = false;
  if (dom.activeStatusChips) dom.activeStatusChips.hidden = nextTab !== 'Active';
  if (dom.monthFilterWrap) dom.monthFilterWrap.hidden = nextTab === 'Active';
  renderIdeas();
}

function getEvaluation(item) {
  const symbol = resolveYahooSymbol(item, CONFIG.DEFAULT_SUFFIX);
  const key = getSignalKey(item);
  const quote = state.quotes[symbol] || null;
  const archivedRecord = state.archivedMap[key] || null;
  const buyHitsRecord = state.buyHitsMap[key] || null;
  const evalStartInfo = getSignalEvalStartInfo(item, quote, CONFIG);
  const todayKey = getWibDateYmd();
  const isFreshCustom =
    Boolean(item?.isCustom) &&
    !archivedRecord &&
    !evalStartInfo.startSec &&
    (!item?.StartDate || item.StartDate === todayKey);
  const evalQuote = isFreshCustom && quote
    ? { ...quote, dayHigh: quote.price, dayLow: quote.price }
    : quote;
  return {
    item,
    symbol,
    key,
    quote,
    archivedRecord,
    buyHitsRecord,
    evalInfo: evaluateTargetStatus(item, evalQuote, archivedRecord, CONFIG, buyHitsRecord)
  };
}

function updateCounts(evaluatedAll) {
  let activeCount = 0;
  let archivedCount = 0;
  let stoplossCount = 0;

  for (const entry of evaluatedAll) {
    if (entry.evalInfo.tab === 'Archived') archivedCount++;
    else if (entry.evalInfo.tab === 'Stoploss') stoplossCount++;
    else activeCount++;
  }

  dom.countActive.textContent = activeCount;
  dom.countArchived.textContent = archivedCount;
  dom.countArchived.classList.toggle('has-tp', archivedCount > 0);
  if (dom.countStoploss) {
    dom.countStoploss.textContent = stoplossCount;
    dom.countStoploss.classList.toggle('has-sl', stoplossCount > 0);
  }
}

let lastWinrateScope = null;
const CALC_PREFS_STORAGE_KEY = 'dti_stock_calc_prefs_v2';
const DEFAULT_CALC_RISK_PREFS = Object.freeze({ equity: 10000000, riskPct: 2 });
const HEAT_LIMITS_STORAGE_KEY = 'dti_heat_limits_v1';
const DEFAULT_HEAT_LIMITS = Object.freeze({ warnPct: 6, maxPct: 10 });
const HEAT_LIMIT_PRESETS = Object.freeze([
  Object.freeze({ label: 'Konservatif 3/6%', warnPct: 3, maxPct: 6 }),
  Object.freeze({ label: 'Standar 6/10%', warnPct: 6, maxPct: 10 }),
  Object.freeze({ label: 'Agresif 8/15%', warnPct: 8, maxPct: 15 }),
]);
const ACTIVE_POSITIONS_CSV_COLUMNS = [
  'Ticker',
  'Arah',
  'Status',
  'KondisiPosisi',
  'TahapTerisi',
  'TanggalMulai',
  'Buy1Entry',
  'EffectiveAvg',
  'HargaLive',
  'SL_Awal',
  'SL_Aktif_BEP',
  'TP1',
  'FloatingPnL_Pct',
  'JarakSL_Pct',
  'JarakTP_Pct',
  'JarakEntry_Pct',
  'JarakSL_DariAvg_Pct',
  'AlokasiRisiko_Pct',
  'AlokasiRisiko_Rp',
  'HoldingHari',
  'MataUang'
];
const MONTHLY_PANEL_STORAGE_KEY = 'dti_monthly_panel_open';
let heatSettingsOpen = false;
let lastRenderedStats = null;
let monthlyPanelOpen = readMonthlyPanelOpen();

// Deep link (?ticker=BBCA) — dikonsumsi setelah evaluasi pertama / sinkronisasi awal
const _initialParams = new URLSearchParams(window.location.search || '');
let pendingDeepLinkTicker = normalizeTickerForLink(_initialParams.get('ticker') || _initialParams.get('signal') || '');
let pendingDeepLinkTab = String(_initialParams.get('tab') || '').trim();
let deepLinkHighlightTimer = null;

function readMonthlyPanelOpen() {
  try {
    const raw = localStorage.getItem(MONTHLY_PANEL_STORAGE_KEY);
    if (raw === '0' || raw === 'false') return false;
    if (raw === '1' || raw === 'true') return true;
  } catch {
    // Abaikan bila localStorage diblokir
  }
  return true;
}

function writeMonthlyPanelOpen(isOpen) {
  monthlyPanelOpen = Boolean(isOpen);
  try {
    localStorage.setItem(MONTHLY_PANEL_STORAGE_KEY, monthlyPanelOpen ? '1' : '0');
  } catch {
    // Abaikan
  }
}

function formatSignedR(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '-';
  const rounded = Math.round(num * 100) / 100;
  if (Math.abs(rounded) < 1e-9) return '0.00R';
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(2)}R`;
}

function normalizeTickerForLink(raw) {
  return String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\.JK$/i, '');
}

function buildSignalDeepLink(item, symbolOverride = '') {
  const baseTicker = normalizeTickerForLink(item?.Ticker || symbolOverride);
  if (!baseTicker) return '';
  if (!/^https?:$/i.test(window.location.protocol)) return '';
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('ticker', baseTicker);
  return url.toString();
}

async function copySignalDeepLink(item) {
  const { symbol } = getEvaluation(item);
  const displayTicker = normalizeTickerForLink(item?.Ticker || symbol) || String(item?.Ticker || symbol || '').trim();
  const url = buildSignalDeepLink(item, symbol);
  if (!url) {
    showToast('Tautan berbagi membutuhkan halaman web (http/https).');
    return;
  }
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(url);
      showToast(`Tautan sinyal ${displayTicker} disalin!`);
      return;
    }
  } catch {
    // Fallback ke execCommand
  }
  if (fallbackCopyText(url)) {
    showToast(`Tautan sinyal ${displayTicker} disalin!`);
  } else {
    showToast(url, 4200);
  }
}

function applyPendingDeepLink(allowNotFound = false) {
  if (!pendingDeepLinkTicker) return false;
  if (!Array.isArray(state.signals) || state.signals.length === 0) return false;

  const targetNorm = pendingDeepLinkTicker;
  const preferredTab = ['Active', 'Archived', 'Stoploss'].includes(pendingDeepLinkTab)
    ? pendingDeepLinkTab
    : '';

  const evaluated = state.signals.map((item) => getEvaluation(item));
  const matches = evaluated.filter((entry) => {
    const tNorm = normalizeTickerForLink(entry.item?.Ticker);
    const sNorm = normalizeTickerForLink(entry.symbol);
    return tNorm === targetNorm || sNorm === targetNorm;
  });

  if (matches.length === 0) {
    if (allowNotFound) {
      showToast(`Sinyal ${targetNorm} tidak ditemukan.`, 3200);
      pendingDeepLinkTicker = null;
      pendingDeepLinkTab = '';
    }
    return false;
  }

  const chosen =
    (preferredTab && matches.find((m) => m.evalInfo.tab === preferredTab)) ||
    matches.find((m) => m.evalInfo.tab === 'Active') ||
    matches[0];

  const targetTab = ['Active', 'Archived', 'Stoploss'].includes(chosen.evalInfo.tab)
    ? chosen.evalInfo.tab
    : 'Active';

  // Bersihkan filter yang berpotensi menyembunyikan kartu target
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
  state.searchQuery = '';
  state.monthFilter = 'all';
  state.onlyWatchlist = false;
  state.activeSubFilter = 'all';
  if (dom.tickerSearchInput) dom.tickerSearchInput.value = '';
  if (dom.clearTickerSearchBtn) dom.clearTickerSearchBtn.hidden = true;
  if (dom.monthFilterSelect) dom.monthFilterSelect.value = 'all';
  if (dom.watchlistToggleBtn) {
    dom.watchlistToggleBtn.classList.remove('active');
    dom.watchlistToggleBtn.setAttribute('aria-pressed', 'false');
  }
  if (dom.activeSubfilter) {
    dom.activeSubfilter.querySelectorAll('.subfilter-btn').forEach((b) => {
      const active = b.dataset.subfilter === 'all';
      b.classList.toggle('active', active);
      b.setAttribute('aria-selected', String(active));
    });
  }

  setActiveTab(targetTab);
  pendingDeepLinkTicker = null;
  pendingDeepLinkTab = '';

  requestAnimationFrame(() => {
    const cards = dom.cardsContainer ? Array.from(dom.cardsContainer.querySelectorAll('.idea-card')) : [];
    const targetCard = cards.find((el) => el.dataset.ticker === targetNorm);
    if (targetCard) {
      targetCard.scrollIntoView({ behavior: 'smooth', block: 'center' });
      targetCard.classList.remove('idea-card--deeplink');
      void targetCard.offsetWidth;
      targetCard.classList.add('idea-card--deeplink');
      if (deepLinkHighlightTimer) clearTimeout(deepLinkHighlightTimer);
      deepLinkHighlightTimer = setTimeout(() => {
        targetCard.classList.remove('idea-card--deeplink');
      }, 3600);
      showToast(`Membuka sinyal ${targetNorm} (${targetTab})`, 2600);
    }
  });
  return true;
}

function formatPctBadge(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '-';
  const rounded = Math.round(num * 10) / 10;
  return rounded % 1 === 0 ? String(Math.round(rounded)) : rounded.toFixed(1);
}

function normalizeHeatLimits(raw) {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_HEAT_LIMITS };
  const parsedMax = Number(raw.maxPct);
  const maxPct = Number.isFinite(parsedMax) && parsedMax >= 1 && parsedMax <= 100
    ? Math.round(parsedMax * 10) / 10
    : DEFAULT_HEAT_LIMITS.maxPct;
  const parsedWarn = Number(raw.warnPct);
  const warnPct = Number.isFinite(parsedWarn) && parsedWarn >= 0.5 && parsedWarn < maxPct
    ? Math.round(parsedWarn * 10) / 10
    : maxPct > 6
      ? 6
      : Math.max(0.5, Math.round(maxPct * 6) / 10);
  return { warnPct, maxPct };
}

function readHeatLimits() {
  try {
    const raw = localStorage.getItem(HEAT_LIMITS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_HEAT_LIMITS };
    return normalizeHeatLimits(JSON.parse(raw));
  } catch {
    return { ...DEFAULT_HEAT_LIMITS };
  }
}

function writeHeatLimits(limits) {
  const clean = normalizeHeatLimits(limits);
  try {
    localStorage.setItem(HEAT_LIMITS_STORAGE_KEY, JSON.stringify(clean));
  } catch {
    // Abaikan jika storage diblokir
  }
  return clean;
}

function clearHeatLimits() {
  try {
    localStorage.removeItem(HEAT_LIMITS_STORAGE_KEY);
  } catch {
    // Abaikan jika storage diblokir
  }
  return { ...DEFAULT_HEAT_LIMITS };
}

function sortHeatBreakdownItems(items = []) {
  const rank = (b) => {
    if (b?.isFilled && !b?.isBepProtected) return 0;
    if (b?.isFilled && b?.isBepProtected) return 1;
    return 2;
  };
  return [...items].sort((a, b) => rank(a) - rank(b) || String(a?.ticker || '').localeCompare(String(b?.ticker || '')));
}

function formatHeatCsvPct(val) {
  return Number.isFinite(val) ? val.toFixed(2) : '';
}

function formatHeatCsvPrice(val) {
  return Number.isFinite(val) ? val : '';
}

function buildActivePositionsCsvRows(stats) {
  const items = sortHeatBreakdownItems(Array.isArray(stats?.heatBreakdown) ? stats.heatBreakdown : []);
  return items.map((b) => {
    const kondisi = !b.isFilled
      ? 'Menunggu Entry'
      : b.isBepProtected
        ? 'Filled - Proteksi BEP'
        : 'Filled - Berisiko';
    const tahap = !b.isFilled
      ? 'Belum terisi'
      : (Array.isArray(b.filledBuysLabels) && b.filledBuysLabels.length > 0
          ? b.filledBuysLabels.join(' + ')
          : `${b.filledBuysCount || 1} tahap`);
    const slAktif = b.isBepProtected
      ? (Number.isFinite(b.bepPrice) ? b.bepPrice : b.effectiveSl)
      : b.effectiveSl;
    return {
      Ticker: b.ticker || '-',
      Arah: b.direction || 'LONG',
      Status: b.status || '-',
      KondisiPosisi: kondisi,
      TahapTerisi: tahap,
      TanggalMulai: b.startDate || '',
      Buy1Entry: formatHeatCsvPrice(b.entryPrice),
      EffectiveAvg: formatHeatCsvPrice(b.effectiveAvg),
      HargaLive: formatHeatCsvPrice(b.currentPrice),
      SL_Awal: formatHeatCsvPrice(b.slPrice),
      SL_Aktif_BEP: formatHeatCsvPrice(slAktif),
      TP1: formatHeatCsvPrice(b.tpPrice),
      FloatingPnL_Pct: formatHeatCsvPct(b.pnlPct),
      JarakSL_Pct: formatHeatCsvPct(b.distanceToSlPct),
      JarakTP_Pct: formatHeatCsvPct(b.distanceToTpPct),
      JarakEntry_Pct: formatHeatCsvPct(b.distanceToEntryPct),
      JarakSL_DariAvg_Pct: formatHeatCsvPct(b.slRiskPct),
      AlokasiRisiko_Pct: formatHeatCsvPct(b.riskPctAlloc),
      AlokasiRisiko_Rp: Math.round(Number(b.riskRpAlloc) || 0),
      HoldingHari: Number.isFinite(b.holdingDays) ? b.holdingDays.toFixed(1) : '',
      MataUang: b.currency || ''
    };
  });
}

function exportActivePositionsCsv() {
  const rows = buildActivePositionsCsvRows(lastRenderedStats);
  if (rows.length === 0) {
    showToast('Belum ada posisi aktif untuk diekspor.');
    return;
  }
  const filename = `posisi-aktif-heat-${formatCopyFilenameStampWIB()}.csv`;
  const count = downloadRowsAsCsv(rows, ACTIVE_POSITIONS_CSV_COLUMNS, filename);
  showToast(`CSV ${count} posisi aktif diunduh!`);
}

function buildActivePositionsSummaryText(stats) {
  const stamp = formatCopyTimestampWIB();
  const safeStats = stats || lastRenderedStats;
  const items = sortHeatBreakdownItems(Array.isArray(safeStats?.heatBreakdown) ? safeStats.heatBreakdown : []);
  const heatPct = Number.isFinite(safeStats?.portfolioHeatPct) ? safeStats.portfolioHeatPct : 0;
  const heatRp = Number.isFinite(safeStats?.portfolioHeatRp) ? safeStats.portfolioHeatRp : 0;
  const warnPct = Number.isFinite(safeStats?.heatWarnPct) ? safeStats.heatWarnPct : DEFAULT_HEAT_LIMITS.warnPct;
  const maxPct = Number.isFinite(safeStats?.heatMaxPct) ? safeStats.heatMaxPct : DEFAULT_HEAT_LIMITS.maxPct;
  const equity = Number.isFinite(safeStats?.heatEquity) ? safeStats.heatEquity : DEFAULT_CALC_RISK_PREFS.equity;
  const riskPct = Number.isFinite(safeStats?.heatRiskPct) ? safeStats.heatRiskPct : DEFAULT_CALC_RISK_PREFS.riskPct;
  const heatLevel = safeStats?.heatLevel || 'idle';

  const statusLabel = heatLevel === 'idle'
    ? 'Belum Aktif'
    : heatLevel === 'high'
      ? `Melebihi Maks (>${formatPctBadge(maxPct)}%)`
      : heatLevel === 'warn'
        ? `Waspada (${formatPctBadge(warnPct)}–${formatPctBadge(maxPct)}%)`
        : safeStats?.activeAtRiskCount === 0 && safeStats?.activeBepProtectedCount > 0
          ? 'Aman (BEP)'
          : `Aman (≤${formatPctBadge(warnPct)}%)`;

  const lines = [
    '📊 Ringkasan Posisi Aktif & Portfolio Heat',
    `Per: ${stamp}`,
    `Heat: ${heatPct.toFixed(1)}% (${formatRupiahCompact(heatRp)}) / Maks ${formatPctBadge(maxPct)}% (Waspada ${formatPctBadge(warnPct)}%) — ${statusLabel}`,
  ];

  if (safeStats?.heatOverLimit) {
    const excessRp = (safeStats.heatExcessPct / 100) * equity;
    lines.push(`⚠️ Melebihi batas maks +${safeStats.heatExcessPct.toFixed(1)}% (${formatRupiahCompact(excessRp)})`);
  } else {
    const remPct = Number.isFinite(safeStats?.heatRemainingPct) ? safeStats.heatRemainingPct : Math.max(0, maxPct - heatPct);
    const remRp = (remPct / 100) * equity;
    lines.push(`Sisa Kuota Risiko: ${remPct.toFixed(1)}% (${formatRupiahCompact(remRp)})`);
  }
  lines.push(`Basis Kalkulator: ${formatPctBadge(riskPct)}% × ${formatRupiahCompact(equity)}`);

  if (items.length === 0) {
    lines.push('', 'Belum ada posisi aktif dalam scope saat ini.');
    return lines.join('\n');
  }

  const fmtP = (val, cur) => (Number.isFinite(val) ? formatPrice(val, '-', cur) : '-');
  const fmtSigned = (val) => {
    if (!Number.isFinite(val)) return '';
    const cleaned = Math.abs(val) < 0.05 ? 0 : val;
    return `${cleaned > 0 ? '+' : ''}${cleaned.toFixed(1)}%`;
  };

  const atRisk = items.filter((b) => b.isFilled && !b.isBepProtected);
  const bepList = items.filter((b) => b.isFilled && b.isBepProtected);
  const waiting = items.filter((b) => !b.isFilled);

  if (atRisk.length > 0) {
    lines.push('', `🔴 Filled Berisiko (${atRisk.length})`);
    for (const b of atRisk) {
      const dirTag = b.isLong ? '' : ' [SHORT]';
      const pnlTag = Number.isFinite(b.pnlPct) ? ` (${fmtSigned(b.pnlPct)})` : '';
      const slPart = Number.isFinite(b.slPrice)
        ? `SL ${fmtP(b.slPrice, b.currency)}${Number.isFinite(b.slRiskPct) ? ` (-${b.slRiskPct.toFixed(1)}%)` : ''}`
        : 'Tanpa SL';
      lines.push(`• ${b.ticker}${dirTag}: Avg ${fmtP(b.effectiveAvg, b.currency)} | Live ${fmtP(b.currentPrice, b.currency)}${pnlTag} | ${slPart} | Risiko ${formatPctBadge(b.riskPctAlloc)}% (${formatRupiahCompact(b.riskRpAlloc)})`);
    }
  }

  if (bepList.length > 0) {
    lines.push('', `🛡️ Filled Proteksi BEP (${bepList.length})`);
    for (const b of bepList) {
      const dirTag = b.isLong ? '' : ' [SHORT]';
      const pnlTag = Number.isFinite(b.pnlPct) ? ` (${fmtSigned(b.pnlPct)})` : '';
      const bepVal = Number.isFinite(b.bepPrice) ? b.bepPrice : b.effectiveSl;
      lines.push(`• ${b.ticker}${dirTag}: Avg ${fmtP(b.effectiveAvg, b.currency)} | Live ${fmtP(b.currentPrice, b.currency)}${pnlTag} | BEP ${fmtP(bepVal, b.currency)} (Risiko 0%)`);
    }
  }

  if (waiting.length > 0) {
    lines.push('', `⏳ Menunggu Buy 1 (${waiting.length})`);
    for (const b of waiting) {
      const dirTag = b.isLong ? '' : ' [SHORT]';
      const entryDist = Number.isFinite(b.distanceToEntryPct) ? ` (${fmtSigned(b.distanceToEntryPct)} dr Entry)` : '';
      const slPart = Number.isFinite(b.slPrice) ? ` | SL ${fmtP(b.slPrice, b.currency)}` : '';
      const stalePart = b.isStale && Number.isFinite(b.waitingDays) ? ` | ⏳ ${b.waitingDays}h stale` : '';
      lines.push(`• ${b.ticker}${dirTag}: Entry ${fmtP(b.entryPrice, b.currency)} | Live ${fmtP(b.currentPrice, b.currency)}${entryDist}${slPart}${stalePart}`);
    }
    lines.push('', `Catatan: potensi tambahan bila semua sinyal menunggu terisi = +${Number(safeStats?.potentialWaitingHeatPct || 0).toFixed(1)}%.`);
  }

  return lines.join('\n');
}

async function copyActivePositionsSummary() {
  const items = Array.isArray(lastRenderedStats?.heatBreakdown) ? lastRenderedStats.heatBreakdown : [];
  if (items.length === 0) {
    showToast('Belum ada posisi aktif untuk disalin.');
    return;
  }
  const text = buildActivePositionsSummaryText(lastRenderedStats);
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      showToast(`Ringkasan ${items.length} posisi aktif disalin!`);
      return;
    }
  } catch {
    // Fallback ke execCommand
  }
  if (fallbackCopyText(text)) {
    showToast(`Ringkasan ${items.length} posisi aktif disalin!`);
  } else {
    showToast('Gagal menyalin ringkasan posisi aktif.');
  }
}

function readCalculatorRiskPrefs() {
  try {
    const raw = localStorage.getItem(CALC_PREFS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_CALC_RISK_PREFS };
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_CALC_RISK_PREFS };
    const equity = Number(parsed.equity);
    const riskPct = Number(parsed.riskPct);
    return {
      equity: Number.isFinite(equity) && equity >= 0 ? equity : DEFAULT_CALC_RISK_PREFS.equity,
      riskPct: Number.isFinite(riskPct) && riskPct >= 0 && riskPct <= 100 ? riskPct : DEFAULT_CALC_RISK_PREFS.riskPct,
    };
  } catch {
    return { ...DEFAULT_CALC_RISK_PREFS };
  }
}

function formatRupiahCompact(val) {
  if (!Number.isFinite(val)) return '-';
  const rounded = Math.round(val);
  try {
    return new Intl.NumberFormat('id-ID', {
      style: 'currency',
      currency: 'IDR',
      maximumFractionDigits: 0,
    }).format(rounded);
  } catch {
    return `Rp${rounded.toLocaleString('id-ID')}`;
  }
}

function buildCalculatorUrl(item, { targetTab = '', preferAvgForMm = false } = {}) {
  const params = new URLSearchParams();
  if (item.Ticker) params.set('ticker', item.Ticker);
  const { quote, evalInfo } = getEvaluation(item);
  const entryNum = parsePrice(item.Entry);
  const buy2Num = parsePrice(item.Buy2);
  const buy3Num = parsePrice(item.Buy3);
  const tpNum = parsePrice(item.TP);
  const slNum = parsePrice(item.SL);
  if (Number.isFinite(entryNum) && entryNum > 0) params.set('entry', String(entryNum));
  const hasMultiBuy = (Number.isFinite(buy2Num) && buy2Num > 0) || (Number.isFinite(buy3Num) && buy3Num > 0);
  if (Number.isFinite(buy2Num) && buy2Num > 0) {
    params.set('buy2', String(buy2Num));
    if (item.Buy2Label) params.set('buy2l', String(item.Buy2Label).slice(0, 24));
  }
  if (Number.isFinite(buy3Num) && buy3Num > 0) {
    params.set('buy3', String(buy3Num));
    if (item.Buy3Label) params.set('buy3l', String(item.Buy3Label).slice(0, 24));
  }
  const filledBuysCount = Array.isArray(evalInfo?.filledBuys) ? evalInfo.filledBuys.length : 0;
  if (
    preferAvgForMm &&
    hasMultiBuy &&
    filledBuysCount > 1 &&
    Number.isFinite(evalInfo?.effectiveAvg) &&
    evalInfo.effectiveAvg > 0
  ) {
    params.set('avg', String(evalInfo.effectiveAvg));
  }
  const tp2Num = parsePrice(item.TP2);
  const tp3Num = parsePrice(item.TP3);
  if (Number.isFinite(tpNum) && tpNum > 0) params.set('tp', String(tpNum));
  if (Number.isFinite(tp2Num) && tp2Num > 0) {
    params.set('tp2', String(tp2Num));
    if (item.TP2Label) params.set('tp2l', String(item.TP2Label).slice(0, 24));
  }
  if (Number.isFinite(tp3Num) && tp3Num > 0) {
    params.set('tp3', String(tp3Num));
    if (item.TP3Label) params.set('tp3l', String(item.TP3Label).slice(0, 24));
  }
  if (Number.isFinite(slNum) && slNum > 0) params.set('sl', String(slNum));
  if (evalInfo?.bepActive === true || evalInfo?.autoBepActive === true) {
    params.set('bep', '1');
    if (Number.isFinite(evalInfo?.bepPrice) && evalInfo.bepPrice > 0) {
      params.set('bepp', String(evalInfo.bepPrice));
    }
  }
  if (quote && Number.isFinite(quote.price) && quote.price > 0) {
    params.set('price', String(quote.price));
  }
  if (targetTab) {
    params.set('tab', targetTab);
  } else if (hasMultiBuy) {
    params.set('tab', 'average-down');
  }
  return `./kalkulator?${params.toString()}`;
}

function formatHoldingDaysLabel(days) {
  if (!Number.isFinite(days) || days < 0) return '-';
  if (days < 1) {
    const hours = days * 24;
    if (hours < 1) return '<1 jam';
    return `${Math.round(hours)} jam`;
  }
  return `${days.toFixed(1)} hari`;
}

function formatDrawdownPct(val) {
  if (!Number.isFinite(val)) return '-';
  if (Math.abs(val) < 0.05) return '0.0%';
  return `${val.toFixed(1)}%`;
}

function renderWinratePanel(evaluatedScope) {
  lastWinrateScope = Array.isArray(evaluatedScope) ? evaluatedScope : [];
  if (!dom.winratePanel) return;

  const riskPrefs = readCalculatorRiskPrefs();
  const heatLimits = readHeatLimits();
  const stats = calculateWinrateStats(lastWinrateScope, {
    ...riskPrefs,
    warnHeatPct: heatLimits.warnPct,
    maxHeatPct: heatLimits.maxPct,
  });
  lastRenderedStats = stats;
  const calcMode = getPerfCalcMode();
  const isCompoundMode = calcMode === 'compound';
  const modeShort = isCompoundMode ? 'Cmpd' : 'Sum';
  const modeLabel = isCompoundMode ? 'Compound' : 'Sum';

  const hasClosed = stats.totalClosed > 0;
  const hasDecisive = Number.isFinite(stats.winRatePct);
  const bepCount = Number(stats.bepCount || 0);
  const holdNoBuy1Count = Number(stats.holdLockedNoBuy1Count || 0);
  const winRateLabel = hasDecisive ? `${stats.winRatePct.toFixed(1)}%` : '-';
  const lossRateLabel = Number.isFinite(stats.lossRatePct) ? `${stats.lossRatePct.toFixed(1)}%` : '-';
  const winBarWidth = hasClosed ? (stats.winCount / stats.totalClosed) * 100 : 0;
  const bepBarWidth = hasClosed ? (bepCount / stats.totalClosed) * 100 : 0;
  const lossBarWidth = hasClosed ? (stats.lossCount / stats.totalClosed) * 100 : 0;

  const headlineClass = !hasDecisive
    ? 'is-muted'
    : stats.winRatePct >= 50
      ? 'is-win'
      : 'is-loss';

  const pfLabel =
    stats.profitFactor === null
      ? '-'
      : stats.profitFactor === Infinity
        ? '∞'
        : stats.profitFactor.toFixed(2);
  const pfClass =
    stats.profitFactor === null
      ? 'is-muted'
      : stats.profitFactor === Infinity || stats.profitFactor >= 1.5
        ? 'c-success'
        : stats.profitFactor >= 1
          ? 'c-warn'
          : 'c-danger';
  const pfSub =
    Number.isFinite(stats.grossProfitPct) && Number.isFinite(stats.grossLossPct)
      ? `+${stats.grossProfitPct.toFixed(1)}% ÷ -${stats.grossLossPct.toFixed(1)}%`
      : 'Belum ada closed';

  const activeNetVal = isCompoundMode ? stats.netCompoundPct : stats.netReturnPct;
  const altNetVal = isCompoundMode ? stats.netReturnPct : stats.netCompoundPct;
  const altModeShort = isCompoundMode ? 'Sum' : 'Cmpd';
  const hasNet = Number.isFinite(activeNetVal);
  const netLabel = formatShortSignedPct(activeNetVal);
  const netClass = !hasNet
    ? ''
    : activeNetVal >= 0
      ? 'c-success'
      : 'c-danger';
  const netCardClass = !hasNet
    ? ''
    : activeNetVal >= 0
      ? 'is-positive'
      : 'is-negative';
  const netSub = hasNet
    ? `${altModeShort} ${formatShortSignedPct(altNetVal)}${Number.isFinite(stats.expectancyPct) ? ` • Exp ${formatShortSignedPct(stats.expectancyPct)}` : ''}`
    : 'Belum ada closed';

  const activeDdVal = isCompoundMode ? stats.maxDrawdownCompoundPct : stats.maxDrawdownSumPct;
  const altDdVal = isCompoundMode ? stats.maxDrawdownSumPct : stats.maxDrawdownCompoundPct;
  const ddLabel = formatDrawdownPct(activeDdVal);
  const ddClass = !Number.isFinite(activeDdVal)
    ? 'is-muted'
    : activeDdVal < -0.05
      ? 'c-danger'
      : 'c-success';
  const ddSub = Number.isFinite(altDdVal)
    ? `${altModeShort} ${formatDrawdownPct(altDdVal)}`
    : 'Belum ada closed';

  const hasHoldAvg = Number.isFinite(stats.avgHoldingDays);
  const holdAvgLabel = hasHoldAvg ? formatHoldingDaysLabel(stats.avgHoldingDays) : '-';
  const holdAvgSub = hasHoldAvg
    ? `${stats.holdingDaysCount}/${stats.totalClosed} closed (Buy 1 → Hit)`
    : hasClosed
      ? 'Belum ada jejak Buy 1'
      : 'Belum ada closed';
  const holdAvgClass = hasHoldAvg ? '' : 'is-muted';

  const ongoingTitle = holdNoBuy1Count > 0
    ? `Lihat sinyal aktif (${holdNoBuy1Count} Hold dikunci manual tanpa jejak Buy 1 — tidak ikut + Floating di grafik)`
    : 'Lihat sinyal aktif';
  const holdNoBuy1NoteHtml = holdNoBuy1Count > 0
    ? `<span class="winrate-stat-note" title="Sinyal Hold yang dikunci manual tanpa riwayat Buy 1 tidak masuk kurva + Floating grafik">${holdNoBuy1Count} tanpa Buy 1</span>`
    : '';

  const scopeLabel = state.onlyWatchlist ? '★ Watchlist' : 'Semua Sinyal';
  const scopeClass = state.onlyWatchlist ? 'winrate-scope is-watchlist' : 'winrate-scope';
  const headlineSub = hasClosed
    ? `${stats.winCount} TP • ${bepCount} BEP • ${stats.lossCount} Full SL (${stats.totalClosed} Closed)`
    : 'Belum ada sinyal closed (TP / SL)';

  const barSegments = hasClosed
    ? [
        stats.winCount > 0
          ? `<div class="winrate-bar-seg winrate-bar-tp" style="flex: ${winBarWidth.toFixed(2)} 1 0%"></div>`
          : '',
        bepCount > 0
          ? `<div class="winrate-bar-seg winrate-bar-bep" style="flex: ${bepBarWidth.toFixed(2)} 1 0%"></div>`
          : '',
        stats.lossCount > 0
          ? `<div class="winrate-bar-seg winrate-bar-sl" style="flex: ${lossBarWidth.toFixed(2)} 1 0%"></div>`
          : '',
      ].join('')
    : '';

  const chevronIcon = `<svg class="winrate-stat-arrow" viewBox="0 0 16 16" width="11" height="11" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 3.5l4.5 4.5L6 12.5"/></svg>`;

  const isArchivedTab = state.currentTab === 'Archived';
  const isStoplossTab = state.currentTab === 'Stoploss';
  const isActiveTab = state.currentTab === 'Active';

  dom.winratePanel.innerHTML = `
    <div class="winrate-card">
      <div class="winrate-head">
        <div class="winrate-title-wrap">
          <span class="winrate-title-icon ${headlineClass}" aria-hidden="true">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
              <circle cx="12" cy="12" r="8.5" />
              <circle cx="12" cy="12" r="4.5" />
              <circle cx="12" cy="12" r="1.2" fill="currentColor" stroke="none" />
            </svg>
          </span>
          <div class="winrate-title-group">
            <div class="winrate-title-row">
              <span class="winrate-title">Winrate Performance</span>
              <span class="${scopeClass}">${escapeHtml(scopeLabel)}</span>
            </div>
            <span class="winrate-subtitle">${escapeHtml(headlineSub)}</span>
          </div>
        </div>
        <div class="winrate-headline ${headlineClass}" aria-label="Winrate ${escapeHtml(winRateLabel)}">
          <span class="winrate-pct">${escapeHtml(winRateLabel)}</span>
          <span class="winrate-pct-label">Winrate</span>
        </div>
      </div>

      <div class="winrate-bar-block">
        <div class="winrate-bar-track ${hasClosed ? '' : 'is-empty'}" role="img" aria-label="Rasio TP ${escapeHtml(winRateLabel)}, BEP ${bepCount}, dibanding Full SL ${escapeHtml(lossRateLabel)}">
          ${barSegments}
        </div>
        <div class="winrate-bar-legend">
          <span class="legend-item"><span class="legend-dot is-tp"></span>TP <strong>${escapeHtml(winRateLabel)}</strong></span>
          ${bepCount > 0 ? `<span class="legend-item"><span class="legend-dot is-bep"></span>BEP <strong>${bepCount}</strong></span>` : ''}
          <span class="legend-item"><span class="legend-dot is-sl"></span>Full SL <strong>${escapeHtml(lossRateLabel)}</strong></span>
        </div>
      </div>

      <div class="winrate-stats-grid">
        <button type="button" class="winrate-stat winrate-stat--tp ${isArchivedTab ? 'is-selected' : ''}" data-goto-tab="Archived" aria-pressed="${isArchivedTab}" title="Lihat daftar sinyal Target Archived">
          <span class="winrate-stat-top">
            <span class="winrate-stat-label"><span class="winrate-stat-dot is-tp" aria-hidden="true"></span>Hit Archived</span>
            ${chevronIcon}
          </span>
          <span class="winrate-stat-val c-success">${stats.winCount} <small>(${escapeHtml(winRateLabel)})</small></span>
          <span class="winrate-stat-sub">${stats.avgWinPct !== null ? `Avg TP ${escapeHtml(formatShortSignedPct(stats.avgWinPct))}` : 'Belum ada TP'}</span>
        </button>

        <button type="button" class="winrate-stat winrate-stat--sl ${isStoplossTab ? 'is-selected' : ''}" data-goto-tab="Stoploss" aria-pressed="${isStoplossTab}" title="Lihat daftar sinyal Hit Stoploss & Closed BEP">
          <span class="winrate-stat-top">
            <span class="winrate-stat-label"><span class="winrate-stat-dot is-sl" aria-hidden="true"></span>Full SL</span>
            ${chevronIcon}
          </span>
          <span class="winrate-stat-val c-danger">${stats.lossCount} <small>(${escapeHtml(lossRateLabel)})</small></span>
          <span class="winrate-stat-sub">${stats.avgLossPct !== null ? `Avg SL ${escapeHtml(formatShortSignedPct(stats.avgLossPct))}` : 'Belum ada SL'}${bepCount > 0 ? ` • ${bepCount} BEP` : ''}</span>
        </button>

        <button type="button" class="winrate-stat winrate-stat--active ${isActiveTab ? 'is-selected' : ''}" data-goto-tab="Active" aria-pressed="${isActiveTab}" title="${escapeHtml(ongoingTitle)}">
          <span class="winrate-stat-top">
            <span class="winrate-stat-label"><span class="winrate-stat-dot is-active" aria-hidden="true"></span>Ongoing</span>
            ${chevronIcon}
          </span>
          <span class="winrate-stat-val c-primary">${stats.activeCount} <small>/ ${stats.totalSignals}</small></span>
          <span class="winrate-stat-sub">${stats.ongoingCount} Ongoing • ${stats.holdCount} Hold</span>
          ${holdNoBuy1NoteHtml}
        </button>

        <div class="winrate-stat winrate-stat--static ${netCardClass}" title="Akumulasi return mode ${escapeHtml(modeLabel)} (${escapeHtml(netLabel)}) disinkronkan dengan toggle grafik performa. Alt ${escapeHtml(altModeShort)}: ${escapeHtml(formatShortSignedPct(altNetVal))}.">
          <span class="winrate-stat-top">
            <span class="winrate-stat-label"><span class="winrate-stat-dot is-net" aria-hidden="true"></span>Net Return</span>
            <span class="winrate-metric-mode">${escapeHtml(modeShort)}</span>
          </span>
          <span class="winrate-stat-val ${netClass}">${escapeHtml(netLabel)}</span>
          <span class="winrate-stat-sub">${escapeHtml(netSub)}</span>
        </div>
      </div>

      <div class="winrate-metrics-strip" role="group" aria-label="Metrik Risiko & Durasi Holding">
        <div class="winrate-metric" title="Penurunan maksimum dari puncak ke lembah kurva closed secara kronologis (mode ${escapeHtml(modeLabel)}). Alt ${escapeHtml(altModeShort)}: ${escapeHtml(formatDrawdownPct(altDdVal))}.">
          <div class="winrate-metric-top">
            <span class="winrate-metric-label">Max Drawdown</span>
            <span class="winrate-metric-mode">${escapeHtml(modeShort)}</span>
          </div>
          <span class="winrate-metric-val ${ddClass}">${escapeHtml(ddLabel)}</span>
          <span class="winrate-metric-sub">${escapeHtml(ddSub)}</span>
        </div>

        <div class="winrate-metric" title="Profit Factor = Total Gain % ÷ Total Loss % dari seluruh trade closed.">
          <div class="winrate-metric-top">
            <span class="winrate-metric-label">Profit Factor</span>
          </div>
          <span class="winrate-metric-val ${pfClass}">${escapeHtml(pfLabel)}</span>
          <span class="winrate-metric-sub">${escapeHtml(pfSub)}</span>
        </div>

        <div class="winrate-metric" title="Rata-rata durasi menahan posisi dari waktu Buy 1 tersentuh (buy1HitAt) hingga closed (hitAt).">
          <div class="winrate-metric-top">
            <span class="winrate-metric-label">Avg Holding</span>
          </div>
          <span class="winrate-metric-val ${holdAvgClass}">${escapeHtml(holdAvgLabel)}</span>
          <span class="winrate-metric-sub">${escapeHtml(holdAvgSub)}</span>
        </div>
      </div>

      ${(() => {
        const rCount = Number(stats.rCount) || 0;
        const avgRVal = stats.avgR;
        const totalRVal = stats.totalR;
        const avgRLabel = Number.isFinite(avgRVal) ? formatSignedR(avgRVal) : '-';
        const avgRClass = !Number.isFinite(avgRVal)
          ? ''
          : avgRVal > 1e-6
            ? 'is-good'
            : avgRVal < -1e-6
              ? 'is-bad'
              : '';
        const avgRSub = rCount > 0
          ? `Total ${formatSignedR(totalRVal)} • ${rCount}/${stats.totalClosed} ber-SL`
          : 'Belum ada trade closed ber-SL';
        const rTooltipParts = ['R-Multiple = Realisasi ÷ Risiko Awal SL (hanya trade dengan SL valid di sisi rugi).'];
        if (Number.isFinite(stats.avgWinR)) rTooltipParts.push(`Avg Win: ${formatSignedR(stats.avgWinR)}`);
        if (Number.isFinite(stats.avgLossR)) rTooltipParts.push(`Avg Loss: ${formatSignedR(stats.avgLossR)}`);
        if (Number.isFinite(stats.bestR)) rTooltipParts.push(`Best: ${formatSignedR(stats.bestR)}`);
        if (Number.isFinite(stats.worstR)) rTooltipParts.push(`Worst: ${formatSignedR(stats.worstR)}`);

        const curType = stats.currentStreakType;
        const curCnt = Number(stats.currentStreakCount) || 0;
        const curStreakLabel = curCnt > 0 && curType ? `${curCnt}${curType === 'win' ? 'W' : 'L'}` : '-';
        const curStreakClass = curCnt > 0 && curType === 'win' ? 'is-good' : (curCnt > 0 && curType === 'loss' ? 'is-bad' : '');
        const maxWin = Number(stats.maxWinStreak) || 0;
        const maxLoss = Number(stats.maxLossStreak) || 0;
        const bestWorstLabel = stats.decisiveClosed > 0 ? `${maxWin}W / ${maxLoss}L` : '-';

        return `
      <div class="winrate-analytics-strip" role="group" aria-label="R-Multiple dan Streak">
        <div class="winrate-metric" title="${escapeHtml(rTooltipParts.join(' • '))}">
          <div class="winrate-metric-top">
            <span class="winrate-metric-label">Avg R</span>
            <span class="winrate-metric-mode">EXP</span>
          </div>
          <span class="winrate-metric-val ${avgRClass}">${escapeHtml(avgRLabel)}</span>
          <span class="winrate-metric-sub">${escapeHtml(avgRSub)}</span>
        </div>

        <div class="winrate-metric" title="Streak Win/Loss beruntun saat ini secara kronologis. Trade Closed BEP bersifat netral.">
          <div class="winrate-metric-top">
            <span class="winrate-metric-label">Streak Aktif</span>
          </div>
          <span class="winrate-metric-val ${curStreakClass}">${escapeHtml(curStreakLabel)}</span>
          <span class="winrate-metric-sub">${curCnt > 0 ? (curType === 'win' ? 'Win beruntun' : 'Loss beruntun') : 'BEP netral'}</span>
        </div>

        <div class="winrate-metric" title="Rekor kemenangan (W) dan kekalahan (L) beruntun terpanjang dalam riwayat tertutup.">
          <div class="winrate-metric-top">
            <span class="winrate-metric-label">Rekor W / L</span>
          </div>
          <span class="winrate-metric-val">${escapeHtml(bestWorstLabel)}</span>
          <span class="winrate-metric-sub">Maks Win / Loss beruntun</span>
        </div>
      </div>`;
      })()}

      ${(() => {
        const months = Array.isArray(stats.monthlyBreakdown) ? stats.monthlyBreakdown : [];
        if (stats.totalClosed === 0 && months.length === 0) return '';
        const visibleMonths = months.slice(-12);
        const isCompound = isCompoundMode;
        const getMonthNet = (m) => (isCompound ? m.netCompoundPct : m.netSumPct);
        const absVals = visibleMonths
          .map((m) => Math.abs(Number(getMonthNet(m))))
          .filter((v) => Number.isFinite(v) && v > 0);
        const maxAbs = absVals.length > 0 ? Math.max(...absVals) : 1;
        const chevron = monthlyPanelOpen ? '▾' : '▸';
        const summaryChip = months.length > 0
          ? `${months.length} bln • ${escapeHtml(modeShort)}`
          : 'Tanpa tanggal';

        const barsHtml = visibleMonths.length > 0
          ? `<div class="monthly-bars-grid" role="list" aria-label="Performa closed per bulan">
              ${visibleMonths.map((m) => {
                const netVal = getMonthNet(m);
                const hasVal = Number.isFinite(netVal);
                const isPos = hasVal && netVal > 1e-9;
                const isNeg = hasVal && netVal < -1e-9;
                const ratio = hasVal ? Math.max(8, Math.min(100, (Math.abs(netVal) / maxAbs) * 100)) : 0;
                const toneClass = isPos ? 'is-pos' : (isNeg ? 'is-neg' : 'is-flat');
                const activeClass = state.monthFilter === m.monthKey ? ' is-active' : '';
                const valLabel = hasVal ? formatShortSignedPct(netVal) : '-';
                const wrText = Number.isFinite(m.winRatePct) ? `${m.winRatePct.toFixed(0)}%` : '-';
                const rText = Number.isFinite(m.avgR) ? ` | Avg ${formatSignedR(m.avgR)}` : '';
                const tip = `${m.label}: ${m.winCount} TP • ${m.bepCount} BEP • ${m.lossCount} SL | WR ${wrText} | ${modeShort} ${valLabel}${rText} — Klik untuk filter bulan`;
                return `<button type="button" class="monthly-bar-btn ${toneClass}${activeClass}" data-month-jump="${escapeHtml(m.monthKey)}" data-month-win="${m.winCount}" data-month-loss="${m.lossCount}" title="${escapeHtml(tip)}" role="listitem">
                  <span class="monthly-bar-val">${escapeHtml(valLabel)}</span>
                  <span class="monthly-bar-stage" aria-hidden="true">
                    <span class="monthly-bar-half is-top">
                      ${isPos ? `<span class="monthly-bar-fill is-pos" style="height: ${ratio.toFixed(1)}%"></span>` : ''}
                    </span>
                    <span class="monthly-bar-axis"></span>
                    <span class="monthly-bar-half is-bot">
                      ${isNeg ? `<span class="monthly-bar-fill is-neg" style="height: ${ratio.toFixed(1)}%"></span>` : ''}
                    </span>
                  </span>
                  <span class="monthly-bar-lbl">${escapeHtml(m.shortLabel)}</span>
                  <span class="monthly-bar-cnt">${m.winCount}/${m.bepCount}/${m.lossCount}</span>
                </button>`;
              }).join('')}
            </div>`
          : '<div class="monthly-empty">Belum ada trade closed bertanggal valid untuk dikelompokkan per bulan.</div>';

        const undatedNote = stats.undatedClosedCount > 0
          ? `<div class="monthly-note">${stats.undatedClosedCount} trade closed tidak memiliki tanggal valid.</div>`
          : '';
        const legendNote = visibleMonths.length > 0
          ? `<div class="monthly-note">Format hitungan: TP/BEP/SL • Klik batang bulan untuk filter kartu</div>`
          : '';

        return `
      <div class="monthly-panel" role="region" aria-label="Rekap Bulanan">
        <button type="button" class="monthly-panel-head" data-monthly-action="toggle" aria-expanded="${monthlyPanelOpen ? 'true' : 'false'}">
          <span class="monthly-panel-title-wrap">
            <span class="monthly-panel-title">Rekap Bulanan</span>
            <span class="monthly-panel-chip">${summaryChip}</span>
          </span>
          <span class="monthly-panel-caret" aria-hidden="true">${chevron}</span>
        </button>
        ${monthlyPanelOpen ? `<div class="monthly-panel-body">${barsHtml}${undatedNote}${legendNote}</div>` : ''}
      </div>`;
      })()}

      ${(() => {
        const heatPct = Number.isFinite(stats.portfolioHeatPct) ? stats.portfolioHeatPct : 0;
        const heatRp = Number.isFinite(stats.portfolioHeatRp) ? stats.portfolioHeatRp : 0;
        const heatLevel = stats.heatLevel || 'idle';
        const warnPct = Number.isFinite(stats.heatWarnPct) ? stats.heatWarnPct : DEFAULT_HEAT_LIMITS.warnPct;
        const maxPct = Number.isFinite(stats.heatMaxPct) ? stats.heatMaxPct : DEFAULT_HEAT_LIMITS.maxPct;
        const scaleMax = Number.isFinite(stats.heatScaleMaxPct) && stats.heatScaleMaxPct > 0 ? stats.heatScaleMaxPct : 12;
        const heatBarWidth = Math.min(100, Math.max(0, (heatPct / scaleMax) * 100));
        const warnTickPct = Math.min(100, Math.max(0, (warnPct / scaleMax) * 100));
        const maxTickPct = Math.min(100, Math.max(0, (maxPct / scaleMax) * 100));
        const showWarnLabel = warnTickPct >= 14 && (maxTickPct - warnTickPct) >= 16 && warnTickPct <= 72;
        const showMaxLabel = maxTickPct >= 22 && maxTickPct <= 86;
        const warnLabelStr = `${formatPctBadge(warnPct)}%`;
        const maxLabelStr = `${formatPctBadge(maxPct)}%`;
        const scaleMaxStr = `${formatPctBadge(scaleMax)}%+`;
        const hasActivePositions = Array.isArray(stats.heatBreakdown) && stats.heatBreakdown.length > 0;

        const heatBadgeText =
          heatLevel === 'idle'
            ? 'Belum Aktif'
            : heatLevel === 'high'
              ? `Melebihi Maks (>${maxLabelStr})`
              : heatLevel === 'warn'
                ? `Waspada (${formatPctBadge(warnPct)}–${maxLabelStr})`
                : stats.activeAtRiskCount === 0 && stats.activeBepProtectedCount > 0
                  ? 'Aman (BEP)'
                  : `Aman (≤${warnLabelStr})`;

        const metaParts = [];
        if (stats.activeFilledCount === 0) {
          metaParts.push('0 posisi filled');
        } else if (stats.activeBepProtectedCount > 0) {
          metaParts.push(`${stats.activeAtRiskCount} berisiko • ${stats.activeBepProtectedCount} BEP (0%)`);
        } else {
          metaParts.push(`${stats.activeFilledCount} filled`);
        }
        if (stats.activeWaitingCount > 0) {
          metaParts.push(
            stats.staleWaitingCount > 0
              ? `${stats.activeWaitingCount} menunggu (${stats.staleWaitingCount} stale)`
              : `${stats.activeWaitingCount} menunggu entry`
          );
        }
        if (Number.isFinite(stats.avgFilledSlPct) && stats.activeAtRiskCount > 0) {
          metaParts.push(`Avg SL -${stats.avgFilledSlPct.toFixed(1)}%`);
        }
        if (stats.activeMissingSlCount > 0) {
          metaParts.push(`${stats.activeMissingSlCount} tanpa SL`);
        }
        if (!stats.heatOverLimit && stats.activeFilledCount > 0 && Number.isFinite(stats.heatRemainingPct)) {
          metaParts.push(`Sisa ${stats.heatRemainingPct.toFixed(1)}%`);
        }

        const heatBasisText = `${formatPctBadge(stats.heatRiskPct)}% × ${formatRupiahCompact(stats.heatEquity)}`;
        const heatBreakdownLines = (stats.heatBreakdown || []).slice(0, 12).map((b) => {
          if (!b.isFilled) return `${b.ticker}: Menunggu Buy 1`;
          if (b.isBepProtected) return `${b.ticker}: Proteksi BEP (0%)`;
          const slPart = Number.isFinite(b.slRiskPct) ? `SL -${b.slRiskPct.toFixed(1)}%` : 'tanpa SL';
          return `${b.ticker}: ${slPart} (risiko ${formatPctBadge(b.riskPctAlloc)}%)`;
        });
        if ((stats.heatBreakdown || []).length > 12) {
          heatBreakdownLines.push(`+${stats.heatBreakdown.length - 12} sinyal lainnya`);
        }
        const heatTooltip = [
          `Portfolio Heat = ${stats.activeAtRiskCount} posisi filled non-BEP × ${heatBasisText} = ${heatPct.toFixed(1)}% (${formatRupiahCompact(heatRp)}).`,
          `Batas kustom aktif: Waspada ${warnLabelStr} • Maks ${maxLabelStr}.`,
          stats.heatOverLimit
            ? `Peringatan: melewati batas maks sebesar +${stats.heatExcessPct.toFixed(1)}%.`
            : `Sisa kuota risiko sebelum batas maks: ${Number(stats.heatRemainingPct || 0).toFixed(1)}% (${formatRupiahCompact(stats.heatRemainingRp || 0)}).`,
          stats.activeWaitingCount > 0
            ? `Potensi tambahan jika ${stats.activeWaitingCount} sinyal menunggu terisi: +${Number(stats.potentialWaitingHeatPct || 0).toFixed(1)}%.`
            : '',
          Number.isFinite(stats.filledSlSumPct) && stats.activeAtRiskCount > 0
            ? `Akumulasi jarak SL posisi filled: -${stats.filledSlSumPct.toFixed(1)}%.`
            : '',
          heatBreakdownLines.length > 0 ? `Detail: ${heatBreakdownLines.join(' | ')}` : '',
        ].filter(Boolean).join('\n');

        const alertHtml = stats.heatOverLimit
          ? `<div class="portfolio-heat-limit-alert" role="alert">
              <strong>Melebihi batas maks ${escapeHtml(maxLabelStr)}</strong> (+${stats.heatExcessPct.toFixed(1)}% / ${escapeHtml(formatRupiahCompact((stats.heatExcessPct / 100) * stats.heatEquity))}). Pertimbangkan menahan entry baru atau menaikkan SL ke BEP.
            </div>`
          : '';

        const settingsHtml = heatSettingsOpen
          ? `<div class="portfolio-heat-settings" role="region" aria-label="Pengaturan batas Portfolio Heat">
              <div class="portfolio-heat-settings-grid">
                <label class="portfolio-heat-field">
                  <span>Batas Waspada (%)</span>
                  <input type="number" inputmode="decimal" step="0.5" min="0.5" max="99.5" data-heat-input="warn" value="${escapeHtml(formatPctBadge(warnPct))}" />
                </label>
                <label class="portfolio-heat-field">
                  <span>Batas Maks (%)</span>
                  <input type="number" inputmode="decimal" step="0.5" min="1" max="100" data-heat-input="max" value="${escapeHtml(formatPctBadge(maxPct))}" />
                </label>
              </div>
              <div class="portfolio-heat-presets">
                ${HEAT_LIMIT_PRESETS.map((p) => {
                  const isActive = Math.abs(p.warnPct - warnPct) < 1e-6 && Math.abs(p.maxPct - maxPct) < 1e-6;
                  return `<button type="button" class="portfolio-heat-preset${isActive ? ' is-active' : ''}" data-heat-preset="${p.warnPct},${p.maxPct}">${escapeHtml(p.label)}</button>`;
                }).join('')}
              </div>
              <div class="portfolio-heat-settings-actions">
                <span class="portfolio-heat-settings-note">Disimpan di perangkat ini • Waspada &lt; Maks</span>
                <div class="portfolio-heat-settings-btns">
                  <button type="button" class="portfolio-heat-settings-btn is-primary" data-heat-action="save-limits">Simpan</button>
                  <button type="button" class="portfolio-heat-settings-btn" data-heat-action="reset-limits">Reset</button>
                  <button type="button" class="portfolio-heat-settings-btn" data-heat-action="close-settings">Tutup</button>
                </div>
              </div>
            </div>`
          : '';

        return `
      <div class="portfolio-heat-strip is-${escapeHtml(heatLevel)}" role="region" aria-label="Portfolio Heat posisi aktif">
        <div class="portfolio-heat-head">
          <div class="portfolio-heat-title-wrap" title="${escapeHtml(heatTooltip)}">
            <span class="portfolio-heat-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round">
                <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/>
                <path d="M12 8v4M12 16h.01"/>
              </svg>
            </span>
            <span class="portfolio-heat-title">Portfolio Heat</span>
            <span class="portfolio-heat-badge is-${escapeHtml(heatLevel)}">${escapeHtml(heatBadgeText)}</span>
          </div>
          <div class="portfolio-heat-value-wrap" title="${escapeHtml(heatTooltip)}">
            <span class="portfolio-heat-pct">${heatPct.toFixed(1)}%</span>
            <span class="portfolio-heat-rp">${escapeHtml(formatRupiahCompact(heatRp))}</span>
          </div>
        </div>

        <div class="portfolio-heat-bar-wrap" aria-hidden="true">
          <div class="portfolio-heat-bar-track">
            <div class="portfolio-heat-bar-fill is-${escapeHtml(heatLevel)}" style="width: ${heatBarWidth.toFixed(1)}%"></div>
            <span class="portfolio-heat-tick" style="left: ${warnTickPct.toFixed(2)}%" title="Batas waspada ${escapeHtml(warnLabelStr)}"></span>
            <span class="portfolio-heat-tick is-high" style="left: ${maxTickPct.toFixed(2)}%" title="Batas maks ${escapeHtml(maxLabelStr)}"></span>
          </div>
          <div class="portfolio-heat-scale portfolio-heat-scale-rel">
            <span class="portfolio-heat-tick-label is-start">0%</span>
            ${showWarnLabel ? `<span class="portfolio-heat-tick-label is-mid" style="left: ${warnTickPct.toFixed(2)}%">${escapeHtml(warnLabelStr)}</span>` : ''}
            ${showMaxLabel ? `<span class="portfolio-heat-tick-label is-mid is-max" style="left: ${maxTickPct.toFixed(2)}%">${escapeHtml(maxLabelStr)}</span>` : ''}
            <span class="portfolio-heat-tick-label is-end">${escapeHtml(scaleMaxStr)}</span>
          </div>
        </div>

        ${alertHtml}

        <div class="portfolio-heat-foot">
          <span class="portfolio-heat-meta">${escapeHtml(metaParts.join(' • '))}</span>
          <div class="portfolio-heat-actions">
            <button type="button" class="portfolio-heat-btn${heatSettingsOpen ? ' is-active' : ''}" data-heat-action="toggle-settings" aria-expanded="${heatSettingsOpen ? 'true' : 'false'}" title="Atur batas waspada &amp; maks Portfolio Heat">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="4" y1="21" x2="4" y2="14"/><line x1="4" y1="10" x2="4" y2="3"/>
                <line x1="12" y1="21" x2="12" y2="12"/><line x1="12" y1="8" x2="12" y2="3"/>
                <line x1="20" y1="21" x2="20" y2="16"/><line x1="20" y1="12" x2="20" y2="3"/>
                <line x1="1" y1="14" x2="7" y2="14"/><line x1="9" y1="8" x2="15" y2="8"/><line x1="17" y1="16" x2="23" y2="16"/>
              </svg>
              <span>Batas</span>
            </button>
            <button type="button" class="portfolio-heat-btn" data-heat-action="export-csv" ${hasActivePositions ? '' : 'disabled'} title="Ekspor posisi aktif &amp; rincian risiko ke CSV">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="7 10 12 15 17 10"/>
                <line x1="12" y1="15" x2="12" y2="3"/>
              </svg>
              <span>CSV</span>
            </button>
            <button type="button" class="portfolio-heat-btn" data-heat-action="copy-summary" ${hasActivePositions ? '' : 'disabled'} title="Salin ringkasan teks posisi aktif &amp; Portfolio Heat">
              <svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>
                <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>
              </svg>
              <span>Salin</span>
            </button>
            <a class="portfolio-heat-link" href="./kalkulator#money-management" title="Ubah modal &amp; % risiko per trade di Kalkulator Saham">
              <span>${escapeHtml(heatBasisText)} • Atur →</span>
            </a>
          </div>
        </div>

        ${settingsHtml}
      </div>`;
      })()}
    </div>
  `;
}

function getDemoQuoteFor(item, symbol) {
  if (DEMO_QUOTES[symbol]) {
    return {
      symbol,
      ...DEMO_QUOTES[symbol],
      change: DEMO_QUOTES[symbol].price - DEMO_QUOTES[symbol].previousClose,
      changePct:
        ((DEMO_QUOTES[symbol].price - DEMO_QUOTES[symbol].previousClose) /
          DEMO_QUOTES[symbol].previousClose) *
        100,
      marketTime: Date.now(),
      hasDailyPrevClose: true,
      dailyPrevCloseSource: 'demo',
      dailyPrevCloseVerified: true,
      isDemo: true,
      rawCandles: []
    };
  }

  // Untuk sinyal custom di Mode Demo, gunakan harga sedikit di atas Entry agar simulasi realistis
  const entry = parsePrice(item.Entry);
  const base = Number.isFinite(entry) && entry > 0 ? entry : 1000;
  const price = base >= 100 ? Math.round(base * 1.015) : Number((base * 1.015).toFixed(2));
  const previousClose = base;
  const change = price - previousClose;
  return {
    symbol,
    currency: symbol.endsWith('.JK') ? 'IDR' : 'USD',
    price,
    previousClose,
    change,
    changePct: (change / previousClose) * 100,
    dayHigh: price,
    dayLow: base * 0.99,
    volume: 1250000,
    marketTime: Date.now(),
    hasDailyPrevClose: true,
    dailyPrevCloseSource: 'demo',
    dailyPrevCloseVerified: true,
    isDemo: true,
    rawCandles: []
  };
}

// ========================================================
// Kontrol Tampilan Admin (Buat / Hapus Target Sinyal)
// ========================================================
function applyAdminMode() {
  if (isAdminMode) {
    document.body.classList.add('role-admin');
    dom.firebaseAdminBtn?.removeAttribute('hidden');
    dom.addSignalBtn?.removeAttribute('hidden');
    dom.addSignalModal?.removeAttribute('hidden');
    dom.firebaseAdminModal?.removeAttribute('hidden');
    return;
  }

  document.body.classList.remove('role-admin');
  document.querySelectorAll('.admin-only').forEach((el) => el.remove());
  dom.firebaseAdminBtn = null;
  dom.firebaseAdminModal = null;
  dom.closeFirebaseAdminBtn = null;
  dom.fbLoginForm = null;
  dom.fbActionsPanel = null;
  if (canManageLocalUserSignals) {
    dom.addSignalBtn?.removeAttribute('hidden');
    dom.addSignalBtn?.setAttribute('title', 'Tambah Sinyal Pribadi (disimpan lokal di browser ini)');
    dom.addSignalBtn?.setAttribute('aria-label', 'Tambah Sinyal Pribadi');
    dom.addSignalModal?.removeAttribute('hidden');
    const titleEl = document.getElementById('addSignalTitle');
    if (titleEl) titleEl.textContent = 'Tambah Sinyal Pribadi (Lokal)';
    syncAddSignalModalCopy(true);
    if (dom.includeLocalInStatsToggle) {
      dom.includeLocalInStatsToggle.checked = readIncludeLocalInStats();
    }
    return;
  }

  dom.addSignalBtn?.remove();
  dom.addSignalModal?.remove();
  dom.addSignalBtn = null;
  dom.addSignalModal = null;
  dom.closeAddSignalBtn = null;
  dom.cancelAddSignalBtn = null;
  dom.addSignalForm = null;
}

// ========================================================
// Modals: Tambah Sinyal & Disclaimer
// ========================================================
const ADD_SIGNAL_SUB_ADMIN_HTML = 'Saat Firebase aktif &amp; login Admin, sinyal tersimpan real-time di Cloud Firestore. Saat harga Yahoo Finance menyentuh <strong>Take Profit</strong>, status otomatis berubah menjadi <strong>Target Archived</strong> dan pindah ke tab <strong>Archived</strong>. Saat menyentuh <strong>Stop Loss</strong>, status berubah menjadi <strong>Hit Stoploss</strong> dan pindah ke tab <strong>Stoploss</strong>.';
const ADD_SIGNAL_SUB_USER_LOCAL_HTML = 'Sinyal pribadi disimpan lokal di browser ini (tidak mengubah data publik). Saat harga Yahoo Finance menyentuh <strong>Take Profit</strong>, status otomatis menjadi <strong>Target Archived</strong>, dan saat menyentuh <strong>Stop Loss</strong> menjadi <strong>Hit Stoploss</strong>.';

function syncAddSignalModalCopy(isUserLocalMode) {
  if (!dom.addSignalSub) return;
  dom.addSignalSub.innerHTML = isUserLocalMode ? ADD_SIGNAL_SUB_USER_LOCAL_HTML : ADD_SIGNAL_SUB_ADMIN_HTML;
}

function syncStatusLockUI() {
  const lockEl = document.getElementById('inputStatusLocked');
  const badgeEl = document.getElementById('statusLockBadge');
  if (!lockEl) return;
  const locked = Boolean(lockEl.checked);
  const cardEl = lockEl.closest('.status-lock-card');
  lockEl.setAttribute('aria-checked', String(locked));
  cardEl?.classList.toggle('is-checked', locked);
  if (badgeEl) badgeEl.textContent = locked ? 'Terkunci' : 'Otomatis';
}

function syncAutoBepBadge() {
  const bepEl = document.getElementById('inputAutoBEP');
  const badgeEl = document.getElementById('autoBepBadge');
  const wrap = document.getElementById('autoBepCheckWrap');
  if (!bepEl) return;
  const isDisabled = Boolean(bepEl.disabled);
  const isChecked = !isDisabled && Boolean(bepEl.checked);
  bepEl.setAttribute('aria-disabled', String(isDisabled));
  bepEl.setAttribute('aria-checked', String(isChecked));
  wrap?.classList.toggle('is-checked', isChecked);
  if (badgeEl) {
    badgeEl.textContent = isDisabled ? 'Perlu TP 2/3' : (isChecked ? 'Aktif' : 'Nonaktif');
  }
}

function syncAutoBepAvailability() {
  const bepEl = document.getElementById('inputAutoBEP');
  const wrap = document.getElementById('autoBepCheckWrap');
  const hint = document.getElementById('autoBepHint');
  if (!bepEl) return;
  const tp2Raw = document.getElementById('inputTP2')?.value.trim() || '';
  const tp3Raw = document.getElementById('inputTP3')?.value.trim() || '';
  const tp2Num = tp2Raw ? parseFloat(tp2Raw) : NaN;
  const tp3Num = tp3Raw ? parseFloat(tp3Raw) : NaN;
  const hasMultiTp = (Number.isFinite(tp2Num) && tp2Num > 0) || (Number.isFinite(tp3Num) && tp3Num > 0);
  bepEl.disabled = !hasMultiTp;
  if (!hasMultiTp) bepEl.checked = false;
  wrap?.classList.toggle('is-disabled', !hasMultiTp);
  if (hint) hint.hidden = hasMultiTp;
  syncAutoBepBadge();
}

function setExtraTargetRowVisible(slot, visible) {
  const row = document.getElementById(`tp${slot}Row`);
  const btn = document.getElementById(`toggleTP${slot}Btn`);
  if (row) row.hidden = !visible;
  if (btn) btn.hidden = visible;
  if (!visible) {
    const valEl = document.getElementById(`inputTP${slot}`);
    const lblEl = document.getElementById(`inputTP${slot}Label`);
    if (valEl) valEl.value = '';
    if (lblEl) lblEl.value = '';
  }
  syncAutoBepAvailability();
}

function setExtraBuyRowVisible(slot, visible) {
  const row = document.getElementById(`buy${slot}Row`);
  const btn = document.getElementById(`toggleBuy${slot}Btn`);
  if (row) row.hidden = !visible;
  if (btn) btn.hidden = visible;
  if (!visible) {
    const valEl = document.getElementById(`inputBuy${slot}`);
    const lblEl = document.getElementById(`inputBuy${slot}Label`);
    if (valEl) valEl.value = '';
    if (lblEl) lblEl.value = '';
  }
}

function secToYmdWib(sec) {
  if (!Number.isFinite(sec)) return '';
  const d = new Date((sec + 7 * 3600) * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function ymdToDmy(ymd) {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : '';
}

function parsePeriodToRange(periodText) {
  const raw = String(periodText || '').trim();
  if (!raw) return { start: '', end: '' };
  const cleaned = raw.replace(/^(mulai|sejak)\s+/i, '').trim();
  const parts = cleaned.split(/\s+[-–]\s+/);
  const startSec = parts[0] ? parseStartTimestampSec({ StartDate: parts[0].trim() }) : null;
  const endSec = parts[1] ? parseStartTimestampSec({ StartDate: parts[1].trim() }) : null;
  return {
    start: startSec !== null ? secToYmdWib(startSec) : '',
    end: endSec !== null ? secToYmdWib(endSec) : ''
  };
}

function formatPeriodRange(startYmd, endYmd) {
  const s = ymdToDmy(startYmd);
  const e = ymdToDmy(endYmd);
  if (s && e) return `${s} - ${e}`;
  if (s) return s;
  if (e) return e;
  return '';
}

function syncPeriodInputs(fallbackText = '') {
  const startEl = document.getElementById('inputPeriodStart');
  const endEl = document.getElementById('inputPeriodEnd');
  const hiddenEl = document.getElementById('inputPeriod');
  const previewEl = document.getElementById('periodPreview');
  const clearBtn = document.getElementById('clearPeriodBtn');
  if (!startEl || !endEl || !hiddenEl) return;

  if (startEl.value || endEl.value) {
    hiddenEl.dataset.periodCleared = '';
  }

  endEl.min = startEl.value || '';
  startEl.max = endEl.value || '';
  const formatted = formatPeriodRange(startEl.value, endEl.value);
  hiddenEl.value = formatted;

  const isCleared = hiddenEl.dataset.periodCleared === '1';
  if (clearBtn) {
    clearBtn.hidden = !startEl.value && !endEl.value && (!fallbackText || isCleared);
  }
  if (previewEl) {
    if (formatted) {
      previewEl.textContent = `Tersimpan: ${formatted}`;
    } else if (fallbackText && !isCleared) {
      previewEl.textContent = `Saat ini: ${fallbackText}`;
    } else {
      previewEl.textContent = 'Format: 22/12/2026 - 25/12/2026';
    }
  }
}

function openAddSignalModal() {
  if (!canUseAddSignalModal || !dom.addSignalModal) return;
  state.editingSignalId = null;
  state.clonedFromId = null;
  hideAuditLogPanel();
  dom.addSignalForm?.reset();
  const editIdEl = document.getElementById('inputEditId');
  if (editIdEl) editIdEl.value = '';
  const isUserLocalMode = canManageLocalUserSignals && !isAdminMode;
  if (dom.addSignalTitle) {
    dom.addSignalTitle.textContent = isUserLocalMode ? 'Tambah Sinyal Pribadi (Lokal)' : 'Buat Target Sinyal';
  }
  syncAddSignalModalCopy(isUserLocalMode);
  if (dom.submitSignalBtn) {
    dom.submitSignalBtn.textContent = isUserLocalMode ? 'Simpan Sinyal Pribadi' : 'Simpan & Pantau Harga';
  }
  if (dom.resetOverrideBtn) dom.resetOverrideBtn.hidden = true;
  setExtraBuyRowVisible(2, false);
  setExtraBuyRowVisible(3, false);
  setExtraTargetRowVisible(2, false);
  setExtraTargetRowVisible(3, false);
  const statusEl = document.getElementById('inputStatus');
  if (statusEl) statusEl.value = 'Ongoing';
  const lockEl = document.getElementById('inputStatusLocked');
  if (lockEl) lockEl.checked = false;
  syncStatusLockUI();
  const autoBepEl = document.getElementById('inputAutoBEP');
  if (autoBepEl) autoBepEl.checked = false;
  syncAutoBepAvailability();
  const hiddenPeriodEl = document.getElementById('inputPeriod');
  if (hiddenPeriodEl) hiddenPeriodEl.dataset.periodCleared = '';
  syncPeriodInputs('');
  dom.addSignalModal.classList.add('open');
  syncBodyScrollLock();
  document.getElementById('inputTicker')?.focus();
}

function openEditSignalModal(item) {
  if (!canUseAddSignalModal || !dom.addSignalModal || !item) return;
  if (!isAdminMode && !item.isUserLocal) return;
  state.editingSignalId = item.id;
  state.clonedFromId = null;
  dom.addSignalForm?.reset();
  const editIdEl = document.getElementById('inputEditId');
  if (editIdEl) editIdEl.value = item.id || '';
  const isUserLocalMode = canManageLocalUserSignals && !isAdminMode;
  if (dom.addSignalTitle) {
    dom.addSignalTitle.textContent = isUserLocalMode
      ? `Edit Sinyal Pribadi ${item.Ticker || ''}`
      : `Edit Sinyal ${item.Ticker || ''}`;
  }
  syncAddSignalModalCopy(isUserLocalMode);
  if (dom.submitSignalBtn) dom.submitSignalBtn.textContent = 'Simpan Perubahan';
  if (dom.resetOverrideBtn) dom.resetOverrideBtn.hidden = !item.hasOverride;

  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
  setVal('inputTicker', item.Ticker || '');
  setVal('inputMarket', item.Market === 'RAW' ? 'RAW' : 'IDX');
  setVal('inputEntry', item.Entry || '');
  setVal('inputTP', item.TP || '');
  setVal('inputTP1Label', item.TP1Label || item.TPLabel || '');
  setVal('inputSL', item.SL || '');
  const hiddenPeriodEl = document.getElementById('inputPeriod');
  if (hiddenPeriodEl) hiddenPeriodEl.dataset.periodCleared = '';
  const { start: pStart, end: pEnd } = parsePeriodToRange(item.Period || '');
  setVal('inputPeriodStart', pStart);
  setVal('inputPeriodEnd', pEnd);
  syncPeriodInputs(item.Period || '');
  setVal('inputAnalysis', item.Analysis || '');
  setVal('inputStatus', normalizeSignalStatus(item.Status));
  const lockEl = document.getElementById('inputStatusLocked');
  if (lockEl) lockEl.checked = Boolean(item.StatusLocked);
  syncStatusLockUI();

  const hasBuy2 = Boolean(item.Buy2 && String(item.Buy2).trim() !== '');
  const hasBuy3 = Boolean(item.Buy3 && String(item.Buy3).trim() !== '');
  setExtraBuyRowVisible(2, hasBuy2);
  setExtraBuyRowVisible(3, hasBuy3);
  if (hasBuy2) {
    setVal('inputBuy2', item.Buy2);
    setVal('inputBuy2Label', item.Buy2Label || '');
  }
  if (hasBuy3) {
    setVal('inputBuy3', item.Buy3);
    setVal('inputBuy3Label', item.Buy3Label || '');
  }

  const hasTP2 = Boolean(item.TP2 && String(item.TP2).trim() !== '');
  const hasTP3 = Boolean(item.TP3 && String(item.TP3).trim() !== '');
  setExtraTargetRowVisible(2, hasTP2);
  setExtraTargetRowVisible(3, hasTP3);
  if (hasTP2) {
    setVal('inputTP2', item.TP2);
    setVal('inputTP2Label', item.TP2Label || '');
  }
  if (hasTP3) {
    setVal('inputTP3', item.TP3);
    setVal('inputTP3Label', item.TP3Label || '');
  }
  syncAutoBepAvailability();
  const autoBepEl = document.getElementById('inputAutoBEP');
  if (autoBepEl && !autoBepEl.disabled) {
    autoBepEl.checked = Boolean(item.AutoBEP);
  }
  syncAutoBepBadge();

  renderAuditLogPanel(item);
  dom.addSignalModal.classList.add('open');
  syncBodyScrollLock();
  document.getElementById('inputTP')?.focus();
}

function hideAuditLogPanel() {
  if (!dom.auditLogPanel) return;
  dom.auditLogPanel.hidden = true;
  dom.auditLogPanel.open = false;
  if (dom.auditLogCount) dom.auditLogCount.textContent = '0';
  if (dom.auditLogList) dom.auditLogList.innerHTML = '';
}

function renderAuditLogPanel(item) {
  if (!isAdminMode || !dom.auditLogPanel || !dom.auditLogList || !dom.auditLogCount) {
    hideAuditLogPanel();
    return;
  }
  const rawLog = Array.isArray(item?.auditLog) ? item.auditLog : [];
  const entries = rawLog.slice().reverse();
  dom.auditLogCount.textContent = String(entries.length);
  dom.auditLogPanel.hidden = false;

  if (entries.length === 0) {
    dom.auditLogList.innerHTML = '<div class="audit-log-empty">Belum ada riwayat revisi tercatat.</div>';
    return;
  }

  const currentUser = getCurrentFirebaseUser();
  const actionLabels = {
    create: 'Create',
    clone: 'Clone',
    update: 'Update',
    reopen: 'Reopen',
    auto_hit: 'Auto Hit',
    import_restore: 'Import'
  };

  dom.auditLogList.innerHTML = entries
    .map((entry) => {
      const ts = Number.isFinite(entry?.at) ? formatCopyTimestampWIB(entry.at) : '-';
      const isSelf = Boolean(currentUser?.uid && entry?.byUid && entry.byUid === currentUser.uid);
      const actor = isSelf ? (currentUser.email || 'Anda') : (entry?.by || 'admin');
      const actKey = String(entry?.action || 'update');
      const actLabel = actionLabels[actKey] || actKey;
      const changes = Array.isArray(entry?.changes) ? entry.changes : [];
      const diffText = changes.length > 0
        ? changes.map((c) => `${c.field}: ${c.from === '' ? '—' : c.from} → ${c.to === '' ? '—' : c.to}`).join(', ')
        : entry?.clonedFrom
          ? `Salinan dari ${entry.clonedFrom}`
          : 'Tidak ada diff field';
      return `
        <div class="audit-log-item">
          <div class="audit-log-meta">
            <span class="audit-log-action is-${escapeHtml(actKey)}">${escapeHtml(actLabel)}</span>
            <span>${escapeHtml(ts)}</span>
            <span>• ${escapeHtml(actor)}</span>
          </div>
          <div class="audit-log-changes">${escapeHtml(diffText)}</div>
        </div>`;
    })
    .join('');
}

function openCloneSignalModal(item) {
  if (!isAdminMode || !dom.addSignalModal || !item) return;
  state.editingSignalId = null;
  state.clonedFromId = item.id || null;
  dom.addSignalForm?.reset();
  const editIdEl = document.getElementById('inputEditId');
  if (editIdEl) editIdEl.value = '';
  if (dom.addSignalTitle) dom.addSignalTitle.textContent = `Clone Sinyal ${item.Ticker || ''}`;
  syncAddSignalModalCopy(false);
  if (dom.submitSignalBtn) dom.submitSignalBtn.textContent = 'Simpan Sinyal Baru';
  if (dom.resetOverrideBtn) dom.resetOverrideBtn.hidden = true;
  hideAuditLogPanel();

  const setVal = (id, v) => { const el = document.getElementById(id); if (el) el.value = v ?? ''; };
  setVal('inputTicker', item.Ticker || '');
  setVal('inputMarket', item.Market === 'RAW' ? 'RAW' : 'IDX');
  setVal('inputEntry', item.Entry || '');
  setVal('inputTP', item.TP || '');
  setVal('inputTP1Label', item.TP1Label || item.TPLabel || '');
  setVal('inputSL', item.SL || '');

  const hiddenPeriodEl = document.getElementById('inputPeriod');
  if (hiddenPeriodEl) hiddenPeriodEl.dataset.periodCleared = '';
  setVal('inputPeriodStart', getWibDateYmd());
  setVal('inputPeriodEnd', '');
  syncPeriodInputs('');

  setVal('inputAnalysis', item.Analysis || '');
  setVal('inputStatus', 'Ongoing');
  const lockEl = document.getElementById('inputStatusLocked');
  if (lockEl) lockEl.checked = false;
  syncStatusLockUI();

  const hasBuy2 = Boolean(item.Buy2 && String(item.Buy2).trim() !== '');
  const hasBuy3 = Boolean(item.Buy3 && String(item.Buy3).trim() !== '');
  setExtraBuyRowVisible(2, hasBuy2);
  setExtraBuyRowVisible(3, hasBuy3);
  if (hasBuy2) {
    setVal('inputBuy2', item.Buy2);
    setVal('inputBuy2Label', item.Buy2Label || '');
  }
  if (hasBuy3) {
    setVal('inputBuy3', item.Buy3);
    setVal('inputBuy3Label', item.Buy3Label || '');
  }

  const hasTP2 = Boolean(item.TP2 && String(item.TP2).trim() !== '');
  const hasTP3 = Boolean(item.TP3 && String(item.TP3).trim() !== '');
  setExtraTargetRowVisible(2, hasTP2);
  setExtraTargetRowVisible(3, hasTP3);
  if (hasTP2) {
    setVal('inputTP2', item.TP2);
    setVal('inputTP2Label', item.TP2Label || '');
  }
  if (hasTP3) {
    setVal('inputTP3', item.TP3);
    setVal('inputTP3Label', item.TP3Label || '');
  }
  syncAutoBepAvailability();
  const autoBepEl = document.getElementById('inputAutoBEP');
  if (autoBepEl && !autoBepEl.disabled) {
    autoBepEl.checked = Boolean(item.AutoBEP);
  }
  syncAutoBepBadge();

  dom.addSignalModal.classList.add('open');
  syncBodyScrollLock();
  document.getElementById('inputTicker')?.focus();
}

function closeAddSignalModal() {
  if (!dom.addSignalModal) return;
  dom.addSignalModal.classList.remove('open');
  dom.addSignalForm?.reset();
  const hiddenPeriodEl = document.getElementById('inputPeriod');
  if (hiddenPeriodEl) hiddenPeriodEl.dataset.periodCleared = '';
  syncPeriodInputs('');
  state.editingSignalId = null;
  state.clonedFromId = null;
  hideAuditLogPanel();
  setExtraBuyRowVisible(2, false);
  setExtraBuyRowVisible(3, false);
  setExtraTargetRowVisible(2, false);
  setExtraTargetRowVisible(3, false);
  syncStatusLockUI();
  syncAutoBepAvailability();
  syncBodyScrollLock();
}


// ========================================================
// Chart Modal: Yahoo Finance OHLCV via Lightweight Charts v5
// ========================================================
function setShareChartButtonState({ disabled = false } = {}) {
  const btn = dom.shareChartBtn;
  if (!btn) return;
  btn.disabled = Boolean(disabled);
  if (disabled) {
    btn.setAttribute('aria-expanded', 'false');
  }
}

function applyChartSignalPriceLines(candleSeries, LWC, item, evalInfo) {
  const entryNum = parsePrice(item.Entry);
  const slNum = parsePrice(item.SL);

  const chartTargets = evalInfo.targets || getSignalTargets(item);
  const tpColors = { TP1: '#10b981', TP2: '#14b8a6', TP3: '#06b6d4' };
  for (const t of chartTargets) {
    candleSeries.createPriceLine({
      price: t.price,
      color: tpColors[t.key] || '#10b981',
      lineWidth: 2,
      lineStyle: LWC.LineStyle.Dashed,
      axisLabelVisible: true,
      title: t.shortLabel || t.key
    });
  }

  const chartBuys = evalInfo.buys || getSignalBuys(item);
  const buyColors = { BUY1: '#3b82f6', BUY2: '#6366f1', BUY3: '#8b5cf6' };
  if (evalInfo.hasMultiBuy) {
    for (const b of chartBuys) {
      candleSeries.createPriceLine({
        price: b.price,
        color: buyColors[b.key] || '#6366f1',
        lineWidth: 1,
        lineStyle: LWC.LineStyle.Dotted,
        axisLabelVisible: true,
        title: b.shortLabel || b.key
      });
    }
    if ((evalInfo.filledBuys || []).length > 1 && Number.isFinite(evalInfo.effectiveAvg)) {
      candleSeries.createPriceLine({
        price: evalInfo.effectiveAvg,
        color: '#0ea5e9',
        lineWidth: 2,
        lineStyle: LWC.LineStyle.Solid,
        axisLabelVisible: true,
        title: 'Avg'
      });
    }
  } else if (Number.isFinite(entryNum)) {
    candleSeries.createPriceLine({
      price: entryNum,
      color: '#3b82f6',
      lineWidth: 1,
      lineStyle: LWC.LineStyle.Dotted,
      axisLabelVisible: true,
      title: 'Entry'
    });
  }

  if (Number.isFinite(slNum)) {
    candleSeries.createPriceLine({
      price: slNum,
      color: '#ef4444',
      lineWidth: 2,
      lineStyle: LWC.LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'SL'
    });
  }
  if (evalInfo.bepActive && Number.isFinite(evalInfo.bepPrice) && evalInfo.bepPrice !== slNum) {
    candleSeries.createPriceLine({
      price: evalInfo.bepPrice,
      color: '#f59e0b',
      lineWidth: 2,
      lineStyle: LWC.LineStyle.Dashed,
      axisLabelVisible: true,
      title: 'BEP'
    });
  }
}

function destroyChartInstance() {
  if (dom.shareChartModal?.classList.contains('open')) {
    closeShareChartModal({ returnFocus: false });
  }
  if (state.chartInstance) {
    try {
      state.chartInstance.remove();
    } catch {
      // Abaikan jika sudah terhapus
    }
    state.chartInstance = null;
  }
  state.activeChartSnapshot = null;
  setShareChartButtonState({ disabled: true });
}

function setChartReadout(candle, currency) {
  if (!candle) {
    dom.chartOhlcReadout.textContent = 'Geser grafik untuk melihat OHLC';
    return;
  }
  const o = formatPrice(candle.open, '-', currency);
  const h = formatPrice(candle.high, '-', currency);
  const l = formatPrice(candle.low, '-', currency);
  const c = formatPrice(candle.close, '-', currency);
  dom.chartOhlcReadout.textContent = `O ${o}  H ${h}  L ${l}  C ${c}`;
}

function isVerifiedDailyQuote(quote) {
  return Boolean(
    quote &&
      !quote.isDemo &&
      Number.isFinite(quote.price) &&
      quote.dailyPrevCloseVerified === true &&
      (quote.dailyPrevCloseSource === '1d_chart' || quote.dailyPrevCloseSource === 'meta') &&
      Number.isFinite(quote.changePct)
  );
}

function updateChartHeaderAndLevels(item, symbol, quote, evalInfo) {
  const entryNum = parsePrice(item.Entry);
  const slNum = parsePrice(item.SL);
  const targets = evalInfo.targets || getSignalTargets(item);
  const cur = quote?.currency || (symbol.endsWith('.JK') ? 'IDR' : '');

  dom.chartModalTitle.textContent = item.Ticker;
  if (dom.chartSymbolBadge) {
    dom.chartSymbolBadge.textContent = '';
    dom.chartSymbolBadge.hidden = true;
  }
  dom.chartExtLink.href = buildYahooFinanceUrl(symbol);

  if (quote && Number.isFinite(quote.price)) {
    const hasPct = Number.isFinite(quote.changePct);
    const pctStr = hasPct ? formatSignedPct(quote.changePct) : '';
    const dirClass = !hasPct ? '' : quote.changePct >= 0 ? 'is-up' : 'is-down';
    dom.chartLivePrice.className = dirClass ? `chart-live-pill ${dirClass}` : 'chart-live-pill';
    dom.chartLivePrice.textContent = pctStr
      ? `${formatPrice(quote.price, '-', cur)} (${pctStr})`
      : formatPrice(quote.price, '-', cur);
  } else {
    dom.chartLivePrice.className = 'chart-live-pill';
    dom.chartLivePrice.textContent = '-';
  }

  const chartBuys = evalInfo.buys || getSignalBuys(item);
  const hitBuySet = new Set((evalInfo.hitBuys || []).map((b) => b.key));
  const filledBuys = evalInfo.filledBuys || [];
  const effectiveAvg = Number.isFinite(evalInfo.effectiveAvg) && evalInfo.effectiveAvg > 0 ? evalInfo.effectiveAvg : entryNum;

  const buyItemsHtml = evalInfo.hasMultiBuy
    ? chartBuys.map((b) => {
        const isHit = b.key === 'BUY1' || hitBuySet.has(b.key);
        const cls = b.key === 'BUY1' ? 'c-primary' : 'c-indigo';
        return `
    <div class="chart-level-item">
      <span class="chart-level-label">${escapeHtml(b.label)}${isHit && b.key !== 'BUY1' ? ' ✓' : ''}</span>
      <span class="chart-level-val ${cls}">${escapeHtml(formatPrice(b.price, b.raw, cur))}</span>
    </div>`;
      }).join('') + (filledBuys.length > 1
        ? `
    <div class="chart-level-item">
      <span class="chart-level-label">Avg (${filledBuys.length}/${chartBuys.length})</span>
      <span class="chart-level-val c-primary">${escapeHtml(formatPrice(effectiveAvg, '-', cur))}</span>
    </div>`
        : '')
    : `
    <div class="chart-level-item">
      <span class="chart-level-label">Entry</span>
      <span class="chart-level-val c-primary">${escapeHtml(formatPrice(entryNum, item.Entry, cur))}</span>
    </div>`;

  const tpItemsHtml = targets.map((t) => `
    <div class="chart-level-item">
      <span class="chart-level-label">${escapeHtml(t.label)}</span>
      <span class="chart-level-val c-success">${escapeHtml(formatPrice(t.price, t.raw, cur))}</span>
    </div>`).join('');

  const isClosedBepChart =
    evalInfo.status === 'Hit Stoploss' &&
    (evalInfo.isClosedBep === true || String(evalInfo.hitReason || item?.HitReason || '').trim().toUpperCase() === 'BEP');
  const displayStatusText = isClosedBepChart ? 'Closed BEP' : evalInfo.status;
  const statusColor =
    evalInfo.status === 'Target Archived'
      ? 'c-success'
      : isClosedBepChart
        ? 'c-warning'
        : evalInfo.status === 'Hit Stoploss'
          ? 'c-danger'
          : evalInfo.status === 'Hold'
            ? 'c-warning'
            : 'c-primary';
  const bepLevelItemHtml =
    evalInfo.bepActive && Number.isFinite(evalInfo.bepPrice) && evalInfo.bepPrice !== slNum
      ? `
    <div class="chart-level-item">
      <span class="chart-level-label">Proteksi BEP</span>
      <span class="chart-level-val c-warning">${escapeHtml(formatPrice(evalInfo.bepPrice, '-', cur))}</span>
    </div>`
      : '';

  dom.chartLevels.innerHTML = `
    ${buyItemsHtml}
    ${tpItemsHtml}
    <div class="chart-level-item">
      <span class="chart-level-label">Stop Loss</span>
      <span class="chart-level-val c-danger">${escapeHtml(formatPrice(slNum, item.SL, cur))}</span>
    </div>${bepLevelItemHtml}
    <div class="chart-level-item">
      <span class="chart-level-label">Status</span>
      <span class="chart-level-val ${statusColor}">${escapeHtml(displayStatusText)}</span>
    </div>
  `;
}

async function renderYahooChart() {
  const item = state.activeChartSignal;
  if (!item) return;

  const requestId = ++state.chartRequestId;
  const symbol = resolveYahooSymbol(item, CONFIG.DEFAULT_SUFFIX);
  const range = state.activeRange;
  const interval = state.activeInterval;
  const isIntraday = isIntradayInterval(interval);

  destroyChartInstance();
  dom.chartMount.innerHTML = '<div class="chart-placeholder">Memuat grafik Yahoo Finance...</div>';
  dom.chartOhlcReadout.textContent = 'Memuat OHLC...';

  dom.tfButtons.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.range === range && btn.dataset.interval === interval);
  });

  try {
    let chartData;
    let displayQuote = state.quotes[symbol] || null;
    const isDemo = !isYahooProxyConfigured();

    if (isDemo) {
      const demoQuote = state.quotes[symbol] || getDemoQuoteFor(item, symbol);
      displayQuote = demoQuote;
      chartData = buildDemoChartData(
        symbol,
        parsePrice(item.Entry),
        parsePrice(item.TP),
        parsePrice(item.SL),
        demoQuote,
        range,
        interval
      );
      dom.chartSourceNote.textContent =
        'Data Simulasi Demo — isi YAHOO_PROXY_URL (Cloudflare Worker) untuk OHLCV live Yahoo Finance.';
    } else {
      chartData = await fetchYahooChart(symbol, { range, interval });
      if (requestId !== state.chartRequestId || !dom.chartModal.classList.contains('open')) {
        return;
      }

      const existingQuote = state.quotes[symbol] || null;
      const existingVerified = isVerifiedDailyQuote(existingQuote);
      const incomingQuote = chartData.quote || null;
      const incomingVerified = isVerifiedDailyQuote(incomingQuote);
      const incomingMarketTime = Number.isFinite(incomingQuote?.marketTime) ? incomingQuote.marketTime : 0;
      const existingMarketTime = Number.isFinite(existingQuote?.marketTime) ? existingQuote.marketTime : 0;

      if (range === '1d') {
        // Range 1D adalah sumber kanonik untuk last price & % harian Yahoo Finance
        const shouldUpdateFrom1d =
          incomingVerified
            ? !existingVerified ||
              existingQuote.dailyPrevCloseSource !== '1d_chart' ||
              incomingMarketTime >= existingMarketTime
            : !existingVerified && Number.isFinite(incomingQuote?.price);

        if (shouldUpdateFrom1d) {
          state.quotes[symbol] = {
            ...incomingQuote,
            rawCandles: existingQuote?.rawCandles || []
          };
          persistQuotesCache();
          evaluateAndPersistAll(false);
          renderIdeas();
          displayQuote = state.quotes[symbol];
        } else {
          displayQuote = existingQuote;
        }
      } else if (existingVerified) {
        // Untuk 5D/1M/3M/6M/1Y: kunci #chartLivePrice ke quote harian Yahoo Finance yang sudah terverifikasi
        displayQuote = existingQuote;
      } else {
        // Belum ada quote harian terverifikasi (mis. cache lama v1/v2/v3) -> ambil langsung dari range 1d/5m
        try {
          const liveQuote = await fetchYahooQuote(symbol);
          if (requestId !== state.chartRequestId || !dom.chartModal.classList.contains('open')) {
            return;
          }
          if (liveQuote && Number.isFinite(liveQuote.price)) {
            if (isVerifiedDailyQuote(liveQuote) || !existingQuote) {
              state.quotes[symbol] = {
                ...liveQuote,
                rawCandles: existingQuote?.rawCandles || []
              };
              persistQuotesCache();
              evaluateAndPersistAll(false);
              renderIdeas();
              displayQuote = state.quotes[symbol];
            } else {
              displayQuote = existingQuote;
            }
          } else {
            displayQuote = existingQuote || incomingQuote;
          }
        } catch {
          displayQuote = existingQuote || incomingQuote;
        }
      }

      dom.chartSourceNote.textContent = 'Sumber Yahoo Finance ( delayed )';
    }

    const { evalInfo } = getEvaluation(item);
    updateChartHeaderAndLevels(item, symbol, displayQuote || chartData.quote, evalInfo);

    const LWC = await ensureLightweightCharts();
    if (requestId !== state.chartRequestId || !dom.chartModal.classList.contains('open')) {
      return;
    }

    if (!chartData.candles || chartData.candles.length === 0) {
      dom.chartMount.innerHTML = `
        <div class="chart-placeholder">
          <div>Data candle untuk rentang ${escapeHtml(range.toUpperCase())} tidak tersedia.</div>
          <a class="btn-retry" href="${escapeHtml(buildYahooFinanceUrl(symbol))}" target="_blank" rel="noopener noreferrer">
            Buka ${escapeHtml(item.Ticker || symbol.replace(/\.JK$/i, ''))} di Yahoo Finance ↗
          </a>
        </div>`;
      return;
    }

    const isLight = getCurrentTheme() === 'light';
    const textColor = isLight ? '#475569' : '#8a93a2';
    const bgColor = isLight ? '#ffffff' : '#12151b';
    const gridColor = isLight ? '#e2e8f0' : '#212631';
    const borderColor = isLight ? '#cbd5e1' : '#262c38';
    const cur = displayQuote?.currency || chartData.quote?.currency || (symbol.endsWith('.JK') ? 'IDR' : '');

    dom.chartMount.innerHTML = '';
    const chart = LWC.createChart(dom.chartMount, {
      autoSize: true,
      layout: {
        background: { type: LWC.ColorType.Solid, color: bgColor },
        textColor,
        attributionLogo: true,
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor }
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: { top: 0.1, bottom: 0.25 }
      },
      timeScale: {
        borderColor,
        timeVisible: isIntraday,
        secondsVisible: false
      },
      crosshair: {
        mode: LWC.CrosshairMode ? LWC.CrosshairMode.Normal : 0
      }
    });

    const candleSeries = chart.addSeries(LWC.CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
      priceScaleId: 'right',
      lastValueVisible: true,
      priceLineVisible: true
    });

    const volumeSeries = chart.addSeries(LWC.HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: ''
    });

    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 }
    });

    candleSeries.setData(chartData.candles);
    volumeSeries.setData(chartData.volume);

    applyChartSignalPriceLines(candleSeries, LWC, item, evalInfo);

    const latest = chartData.candles[chartData.candles.length - 1];
    setChartReadout(latest, cur);

    chart.subscribeCrosshairMove((param) => {
      if (!param || !param.time) {
        setChartReadout(latest, cur);
        return;
      }
      const hovered = param.seriesData.get(candleSeries);
      setChartReadout(hovered || latest, cur);
    });

    chart.timeScale().fitContent();
    state.chartInstance = chart;
    state.activeChartSnapshot = {
      item,
      symbol,
      quote: displayQuote || chartData.quote,
      evalInfo,
      range,
      interval,
      currency: cur,
      isDemo,
      isIntraday,
      candles: chartData.candles,
      volume: chartData.volume,
      latestCandle: latest,
      sourceNote: dom.chartSourceNote?.textContent?.trim() || ''
    };
    setShareChartButtonState({ disabled: false });
  } catch (err) {
    if (requestId !== state.chartRequestId) return;
    console.error('Gagal memuat grafik Yahoo Finance:', err);
    dom.chartOhlcReadout.textContent = 'Gagal memuat chart';
    dom.chartMount.innerHTML = `
      <div class="chart-placeholder">
        <div>Grafik tidak dapat dimuat: ${escapeHtml(err?.message || 'cek koneksi atau YAHOO_PROXY_URL')}.</div>
        <a class="btn-retry" href="${escapeHtml(buildYahooFinanceUrl(symbol))}" target="_blank" rel="noopener noreferrer">
          Buka ${escapeHtml(item.Ticker || symbol.replace(/\.JK$/i, ''))} di Yahoo Finance ↗
        </a>
      </div>`;
  }
}

function openChartModal(item) {
  const { symbol, quote, evalInfo } = getEvaluation(item);
  if (!symbol) {
    showToast('Simbol Yahoo Finance tidak valid');
    return;
  }

  state.activeChartSignal = item;
  updateChartHeaderAndLevels(item, symbol, quote, evalInfo);
  dom.chartModal.classList.add('open');
  syncBodyScrollLock();
  renderYahooChart();
}

function closeChartModal() {
  state.chartRequestId++;
  dom.chartModal.classList.remove('open');
  destroyChartInstance();
  dom.chartMount.innerHTML = '';
  state.activeChartSignal = null;
  syncBodyScrollLock();
}

// ========================================================
// Evaluasi Target Price / Stop Loss -> Target Archived / Hit Stoploss
// ========================================================
function getActiveBackendLabel() {
  return isFirebaseBackendActive() ? 'Firestore' : 'Sheet';
}

function setFbAdminLog(msg, tone = '') {
  if (!dom.fbAdminLog) return;
  if (!msg) {
    dom.fbAdminLog.hidden = true;
    dom.fbAdminLog.textContent = '';
    dom.fbAdminLog.classList.remove('is-ok', 'is-err');
    return;
  }
  dom.fbAdminLog.hidden = false;
  dom.fbAdminLog.textContent = msg;
  dom.fbAdminLog.classList.toggle('is-ok', tone === 'ok');
  dom.fbAdminLog.classList.toggle('is-err', tone === 'err');
}

let adminAutoRefreshTimer = null;
let adminVisibilityBound = false;
let adminRuntimeStarted = false;
let adminDataLoadedForSession = false;
let lastAdminGateNotice = '';

function isAdminGateEnforced() {
  return isAdminMode && isFirebaseBackendActive();
}

function getAuthorizedAdminSession() {
  const user = state.firebaseUser || getCurrentFirebaseUser();
  return isAuthorizedAdminUser(user) ? user : null;
}

function isAdminGateLocked() {
  return isAdminGateEnforced() && !getAuthorizedAdminSession();
}

function setAdminGateChecking(checking) {
  document.documentElement.classList.toggle('admin-gate-checking', Boolean(checking));
  const mainEl = document.querySelector('main.widget');
  if (checking) {
    mainEl?.setAttribute('inert', '');
  }
}

function stopAdminAutoRefresh() {
  if (adminAutoRefreshTimer !== null) {
    clearInterval(adminAutoRefreshTimer);
    adminAutoRefreshTimer = null;
  }
}

function startAdminAutoRefresh() {
  if (CONFIG.AUTO_REFRESH_SECONDS <= 0) return;
  const minResumeGapMs = Math.min(15, CONFIG.AUTO_REFRESH_SECONDS) * 1000;
  if (!adminVisibilityBound) {
    adminVisibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (
        !isAdminGateLocked() &&
        document.visibilityState === 'visible' &&
        navigator.onLine &&
        Date.now() - state.lastRefreshAt >= minResumeGapMs
      ) {
        refreshData({ notifyArchived: true });
      }
    });
  }
  if (adminAutoRefreshTimer === null) {
    adminAutoRefreshTimer = setInterval(() => {
      if (!isAdminGateLocked() && navigator.onLine && document.visibilityState === 'visible') {
        refreshData({ notifyArchived: true });
      }
    }, CONFIG.AUTO_REFRESH_SECONDS * 1000);
  }
}

function lockAdminGate(initialMsg = '', tone = 'err') {
  if (!isAdminGateEnforced()) return;
  document.documentElement.classList.remove('admin-gate-checking');
  document.documentElement.classList.add('admin-gate-locked');
  document.querySelector('main.widget')?.setAttribute('inert', '');
  stopAdminAutoRefresh();
  unsubscribeFirestoreSignals();
  state.firebaseUser = null;
  state.firestoreLiveConnected = false;
  state.firestoreSnapshotRows = null;
  state.firestoreSubStarting = null;
  state.signals = [];
  adminDataLoadedForSession = false;
  lastCardsMarkup = '';
  if (dom.cardsContainer) dom.cardsContainer.innerHTML = '';
  if (isDisclaimerOpen()) {
    closeDisclaimerModal({ persistChoice: false, acknowledgeSession: true });
  }
  if (isTourOpen()) {
    closeTour({ markDone: false, restoreFocus: false });
  }
  if (dom.shareChartModal?.classList.contains('open')) {
    closeShareChartModal({ returnFocus: false });
  }
  if (dom.chartModal?.classList.contains('open')) closeChartModal();
  if (dom.addSignalModal?.classList.contains('open')) closeAddSignalModal();
  if (dom.idxSessionModal?.classList.contains('open')) closeIdxSessionModal({ returnFocus: false });
  openFirebaseAdminModal(initialMsg, initialMsg ? (tone || 'err') : 'info');
}

function unlockAdminGateAndStart() {
  document.documentElement.classList.remove('admin-gate-checking', 'admin-gate-locked');
  document.querySelector('main.widget')?.removeAttribute('inert');
  lastAdminGateNotice = '';
  updateFirebaseAdminUI();
  if (!adminRuntimeStarted) {
    adminRuntimeStarted = true;
    initDisclaimer({
      onModalChange: syncBodyScrollLock,
      bindEscape: false
    });
    initTour({
      mode: 'admin',
      onModalChange: syncBodyScrollLock
    });
  }
  startAdminAutoRefresh();
  if (!adminDataLoadedForSession) {
    adminDataLoadedForSession = true;
    void refreshData({ notifyArchived: true });
  }
}

function updateFirebaseAdminUI() {
  if (!isAdminMode) return;
  const user = getAuthorizedAdminSession();
  const fbActive = isFirebaseBackendActive();
  const projectId = CONFIG.FIREBASE_CONFIG?.projectId || '-';

  if (dom.firebaseAdminBtn) {
    dom.firebaseAdminBtn.classList.toggle('is-authed', Boolean(user));
    dom.firebaseAdminBtn.title = user
      ? `Admin Firebase Login: ${user.email || user.uid}`
      : 'Panel Admin Firebase (Belum Login)';
  }
  if (dom.fbProjectIdText) dom.fbProjectIdText.textContent = projectId;
  if (dom.fbBackendModeText) {
    dom.fbBackendModeText.textContent = fbActive
      ? `Cloud Firestore (${getSignalsCollectionName()} / ${getRecapCollectionName()})`
      : 'Google Sheets (legacy)';
  }
  if (dom.fbAuthStateBadge) {
    dom.fbAuthStateBadge.textContent = user ? 'Login Admin' : 'Belum Login';
    dom.fbAuthStateBadge.classList.toggle('fb-badge--ok', Boolean(user));
    dom.fbAuthStateBadge.classList.toggle('fb-badge--warn', !user);
  }
  if (dom.fbAuthedUserRow) dom.fbAuthedUserRow.hidden = !user;
  if (dom.fbUserEmailText) dom.fbUserEmailText.textContent = user?.email || '-';
  if (dom.fbUserUidText) dom.fbUserUidText.textContent = user?.uid || '-';
  const isAuthed = Boolean(user);
  if (dom.fbModalDialog) dom.fbModalDialog.classList.toggle('is-auth-view', !isAuthed);
  if (dom.fbAuthShell) dom.fbAuthShell.hidden = isAuthed;
  if (dom.fbLoginForm) dom.fbLoginForm.hidden = isAuthed;
  if (dom.fbActionsPanel) dom.fbActionsPanel.hidden = !isAuthed;
  if (isAuthed) {
    if (dom.fbAuthResetView) dom.fbAuthResetView.hidden = true;
    if (dom.fbAuthLoginView) dom.fbAuthLoginView.hidden = false;
    if (dom.fbAuthBackBtn) dom.fbAuthBackBtn.hidden = true;
    setFbAuthAlert(dom.fbAuthAlert, '');
    setFbAuthAlert(dom.fbResetAlert, '');
  }
  if (dom.fbMigrateSheetBtn) {
    dom.fbMigrateSheetBtn.disabled = !fbActive || !isSheetConfigured();
    dom.fbMigrateSheetBtn.title = !isSheetConfigured()
      ? 'SHEET_ID kosong di js/config.js'
      : 'Impor seluruh sinyal Google Sheets ke Cloud Firestore';
  }
  const canBackupOps = fbActive && Boolean(user);
  if (dom.fbExportBackupJsonBtn) dom.fbExportBackupJsonBtn.disabled = !canBackupOps;
  if (dom.fbImportSignalsCsvBtn) dom.fbImportSignalsCsvBtn.disabled = !canBackupOps;
  if (dom.fbRestoreBackupJsonBtn) dom.fbRestoreBackupJsonBtn.disabled = !canBackupOps;
  if (!user) clearPendingImport();
  syncMarketSocketDot();
}

function setFbAuthAlert(el, msg = '', tone = 'err') {
  if (!el) return;
  el.classList.remove('is-error', 'is-success', 'is-info');
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
    return;
  }
  const cls = tone === 'ok' || tone === 'success' ? 'is-success' : tone === 'err' || tone === 'error' ? 'is-error' : 'is-info';
  el.classList.add(cls);
  el.textContent = msg;
  el.hidden = false;
}

function setFbAuthLoading(btn, loading, idleLabel, busyLabel) {
  if (!btn) return;
  btn.disabled = Boolean(loading);
  btn.classList.toggle('is-loading', Boolean(loading));
  const label = btn.querySelector('.tv-auth-submit-label');
  if (label) label.textContent = loading ? busyLabel : idleLabel;
}

function setFbPasswordVisible(visible) {
  if (!dom.fbPasswordInput || !dom.fbTogglePwdBtn) return;
  const show = Boolean(visible);
  dom.fbPasswordInput.type = show ? 'text' : 'password';
  dom.fbTogglePwdBtn.classList.toggle('is-visible', show);
  dom.fbTogglePwdBtn.setAttribute('aria-checked', String(show));
  const label = show ? 'Sembunyikan password' : 'Tampilkan password';
  dom.fbTogglePwdBtn.setAttribute('aria-label', label);
  dom.fbTogglePwdBtn.setAttribute('title', label);
}

function setFbAuthSubview(view = 'login') {
  setFbAuthAlert(dom.fbAuthAlert, '');
  setFbAuthAlert(dom.fbResetAlert, '');
  const showReset = view === 'reset';
  if (dom.fbAuthLoginView) dom.fbAuthLoginView.hidden = showReset;
  if (dom.fbAuthResetView) dom.fbAuthResetView.hidden = !showReset;
  if (dom.fbAuthBackBtn) dom.fbAuthBackBtn.hidden = !showReset;
  if (showReset && dom.fbResetEmailInput) {
    if (!dom.fbResetEmailInput.value.trim() && dom.fbEmailInput?.value.trim()) {
      dom.fbResetEmailInput.value = dom.fbEmailInput.value.trim();
    }
    setTimeout(() => dom.fbResetEmailInput?.focus(), 30);
  } else if (!showReset && dom.fbEmailInput) {
    setTimeout(() => dom.fbEmailInput?.focus(), 30);
  }
}

function openFirebaseAdminModal(initialMsg = '', tone = '') {
  if (!isAdminMode || !dom.firebaseAdminModal) return;
  setFbPasswordVisible(false);
  if (dom.fbAuthResetView) dom.fbAuthResetView.hidden = true;
  if (dom.fbAuthLoginView) dom.fbAuthLoginView.hidden = false;
  if (dom.fbAuthBackBtn) dom.fbAuthBackBtn.hidden = true;
  updateFirebaseAdminUI();
  const isAuthed = Boolean(getAuthorizedAdminSession());
  if (isAuthed) {
    setFbAdminLog(initialMsg, tone);
    setFbAuthAlert(dom.fbAuthAlert, '');
  } else {
    setFbAdminLog('', '');
    setFbAuthAlert(dom.fbAuthAlert, initialMsg, tone || 'info');
  }
  setFbAuthAlert(dom.fbResetAlert, '');
  dom.firebaseAdminModal.classList.add('open');
  syncBodyScrollLock();
  if (!isAuthed && dom.fbEmailInput) {
    setTimeout(() => dom.fbEmailInput?.focus(), 40);
  }
}

const MAX_IMPORT_FILE_BYTES = 10 * 1024 * 1024; // batas 10 MB di klien

function getSelectedImportMode() {
  const checked = dom.fbImportPreview?.querySelector('input[name="fbImportMode"]:checked');
  return checked?.value === 'replace' ? 'replace' : 'merge';
}

function clearPendingImport() {
  state.pendingImport = null;
  if (dom.fbImportCsvFile) dom.fbImportCsvFile.value = '';
  if (dom.fbRestoreJsonFile) dom.fbRestoreJsonFile.value = '';
  if (dom.fbReplaceConfirmCheck) dom.fbReplaceConfirmCheck.checked = false;
  if (dom.fbImportPreview) {
    dom.fbImportPreview.hidden = true;
    const mergeRadio = dom.fbImportPreview.querySelector('input[name="fbImportMode"][value="merge"]');
    if (mergeRadio) mergeRadio.checked = true;
  }
  if (dom.fbConfirmImportBtn) {
    dom.fbConfirmImportBtn.disabled = false;
    dom.fbConfirmImportBtn.classList.remove('fb-btn--danger-solid');
    dom.fbConfirmImportBtn.textContent = 'Konfirmasi Import';
  }
}

function syncImportPreviewModeUI() {
  const pending = state.pendingImport;
  if (!pending || !dom.fbImportPreview) return;
  const isReplace = getSelectedImportMode() === 'replace';
  const prev = pending.preview || {};

  if (dom.fbPreviewDeleteStat) dom.fbPreviewDeleteStat.hidden = !isReplace;
  if (dom.fbPreviewDeleteCount) {
    const delSig = Number(prev.deleteCount || 0);
    const delRec = Number(prev.recapDeleteCount || 0);
    dom.fbPreviewDeleteCount.textContent = delRec > 0 ? `${delSig} sig / ${delRec} rec` : String(delSig);
  }
  if (dom.fbReplaceConfirmWrap) dom.fbReplaceConfirmWrap.hidden = !isReplace;
  if (!isReplace && dom.fbReplaceConfirmCheck) dom.fbReplaceConfirmCheck.checked = false;

  if (dom.fbConfirmImportBtn) {
    dom.fbConfirmImportBtn.classList.toggle('fb-btn--danger-solid', isReplace);
    dom.fbConfirmImportBtn.textContent = isReplace ? 'Replace Total & Simpan' : 'Konfirmasi Import';
    dom.fbConfirmImportBtn.disabled = isReplace ? !dom.fbReplaceConfirmCheck?.checked : false;
  }
}

function showImportPreviewPanel(pending) {
  state.pendingImport = pending;
  const prev = pending.preview || {};
  if (dom.fbImportPreviewTitle) {
    dom.fbImportPreviewTitle.textContent = pending.kind === 'json'
      ? 'Pratinjau Restore Backup JSON'
      : 'Pratinjau Import CSV Signals';
  }
  if (dom.fbImportPreviewFile) {
    const metaVer = pending.meta?.version ? ` • ${pending.meta.version}` : '';
    const metaDate = pending.meta?.exportedAt ? ` • ${String(pending.meta.exportedAt).slice(0, 19).replace('T', ' ')}` : '';
    dom.fbImportPreviewFile.textContent = `${pending.fileName || '-'}${metaVer}${metaDate}`;
  }
  if (dom.fbPreviewValidCount) dom.fbPreviewValidCount.textContent = String(pending.signals.length);
  if (dom.fbPreviewNewCount) dom.fbPreviewNewCount.textContent = String(prev.newCount ?? 0);
  if (dom.fbPreviewUpdateCount) dom.fbPreviewUpdateCount.textContent = String(prev.updateCount ?? 0);

  if (dom.fbPreviewRecapInfo) {
    const recapCount = Number(prev.incomingRecapCount ?? 0);
    if (pending.kind === 'json') {
      dom.fbPreviewRecapInfo.hidden = false;
      dom.fbPreviewRecapInfo.textContent = prev.hasExplicitRecap
        ? `Recap di backup: ${recapCount} dokumen (${prev.recapNewCount ?? 0} baru, ${prev.recapUpdateCount ?? 0} update${prev.recapDeleteCount ? `, ${prev.recapDeleteCount} berpotensi dihapus jika Replace` : ''}).`
        : `Recap tidak ada di JSON — ${recapCount} dokumen recap akan dibuat otomatis dari sinyal TP/SL.`;
    } else if (recapCount > 0) {
      dom.fbPreviewRecapInfo.hidden = false;
      dom.fbPreviewRecapInfo.textContent = `${recapCount} sinyal TP/SL pada CSV akan disinkronkan ke koleksi "${prev.recapCol || getRecapCollectionName()}".`;
    } else {
      dom.fbPreviewRecapInfo.hidden = true;
      dom.fbPreviewRecapInfo.textContent = '';
    }
  }

  const issueLines = [];
  if (Array.isArray(pending.invalidRows) && pending.invalidRows.length > 0) {
    const sample = pending.invalidRows.slice(0, 5).map((r) => `baris ${r.row}: ${r.reason}`).join('; ');
    const more = pending.invalidRows.length > 5 ? ` (+${pending.invalidRows.length - 5} lainnya)` : '';
    issueLines.push(`${pending.invalidRows.length} baris dilewati (${sample}${more}).`);
  }
  if (Array.isArray(pending.warnings) && pending.warnings.length > 0) {
    const sampleW = pending.warnings.slice(0, 3).join('; ');
    const moreW = pending.warnings.length > 3 ? ` (+${pending.warnings.length - 3} lainnya)` : '';
    issueLines.push(`Catatan: ${sampleW}${moreW}`);
  }
  if (dom.fbPreviewInvalidInfo) {
    dom.fbPreviewInvalidInfo.hidden = issueLines.length === 0;
    dom.fbPreviewInvalidInfo.textContent = issueLines.join(' ');
  }

  if (dom.fbImportPreview) {
    const mergeRadio = dom.fbImportPreview.querySelector('input[name="fbImportMode"][value="merge"]');
    if (mergeRadio) mergeRadio.checked = true;
    dom.fbImportPreview.hidden = false;
  }
  if (dom.fbReplaceConfirmCheck) dom.fbReplaceConfirmCheck.checked = false;
  syncImportPreviewModeUI();
}

function formatImportIssuesLog(invalidRows, warnings) {
  const parts = [];
  if (Array.isArray(invalidRows) && invalidRows.length > 0) {
    const details = invalidRows.slice(0, 8).map((r) => `  - baris ${r.row}: ${r.reason}`).join('\n');
    const tail = invalidRows.length > 8 ? `\n  - ... (+${invalidRows.length - 8} baris lainnya)` : '';
    parts.push(`Baris tidak valid (${invalidRows.length}):\n${details}${tail}`);
  }
  if (Array.isArray(warnings) && warnings.length > 0) {
    const wDetails = warnings.slice(0, 5).map((w) => `  - ${w}`).join('\n');
    const wTail = warnings.length > 5 ? `\n  - ... (+${warnings.length - 5} catatan lainnya)` : '';
    parts.push(`Peringatan (${warnings.length}):\n${wDetails}${wTail}`);
  }
  return parts.length > 0 ? `\n${parts.join('\n')}` : '';
}

function closeFirebaseAdminModal() {
  if (!dom.firebaseAdminModal || isAdminGateLocked()) return;
  setFbPasswordVisible(false);
  setFbAuthAlert(dom.fbAuthAlert, '');
  setFbAuthAlert(dom.fbResetAlert, '');
  if (dom.fbAuthResetView) dom.fbAuthResetView.hidden = true;
  if (dom.fbAuthLoginView) dom.fbAuthLoginView.hidden = false;
  if (dom.fbAuthBackBtn) dom.fbAuthBackBtn.hidden = true;
  dom.firebaseAdminModal.classList.remove('open');
  syncBodyScrollLock();
}

async function sendRemoteAction(payload, opts = {}) {
  if (isFirebaseBackendActive()) {
    const res = await postFirestoreAction(payload);
    if (res.authRequired && isAdminMode) {
      openFirebaseAdminModal(res.error || 'Silakan login Admin Firebase terlebih dahulu.', 'err');
    }
    return res;
  }
  return postSheetAction(payload, opts);
}

function syncArchivedStateWithSheet(sheetRows) {
  const liveMap = new Map();
  for (const item of sheetRows) {
    liveMap.set(getSignalKey(item), item);
  }

  const localCustomIds = new Set(isAdminMode ? loadCustomSignals().map((c) => String(c.id)) : (canManageLocalUserSignals ? loadUserLocalSignals().map((c) => String(c.id)) : []));
  const shouldSyncKey = (key) => key.startsWith('sheet_') || (!key.startsWith('default_') && !localCustomIds.has(key));

  let changed = false;
  for (const key of Object.keys(state.archivedMap)) {
    if (!shouldSyncKey(key)) continue;
    const liveItem = liveMap.get(key);
    if (!liveItem || !isArchivedRecordCompatible(state.archivedMap[key], liveItem)) {
      delete state.archivedMap[key];
      changed = true;
    }
  }

  if (changed) {
    writeJSON(STORAGE_KEYS.archivedState, state.archivedMap);
  }

  let buyChanged = false;
  for (const key of Object.keys(state.buyHitsMap)) {
    if (!shouldSyncKey(key)) continue;
    const liveItem = liveMap.get(key);
    if (!liveItem || !isBuyHitsRecordCompatible(state.buyHitsMap[key], liveItem)) {
      delete state.buyHitsMap[key];
      buyChanged = true;
    }
  }
  if (buyChanged) {
    persistBuyHitsMap();
  }

  let syncChanged = false;
  for (const key of Object.keys(state.recapSyncMap)) {
    if (!shouldSyncKey(key)) continue;
    const liveItem = liveMap.get(key);
    if (!liveItem) {
      delete state.recapSyncMap[key];
      syncChanged = true;
    }
  }
  if (syncChanged) {
    persistRecapSyncMap();
  }
}

function isWebAppV19Ready() {
  if (!isAdminMode || CONFIG.AUTO_SYNC_RECAP_ON_HIT === false || state.demoMode) return false;
  if (isFirebaseBackendActive()) {
    return (
      Boolean(getCurrentFirebaseUser()) &&
      state.sheetStatus.ok &&
      state.sheetStatus.source === 'firebase'
    );
  }
  return (
    isSheetWebAppConfigured() &&
    state.sheetStatus.ok &&
    state.sheetStatus.source === 'sheet' &&
    state.sheetStatus.recapMeta?.version === 'v19'
  );
}

function pickManualFinalTarget(fields, isLong) {
  const candidates = [
    { label: fields.TP1Label || 'TP 1', price: parsePrice(fields.TP) },
    { label: fields.TP2Label || 'TP 2', price: parsePrice(fields.TP2) },
    { label: fields.TP3Label || 'TP 3', price: parsePrice(fields.TP3) }
  ].filter((c) => Number.isFinite(c.price) && c.price > 0);
  if (candidates.length === 0) return { label: 'TP', price: NaN };
  if (CONFIG.ARCHIVE_ON_FIRST_TP) return candidates[0];
  candidates.sort((a, b) => (isLong ? b.price - a.price : a.price - b.price));
  return candidates[0];
}

function buildRecapHitPayload(item, evalInfo, origItem = null) {
  const src = origItem || item?._sheetOrig || item;
  const entryNum = parsePrice(item?.Entry);
  const tpNum = parsePrice(item?.TP);
  const slNum = parsePrice(item?.SL);
  const isLong = typeof evalInfo.isLong === 'boolean'
    ? evalInfo.isLong
    : Number.isFinite(entryNum) && Number.isFinite(tpNum)
      ? tpNum >= entryNum
      : true;
  const effectiveAvg = Number.isFinite(evalInfo.effectiveAvg) && evalInfo.effectiveAvg > 0
    ? evalInfo.effectiveAvg
    : entryNum;
  const isTP = evalInfo.status === 'Target Archived';
  const isBep = !isTP && (evalInfo.isClosedBep === true || String(evalInfo.hitReason || '').trim().toUpperCase() === 'BEP');
  const targetLevel = isTP
    ? (Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : tpNum)
    : isBep
      ? (Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : effectiveAvg)
      : (Number.isFinite(slNum) ? slNum : evalInfo.targetLevel);
  const hitTargetLabel = isTP
    ? (evalInfo.hitTargetLabel || 'TP')
    : isBep
      ? 'BEP'
      : 'SL';
  const hitPrice = Number.isFinite(evalInfo.hitPrice) ? evalInfo.hitPrice : '';
  const hitAt = Number.isFinite(evalInfo.hitAt) && evalInfo.hitAt > 0
    ? evalInfo.hitAt
    : (isTP || evalInfo.status === 'Hit Stoploss' ? Date.now() : '');

  return {
    id: item?.id || '',
    Ticker: src?.Ticker || item?.Ticker || '',
    YahooSymbol: src?.YahooSymbol || item?.YahooSymbol || '',
    Status: evalInfo.status,
    Tab: isTP ? 'Archived' : 'Stoploss',
    EffectiveAvg: Number.isFinite(effectiveAvg) ? String(effectiveAvg) : '',
    TargetLevel: Number.isFinite(targetLevel) ? String(targetLevel) : '',
    HitTargetLabel: hitTargetLabel,
    HitPrice: hitPrice !== '' ? String(hitPrice) : '',
    HitAt: hitAt,
    HitReason: isBep ? 'BEP' : (evalInfo.hitReason || (isTP ? 'TP' : 'SL')),
    matchTicker: src?.Ticker || item?.Ticker || '',
    matchYahooSymbol: src?.YahooSymbol || item?.YahooSymbol || '',
    matchEntry: src?.Entry ?? item?.Entry ?? '',
    matchTP: src?.TP ?? item?.TP ?? '',
    matchStartDate: src?.StartDate ?? item?.StartDate ?? ''
  };
}

function buildRecapSyncSignature(item, hitPayload) {
  return [
    hitPayload.Status,
    hitPayload.HitReason,
    hitPayload.TargetLevel,
    hitPayload.EffectiveAvg,
    hitPayload.HitPrice,
    item?.Period || ''
  ].join('|');
}

async function syncClosedSignalsToSheet(entries = []) {
  if (!isWebAppV19Ready()) return;
  for (const entry of entries) {
    if (entry && entry.key && entry.payload) {
      pendingRecapQueue.set(entry.key, entry);
    }
  }
  if (recapSyncInFlight || pendingRecapQueue.size === 0) return;

  recapSyncInFlight = true;
  try {
    while (pendingRecapQueue.size > 0 && isWebAppV19Ready()) {
      const batch = [...pendingRecapQueue.values()];
      pendingRecapQueue.clear();

      const res = await sendRemoteAction(
        {
          action: 'sync_hits_batch',
          items: batch.map((e) => e.payload)
        },
        { timeoutMs: 20000, allowNoCorsFallback: false }
      );

      if (res.ok && res.data) {
        const results = Array.isArray(res.data.results) ? res.data.results : [];
        let syncedCount = 0;
        let firstSyncedTicker = '';
        for (let i = 0; i < batch.length; i++) {
          const entry = batch[i];
          const r = results[i] || {};
          if (r.ok) {
            if (!firstSyncedTicker) firstSyncedTicker = entry.item?.Ticker || '';
            state.recapSyncMap[entry.key] = {
              ok: true,
              sig: entry.sig,
              status: entry.payload.Status,
              syncedAt: Date.now(),
              recapRow: r.recapRow || null
            };
            if (entry.item) {
              entry.item.Tab = entry.payload.Tab;
              entry.item.Status = entry.payload.Status;
              entry.item.HitReason = entry.payload.HitReason;
              entry.item.HitTargetLabel = entry.payload.HitTargetLabel;
              entry.item.TargetLevel = entry.payload.TargetLevel;
              entry.item.HitPrice = entry.payload.HitPrice;
              entry.item.EffectiveAvg = entry.payload.EffectiveAvg;
              entry.item.HitAt = entry.payload.HitAt || null;
              if (entry.item._sheetOrig) {
                entry.item._sheetOrig.Tab = entry.payload.Tab;
                entry.item._sheetOrig.Status = entry.payload.Status;
                entry.item._sheetOrig.HitReason = entry.payload.HitReason;
                entry.item._sheetOrig.HitTargetLabel = entry.payload.HitTargetLabel;
                entry.item._sheetOrig.TargetLevel = entry.payload.TargetLevel;
                entry.item._sheetOrig.HitPrice = entry.payload.HitPrice;
                entry.item._sheetOrig.EffectiveAvg = entry.payload.EffectiveAvg;
                entry.item._sheetOrig.HitAt = entry.payload.HitAt || null;
              }
            }
            syncedCount++;
          } else if (r.skipped) {
            state.recapSyncMap[entry.key] = {
              ok: true,
              sig: entry.sig,
              status: entry.payload.Status,
              skipped: true,
              syncedAt: Date.now()
            };
          } else {
            state.recapSyncMap[entry.key] = {
              ok: false,
              sig: entry.sig,
              triedAt: Date.now(),
              error: r.error || 'Gagal sinkron'
            };
          }
        }
        persistRecapSyncMap();
        if (syncedCount > 0) {
          const recapLabel = res.data.recapSheet || CONFIG.RECAP_SHEET_NAME || 'Recap';
          const recapContainerLabel = isFirebaseBackendActive()
            ? `koleksi ${recapLabel}`
            : `tab ${recapLabel}`;
          showToast(
            syncedCount === 1
              ? `Recap tersinkron: ${firstSyncedTicker} masuk ${recapContainerLabel}`
              : `Recap tersinkron: ${syncedCount} sinyal TP/SL masuk ${recapContainerLabel}`,
            3600
          );
          if (state.sheetStatus.recapMeta) {
            state.sheetStatus.recapMeta.recapExists = true;
          }
        }
      } else {
        for (const entry of batch) {
          state.recapSyncMap[entry.key] = {
            ok: false,
            sig: entry.sig,
            triedAt: Date.now(),
            error: res.error || 'Gagal sinkron Recap'
          };
        }
        persistRecapSyncMap();
        console.warn('Auto-sync Recap gagal:', res.error);
      }
    }
  } finally {
    recapSyncInFlight = false;
  }
}

async function maybeBootstrapRecapSheet() {
  if (recapBootstrapDone || recapBootstrapInFlight || !isWebAppV19Ready()) return;
  const meta = state.sheetStatus.recapMeta;
  if (!meta || meta.recapExists !== false) {
    recapBootstrapDone = true;
    return;
  }
  const hasClosed = state.signals.some((s) => {
    const st = normalizeSignalStatus(s?._sheetOrig?.Status || s?.Status);
    const tb = String(s?._sheetOrig?.Tab || s?.Tab || '').trim().toLowerCase();
    return st === 'Target Archived' || st === 'Hit Stoploss' || tb === 'archived' || tb === 'stoploss' || tb === 'history' || tb === 'history / sl';
  });
  if (!hasClosed) return;

  recapBootstrapInFlight = true;
  try {
    const res = await sendRemoteAction({ action: 'sync_recap' }, { timeoutMs: 25000, allowNoCorsFallback: false });
    if (res.ok && res.data) {
      recapBootstrapDone = true;
      meta.recapExists = true;
      meta.recapCount = res.data.recapCount ?? meta.recapCount;
      const recapLabel = res.data.recapSheet || CONFIG.RECAP_SHEET_NAME || 'Recap';
      showToast(`Tab ${recapLabel} dibuat otomatis (${res.data.totalClosed || 0} sinyal TP/SL tersinkron)`, 4200);
    } else {
      console.warn('Bootstrap Recap gagal:', res.error);
    }
  } finally {
    recapBootstrapInFlight = false;
  }
}

function evaluateAndPersistAll(notify = true) {
  let changed = false;
  let buyHitsChanged = false;
  const newlyArchived = [];
  const newlySL = [];
  const newlyBuyHits = [];
  const pendingRecapSync = [];
  const canAutoSyncRecap = isWebAppV19Ready();

  for (const item of state.signals) {
    const { symbol, key, evalInfo } = getEvaluation(item);
    const existing = state.archivedMap[key];
    const entryNum = parsePrice(item?.Entry);
    const buy2Num = parsePrice(item?.Buy2);
    const buy3Num = parsePrice(item?.Buy3);
    const tpNum = parsePrice(item?.TP);
    const tp2Num = parsePrice(item?.TP2);
    const tp3Num = parsePrice(item?.TP3);
    const slNum = parsePrice(item?.SL);
    const startDate = normalizeStartDateKey(item?.StartDate);

    const evalStartInfo = getSignalEvalStartInfo(item, state.quotes[symbol] || null, CONFIG);
    const prevRec = state.buyHitsMap[key];
    const compatiblePrev = prevRec && isBuyHitsRecordCompatible(prevRec, item);
    const rawPrevHits = compatiblePrev && prevRec.hits && typeof prevRec.hits === 'object' ? prevRec.hits : {};
    const prevHits = {};
    let prunedInvalid = false;
    for (const [hk, hv] of Object.entries(rawPrevHits)) {
      if (isBuyHitAtValidForStart(hv?.hitAt, evalStartInfo)) {
        prevHits[hk] = hv;
      } else {
        prunedInvalid = true;
      }
    }

    // Persist Buy 1 / Buy 2 / Buy 3 hits while ongoing or when closing
    if ((evalInfo.buy1Hit || (evalInfo.hasMultiBuy && Array.isArray(evalInfo.hitBuys) && evalInfo.hitBuys.length > 0)) && !item?.StatusLocked) {
      const nextHits = { ...prevHits };
      let addedNew = false;
      const buyEntriesToPersist = [...(evalInfo.hitBuys || [])];
      if (evalInfo.buy1Hit && Number.isFinite(entryNum) && !nextHits.BUY1) {
        buyEntriesToPersist.push({
          key: 'BUY1',
          shortLabel: 'Buy 1',
          hitPrice: Number.isFinite(evalInfo.buy1HitPrice) ? evalInfo.buy1HitPrice : entryNum,
          hitAt: evalInfo.buy1HitAt || state.quotes[symbol]?.marketTime || Date.now()
        });
      }
      for (const hb of buyEntriesToPersist) {
        if (!nextHits[hb.key]) {
          nextHits[hb.key] = { hitPrice: hb.hitPrice, hitAt: hb.hitAt || Date.now() };
          addedNew = true;
          if (!evalInfo.isArchived && !evalInfo.isStoploss) {
            newlyBuyHits.push({
              ticker: item.Ticker,
              label: hb.shortLabel || hb.key,
              avg: evalInfo.effectiveAvg
            });
          }
        }
      }
      if (!compatiblePrev || addedNew || prunedInvalid) {
        state.buyHitsMap[key] = {
          entryLevel: Number.isFinite(entryNum) ? entryNum : null,
          buy2Level: Number.isFinite(buy2Num) ? buy2Num : null,
          buy3Level: Number.isFinite(buy3Num) ? buy3Num : null,
          startDate,
          hits: nextHits
        };
        buyHitsChanged = true;
      }
    } else if (prunedInvalid && !item?.StatusLocked) {
      if (Object.keys(prevHits).length > 0) {
        state.buyHitsMap[key] = { ...prevRec, hits: prevHits };
      } else {
        delete state.buyHitsMap[key];
      }
      buyHitsChanged = true;
    }

    const origItemForState = item._sheetOrig || item;
    const origStatusForState = normalizeSignalStatus(origItemForState?.Status);
    const origTabForState = String(origItemForState?.Tab || '').trim().toLowerCase();
    const backendAlreadyArchived = origStatusForState === 'Target Archived' && origTabForState === 'archived';
    const backendAlreadySL = origStatusForState === 'Hit Stoploss' && origTabForState === 'stoploss';
    const quoteForItem = state.quotes[symbol] || null;
    const curForItem = quoteForItem?.currency || (symbol.endsWith('.JK') ? 'IDR' : '');

    if (evalInfo.justArchived) {
      const sameSaved =
        existing &&
        existing.status === 'Target Archived' &&
        isArchivedRecordCompatible(existing, item);
      if (!sameSaved) {
        state.archivedMap[key] = {
          status: 'Target Archived',
          hitPrice: evalInfo.hitPrice,
          hitAt: evalInfo.hitAt || Date.now(),
          hitReason: 'TP',
          targetLevel: Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : undefined,
          hitTargetLabel: evalInfo.hitTargetLabel || undefined,
          entryLevel: Number.isFinite(entryNum) ? entryNum : null,
          buy2Level: Number.isFinite(buy2Num) ? buy2Num : null,
          buy3Level: Number.isFinite(buy3Num) ? buy3Num : null,
          hitBuys: evalInfo.hasMultiBuy ? evalInfo.hitBuys : [],
          effectiveAvg: Number.isFinite(evalInfo.effectiveAvg) ? evalInfo.effectiveAvg : null,
          tpLevel: Number.isFinite(tpNum) ? tpNum : null,
          tp2Level: Number.isFinite(tp2Num) ? tp2Num : null,
          tp3Level: Number.isFinite(tp3Num) ? tp3Num : null,
          slLevel: Number.isFinite(slNum) ? slNum : null,
          startDate,
          symbol
        };
        changed = true;
        if (!backendAlreadyArchived) {
          const hitTpVal = Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : parsePrice(item.TP);
          const hitTpLabel = evalInfo.hitTargetLabel || evalInfo.finalTarget?.label || 'TP';
          const hitTpText = Number.isFinite(hitTpVal) ? formatPrice(hitTpVal, String(item.TP || ''), curForItem) : String(item.TP || '');
          newlyArchived.push({ ticker: item.Ticker, symbol, tp: hitTpText, tpLabel: hitTpLabel });
        }
      }
    } else if (evalInfo.justHitSL) {
      const sameSaved =
        existing &&
        (existing.status === 'Hit Stoploss' || existing.status === 'Stop Loss') &&
        isArchivedRecordCompatible(existing, item);
      if (!sameSaved) {
        const isBepHit =
          evalInfo.isClosedBep === true ||
          String(evalInfo.hitReason || '').trim().toUpperCase() === 'BEP';
        state.archivedMap[key] = {
          status: 'Hit Stoploss',
          hitPrice: evalInfo.hitPrice,
          hitAt: evalInfo.hitAt || Date.now(),
          hitReason: isBepHit ? 'BEP' : (evalInfo.hitReason || 'SL'),
          targetLevel: Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : undefined,
          hitTargetLabel: isBepHit ? 'BEP' : (evalInfo.hitTargetLabel || undefined),
          entryLevel: Number.isFinite(entryNum) ? entryNum : null,
          buy2Level: Number.isFinite(buy2Num) ? buy2Num : null,
          buy3Level: Number.isFinite(buy3Num) ? buy3Num : null,
          hitBuys: evalInfo.hasMultiBuy ? evalInfo.hitBuys : [],
          effectiveAvg: Number.isFinite(evalInfo.effectiveAvg) ? evalInfo.effectiveAvg : null,
          tpLevel: Number.isFinite(tpNum) ? tpNum : null,
          tp2Level: Number.isFinite(tp2Num) ? tp2Num : null,
          tp3Level: Number.isFinite(tp3Num) ? tp3Num : null,
          slLevel: Number.isFinite(slNum) ? slNum : null,
          startDate,
          symbol
        };
        changed = true;
        if (!backendAlreadySL) {
          const hitLevelNum = isBepHit
            ? (Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : evalInfo.effectiveAvg)
            : slNum;
          const hitSlText = Number.isFinite(hitLevelNum)
            ? formatPrice(hitLevelNum, String(item.SL || ''), curForItem)
            : String(item.SL || '');
          newlySL.push({ ticker: item.Ticker, symbol, sl: hitSlText, isBep: isBepHit });
        }
      }
    }

    // Queue auto-sync ke tab Signals + Recap (khusus ADMIN_MODE: true & Code.gs v19)
    if (
      canAutoSyncRecap &&
      !item.isCustom &&
      !item.StatusLocked &&
      (evalInfo.status === 'Target Archived' || evalInfo.status === 'Hit Stoploss')
    ) {
      const origItem = item._sheetOrig || item;
      const expectedTab = evalInfo.status === 'Target Archived' ? 'Archived' : 'Stoploss';
      const origStatus = normalizeSignalStatus(origItem?.Status);
      const origTab = String(origItem?.Tab || '').trim();
      const expectedReason = evalInfo.status === 'Target Archived'
        ? 'TP'
        : (String(evalInfo.hitReason || '').trim().toUpperCase() === 'BEP' ? 'BEP' : 'SL');
      const origReason = String(origItem?.HitReason || '').trim().toUpperCase();
      const sheetReasonMatches = origStatus !== 'Hit Stoploss' || expectedReason !== 'BEP' || origReason === 'BEP';
      const sheetAlreadyClosed =
        origStatus === evalInfo.status &&
        origTab.toLowerCase() === expectedTab.toLowerCase() &&
        sheetReasonMatches;
      const isJustHit =
        (evalInfo.justArchived && newlyArchived.some((x) => x.symbol === symbol && x.ticker === item.Ticker)) ||
        (evalInfo.justHitSL && newlySL.some((x) => x.symbol === symbol && x.ticker === item.Ticker));

      if (isJustHit || !sheetAlreadyClosed) {
        const hitPayload = buildRecapHitPayload(item, evalInfo, origItem);
        const sig = buildRecapSyncSignature(item, hitPayload);
        const prevSync = state.recapSyncMap[key];
        const retryCooldownPassed = !prevSync || prevSync.ok !== false || Date.now() - (prevSync.triedAt || 0) > 30000;
        if ((isJustHit || !prevSync || prevSync.sig !== sig) && retryCooldownPassed) {
          pendingRecapSync.push({ key, item, sig, payload: hitPayload });
        }
      }
    }
  }

  if (pendingRecapSync.length > 0) {
    void syncClosedSignalsToSheet(pendingRecapSync);
  }

  let notified = false;
  if (buyHitsChanged) {
    persistBuyHitsMap();
  }
  if (changed) {
    writeJSON(STORAGE_KEYS.archivedState, state.archivedMap);
    if (notify && (newlyArchived.length > 0 || newlySL.length > 0)) {
      const moveSLToStoploss = CONFIG.AUTO_MOVE_SL_TO_STOPLOSS_TAB !== false;
      let msg = '';
      const bepHitsCount = newlySL.filter((x) => x.isBep).length;
      const fullSlHitsCount = newlySL.length - bepHitsCount;
      if (newlyArchived.length > 0 && newlySL.length > 0) {
        const slSummary = bepHitsCount > 0 && fullSlHitsCount === 0
          ? `🛡️ ${bepHitsCount} Closed BEP`
          : bepHitsCount > 0
            ? `🛡️ ${bepHitsCount} BEP • 🛑 ${fullSlHitsCount} SL`
            : `🛑 ${fullSlHitsCount} Hit Stoploss`;
        msg = moveSLToStoploss
          ? `🎯 ${newlyArchived.length} Hit Archived (tab Archived) • ${slSummary} (tab Stoploss)!`
          : `🎯 ${newlyArchived.length} Target Archived • ${slSummary}!`;
      } else if (newlyArchived.length === 1) {
        const first = newlyArchived[0];
        msg = `🎯 ${first.symbol} hit ${first.tpLabel || 'TP'} ${first.tp} → dipindahkan ke tab Archived!`;
      } else if (newlyArchived.length > 1) {
        msg = `🎯 ${newlyArchived.length} sinyal hit TP → dipindahkan ke tab Archived!`;
      } else if (newlySL.length === 1) {
        const first = newlySL[0];
        msg = first.isBep
          ? (moveSLToStoploss
            ? `🛡️ ${first.ticker} hit proteksi BEP @ ${first.sl} → dipindahkan ke tab Stoploss (Closed BEP)!`
            : `🛡️ ${first.ticker} hit proteksi BEP @ ${first.sl} → otomatis Closed BEP!`)
          : (moveSLToStoploss
            ? `🛑 ${first.symbol} hit SL ${first.sl} → dipindahkan ke tab Stoploss!`
            : `🛑 ${first.symbol} hit SL ${first.sl} → otomatis Hit Stoploss!`);
      } else if (bepHitsCount > 0 && fullSlHitsCount === 0) {
        msg = moveSLToStoploss
          ? `🛡️ ${bepHitsCount} sinyal hit proteksi BEP → dipindahkan ke tab Stoploss (Closed BEP)!`
          : `🛡️ ${bepHitsCount} sinyal hit proteksi BEP → otomatis Closed BEP!`;
      } else if (bepHitsCount > 0) {
        msg = `🛡️ ${bepHitsCount} Closed BEP • 🛑 ${fullSlHitsCount} Hit Stoploss → tab Stoploss!`;
      } else {
        msg = moveSLToStoploss
          ? `🛑 ${newlySL.length} sinyal hit SL → dipindahkan ke tab Stoploss!`
          : `🛑 ${newlySL.length} sinyal hit SL → otomatis Hit Stoploss!`;
      }
      showToast(msg, 3800);
      notified = true;
    }
  } else if (buyHitsChanged && notify && newlyBuyHits.length > 0) {
    const first = newlyBuyHits[0];
    const avgTxt = Number.isFinite(first.avg) ? ` → Avg ${formatPrice(first.avg, '-', 'IDR')}` : '';
    const msg =
      newlyBuyHits.length === 1
        ? `📥 ${first.ticker} menyentuh ${first.label}${avgTxt}`
        : `📥 ${newlyBuyHits.length} tahap Buy baru terisi — Avg diperbarui!`;
    showToast(msg, 3500);
    notified = true;
  }

  return notified;
}

// ========================================================
// Copy Plan (Menu Popover: Teks & Signal Card PNG)
// ========================================================
const ID_SHORT_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
const CARD_FONT_FAMILY = "'Inter', -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif";

function getJakartaDateParts(ts = Date.now()) {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date(ts));
  const map = {};
  for (const p of parts) {
    if (p.type !== 'literal') map[p.type] = p.value;
  }
  return map;
}

function formatCopyTimestampWIB(ts = Date.now()) {
  const p = getJakartaDateParts(ts);
  const monIdx = Math.max(0, Math.min(11, Number(p.month) - 1));
  return `${Number(p.day)} ${ID_SHORT_MONTHS[monIdx]} ${p.year}, ${p.hour}:${p.minute}:${p.second} WIB`;
}

function formatCopyFilenameStampWIB(ts = Date.now()) {
  const p = getJakartaDateParts(ts);
  return `${p.year}${p.month}${p.day}-${p.hour}${p.minute}${p.second}`;
}

function buildCopyPlanText(item) {
  const { symbol, quote, evalInfo } = getEvaluation(item);
  const cur = quote?.currency || (symbol.endsWith('.JK') ? 'IDR' : '');
  const displayTicker = normalizeTickerForLink(item?.Ticker || symbol) || String(item?.Ticker || symbol || '').trim();
  const isIdx = symbol.endsWith('.JK') || cur === 'IDR';
  const dirIcon = evalInfo.isLong === false ? '📉' : '📈';
  const dirTag = evalInfo.isLong === false ? ' [SHORT]' : '';
  const isClosedBepCard =
    evalInfo.status === 'Hit Stoploss' &&
    (evalInfo.isClosedBep === true || String(evalInfo.hitReason || item?.HitReason || '').trim().toUpperCase() === 'BEP');
  const isClosed = evalInfo.status === 'Target Archived' || evalInfo.status === 'Hit Stoploss' || evalInfo.status === 'Stoploss Hit';
  const statusText = isClosedBepCard ? 'Closed BEP' : evalInfo.status;
  const marketTag = isIdx ? ' (IDX)' : '';

  const hitBuySet = new Set((evalInfo.hitBuys || []).map((b) => String(b?.key || '').toUpperCase()));
  const hitTpSet = new Set((evalInfo.hitTargets || []).map((t) => String(t?.key || '').toUpperCase()));
  const refEntry =
    Number.isFinite(evalInfo.effectiveAvg) && evalInfo.effectiveAvg > 0
      ? evalInfo.effectiveAvg
      : parsePrice(item.Entry);
  const dirSign = evalInfo.isLong === false ? -1 : 1;

  const buyLine = getSignalBuys(item)
    .map((b) => {
      const check = hitBuySet.has(String(b.key || '').toUpperCase()) ? ' ✓' : '';
      return `${b.label}: ${formatPrice(b.price, b.raw, cur)}${check}`;
    })
    .join(' | ');
  const avgLine =
    evalInfo.hasMultiBuy && (evalInfo.filledBuys || []).length > 1
      ? `Avg: ${formatPrice(evalInfo.effectiveAvg, '-', cur)}`
      : '';

  const targetLine = getSignalTargets(item)
    .map((t) => {
      const check = hitTpSet.has(String(t.key || '').toUpperCase()) ? ' ✓' : '';
      const pct =
        Number.isFinite(refEntry) && refEntry > 0 && Number.isFinite(t.price)
          ? ` (${formatShortSignedPct(((t.price - refEntry) / refEntry) * 100 * dirSign)})`
          : '';
      return `${t.label}: ${formatPrice(t.price, t.raw, cur)}${pct}${check}`;
    })
    .join(' | ');

  const slNum = parsePrice(item.SL);
  const slPctText =
    Number.isFinite(refEntry) && refEntry > 0 && Number.isFinite(slNum) && slNum > 0
      ? ` (${formatShortSignedPct(((slNum - refEntry) / refEntry) * 100 * dirSign)})`
      : '';
  let slLine = `SL: ${formatPrice(slNum, item.SL, cur)}${slPctText}`;
  if (!isClosed && evalInfo.bepActive && Number.isFinite(evalInfo.bepPrice)) {
    slLine += ` | 🛡️ BEP: ${formatPrice(evalInfo.bepPrice, '-', cur)}`;
  }

  const lines = [`${dirIcon} ${displayTicker}${marketTag}${dirTag} — ${statusText}`];
  if (buyLine) lines.push(avgLine ? `${buyLine} | ${avgLine}` : buyLine);
  if (targetLine) lines.push(targetLine);
  lines.push(slLine);

  const rrStr = calcRR(item.Entry, item.TP, item.SL);
  if (isClosed) {
    let realized = null;
    if (isClosedBepCard) realized = 0;
    else if (evalInfo.status === 'Target Archived') {
      const refTp = Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : parsePrice(item.TP);
      if (Number.isFinite(refEntry) && refEntry > 0 && Number.isFinite(refTp)) {
        realized = ((refTp - refEntry) / refEntry) * 100 * dirSign;
      }
    } else if (Number.isFinite(refEntry) && refEntry > 0 && Number.isFinite(slNum)) {
      realized = ((slNum - refEntry) / refEntry) * 100 * dirSign;
    }
    if (Number.isFinite(realized)) {
      lines.push(`Realisasi: ${formatShortSignedPct(realized)}${rrStr ? ` | ${rrStr}` : ''}`);
    }
  } else {
    const quoteParts = [];
    if (quote && Number.isFinite(quote.price)) {
      const pnlPart = Number.isFinite(evalInfo.pnlPct) && evalInfo.buy1Hit
        ? ` (${formatShortSignedPct(evalInfo.pnlPct)})`
        : '';
      quoteParts.push(`Live: ${formatPrice(quote.price, '-', cur)}${pnlPart}`);
    }
    if (rrStr) quoteParts.push(rrStr);
    if (quoteParts.length > 0) lines.push(quoteParts.join(' | '));

    const waitingInfo = getSignalWaitingDaysInfo(item, evalInfo, Date.now(), DEFAULT_STALE_SIGNAL_DAYS);
    if (waitingInfo?.isStale) {
      lines.push(`⏳ Menunggu Buy 1: ${waitingInfo.waitingDays} hari (stale)`);
    }
  }

  const periodStr = String(item.Period || '').trim();
  const startStr = String(item.StartDate || '').trim();
  if (periodStr) lines.push(`Periode: ${periodStr}`);
  else if (startStr) lines.push(`Mulai: ${startStr}`);

  const deepLink = buildSignalDeepLink(item, symbol);
  if (deepLink) lines.push(`🔗 ${deepLink}`);

  return { plan: lines.join('\n'), displayTicker };
}

function fallbackCopyText(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-9999px';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    ta.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    ta.remove();
    return Boolean(ok);
  } catch {
    return false;
  }
}

async function copyPlanAsText(item) {
  const { plan, displayTicker } = buildCopyPlanText(item);
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(plan);
      showToast(`Plan ${displayTicker} disalin!`);
      return;
    }
  } catch {
    // Fallback ke execCommand
  }
  if (fallbackCopyText(plan)) {
    showToast(`Plan ${displayTicker} disalin!`);
  } else {
    showToast(plan, 4000);
  }
}

function getSignalCardThemeTokens() {
  const isLight = getCurrentTheme() === 'light';
  const cs = getComputedStyle(document.documentElement);
  const readVar = (name, fallback) => {
    const val = cs.getPropertyValue(name)?.trim();
    return val || fallback;
  };
  return {
    isLight,
    outerBg: readVar('--bg-page', isLight ? '#f1f5f9' : '#0b0d10'),
    bgWidget: readVar('--bg-widget', isLight ? '#ffffff' : '#12151b'),
    bgCard: readVar('--bg-card', isLight ? '#ffffff' : '#181c24'),
    bgCardInner: readVar('--bg-card-inner', isLight ? '#f8fafc' : '#141820'),
    bgHover: readVar('--bg-hover', isLight ? '#e2e8f0' : '#212631'),
    border: readVar('--border', isLight ? '#e2e8f0' : '#262c38'),
    textMain: readVar('--text-main', isLight ? '#0f172a' : '#eceff4'),
    textMuted: readVar('--text-muted', isLight ? '#64748b' : '#8a93a2'),
    primary: readVar('--primary', isLight ? '#2563eb' : '#00ab6b'),
    primarySoft: readVar('--primary-soft', isLight ? 'rgba(37, 99, 235, 0.12)' : 'rgba(0, 171, 107, 0.16)'),
    success: readVar('--success', isLight ? '#059669' : '#00c875'),
    successSoft: readVar('--success-soft', isLight ? 'rgba(5, 150, 105, 0.12)' : 'rgba(16, 185, 129, 0.16)'),
    danger: readVar('--danger', isLight ? '#dc2626' : '#f04444'),
    dangerSoft: readVar('--danger-soft', isLight ? 'rgba(220, 38, 38, 0.12)' : 'rgba(239, 68, 68, 0.16)'),
    warning: readVar('--warning', isLight ? '#d97706' : '#f59e0b'),
    warningSoft: readVar('--warning-soft', isLight ? 'rgba(217, 119, 6, 0.12)' : 'rgba(245, 158, 11, 0.16)'),
    indigo: isLight ? '#4f46e5' : '#6366f1',
    shadowColor: isLight ? 'rgba(15, 23, 42, 0.12)' : 'rgba(0, 0, 0, 0.45)',
    archivedBorder: isLight ? 'rgba(5, 150, 105, 0.45)' : 'rgba(16, 185, 129, 0.5)',
    slBorder: isLight ? 'rgba(220, 38, 38, 0.45)' : 'rgba(239, 68, 68, 0.5)',
    bepBorder: isLight ? 'rgba(217, 119, 6, 0.45)' : 'rgba(245, 158, 11, 0.5)',
    primaryBorder: 'rgba(0, 171, 107, 0.42)',
    warningBorder: 'rgba(245, 158, 11, 0.35)'
  };
}

function roundRectPath(ctx, x, y, w, h, r) {
  const radius = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.lineTo(x + w - radius, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + radius);
  ctx.lineTo(x + w, y + h - radius);
  ctx.quadraticCurveTo(x + w, y + h, x + w - radius, y + h);
  ctx.lineTo(x + radius, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - radius);
  ctx.lineTo(x, y + radius);
  ctx.quadraticCurveTo(x, y, x + radius, y);
  ctx.closePath();
}

function truncateCanvasText(ctx, text, maxWidth) {
  const raw = String(text ?? '');
  if (!raw || maxWidth <= 0) return '';
  if (ctx.measureText(raw).width <= maxWidth) return raw;
  const ell = '…';
  let lo = 0;
  let hi = raw.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (ctx.measureText(raw.slice(0, mid) + ell).width <= maxWidth) {
      lo = mid;
    } else {
      hi = mid - 1;
    }
  }
  return lo > 0 ? raw.slice(0, lo) + ell : ell;
}

function wrapCanvasText(ctx, text, maxWidth, maxLines = 2) {
  const clean = String(text ?? '').trim();
  if (!clean) return [];
  const words = clean.split(/\s+/);
  const lines = [];
  let current = '';
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else if (!current) {
      lines.push(truncateCanvasText(ctx, word, maxWidth));
    } else {
      lines.push(current);
      current = word;
    }
    if (lines.length === maxLines - 1 && i < words.length - 1) {
      const rest = [current, ...words.slice(i + 1)].filter(Boolean).join(' ');
      if (ctx.measureText(rest).width <= maxWidth) {
        lines.push(rest);
      } else {
        lines.push(truncateCanvasText(ctx, rest, maxWidth));
      }
      return lines;
    }
  }
  if (current) lines.push(current);
  return lines.slice(0, maxLines);
}

function drawVectorIcon(ctx, type, cx, cy, size, color) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const r = size / 2;

  if (type === 'check') {
    ctx.lineWidth = Math.max(1.4, size * 0.2);
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.72, cy + r * 0.05);
    ctx.lineTo(cx - r * 0.16, cy + r * 0.62);
    ctx.lineTo(cx + r * 0.78, cy - r * 0.56);
    ctx.stroke();
  } else if (type === 'cross') {
    ctx.lineWidth = Math.max(1.4, size * 0.2);
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.62, cy - r * 0.62);
    ctx.lineTo(cx + r * 0.62, cy + r * 0.62);
    ctx.moveTo(cx + r * 0.62, cy - r * 0.62);
    ctx.lineTo(cx - r * 0.62, cy + r * 0.62);
    ctx.stroke();
  } else if (type === 'pause') {
    const barW = Math.max(1.6, size * 0.22);
    const barH = size * 0.8;
    ctx.fillRect(cx - r * 0.48, cy - barH / 2, barW, barH);
    ctx.fillRect(cx + r * 0.48 - barW, cy - barH / 2, barW, barH);
  } else if (type === 'clock') {
    ctx.lineWidth = Math.max(1.1, size * 0.11);
    ctx.beginPath();
    ctx.arc(cx, cy, r * 0.82, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.46);
    ctx.lineTo(cx, cy + r * 0.04);
    ctx.lineTo(cx + r * 0.36, cy + r * 0.28);
    ctx.stroke();
  } else if (type === 'shield') {
    ctx.lineWidth = Math.max(1.25, size * 0.14);
    ctx.beginPath();
    ctx.moveTo(cx, cy - r * 0.88);
    ctx.lineTo(cx + r * 0.72, cy - r * 0.56);
    ctx.lineTo(cx + r * 0.72, cy + r * 0.04);
    ctx.quadraticCurveTo(cx + r * 0.66, cy + r * 0.62, cx, cy + r * 0.92);
    ctx.quadraticCurveTo(cx - r * 0.66, cy + r * 0.62, cx - r * 0.72, cy + r * 0.04);
    ctx.lineTo(cx - r * 0.72, cy - r * 0.56);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.restore();
}

function loadImageForCanvas(url, { crossOrigin = null, referrerPolicy = 'no-referrer', timeoutMs = 2000 } = {}) {
  if (!url) return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    let settled = false;
    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      img.onload = null;
      img.onerror = null;
      resolve(result);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    if (crossOrigin) img.crossOrigin = crossOrigin;
    if (referrerPolicy) img.referrerPolicy = referrerPolicy;
    img.decoding = 'async';
    img.onload = () => {
      finish(img.naturalWidth > 0 && img.naturalHeight > 0 ? img : null);
    };
    img.onerror = () => finish(null);
    img.src = url;
  });
}

function withCorsCacheKey(url) {
  try {
    const parsed = new URL(url);
    if (!parsed.searchParams.has('t_cors')) {
      parsed.searchParams.set('t_cors', '1');
    }
    return parsed.toString();
  } catch {
    return url;
  }
}

async function loadTickerLogoForCanvas(data) {
  const cacheKey = [data.logoCode, data.logoSrc, data.logoFallback, data.proxyLogoUrl]
    .filter(Boolean)
    .join('|');
  if (!cacheKey) return null;

  const cached = tickerLogoCache.get(cacheKey);
  if (cached) return cached;

  const promise = (async () => {
    const isStockbitSrc = /^https:\/\/assets\.stockbit\.com\/logos\/companies\//i.test(data.logoSrc || '');
    const attempts = [];
    const addAttempt = (url, timeoutMs) => {
      if (url && !attempts.some((a) => a.url === url)) {
        attempts.push({ url, timeoutMs });
      }
    };

    if (isStockbitSrc) {
      // Prioritaskan proxy Cloudflare Worker (mengirim header CORS & bebas bentrok cache <img>)
      addAttempt(data.proxyLogoUrl, 3000);
      // Cadangan direct dengan query unik agar tidak memakai ulang cache non-CORS milik <img>
      addAttempt(withCorsCacheKey(data.logoSrc), 1800);
    } else {
      addAttempt(data.logoSrc, 2000);
      addAttempt(data.proxyLogoUrl, 3000);
      if (data.logoFallback) {
        addAttempt(withCorsCacheKey(data.logoFallback), 1800);
      }
    }

    for (const attempt of attempts) {
      const img = await loadImageForCanvas(attempt.url, {
        crossOrigin: 'anonymous',
        referrerPolicy: 'no-referrer',
        timeoutMs: attempt.timeoutMs
      });
      if (img) return img;
    }
    return null;
  })();

  tickerLogoCache.set(cacheKey, promise);
  const resolved = await promise;
  if (!resolved) {
    // Jangan kunci hasil gagal agar percobaan berikutnya (mis. setelah worker di-update / online) bisa berhasil
    tickerLogoCache.delete(cacheKey);
  }
  return resolved;
}

function getBrandLogoImage() {
  if (!brandLogoPromise) {
    brandLogoPromise = loadImageForCanvas('./assets/logo.png', { timeoutMs: 1200 }).then((img) => {
      if (!img) brandLogoPromise = null;
      return img;
    });
  }
  return brandLogoPromise;
}

function fitMetricFontSize(ctx, text, maxWidth, baseSize = 15, minSize = 11) {
  let size = baseSize;
  while (size > minSize) {
    ctx.font = `700 ${size}px ${CARD_FONT_FAMILY}`;
    if (ctx.measureText(text).width <= maxWidth) return size;
    size -= 0.5;
  }
  return minSize;
}

function buildSignalCardData(item, copiedAtMs) {
  const { symbol, quote, evalInfo } = getEvaluation(item);
  const entryNum = parsePrice(item.Entry);
  const buys = evalInfo.buys || getSignalBuys(item);
  const buy1 = buys.find((b) => b.key === 'BUY1') || null;
  const extraBuysRaw = buys.filter((b) => b.key !== 'BUY1');
  const hitBuySet = new Set((evalInfo.hitBuys || []).map((b) => b.key));
  const filledBuys = evalInfo.filledBuys || (buy1 ? [buy1] : []);
  const hasMultiBuy = Boolean(evalInfo.hasMultiBuy && extraBuysRaw.length > 0);
  const avgNum =
    Number.isFinite(evalInfo.effectiveAvg) && evalInfo.effectiveAvg > 0
      ? evalInfo.effectiveAvg
      : entryNum;
  const hasAveraged = hasMultiBuy && filledBuys.length > 1;

  const tpNum = parsePrice(item.TP);
  const slNum = parsePrice(item.SL);
  const tpPct = calcPct(avgNum, tpNum);
  const slPct = calcPct(avgNum, slNum);
  const rr = calcRR(avgNum, tpNum, slNum);
  const cur = quote?.currency || (symbol.endsWith('.JK') ? 'IDR' : '');
  const displayTicker = String(item.Ticker || symbol).trim().replace(/\.JK$/i, '');
  const initials = (displayTicker || '??').slice(0, 2).toUpperCase();
  const hasQuote = Boolean(quote && Number.isFinite(quote.price));

  const targets = evalInfo.targets || getSignalTargets(item);
  const tp1 = targets.find((t) => t.key === 'TP1') || targets[0] || null;
  const extraTargetsRaw = targets.filter((t) => t.key === 'TP2' || t.key === 'TP3');
  const hitSet = new Set((evalInfo.hitTargets || []).map((t) => t.key));
  const nextLabel = evalInfo.nextTarget?.shortLabel || 'TP';
  const progressWidth = evalInfo.progressPct !== null ? Math.round(evalInfo.progressPct) : null;

  const isClosedBepCard =
    evalInfo.status === 'Hit Stoploss' &&
    (evalInfo.isClosedBep === true || String(evalInfo.hitReason || item?.HitReason || '').trim().toUpperCase() === 'BEP');
  const distText =
    evalInfo.distanceLabel ||
    (evalInfo.status === 'Target Archived'
      ? 'Target Tercapai'
      : evalInfo.status === 'Hit Stoploss'
        ? (isClosedBepCard ? 'BEP Tercapai' : 'SL Tercapai')
        : Number.isFinite(evalInfo.distanceToTpPct)
          ? evalInfo.distanceToTpPct > 0
            ? `Ke ${nextLabel} ${evalInfo.distanceToTpPct.toFixed(1)}%`
            : `Di atas ${nextLabel}`
          : '');

  let banner = null;
  if (evalInfo.status === 'Target Archived') {
    const tgtLabel = evalInfo.hitTargetLabel || evalInfo.finalTarget?.label || 'TP';
    const pricePart = Number.isFinite(evalInfo.hitPrice) ? ` • Hit ${formatPrice(evalInfo.hitPrice, '-', cur)}` : '';
    const refPart = Number.isFinite(evalInfo.targetLevel) ? ` (${tgtLabel} ${formatPrice(evalInfo.targetLevel, '-', cur)})` : '';
    const timePart = evalInfo.hitAt ? ` • ${formatSavedTime(evalInfo.hitAt)}` : '';
    banner = {
      tone: 'success',
      icon: 'check',
      text: `Target Archived${pricePart}${refPart}${timePart}`
    };
  } else if (evalInfo.status === 'Hit Stoploss') {
    const pricePart = Number.isFinite(evalInfo.hitPrice) ? ` • Hit ${formatPrice(evalInfo.hitPrice, '-', cur)}` : '';
    const refNum = isClosedBepCard
      ? (Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : avgNum)
      : slNum;
    const slPart = Number.isFinite(refNum) ? ` (${isClosedBepCard ? 'BEP' : 'SL'} ${formatPrice(refNum, '-', cur)})` : '';
    const timePart = evalInfo.hitAt ? ` • ${formatSavedTime(evalInfo.hitAt)}` : '';
    banner = isClosedBepCard
      ? {
          tone: 'warning',
          icon: 'shield',
          text: `Closed BEP${pricePart}${slPart}${timePart}`
        }
      : {
          tone: 'danger',
          icon: 'cross',
          text: `Hit Stoploss${pricePart}${slPart}${timePart}`
        };
  } else if ((evalInfo.hitTargets || []).length > 0 && extraTargetsRaw.length > 0) {
    const hitNames = evalInfo.hitTargets.map((t) => t.shortLabel).join(', ');
    const avgSuffix = hasAveraged ? ` • Avg ${formatPrice(avgNum, '-', cur)}` : '';
    const bepSuffix = evalInfo.bepActive && Number.isFinite(evalInfo.bepPrice)
      ? ` • Proteksi BEP @ ${formatPrice(evalInfo.bepPrice, '-', cur)}`
      : '';
    banner = {
      tone: 'success',
      icon: 'check',
      text: `${hitNames} tercapai • Menuju ${nextLabel}${evalInfo.status === 'Hold' ? ' (Hold)' : ''}${avgSuffix}${bepSuffix}`
    };
  } else if (hasAveraged) {
    const hitBuyNames = (evalInfo.hitBuys || []).map((b) => b.shortLabel).join(', ');
    banner = {
      tone: 'primary',
      icon: 'check',
      text: `${hitBuyNames} terisi • Avg aktif ${formatPrice(avgNum, '-', cur)}${evalInfo.status === 'Hold' ? ' (Hold)' : ''}`
    };
  } else if (evalInfo.status === 'Hold') {
    banner = {
      tone: 'warning',
      icon: 'pause',
      text: `Hold • Posisi ditahan${item.StatusLocked ? ' (Status Dikunci)' : ''}`
    };
  }

  const extraBuys = extraBuysRaw.map((b, bIdx) => {
    const isHit = hitBuySet.has(b.key);
    const projBuys = buys.slice(0, (buy1 ? 1 : 0) + bIdx + 1);
    const projAvg = calcAveragePrice(projBuys);
    const sub = isHit
      ? 'Masuk Avg'
      : Number.isFinite(projAvg)
        ? `Avg → ${formatPrice(projAvg, '-', cur)}`
        : '';
    return {
      label: b.label,
      value: formatPrice(b.price, b.raw, cur),
      sub,
      isHit
    };
  });

  const extraTargets = extraTargetsRaw.map((t) => {
    const pct = calcPct(avgNum, t.price);
    const rrTxt = calcRR(avgNum, t.price, slNum);
    return {
      label: t.label,
      value: formatPrice(t.price, t.raw, cur),
      sub: [pct, rrTxt].filter(Boolean).join(' • '),
      isHit: hitSet.has(t.key)
    };
  });

  const badgeTone =
    evalInfo.status === 'Target Archived'
      ? 'success'
      : isClosedBepCard
        ? 'warning'
        : evalInfo.status === 'Hit Stoploss'
          ? 'danger'
          : evalInfo.status === 'Hold'
            ? 'warning'
            : 'primary';

  const { src: logoSrc, fallbackSrc: logoFallback } = resolveTickerLogo(item);
  const logoCode = resolveStockbitLogoCode(item);
  const proxyLogoUrl = buildStockbitLogoProxyUrl(logoCode);

  return {
    displayTicker,
    initials,
    logoCode,
    proxyLogoUrl,
    logoSrc,
    logoFallback,
    rr,
    status: isClosedBepCard ? 'Closed BEP' : evalInfo.status,
    badgeTone,
    cardTone:
      evalInfo.status === 'Target Archived'
        ? 'archived'
        : isClosedBepCard
          ? 'bep'
          : evalInfo.status === 'Hit Stoploss'
            ? 'sl'
            : 'default',
    banner,
    hasQuote,
    quoteLabel: `HARGA${quote?.isDemo ? ' (DEMO)' : ''}`,
    quotePrice: hasQuote ? formatPrice(quote.price, '-', cur) : '-',
    quoteChange: hasQuote && Number.isFinite(quote.changePct) ? formatSignedPct(quote.changePct) : '',
    quoteChangePositive: hasQuote ? quote.changePct >= 0 : true,
    quoteRange:
      hasQuote && Number.isFinite(quote.dayHigh) && Number.isFinite(quote.dayLow)
        ? `H ${formatPrice(quote.dayHigh, '-', cur)} / L ${formatPrice(quote.dayLow, '-', cur)}`
        : '',
    quoteVol:
      hasQuote && Number.isFinite(quote.volume) && quote.volume > 0
        ? `Vol ${formatVolume(quote.volume)}`
        : '',
    isClosedBepCard,
    ladder: evalInfo.ladder || null,
    distanceMeta: evalInfo.distanceMeta || null,
    progressWidth,
    progressTone:
      evalInfo.status === 'Target Archived'
        ? 'success'
        : isClosedBepCard
          ? 'warning'
          : evalInfo.status === 'Hit Stoploss'
            ? 'danger'
            : 'primary',
    targetMarkers: evalInfo.targetMarkers || [],
    distText,
    entryLabel: hasAveraged
      ? `Avg (${filledBuys.length}/${buys.length})`
      : hasMultiBuy
        ? buy1?.label || 'Buy 1'
        : 'Entry',
    entryValue: formatPrice(avgNum, item.Entry, cur),
    entrySub: hasAveraged
      ? `Buy 1: ${formatPrice(entryNum, item.Entry, cur)}`
      : hasMultiBuy
        ? `${filledBuys.length}/${buys.length} terisi`
        : '',
    buy1Hit: Boolean(evalInfo.buy1Hit),
    tpLabel: `${tp1?.label || 'Take Profit'}${hitSet.has('TP1') && extraTargetsRaw.length > 0 ? ' ✓' : ''}`,
    tpValue: formatPrice(tpNum, item.TP, cur),
    tpSub: tpPct || '',
    slValue: formatPrice(slNum, item.SL, cur),
    slSub: slPct || '',
    extraBuys,
    extraTargets,
    periodText: item.Period || (item.StartDate ? `Sejak ${item.StartDate}` : '-'),
    copiedText: `Disalin: ${formatCopyTimestampWIB(copiedAtMs)}`
  };
}

function paintSignalCard(ctx, data, tokens, { tickerImg = null, brandImg = null, outerPad = 16, cardW = 420, dryRun = false } = {}) {
  const padX = 14;
  const innerW = cardW - padX * 2;
  const x0 = outerPad;
  const y0 = outerPad;
  let y = y0;

  // Hitung tinggi tiap blok lebih dulu agar clip/border kartu presisi di satu kali jalan
  const headerH = 52;

  let bannerLines = [];
  let bannerH = 0;
  if (data.banner) {
    ctx.font = `600 11px ${CARD_FONT_FAMILY}`;
    bannerLines = wrapCanvasText(ctx, data.banner.text, innerW - 18, 2);
    bannerH = 12 + bannerLines.length * 15;
  }

  const hasMetaRow = Boolean(data.quoteRange || data.quoteVol);
  const lad = data.ladder || null;
  const distMeta = data.distanceMeta || {};
  const hasLadder = Boolean(lad);
  const hasLadderLabels = Boolean(distMeta.leftText || distMeta.rightText || data.distText);
  const hasProgress = !hasLadder && data.progressWidth !== null;
  let quoteH = 10 + 22 + 10;
  if (hasMetaRow) quoteH += 16;
  if (hasLadder) {
    quoteH += 4 + 16 + (hasLadderLabels ? 20 : 2);
  } else if (hasProgress) {
    quoteH += 18;
  }

  const hasAnyMetricSub = Boolean(data.entrySub || data.tpSub || data.slSub);
  const metricsH = 13 + 16 + 22 + (hasAnyMetricSub ? 15 : 0) + 12;

  const extraBuysH = data.extraBuys.length > 0 ? 58 + 9 : 0;
  const extraTargetsH = data.extraTargets.length > 0 ? 58 + 11 : 0;

  const metaH = 38;
  const brandFooterH = 38;
  const cardH = headerH + bannerH + quoteH + metricsH + extraBuysH + extraTargetsH + metaH + brandFooterH;
  const totalH = cardH + outerPad * 2;

  if (dryRun) {
    return { cardH, totalH };
  }

  const totalW = cardW + outerPad * 2;

  // Background luar kanvas
  ctx.fillStyle = tokens.outerBg;
  ctx.fillRect(0, 0, totalW, totalH);

  // Soft shadow di bawah kartu
  ctx.save();
  roundRectPath(ctx, x0, y0, cardW, cardH, 12);
  ctx.shadowColor = tokens.shadowColor;
  ctx.shadowBlur = 18;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = tokens.bgCard;
  ctx.fill();
  ctx.restore();

  // Clip isi kartu ke sudut rounded
  ctx.save();
  roundRectPath(ctx, x0, y0, cardW, cardH, 12);
  ctx.clip();

  // Background gradient tubuh kartu
  const bodyGrad = ctx.createLinearGradient(0, y0, 0, y0 + cardH);
  bodyGrad.addColorStop(0, tokens.bgCard);
  bodyGrad.addColorStop(1, tokens.bgCardInner);
  ctx.fillStyle = bodyGrad;
  ctx.fillRect(x0, y0, cardW, cardH);

  // ── 1. Header Kartu (.card-top) ──
  ctx.fillStyle = tokens.bgCard;
  ctx.fillRect(x0, y, cardW, headerH);

  const avatarR = 16;
  const avatarCx = x0 + padX + avatarR;
  const avatarCy = y + headerH / 2;

  ctx.save();
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (tickerImg) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(avatarCx - avatarR, avatarCy - avatarR, avatarR * 2, avatarR * 2);
    const scale = Math.max((avatarR * 2) / tickerImg.naturalWidth, (avatarR * 2) / tickerImg.naturalHeight);
    const drawW = tickerImg.naturalWidth * scale;
    const drawH = tickerImg.naturalHeight * scale;
    ctx.drawImage(tickerImg, avatarCx - drawW / 2, avatarCy - drawH / 2, drawW, drawH);
  } else {
    ctx.fillStyle = tokens.primarySoft;
    ctx.fillRect(avatarCx - avatarR, avatarCy - avatarR, avatarR * 2, avatarR * 2);
    ctx.fillStyle = tokens.primary;
    ctx.font = `700 11.5px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.initials, avatarCx, avatarCy + 0.5);
  }
  ctx.restore();

  // Border tipis avatar
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  // R/R Pill kanan
  let rrReservedW = 0;
  if (data.rr) {
    ctx.font = `600 11px ${CARD_FONT_FAMILY}`;
    const pillTextW = ctx.measureText(data.rr).width;
    const pillW = pillTextW + 18;
    const pillH = 22;
    const pillX = x0 + cardW - padX - pillW;
    const pillY = y + (headerH - pillH) / 2;
    rrReservedW = pillW + 10;
    roundRectPath(ctx, pillX, pillY, pillW, pillH, 99);
    ctx.fillStyle = tokens.bgCardInner;
    ctx.fill();
    ctx.strokeStyle = tokens.border;
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = tokens.textMuted;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.rr, pillX + pillW / 2, pillY + pillH / 2 + 0.5);
  }

  // Ticker bersih (tanpa akhiran XXXX.JK)
  const textX = avatarCx + avatarR + 10;
  const maxTickerW = innerW - avatarR * 2 - 10 - rrReservedW;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = tokens.textMain;
  ctx.font = `700 16px ${CARD_FONT_FAMILY}`;
  ctx.fillText(truncateCanvasText(ctx, data.displayTicker, maxTickerW), textX, y + headerH / 2 + 0.5);

  y += headerH;
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y + 0.5);
  ctx.lineTo(x0 + cardW, y + 0.5);
  ctx.stroke();

  // ── 2. Hit Banner (jika ada) ──
  if (data.banner) {
    const toneMap = {
      success: { bg: tokens.successSoft, fg: tokens.success, border: tokens.archivedBorder },
      danger: { bg: tokens.dangerSoft, fg: tokens.danger, border: tokens.slBorder },
      primary: { bg: tokens.primarySoft, fg: tokens.primary, border: tokens.primaryBorder },
      warning: { bg: tokens.warningSoft, fg: tokens.warning, border: tokens.warningBorder }
    };
    const t = toneMap[data.banner.tone] || toneMap.primary;
    ctx.fillStyle = t.bg;
    ctx.fillRect(x0, y, cardW, bannerH);

    drawVectorIcon(ctx, data.banner.icon, x0 + padX + 5, y + 13.5, 10, t.fg);

    ctx.fillStyle = t.fg;
    ctx.font = `600 11px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    bannerLines.forEach((line, idx) => {
      ctx.fillText(line, x0 + padX + 16, y + 13.5 + idx * 15);
    });

    y += bannerH;
    ctx.strokeStyle = t.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, y + 0.5);
    ctx.lineTo(x0 + cardW, y + 0.5);
    ctx.stroke();
  }

  // ── 3. Live Quote Strip ──
  ctx.fillStyle = tokens.bgCardInner;
  ctx.fillRect(x0, y, cardW, quoteH);

  let qy = y + 10;
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
  ctx.fillStyle = tokens.textMuted;
  ctx.font = `600 10px ${CARD_FONT_FAMILY}`;
  ctx.fillText(data.quoteLabel, x0 + padX, qy + 15);
  const labelW = ctx.measureText(data.quoteLabel).width;

  ctx.fillStyle = tokens.textMain;
  ctx.font = `700 16px ${CARD_FONT_FAMILY}`;
  ctx.fillText(data.quotePrice, x0 + padX + labelW + 8, qy + 16);
  const priceW = ctx.measureText(data.quotePrice).width;

  if (data.quoteChange) {
    ctx.fillStyle = data.quoteChangePositive ? tokens.success : tokens.danger;
    ctx.font = `600 12px ${CARD_FONT_FAMILY}`;
    ctx.fillText(data.quoteChange, x0 + padX + labelW + 8 + priceW + 8, qy + 15);
  }
  qy += 22;

  if (hasMetaRow) {
    ctx.fillStyle = tokens.textMuted;
    ctx.font = `500 10.5px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.fillText(data.quoteRange, x0 + padX, qy + 11);
    ctx.textAlign = 'right';
    ctx.fillText(data.quoteVol, x0 + cardW - padX, qy + 11);
    qy += 16;
  }

  if (hasLadder) {
    const tone = distMeta.tone || 'is-neutral';
    const barX = x0 + padX + 5;
    const barW = Math.max(80, innerW - 10);
    const barH = 6;
    const trackCy = qy + 4 + 8;
    const barY = trackCy - barH / 2;
    const toX = (pct) => barX + (barW * Math.max(0, Math.min(100, pct))) / 100;

    // Base track
    roundRectPath(ctx, barX, barY, barW, barH, 99);
    ctx.fillStyle = tokens.bgHover;
    ctx.fill();

    // Zones (risk / reward / active) — sama dengan buildPriceLadderHtml()
    const drawZone = (pctA, pctB, color, alpha = 1) => {
      if (!Number.isFinite(pctA) || !Number.isFinite(pctB)) return;
      const x1 = toX(Math.min(pctA, pctB));
      const x2 = toX(Math.max(pctA, pctB));
      const w = x2 - x1;
      if (w <= 0) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      roundRectPath(ctx, x1, barY, w, barH, 99);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    };

    const ePct = lad.entryPct;
    const sPct = lad.slPct;
    const fPct = lad.finalTpPct;
    const pPct = lad.pricePct;

    drawZone(sPct, ePct, tokens.dangerSoft, 1);
    drawZone(ePct, fPct, tokens.successSoft, 1);

    if (Number.isFinite(ePct) && Number.isFinite(pPct) && Math.abs(pPct - ePct) > 0.2) {
      const isProfitSide = pPct >= ePct;
      let activeColor = isProfitSide ? tokens.success : tokens.danger;
      let activeAlpha = isProfitSide ? 0.72 : 0.78;
      if (data.status === 'Target Archived') {
        activeColor = tokens.success;
        activeAlpha = 0.72;
      } else if (data.isClosedBepCard || data.status === 'Closed BEP') {
        activeColor = tokens.warning;
        activeAlpha = 0.78;
      } else if (data.status === 'Hit Stoploss' || tone === 'is-testing-sl' || tone === 'is-near-sl') {
        activeColor = tokens.danger;
        activeAlpha = 0.78;
      } else if (tone === 'is-warn-sl') {
        activeColor = tokens.warning;
        activeAlpha = 0.78;
      }
      drawZone(ePct, pPct, activeColor, activeAlpha);
    }

    // Helper tick marker (mirip .ladder-marker + box-shadow outline)
    const drawLadderTick = (pct, width, height, color, alpha = 1, haloColor = null) => {
      if (!Number.isFinite(pct)) return;
      const mx = toX(pct);
      const tx = mx - width / 2;
      const ty = trackCy - height / 2;
      ctx.save();
      if (haloColor) {
        roundRectPath(ctx, tx - 3, ty - 3, width + 6, height + 6, 3);
        ctx.fillStyle = haloColor;
        ctx.fill();
      }
      ctx.globalAlpha = alpha;
      roundRectPath(ctx, tx - 1, ty - 1, width + 2, height + 2, 2);
      ctx.fillStyle = tokens.bgCardInner;
      ctx.fill();
      roundRectPath(ctx, tx, ty, width, height, 1);
      ctx.fillStyle = color;
      ctx.fill();
      ctx.restore();
    };

    if (lad.autoBepActive && Number.isFinite(lad.origSlPct) && Number.isFinite(lad.origSl)) {
      drawLadderTick(lad.origSlPct, 2, 9, tokens.danger, 0.35);
    }
    if (Number.isFinite(sPct) && Number.isFinite(lad.effectiveSl)) {
      if (lad.autoBepActive) {
        drawLadderTick(sPct, 3, 15, tokens.warning, 1);
      } else {
        drawLadderTick(sPct, 2.5, 11, tokens.danger, 1);
      }
    }
    if (Number.isFinite(ePct) && Number.isFinite(lad.entryPrice)) {
      drawLadderTick(ePct, 2.5, 13, tokens.primary, 1);
    }
    for (const tm of (lad.tpMarkersPct || [])) {
      if (!Number.isFinite(tm.pct)) continue;
      drawLadderTick(
        tm.pct,
        tm.isHit || tm.isNext ? 2.5 : 2,
        11,
        tokens.success,
        tm.isHit || tm.isNext ? 1 : 0.75,
        tm.isHit ? tokens.successSoft : null
      );
    }

    // Live price dot
    if (Number.isFinite(pPct) && Number.isFinite(lad.livePrice)) {
      const dx = toX(pPct);
      const dotPalette =
        tone === 'is-near-tp' || tone === 'is-hit' || tone === 'is-testing-tp'
          ? { fill: tokens.success, ring: tokens.successSoft }
          : tone === 'is-warn-sl' || tone === 'is-bep'
            ? { fill: tokens.warning, ring: tokens.warningSoft }
            : tone === 'is-near-sl' || tone === 'is-sl' || tone === 'is-testing-sl'
              ? { fill: tokens.danger, ring: tokens.dangerSoft }
              : { fill: tokens.primary, ring: tokens.primarySoft };
      ctx.save();
      ctx.beginPath();
      ctx.arc(dx, trackCy, 8, 0, Math.PI * 2);
      ctx.fillStyle = dotPalette.ring;
      ctx.fill();

      ctx.beginPath();
      ctx.arc(dx, trackCy, 4, 0, Math.PI * 2);
      ctx.fillStyle = dotPalette.fill;
      ctx.fill();
      ctx.strokeStyle = tokens.bgCardInner;
      ctx.lineWidth = 2;
      ctx.stroke();
      ctx.restore();
    }

    // Label jarak kiri–kanan + pill highlight uji SL/TP
    if (hasLadderLabels) {
      const labelCy = qy + 4 + 16 + 10;
      const getDistStyle = (distTone) => {
        if (distTone === 'danger') return { color: tokens.danger, weight: 600 };
        if (distTone === 'warning' || distTone === 'bep') return { color: tokens.warning, weight: 600 };
        if (distTone === 'success') return { color: tokens.success, weight: 600 };
        if (distTone === 'entry') return { color: tokens.primary, weight: 600 };
        return { color: tokens.textMuted, weight: 500 };
      };

      const leftText = distMeta.leftText || '';
      const rightText = distMeta.rightText || '';
      const leftTone = distMeta.leftTone || 'muted';
      const rightTone = distMeta.rightTone || 'muted';

      const drawDistLabel = (text, distTone, align, maxW, pillBg = null) => {
        if (!text || maxW <= 0) return;
        const st = getDistStyle(distTone);
        const pad = pillBg ? 6 : 0;
        ctx.font = `${st.weight} 9.8px ${CARD_FONT_FAMILY}`;
        const clipped = truncateCanvasText(ctx, text, Math.max(10, maxW - pad * 2));
        const tw = ctx.measureText(clipped).width;
        const edgeX = align === 'left' ? x0 + padX : x0 + cardW - padX;

        if (pillBg) {
          const pillW = tw + pad * 2;
          const pillH = 15;
          const px = align === 'left' ? edgeX : edgeX - pillW;
          roundRectPath(ctx, px, labelCy - pillH / 2, pillW, pillH, 99);
          ctx.fillStyle = pillBg;
          ctx.fill();
        }

        ctx.fillStyle = st.color;
        ctx.textAlign = align;
        ctx.textBaseline = 'middle';
        ctx.fillText(clipped, align === 'left' ? edgeX + pad : edgeX - pad, labelCy + 0.5);
      };

      if (leftText || rightText) {
        const leftPill = tone === 'is-testing-sl' && leftTone === 'danger' ? tokens.dangerSoft : null;
        const rightPill = tone === 'is-testing-tp' && rightTone === 'success' ? tokens.successSoft : null;
        const gapLabels = leftText && rightText ? 8 : 0;
        const maxSideW = leftText && rightText ? (innerW - gapLabels) / 2 : innerW;
        drawDistLabel(leftText, leftTone, 'left', maxSideW, leftPill);
        drawDistLabel(rightText, rightTone, 'right', maxSideW, rightPill);
      } else if (data.distText) {
        drawDistLabel(data.distText, 'muted', 'left', innerW, null);
      }
    }
  } else if (hasProgress) {
    const barY = qy + 7;
    const barH = 6;
    ctx.font = `500 10px ${CARD_FONT_FAMILY}`;
    const distW = data.distText ? ctx.measureText(data.distText).width + 10 : 0;
    const barW = Math.max(80, innerW - distW);

    roundRectPath(ctx, x0 + padX, barY, barW, barH, 99);
    ctx.fillStyle = tokens.bgHover;
    ctx.fill();

    const pctClamped = Math.max(0, Math.min(100, data.progressWidth));
    if (pctClamped > 0) {
      ctx.save();
      roundRectPath(ctx, x0 + padX, barY, barW, barH, 99);
      ctx.clip();
      const fillColor =
        data.progressTone === 'success'
          ? tokens.success
          : data.progressTone === 'warning'
            ? tokens.warning
            : data.progressTone === 'danger'
              ? tokens.danger
              : tokens.primary;
      ctx.fillStyle = fillColor;
      ctx.fillRect(x0 + padX, barY, (barW * pctClamped) / 100, barH);
      ctx.restore();
    }

    for (const m of data.targetMarkers) {
      const mx = x0 + padX + (barW * Math.max(0, Math.min(100, m.pct))) / 100;
      ctx.fillStyle = tokens.bgWidget;
      ctx.fillRect(mx - 1, barY, 2, barH);
    }

    if (data.distText) {
      ctx.fillStyle = tokens.textMuted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText(data.distText, x0 + cardW - padX, barY + barH / 2 + 0.5);
    }
  }

  y += quoteH;
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y + 0.5);
  ctx.lineTo(x0 + cardW, y + 0.5);
  ctx.stroke();

  // ── 4. Metrics Grid (Entry / TP / SL) ──
  const gap = 8;
  const colW = (innerW - gap * 2) / 3;
  const metrics = [
    {
      label: data.entryLabel,
      val: data.entryValue,
      sub: data.entrySub,
      color: tokens.primary,
      subColor: tokens.textMuted,
      hitChip: data.buy1Hit
    },
    {
      label: data.tpLabel,
      val: data.tpValue,
      sub: data.tpSub,
      color: tokens.success,
      subColor: tokens.success,
      hitChip: false
    },
    {
      label: 'Stop Loss',
      val: data.slValue,
      sub: data.slSub,
      color: tokens.danger,
      subColor: tokens.danger,
      hitChip: false
    }
  ];

  const my = y + 13;
  metrics.forEach((m, idx) => {
    const mx = x0 + padX + idx * (colW + gap);
    let labelMaxW = colW;
    if (m.hitChip) {
      const chipW = 36;
      const chipH = 14;
      const chipX = mx + colW - chipW;
      const chipY = my - 1;
      labelMaxW = Math.max(20, colW - chipW - 4);
      roundRectPath(ctx, chipX, chipY, chipW, chipH, 99);
      ctx.fillStyle = tokens.primarySoft;
      ctx.fill();
      drawVectorIcon(ctx, 'check', chipX + 9, chipY + chipH / 2 + 0.2, 7.5, tokens.primary);
      ctx.fillStyle = tokens.primary;
      ctx.font = `700 8.8px ${CARD_FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText('Hit', chipX + 15, chipY + chipH / 2 + 0.5);
    }

    ctx.fillStyle = tokens.textMuted;
    ctx.font = `500 10.5px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(truncateCanvasText(ctx, m.label, labelMaxW), mx, my);

    const valFontSize = fitMetricFontSize(ctx, m.val, colW, 15, 11);
    ctx.fillStyle = m.color;
    ctx.font = `700 ${valFontSize}px ${CARD_FONT_FAMILY}`;
    ctx.fillText(truncateCanvasText(ctx, m.val, colW), mx, my + 16);

    if (m.sub) {
      ctx.fillStyle = m.subColor;
      ctx.font = `500 10.5px ${CARD_FONT_FAMILY}`;
      ctx.fillText(truncateCanvasText(ctx, m.sub, colW), mx, my + 37);
    }
  });

  y += metricsH;

  // ── 5. Extra Buys (Buy 2 / Buy 3) ──
  const drawMiniBoxRow = (items, tone) => {
    if (!items.length) return;
    const cols = items.length;
    const boxW = (innerW - gap * (cols - 1)) / cols;
    const boxH = 58;
    const accent = tone === 'buy' ? tokens.primary : tokens.success;
    const accentSoft = tone === 'buy' ? tokens.primarySoft : tokens.successSoft;
    const valColor = tone === 'buy' ? tokens.indigo : tokens.success;
    const dashBorder = tone === 'buy' ? 'rgba(59, 130, 246, 0.35)' : tokens.border;
    const solidBorder = tone === 'buy' ? 'rgba(59, 130, 246, 0.55)' : 'rgba(16, 185, 129, 0.5)';

    items.forEach((box, idx) => {
      const bx = x0 + padX + idx * (boxW + gap);
      ctx.save();
      roundRectPath(ctx, bx, y, boxW, boxH, 7);
      ctx.fillStyle = box.isHit ? accentSoft : tokens.bgCardInner;
      ctx.fill();
      ctx.strokeStyle = box.isHit ? solidBorder : dashBorder;
      ctx.lineWidth = 1;
      if (!box.isHit) ctx.setLineDash([4, 3]);
      ctx.stroke();
      ctx.restore();

      let lMaxW = boxW - 18;
      if (box.isHit) {
        const chipW = 36;
        const chipH = 14;
        const chipX = bx + boxW - 9 - chipW;
        const chipY = y + 7;
        lMaxW = Math.max(20, boxW - 18 - chipW - 4);
        roundRectPath(ctx, chipX, chipY, chipW, chipH, 99);
        ctx.fillStyle = tokens.bgWidget;
        ctx.fill();
        drawVectorIcon(ctx, 'check', chipX + 9, chipY + chipH / 2 + 0.2, 7.5, accent);
        ctx.fillStyle = accent;
        ctx.font = `700 8.8px ${CARD_FONT_FAMILY}`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText('Hit', chipX + 15, chipY + chipH / 2 + 0.5);
      }

      ctx.fillStyle = tokens.textMuted;
      ctx.font = `500 10.5px ${CARD_FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(truncateCanvasText(ctx, box.label, lMaxW), bx + 9, y + 7);

      const vSize = fitMetricFontSize(ctx, box.value, boxW - 18, 13.5, 10.5);
      ctx.fillStyle = valColor;
      ctx.font = `700 ${vSize}px ${CARD_FONT_FAMILY}`;
      ctx.fillText(truncateCanvasText(ctx, box.value, boxW - 18), bx + 9, y + 23);

      if (box.sub) {
        ctx.fillStyle = tone === 'buy' ? (box.isHit ? tokens.primary : tokens.textMuted) : tokens.success;
        ctx.font = `500 10px ${CARD_FONT_FAMILY}`;
        ctx.fillText(truncateCanvasText(ctx, box.sub, boxW - 18), bx + 9, y + 40);
      }
    });
  };

  if (data.extraBuys.length > 0) {
    drawMiniBoxRow(data.extraBuys, 'buy');
    y += 58 + 9;
  }

  // ── 6. Extra Targets (TP 2 / TP 3) ──
  if (data.extraTargets.length > 0) {
    drawMiniBoxRow(data.extraTargets, 'tp');
    y += 58 + 11;
  }

  // Divider sebelum Meta Row
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y + 0.5);
  ctx.lineTo(x0 + cardW, y + 0.5);
  ctx.stroke();

  // ── 7. Meta Row (Periode & Status Badge) ──
  const metaCy = y + metaH / 2;
  ctx.font = `600 10.5px ${CARD_FONT_FAMILY}`;
  const badgeTextW = ctx.measureText(data.status).width;
  const badgeW = badgeTextW + 18;
  const badgeH = 21;
  const badgeX = x0 + cardW - padX - badgeW;
  const badgeY = metaCy - badgeH / 2;
  const badgeColors = {
    success: { bg: tokens.successSoft, fg: tokens.success },
    danger: { bg: tokens.dangerSoft, fg: tokens.danger },
    warning: { bg: tokens.warningSoft, fg: tokens.warning },
    primary: { bg: tokens.primarySoft, fg: tokens.primary }
  };
  const bc = badgeColors[data.badgeTone] || badgeColors.primary;
  roundRectPath(ctx, badgeX, badgeY, badgeW, badgeH, 6);
  ctx.fillStyle = bc.bg;
  ctx.fill();
  ctx.fillStyle = bc.fg;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(data.status, badgeX + badgeW / 2, metaCy + 0.5);

  drawVectorIcon(ctx, 'clock', x0 + padX + 6, metaCy, 12, tokens.textMuted);
  ctx.fillStyle = tokens.textMuted;
  ctx.font = `500 11px ${CARD_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const periodMaxW = Math.max(40, innerW - badgeW - 28);
  ctx.fillText(truncateCanvasText(ctx, data.periodText, periodMaxW), x0 + padX + 18, metaCy + 0.5);

  y += metaH;

  // Divider sebelum Brand + Timestamp Footer
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y + 0.5);
  ctx.lineTo(x0 + cardW, y + 0.5);
  ctx.stroke();

  // ── 8. Footer Branding & Timestamp Salin ──
  ctx.fillStyle = tokens.bgCardInner;
  ctx.fillRect(x0, y, cardW, brandFooterH);
  const footCy = y + brandFooterH / 2;

  let brandX = x0 + padX;
  if (brandImg) {
    const logoSize = 20;
    const logoY = footCy - logoSize / 2;
    ctx.save();
    roundRectPath(ctx, brandX, logoY, logoSize, logoSize, 5);
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(brandX, logoY, logoSize, logoSize);
    ctx.drawImage(brandImg, brandX, logoY, logoSize, logoSize);
    ctx.restore();

    roundRectPath(ctx, brandX, logoY, logoSize, logoSize, 5);
    ctx.strokeStyle = tokens.border;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    brandX += logoSize + 7;
  }

  ctx.fillStyle = tokens.textMain;
  ctx.font = `700 11px ${CARD_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('Folk Trader', brandX, footCy + 0.5);

  // Timestamp kanan
  ctx.font = `600 9.6px ${CARD_FONT_FAMILY}`;
  const tsTextW = ctx.measureText(data.copiedText).width;
  ctx.fillStyle = tokens.textMuted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(data.copiedText, x0 + cardW - padX, footCy + 0.5);
  drawVectorIcon(ctx, 'clock', x0 + cardW - padX - tsTextW - 8, footCy, 10, tokens.textMuted);

  ctx.restore();

  // Border luar kartu sesuai status
  roundRectPath(ctx, x0 + 0.5, y0 + 0.5, cardW - 1, cardH - 1, 12);
  ctx.strokeStyle =
    data.cardTone === 'archived'
      ? tokens.archivedBorder
      : data.cardTone === 'bep'
        ? tokens.bepBorder
        : data.cardTone === 'sl'
          ? tokens.slBorder
          : tokens.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  return { cardH, totalH };
}

function canvasToPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob((blob) => {
        if (blob) {
          resolve(blob);
        } else {
          reject(new Error('Gagal membuat blob PNG'));
        }
      }, 'image/png');
    } catch (err) {
      reject(err);
    }
  });
}

async function renderSignalCardBlob(item, copiedAtMs) {
  const data = buildSignalCardData(item, copiedAtMs);
  const tokens = getSignalCardThemeTokens();
  const outerPad = 16;
  const cardW = 420;
  const dpr = 2;

  // Tunggu sebentar agar webfont Inter siap jika tersedia
  if (document.fonts && document.fonts.ready) {
    await Promise.race([
      document.fonts.ready.catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 350))
    ]);
  }

  const brandImgPromise = getBrandLogoImage();
  const tickerImgPromise = loadTickerLogoForCanvas(data);

  const [brandImg, tickerImg] = await Promise.all([brandImgPromise, tickerImgPromise]);

  const drawWithAssets = (resolvedTickerImg) => {
    const measureCanvas = document.createElement('canvas');
    const mCtx = measureCanvas.getContext('2d');
    const { totalH } = paintSignalCard(mCtx, data, tokens, {
      tickerImg: resolvedTickerImg,
      brandImg,
      outerPad,
      cardW,
      dryRun: true
    });

    const canvas = document.createElement('canvas');
    const totalW = cardW + outerPad * 2;
    canvas.width = Math.round(totalW * dpr);
    canvas.height = Math.round(totalH * dpr);
    const ctx = canvas.getContext('2d');
    ctx.scale(dpr, dpr);
    paintSignalCard(ctx, data, tokens, {
      tickerImg: resolvedTickerImg,
      brandImg,
      outerPad,
      cardW,
      dryRun: false
    });
    return canvas;
  };

  try {
    const canvas = drawWithAssets(tickerImg);
    return await canvasToPngBlob(canvas);
  } catch {
    // Jika gambar emiten eksternal memicu tainted canvas, render ulang dengan avatar inisial
    const safeCanvas = drawWithAssets(null);
    return canvasToPngBlob(safeCanvas);
  }
}

function downloadBlobFile(blob, filename) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

async function copyPlanAsSignalCard(item) {
  const copiedAtMs = Date.now();
  const { symbol } = getEvaluation(item);
  const displayTicker = item.Ticker || symbol.replace(/\.JK$/i, '') || 'SIGNAL';
  const safeTicker = displayTicker.replace(/[^A-Za-z0-9_-]+/g, '').toUpperCase() || 'SIGNAL';
  const filename = `signal-${safeTicker}-${formatCopyFilenameStampWIB(copiedAtMs)}.png`;

  const blobPromise = renderSignalCardBlob(item, copiedAtMs);

  // 1) Safari/iOS: panggil ClipboardItem dengan Promise langsung di dalam klik gesture
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.write === 'function') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blobPromise })]);
      showToast(`Signal Card ${displayTicker} disalin (+ waktu salin)!`, 3000);
      return;
    } catch {
      // Lanjut coba metode Blob ter-resolve
    }
  }

  let blob;
  try {
    blob = await blobPromise;
  } catch {
    showToast(`Gagal membuat Signal Card ${displayTicker}`);
    return;
  }

  // 2) Beberapa versi Chromium/Android menolak Promise di dalam ClipboardItem
  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.write === 'function') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      showToast(`Signal Card ${displayTicker} disalin (+ waktu salin)!`, 3000);
      return;
    } catch {
      // Lanjut fallback unduh PNG
    }
  }

  // 3) Fallback otomatis jika browser memblokir salin gambar ke clipboard (mis. HTTP / izin ditolak)
  downloadBlobFile(blob, filename);
  showToast(`Salin gambar tidak diizinkan browser — ${displayTicker} diunduh (PNG)`, 3600);
}

// ========================================================
// Share Chart Dialog (Offscreen Preview + Indicators + Save/Copy/Share)
// ========================================================
function captureChartMountCanvasFallback(mountEl, bgColor) {
  if (!mountEl) return null;
  const rect = mountEl.getBoundingClientRect();
  const cssW = Math.round(rect.width);
  const cssH = Math.round(rect.height);
  if (cssW <= 0 || cssH <= 0) return null;

  const canvases = Array.from(mountEl.querySelectorAll('canvas'));
  if (!canvases.length) return null;

  const dpr = Math.min(2, window.devicePixelRatio || 1);
  const out = document.createElement('canvas');
  out.width = Math.round(cssW * dpr);
  out.height = Math.round(cssH * dpr);
  const ctx = out.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.fillStyle = bgColor || '#12151b';
  ctx.fillRect(0, 0, cssW, cssH);

  for (const c of canvases) {
    if (!c.width || !c.height) continue;
    const cRect = c.getBoundingClientRect();
    if (cRect.width <= 0 || cRect.height <= 0) continue;
    ctx.drawImage(c, cRect.left - rect.left, cRect.top - rect.top, cRect.width, cRect.height);
  }
  return out;
}

function captureLightweightChartCanvas(chart, mountEl, bgColor) {
  if (chart && typeof chart.takeScreenshot === 'function') {
    try {
      const shot = chart.takeScreenshot();
      if (shot && shot.width > 0 && shot.height > 0) {
        return shot;
      }
    } catch {
      // Lanjut fallback compositing canvas DOM
    }
  }
  return captureChartMountCanvasFallback(mountEl, bgColor);
}

const SHARE_CHART_CARD_W = 760;
const SHARE_CHART_DRAW_H = 410;
const SHARE_CHART_OUTER_PAD = 16;
const SHARE_CHART_DPR = 2;

function canSharePngFiles() {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
  if (typeof File === 'undefined') return false;
  if (typeof navigator.canShare !== 'function') return true;
  try {
    const probe = new File([new Uint8Array([137, 80, 78, 71])], 'probe.png', { type: 'image/png' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

function buildChartPhotoData(snapshot, sharedAtMs, { showIndicators = true, ohlcTextOverride = '' } = {}) {
  const { item, symbol, quote, evalInfo, range, interval, currency, isDemo, sourceNote, latestCandle } = snapshot;
  const cur = currency || quote?.currency || (symbol.endsWith('.JK') ? 'IDR' : '');
  const displayTicker = String(item.Ticker || symbol).trim().replace(/\.JK$/i, '') || 'CHART';
  const initials = (displayTicker || '??').slice(0, 2).toUpperCase();

  let livePriceText = '-';
  let livePriceTone = 'neutral';
  if (quote && Number.isFinite(quote.price)) {
    const hasPct = Number.isFinite(quote.changePct);
    const pctStr = hasPct ? formatSignedPct(quote.changePct) : '';
    livePriceText = pctStr ? `${formatPrice(quote.price, '-', cur)} (${pctStr})` : formatPrice(quote.price, '-', cur);
    livePriceTone = !hasPct ? 'neutral' : quote.changePct >= 0 ? 'up' : 'down';
  }

  const levels = [];
  if (showIndicators) {
    const entryNum = parsePrice(item.Entry);
    const slNum = parsePrice(item.SL);
    const chartBuys = evalInfo.buys || getSignalBuys(item);
    const hitBuySet = new Set((evalInfo.hitBuys || []).map((b) => b.key));
    const filledBuys = evalInfo.filledBuys || [];
    const effectiveAvg = Number.isFinite(evalInfo.effectiveAvg) && evalInfo.effectiveAvg > 0 ? evalInfo.effectiveAvg : entryNum;

    if (evalInfo.hasMultiBuy) {
      for (const b of chartBuys) {
        const isHit = b.key === 'BUY1' || hitBuySet.has(b.key);
        levels.push({
          label: `${b.label}${isHit && b.key !== 'BUY1' ? ' ✓' : ''}`,
          value: formatPrice(b.price, b.raw, cur),
          tone: b.key === 'BUY1' ? 'primary' : 'indigo'
        });
      }
      if (filledBuys.length > 1) {
        levels.push({
          label: `Avg (${filledBuys.length}/${chartBuys.length})`,
          value: formatPrice(effectiveAvg, '-', cur),
          tone: 'primary'
        });
      }
    } else {
      levels.push({
        label: 'Entry',
        value: formatPrice(entryNum, item.Entry, cur),
        tone: 'primary'
      });
    }

    const targets = evalInfo.targets || getSignalTargets(item);
    for (const t of targets) {
      levels.push({
        label: t.label,
        value: formatPrice(t.price, t.raw, cur),
        tone: 'success'
      });
    }

    levels.push({
      label: 'Stop Loss',
      value: formatPrice(slNum, item.SL, cur),
      tone: 'danger'
    });

    if (evalInfo.bepActive && Number.isFinite(evalInfo.bepPrice) && evalInfo.bepPrice !== slNum) {
      levels.push({
        label: 'Proteksi BEP',
        value: formatPrice(evalInfo.bepPrice, '-', cur),
        tone: 'warning'
      });
    }

    const isClosedBepChart =
      evalInfo.status === 'Hit Stoploss' &&
      (evalInfo.isClosedBep === true || String(evalInfo.hitReason || item?.HitReason || '').trim().toUpperCase() === 'BEP');
    const statusTone =
      evalInfo.status === 'Target Archived'
        ? 'success'
        : isClosedBepChart
          ? 'warning'
          : evalInfo.status === 'Hit Stoploss'
            ? 'danger'
            : evalInfo.status === 'Hold'
              ? 'warning'
              : 'primary';

    levels.push({
      label: 'Status',
      value: isClosedBepChart ? 'Closed BEP' : evalInfo.status,
      tone: statusTone
    });
  }

  const rangeLabel = String(range || '1mo').replace(/mo$/i, 'M').toUpperCase();
  const intervalLabel = String(interval || '1d').toLowerCase() === '1d' ? '1D' : String(interval || '').toLowerCase();
  const tfText = `${rangeLabel} • ${intervalLabel}`;

  const rawReadout = (ohlcTextOverride || dom.chartOhlcReadout?.textContent || '').trim();
  let ohlcText = rawReadout && !/Memuat|Gagal|Geser grafik/i.test(rawReadout) ? rawReadout : '';
  if (!ohlcText && latestCandle) {
    const o = formatPrice(latestCandle.open, '-', cur);
    const h = formatPrice(latestCandle.high, '-', cur);
    const l = formatPrice(latestCandle.low, '-', cur);
    const c = formatPrice(latestCandle.close, '-', cur);
    ohlcText = `O ${o}  H ${h}  L ${l}  C ${c}`;
  }

  const { src: logoSrc, fallbackSrc: logoFallback } = resolveTickerLogo(item);
  const logoCode = resolveStockbitLogoCode(item);
  const proxyLogoUrl = buildStockbitLogoProxyUrl(logoCode);

  return {
    displayTicker,
    initials,
    logoCode,
    proxyLogoUrl,
    logoSrc,
    logoFallback,
    livePriceText,
    livePriceTone,
    rangeLabel,
    tfText,
    levels,
    ohlcText,
    isDemo: Boolean(isDemo),
    showIndicators: Boolean(showIndicators),
    sourceNote: sourceNote || (isDemo ? 'Data Simulasi Demo' : 'Sumber Yahoo Finance ( delayed )'),
    copiedText: `Snapshot: ${formatCopyTimestampWIB(sharedAtMs)}`
  };
}

function paintChartPhotoCard(
  ctx,
  data,
  chartShot,
  tokens,
  {
    tickerImg = null,
    brandImg = null,
    outerPad = SHARE_CHART_OUTER_PAD,
    cardW = SHARE_CHART_CARD_W,
    chartDrawH = SHARE_CHART_DRAW_H,
    showIndicators = true,
    dryRun = false
  } = {}
) {
  const padX = 16;
  const x0 = outerPad;
  const y0 = outerPad;
  const innerW = cardW - padX * 2;
  let y = y0;

  const headerH = 54;
  const hasLevels = Boolean(showIndicators && data.levels.length > 0);
  const maxCols = cardW >= 620 ? 6 : 4;
  const levelCount = data.levels.length;
  const cols = hasLevels
    ? levelCount <= maxCols
      ? Math.max(1, levelCount)
      : Math.ceil(levelCount / Math.ceil(levelCount / maxCols))
    : 1;
  const rows = hasLevels ? Math.max(1, Math.ceil(levelCount / cols)) : 0;
  const rowH = 38;
  const levelsPadY = 10;
  const levelsH = hasLevels ? levelsPadY * 2 + rows * rowH : 0;
  const ohlcBarH = 32;
  const footerH = 40;
  const cardH = headerH + levelsH + ohlcBarH + chartDrawH + footerH;
  const totalW = cardW + outerPad * 2;
  const totalH = cardH + outerPad * 2;

  if (dryRun) {
    return { cardH, totalW, totalH };
  }

  // Background luar kanvas
  ctx.fillStyle = tokens.outerBg;
  ctx.fillRect(0, 0, totalW, totalH);

  // Shadow lembut kartu
  ctx.save();
  roundRectPath(ctx, x0, y0, cardW, cardH, 12);
  ctx.shadowColor = tokens.shadowColor;
  ctx.shadowBlur = 20;
  ctx.shadowOffsetY = 6;
  ctx.fillStyle = tokens.bgWidget;
  ctx.fill();
  ctx.restore();

  // Clip isi ke sudut rounded
  ctx.save();
  roundRectPath(ctx, x0, y0, cardW, cardH, 12);
  ctx.clip();

  // ── 1. Header ──
  ctx.fillStyle = tokens.bgWidget;
  ctx.fillRect(x0, y, cardW, headerH);

  const avatarR = 15;
  const avatarCx = x0 + padX + avatarR;
  const avatarCy = y + headerH / 2;

  ctx.save();
  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
  ctx.closePath();
  ctx.clip();
  if (tickerImg) {
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(avatarCx - avatarR, avatarCy - avatarR, avatarR * 2, avatarR * 2);
    const scale = Math.max((avatarR * 2) / tickerImg.naturalWidth, (avatarR * 2) / tickerImg.naturalHeight);
    const drawW = tickerImg.naturalWidth * scale;
    const drawH = tickerImg.naturalHeight * scale;
    ctx.drawImage(tickerImg, avatarCx - drawW / 2, avatarCy - drawH / 2, drawW, drawH);
  } else {
    ctx.fillStyle = tokens.primarySoft;
    ctx.fillRect(avatarCx - avatarR, avatarCy - avatarR, avatarR * 2, avatarR * 2);
    ctx.fillStyle = tokens.primary;
    ctx.font = `700 11px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.initials, avatarCx, avatarCy + 0.5);
  }
  ctx.restore();

  ctx.beginPath();
  ctx.arc(avatarCx, avatarCy, avatarR, 0, Math.PI * 2);
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  // Pill timeframe kanan
  ctx.font = `600 11px ${CARD_FONT_FAMILY}`;
  const tfW = ctx.measureText(data.tfText).width + 18;
  const tfH = 24;
  const tfX = x0 + cardW - padX - tfW;
  const tfY = y + (headerH - tfH) / 2;
  roundRectPath(ctx, tfX, tfY, tfW, tfH, 99);
  ctx.fillStyle = tokens.primarySoft;
  ctx.fill();
  ctx.strokeStyle = tokens.primaryBorder;
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.fillStyle = tokens.primary;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(data.tfText, tfX + tfW / 2, tfY + tfH / 2 + 0.5);

  // Ticker & Live Price Pill
  const tickerX = avatarCx + avatarR + 10;
  ctx.font = `700 12px ${CARD_FONT_FAMILY}`;
  const liveW = data.livePriceText && data.livePriceText !== '-' ? ctx.measureText(data.livePriceText).width + 16 : 0;
  const maxTickerW = Math.max(60, tfX - tickerX - (liveW ? liveW + 18 : 12));

  ctx.font = `700 16px ${CARD_FONT_FAMILY}`;
  const renderedTicker = truncateCanvasText(ctx, data.displayTicker, maxTickerW);
  const tickerW = ctx.measureText(renderedTicker).width;
  ctx.fillStyle = tokens.textMain;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(renderedTicker, tickerX, avatarCy + 0.5);

  if (liveW > 0) {
    const pillX = tickerX + tickerW + 8;
    const pillH = 23;
    const pillY = avatarCy - pillH / 2;
    const pillBg =
      data.livePriceTone === 'up'
        ? tokens.successSoft
        : data.livePriceTone === 'down'
          ? tokens.dangerSoft
          : tokens.bgHover;
    const pillFg =
      data.livePriceTone === 'up'
        ? tokens.success
        : data.livePriceTone === 'down'
          ? tokens.danger
          : tokens.textMain;

    roundRectPath(ctx, pillX, pillY, liveW, pillH, 6);
    ctx.fillStyle = pillBg;
    ctx.fill();
    ctx.fillStyle = pillFg;
    ctx.font = `700 12px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(data.livePriceText, pillX + liveW / 2, pillY + pillH / 2 + 0.5);
  }

  y += headerH;
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y + 0.5);
  ctx.lineTo(x0 + cardW, y + 0.5);
  ctx.stroke();

  // ── 2. Trading Plan Levels Grid (opsional saat Indicators ON) ──
  if (hasLevels) {
    ctx.fillStyle = tokens.bgCardInner;
    ctx.fillRect(x0, y, cardW, levelsH);

    const toneColors = {
      primary: tokens.primary,
      indigo: tokens.indigo,
      success: tokens.success,
      danger: tokens.danger,
      warning: tokens.warning
    };
    const colW = innerW / cols;

    data.levels.forEach((lvl, idx) => {
      const r = Math.floor(idx / cols);
      const c = idx % cols;
      const cx = x0 + padX + c * colW;
      const cy = y + levelsPadY + r * rowH;
      const cellMaxW = colW - 8;

      ctx.fillStyle = tokens.textMuted;
      ctx.font = `500 10.5px ${CARD_FONT_FAMILY}`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(truncateCanvasText(ctx, lvl.label, cellMaxW), cx, cy + 2);

      ctx.fillStyle = toneColors[lvl.tone] || tokens.textMain;
      const valSize = fitMetricFontSize(ctx, lvl.value, cellMaxW, 13.5, 10.5);
      ctx.font = `700 ${valSize}px ${CARD_FONT_FAMILY}`;
      ctx.fillText(truncateCanvasText(ctx, lvl.value, cellMaxW), cx, cy + 17);
    });

    y += levelsH;
    ctx.strokeStyle = tokens.border;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x0, y + 0.5);
    ctx.lineTo(x0 + cardW, y + 0.5);
    ctx.stroke();
  }

  // ── 3. Toolbar / OHLC Readout Bar ──
  ctx.fillStyle = tokens.bgWidget;
  ctx.fillRect(x0, y, cardW, ohlcBarH);

  const barCy = y + ohlcBarH / 2;
  ctx.fillStyle = tokens.textMuted;
  ctx.font = `600 10.5px ${CARD_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  const leftLabel = showIndicators
    ? data.isDemo
      ? 'Grafik Candlestick • Volume (Mode Demo)'
      : 'Grafik Candlestick • Volume'
    : data.isDemo
      ? 'Grafik Candlestick (Mode Demo)'
      : 'Grafik Candlestick';
  ctx.fillText(leftLabel, x0 + padX, barCy + 0.5);

  if (data.ohlcText) {
    ctx.fillStyle = tokens.textMain;
    ctx.font = `600 10.5px ${CARD_FONT_FAMILY}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    const maxOhlcW = Math.max(160, innerW - 210);
    ctx.fillText(truncateCanvasText(ctx, data.ohlcText, maxOhlcW), x0 + cardW - padX, barCy + 0.5);
  }

  y += ohlcBarH;
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y + 0.5);
  ctx.lineTo(x0 + cardW, y + 0.5);
  ctx.stroke();

  // ── 4. Screenshot Grafik TradingView Lightweight Charts ──
  ctx.fillStyle = tokens.bgWidget;
  ctx.fillRect(x0, y, cardW, chartDrawH);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(chartShot, x0, y, cardW, chartDrawH);
  ctx.restore();

  y += chartDrawH;
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x0, y + 0.5);
  ctx.lineTo(x0 + cardW, y + 0.5);
  ctx.stroke();

  // ── 5. Footer Branding + Sumber + Timestamp ──
  ctx.fillStyle = tokens.bgCardInner;
  ctx.fillRect(x0, y, cardW, footerH);
  const footCy = y + footerH / 2;

  ctx.font = `600 9.8px ${CARD_FONT_FAMILY}`;
  const tsTextW = ctx.measureText(data.copiedText).width;
  const tsLeftEdge = x0 + cardW - padX - tsTextW - 18;
  ctx.fillStyle = tokens.textMuted;
  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText(data.copiedText, x0 + cardW - padX, footCy + 0.5);
  drawVectorIcon(ctx, 'clock', x0 + cardW - padX - tsTextW - 8, footCy, 10, tokens.textMuted);

  let brandX = x0 + padX;
  if (brandImg) {
    const logoSize = 20;
    const logoY = footCy - logoSize / 2;
    ctx.save();
    roundRectPath(ctx, brandX, logoY, logoSize, logoSize, 5);
    ctx.clip();
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(brandX, logoY, logoSize, logoSize);
    ctx.drawImage(brandImg, brandX, logoY, logoSize, logoSize);
    ctx.restore();

    roundRectPath(ctx, brandX, logoY, logoSize, logoSize, 5);
    ctx.strokeStyle = tokens.border;
    ctx.lineWidth = 0.8;
    ctx.stroke();
    brandX += logoSize + 7;
  }

  ctx.fillStyle = tokens.textMain;
  ctx.font = `700 11px ${CARD_FONT_FAMILY}`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText('Folk Trader', brandX, footCy + 0.5);
  const brandW = ctx.measureText('Folk Trader').width;

  const srcX = brandX + brandW + 7;
  const maxSrcW = tsLeftEdge - srcX - 8;
  if (maxSrcW > 60 && data.sourceNote) {
    ctx.fillStyle = tokens.textMuted;
    ctx.font = `500 9.8px ${CARD_FONT_FAMILY}`;
    ctx.fillText(truncateCanvasText(ctx, `• ${data.sourceNote}`, maxSrcW), srcX, footCy + 0.5);
  }

  ctx.restore();

  // Border luar
  roundRectPath(ctx, x0 + 0.5, y0 + 0.5, cardW - 1, cardH - 1, 12);
  ctx.strokeStyle = tokens.border;
  ctx.lineWidth = 1;
  ctx.stroke();

  return { cardH, totalW, totalH };
}

function waitTwoAnimationFrames() {
  return new Promise((resolve) => {
    requestAnimationFrame(() => requestAnimationFrame(resolve));
  });
}

async function captureChartShotForShare(snapshot, { showIndicators = true, visibleRange = null, fallbackShot = null } = {}) {
  if (!snapshot?.candles || !snapshot.candles.length) {
    return fallbackShot;
  }

  let LWC;
  try {
    LWC = await ensureLightweightCharts();
  } catch {
    return fallbackShot;
  }

  const isLight = getCurrentTheme() === 'light';
  const textColor = isLight ? '#475569' : '#8a93a2';
  const bgColor = isLight ? '#ffffff' : '#12151b';
  const gridColor = isLight ? '#e2e8f0' : '#212631';
  const borderColor = isLight ? '#cbd5e1' : '#262c38';

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText = [
    'position: fixed',
    'left: -10000px',
    'top: 0',
    `width: ${SHARE_CHART_CARD_W}px`,
    `height: ${SHARE_CHART_DRAW_H}px`,
    'opacity: 0',
    'pointer-events: none',
    'overflow: hidden',
    'z-index: -1'
  ].join(';');
  document.body.appendChild(host);

  let offChart = null;
  try {
    offChart = LWC.createChart(host, {
      width: SHARE_CHART_CARD_W,
      height: SHARE_CHART_DRAW_H,
      layout: {
        background: { type: LWC.ColorType.Solid, color: bgColor },
        textColor,
        attributionLogo: true,
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
      },
      grid: {
        vertLines: { color: gridColor },
        horzLines: { color: gridColor }
      },
      rightPriceScale: {
        borderColor,
        scaleMargins: showIndicators ? { top: 0.1, bottom: 0.25 } : { top: 0.08, bottom: 0.08 }
      },
      timeScale: {
        borderColor,
        timeVisible: Boolean(snapshot.isIntraday),
        secondsVisible: false
      },
      crosshair: {
        mode: LWC.CrosshairMode ? LWC.CrosshairMode.Normal : 0
      }
    });

    const candleSeries = offChart.addSeries(LWC.CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444',
      priceScaleId: 'right',
      lastValueVisible: true,
      priceLineVisible: true
    });
    candleSeries.setData(snapshot.candles);

    if (showIndicators) {
      if (Array.isArray(snapshot.volume) && snapshot.volume.length > 0) {
        const volumeSeries = offChart.addSeries(LWC.HistogramSeries, {
          priceFormat: { type: 'volume' },
          priceScaleId: ''
        });
        volumeSeries.priceScale().applyOptions({
          scaleMargins: { top: 0.78, bottom: 0 }
        });
        volumeSeries.setData(snapshot.volume);
      }
      applyChartSignalPriceLines(candleSeries, LWC, snapshot.item, snapshot.evalInfo);
    }

    if (visibleRange && Number.isFinite(visibleRange.from) && Number.isFinite(visibleRange.to)) {
      try {
        offChart.timeScale().setVisibleLogicalRange(visibleRange);
      } catch {
        offChart.timeScale().fitContent();
      }
    } else {
      offChart.timeScale().fitContent();
    }

    await waitTwoAnimationFrames();
    const shot = captureLightweightChartCanvas(offChart, host, bgColor);
    return shot && shot.width > 0 && shot.height > 0 ? shot : fallbackShot;
  } catch {
    return fallbackShot;
  } finally {
    if (offChart) {
      try {
        offChart.remove();
      } catch {
        // Abaikan jika sudah dibersihkan
      }
    }
    host.remove();
  }
}

function setShareChartActionsDisabled(disabled) {
  const flag = Boolean(disabled);
  if (dom.shareChartSaveBtn) dom.shareChartSaveBtn.disabled = flag;
  if (dom.shareChartCopyBtn) dom.shareChartCopyBtn.disabled = flag;
  if (dom.shareChartNativeBtn) dom.shareChartNativeBtn.disabled = flag;
}

function resetShareChartCopyFeedback() {
  if (shareChartCopyResetTimer) {
    clearTimeout(shareChartCopyResetTimer);
    shareChartCopyResetTimer = null;
  }
  const btn = dom.shareChartCopyBtn;
  if (!btn) return;
  btn.classList.remove('is-copied');
  const label = btn.querySelector('.sharechart-copy-label');
  if (label) label.textContent = 'Copy image';
  btn.title = 'Salin gambar ke clipboard';
}

function setShareChartCopyFeedbackCopied() {
  const btn = dom.shareChartCopyBtn;
  if (!btn) return;
  if (shareChartCopyResetTimer) {
    clearTimeout(shareChartCopyResetTimer);
  }
  btn.classList.add('is-copied');
  const label = btn.querySelector('.sharechart-copy-label');
  if (label) label.textContent = 'Copied!';
  btn.title = 'Gambar grafik tersalin';
  shareChartCopyResetTimer = setTimeout(() => {
    shareChartCopyResetTimer = null;
    resetShareChartCopyFeedback();
  }, 1800);
}

function buildShareChartFilename(session) {
  const displayTicker = String(session.snapshot.item.Ticker || session.snapshot.symbol).trim().replace(/\.JK$/i, '') || 'CHART';
  const safeTicker = displayTicker.replace(/[^A-Za-z0-9_-]+/g, '').toUpperCase() || 'CHART';
  const rangeLabel = String(session.snapshot.range || '1mo').replace(/mo$/i, 'M').toUpperCase();
  const suffix = session.showIndicators ? '' : '-clean';
  return `chart-${safeTicker}-${rangeLabel}${suffix}-${formatCopyFilenameStampWIB(session.timestampMs)}.png`;
}

async function renderActiveShareChart() {
  const session = shareChartSession;
  const canvas = dom.shareChartCanvas;
  if (!session || !canvas) return;

  const seq = ++shareChartRenderSeq;
  const showIndicators = Boolean(session.showIndicators);
  const modeKey = showIndicators ? 'with' : 'without';

  const hasCachedReady = Boolean(session.shots[modeKey] && session.blobs[modeKey]);
  if (!hasCachedReady) {
    if (dom.shareChartLoading) dom.shareChartLoading.hidden = false;
    setShareChartActionsDisabled(true);
  }

  try {
    if (document.fonts && document.fonts.ready) {
      await Promise.race([
        document.fonts.ready.catch(() => {}),
        new Promise((resolve) => setTimeout(resolve, 350))
      ]);
      if (seq !== shareChartRenderSeq || session !== shareChartSession) return;
    }

    const data = buildChartPhotoData(session.snapshot, session.timestampMs, {
      showIndicators,
      ohlcTextOverride: session.ohlcTextOverride
    });

    if (!session.assetsLoaded) {
      const [brandImg, tickerImg] = await Promise.all([
        getBrandLogoImage(),
        loadTickerLogoForCanvas(data)
      ]);
      if (seq !== shareChartRenderSeq || session !== shareChartSession) return;
      session.brandImg = brandImg;
      session.tickerImg = tickerImg;
      session.assetsLoaded = true;
    }

    if (!session.shots[modeKey]) {
      const shot = await captureChartShotForShare(session.snapshot, {
        showIndicators,
        visibleRange: session.visibleRange,
        fallbackShot: session.liveFallbackShot
      });
      if (seq !== shareChartRenderSeq || session !== shareChartSession) return;
      if (!shot) {
        throw new Error('Gagal menyiapkan tangkapan layar grafik');
      }
      session.shots[modeKey] = shot;
    }

    const shot = session.shots[modeKey];
    const tokens = getSignalCardThemeTokens();
    const chartDrawH = SHARE_CHART_DRAW_H;

    const paintToPreviewCanvas = (resolvedTickerImg) => {
      const measureCanvas = document.createElement('canvas');
      const mCtx = measureCanvas.getContext('2d');
      const { totalW, totalH } = paintChartPhotoCard(mCtx, data, shot, tokens, {
        tickerImg: resolvedTickerImg,
        brandImg: session.brandImg,
        outerPad: SHARE_CHART_OUTER_PAD,
        cardW: SHARE_CHART_CARD_W,
        chartDrawH,
        showIndicators,
        dryRun: true
      });

      canvas.width = Math.round(totalW * SHARE_CHART_DPR);
      canvas.height = Math.round(totalH * SHARE_CHART_DPR);
      const ctx = canvas.getContext('2d');
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.scale(SHARE_CHART_DPR, SHARE_CHART_DPR);
      paintChartPhotoCard(ctx, data, shot, tokens, {
        tickerImg: resolvedTickerImg,
        brandImg: session.brandImg,
        outerPad: SHARE_CHART_OUTER_PAD,
        cardW: SHARE_CHART_CARD_W,
        chartDrawH,
        showIndicators,
        dryRun: false
      });
    };

    if (session.blobs[modeKey]) {
      paintToPreviewCanvas(session.tickerImg);
      setShareChartActionsDisabled(false);
      return;
    }

    let blob;
    try {
      paintToPreviewCanvas(session.tickerImg);
      blob = await canvasToPngBlob(canvas);
    } catch {
      session.tickerImg = null;
      paintToPreviewCanvas(null);
      blob = await canvasToPngBlob(canvas);
    }

    if (seq !== shareChartRenderSeq || session !== shareChartSession) return;
    session.blobs[modeKey] = blob;
    setShareChartActionsDisabled(false);
  } catch (err) {
    if (seq !== shareChartRenderSeq || session !== shareChartSession) return;
    console.error('Gagal merender pratinjau Share Chart:', err);
    showToast('Gagal menyiapkan pratinjau grafik');
    setShareChartActionsDisabled(true);
  } finally {
    if (seq === shareChartRenderSeq && dom.shareChartLoading) {
      dom.shareChartLoading.hidden = true;
    }
  }
}

function getActiveShareChartBlob() {
  const session = shareChartSession;
  if (!session) return null;
  const modeKey = session.showIndicators ? 'with' : 'without';
  return session.blobs[modeKey] || null;
}

function openShareChartModal() {
  const chart = state.chartInstance;
  const rawSnapshot = state.activeChartSnapshot;
  if (!chart || !rawSnapshot) {
    showToast('Grafik belum siap untuk dibagikan');
    return;
  }
  if (!dom.shareChartModal) return;

  const isLight = getCurrentTheme() === 'light';
  const chartBg = isLight ? '#ffffff' : '#12151b';
  const liveFallbackShot = captureLightweightChartCanvas(chart, dom.chartMount, chartBg);
  if (!liveFallbackShot) {
    showToast('Gagal mengambil tangkapan layar grafik');
    return;
  }

  let visibleRange = null;
  try {
    visibleRange = chart.timeScale().getVisibleLogicalRange();
  } catch {
    visibleRange = null;
  }

  const freshEval = getEvaluation(rawSnapshot.item);
  const snapshot = {
    ...rawSnapshot,
    quote: freshEval.quote || rawSnapshot.quote,
    evalInfo: freshEval.evalInfo || rawSnapshot.evalInfo
  };

  shareChartSession = {
    snapshot,
    timestampMs: Date.now(),
    showIndicators: Boolean(state.shareChartIndicators),
    visibleRange,
    liveFallbackShot,
    ohlcTextOverride: dom.chartOhlcReadout?.textContent?.trim() || '',
    assetsLoaded: false,
    brandImg: null,
    tickerImg: null,
    shots: { with: null, without: null },
    blobs: { with: null, without: null }
  };

  resetShareChartCopyFeedback();
  if (dom.shareChartIndicatorsToggle) {
    dom.shareChartIndicatorsToggle.checked = shareChartSession.showIndicators;
  }
  if (dom.shareChartNativeBtn) {
    dom.shareChartNativeBtn.title = canSharePngFiles()
      ? 'Bagikan gambar grafik lewat menu Share perangkat'
      : 'Bagikan gambar (otomatis salin / unduh PNG jika browser belum mendukung Web Share)';
  }

  dom.shareChartModal.hidden = false;
  dom.shareChartModal.classList.add('open');
  dom.shareChartBtn?.setAttribute('aria-expanded', 'true');
  syncBodyScrollLock();
  dom.shareChartDialog?.focus({ preventScroll: true });
  void renderActiveShareChart();
}

function closeShareChartModal({ returnFocus = false } = {}) {
  shareChartRenderSeq++;
  shareChartSession = null;
  resetShareChartCopyFeedback();
  if (dom.shareChartLoading) dom.shareChartLoading.hidden = true;
  if (dom.shareChartModal) {
    dom.shareChartModal.classList.remove('open');
    dom.shareChartModal.hidden = true;
  }
  dom.shareChartBtn?.setAttribute('aria-expanded', 'false');
  syncBodyScrollLock();
  if (returnFocus && dom.shareChartBtn && !dom.shareChartBtn.disabled) {
    dom.shareChartBtn.focus({ preventScroll: true });
  }
}

function handleShareChartIndicatorsChange() {
  const next = Boolean(dom.shareChartIndicatorsToggle?.checked);
  state.shareChartIndicators = next;
  persistShareChartIndicators(next);
  if (!shareChartSession) return;
  shareChartSession.showIndicators = next;
  resetShareChartCopyFeedback();
  void renderActiveShareChart();
}

function handleShareChartSave() {
  const session = shareChartSession;
  const blob = getActiveShareChartBlob();
  if (!session || !blob) {
    showToast('Pratinjau grafik masih diproses...');
    return;
  }
  const displayTicker = String(session.snapshot.item.Ticker || session.snapshot.symbol).trim().replace(/\.JK$/i, '') || 'CHART';
  const rangeLabel = String(session.snapshot.range || '1mo').replace(/mo$/i, 'M').toUpperCase();
  const filename = buildShareChartFilename(session);
  downloadBlobFile(blob, filename);
  showToast(`Grafik ${displayTicker} (${rangeLabel}) disimpan (PNG)`, 3000);
}

async function handleShareChartCopy({ fromNativeFallback = false } = {}) {
  const session = shareChartSession;
  const blob = getActiveShareChartBlob();
  if (!session || !blob) {
    showToast('Pratinjau grafik masih diproses...');
    return;
  }
  const displayTicker = String(session.snapshot.item.Ticker || session.snapshot.symbol).trim().replace(/\.JK$/i, '') || 'CHART';
  const rangeLabel = String(session.snapshot.range || '1mo').replace(/mo$/i, 'M').toUpperCase();
  const filename = buildShareChartFilename(session);

  if (typeof ClipboardItem !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.write === 'function') {
    try {
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      setShareChartCopyFeedbackCopied();
      showToast(
        fromNativeFallback
          ? `Web Share file belum didukung browser — grafik ${displayTicker} (${rangeLabel}) disalin!`
          : `Grafik ${displayTicker} (${rangeLabel}) disalin ke clipboard!`,
        3200
      );
      return;
    } catch {
      // Lanjut fallback unduh PNG
    }
  }

  downloadBlobFile(blob, filename);
  setShareChartCopyFeedbackCopied();
  showToast(
    fromNativeFallback
      ? `Web Share file belum didukung browser — grafik ${displayTicker} diunduh (PNG)`
      : `Salin gambar tidak diizinkan browser — grafik ${displayTicker} diunduh (PNG)`,
    3600
  );
}

async function handleShareChartNative() {
  const session = shareChartSession;
  const blob = getActiveShareChartBlob();
  if (!session || !blob) {
    showToast('Pratinjau grafik masih diproses...');
    return;
  }
  const displayTicker = String(session.snapshot.item.Ticker || session.snapshot.symbol).trim().replace(/\.JK$/i, '') || 'CHART';
  const rangeLabel = String(session.snapshot.range || '1mo').replace(/mo$/i, 'M').toUpperCase();
  const filename = buildShareChartFilename(session);

  if (canSharePngFiles()) {
    try {
      const file = new File([blob], filename, { type: 'image/png' });
      await navigator.share({
        files: [file],
        title: `${displayTicker} (${rangeLabel}) — Folk Trader`
      });
      return;
    } catch (err) {
      if (err && err.name === 'AbortError') {
        return;
      }
      // Lanjut fallback copy/unduh jika Web Share gagal
    }
  }

  await handleShareChartCopy({ fromNativeFallback: true });
}

function ensureCopyPopover() {
  if (copyPopoverEl) return copyPopoverEl;
  const el = document.createElement('div');
  el.id = 'copyPlanPopover';
  el.className = 'copy-popover';
  el.setAttribute('role', 'menu');
  el.setAttribute('aria-label', 'Pilihan salin plan');
  el.hidden = true;
  el.innerHTML = `
    <button type="button" class="copy-popover-item" role="menuitem" data-copy-mode="text">
      <span class="copy-popover-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
          <path d="M14 2v6h6" />
          <line x1="8" x2="16" y1="13" y2="13" />
          <line x1="8" x2="13" y1="17" y2="17" />
        </svg>
      </span>
      <span class="copy-popover-text">
        <span class="copy-popover-title">Copy Text</span>
        <span class="copy-popover-desc">Format teks ringkas</span>
      </span>
    </button>
    <button type="button" class="copy-popover-item" role="menuitem" data-copy-mode="card">
      <span class="copy-popover-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <rect width="18" height="18" x="3" y="3" rx="3" />
          <circle cx="9" cy="9" r="2" />
          <path d="m21 15-3.09-3.09a2 2 0 0 0-2.82 0L6 21" />
        </svg>
      </span>
      <span class="copy-popover-text">
        <span class="copy-popover-title">Copy Signal Card</span>
        <span class="copy-popover-desc">Kartu PNG + waktu salin</span>
      </span>
    </button>
    <button type="button" class="copy-popover-item" role="menuitem" data-copy-mode="link">
      <span class="copy-popover-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
          <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
          <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
        </svg>
      </span>
      <span class="copy-popover-text">
        <span class="copy-popover-title">Copy Link</span>
        <span class="copy-popover-desc">Tautan langsung (?ticker=)</span>
      </span>
    </button>
  `;

  el.addEventListener('click', (event) => {
    const itemBtn = event.target.closest('button[data-copy-mode]');
    if (!itemBtn) return;
    const mode = itemBtn.dataset.copyMode;
    const targetSignal = state.signals[copyPopoverIdx];
    closeCopyPopover();
    if (!targetSignal) return;
    if (mode === 'text') {
      void copyPlanAsText(targetSignal);
    } else if (mode === 'card') {
      void copyPlanAsSignalCard(targetSignal);
    } else if (mode === 'link') {
      void copySignalDeepLink(targetSignal);
    }
  });

  document.body.appendChild(el);
  copyPopoverEl = el;
  return el;
}

function positionCopyPopover(triggerBtn, popoverEl) {
  const rect = triggerBtn.getBoundingClientRect();
  const popRect = popoverEl.getBoundingClientRect();
  const popW = popRect.width || 236;
  const popH = popRect.height || 152;
  const gap = 6;
  const margin = 12;

  let left = rect.left;
  if (left + popW > window.innerWidth - margin) {
    left = rect.right - popW;
  }
  left = Math.max(margin, Math.min(left, window.innerWidth - popW - margin));

  let top = rect.bottom + gap;
  let openAbove = false;
  if (top + popH > window.innerHeight - margin && rect.top - popH - gap >= margin) {
    top = rect.top - popH - gap;
    openAbove = true;
  } else if (top + popH > window.innerHeight - margin) {
    top = Math.max(margin, window.innerHeight - popH - margin);
  }

  popoverEl.style.left = `${Math.round(left)}px`;
  popoverEl.style.top = `${Math.round(top)}px`;
  popoverEl.classList.toggle('is-above', openAbove);
}

function closeCopyPopover({ returnFocus = false } = {}) {
  const prevTrigger = copyPopoverTrigger;
  copyPopoverTrigger = null;
  copyPopoverIdx = -1;
  if (prevTrigger) {
    prevTrigger.classList.remove('is-open');
    prevTrigger.setAttribute('aria-expanded', 'false');
  }
  if (copyPopoverEl && !copyPopoverEl.hidden) {
    copyPopoverEl.classList.remove('open');
    copyPopoverEl.hidden = true;
  }
  if (returnFocus && prevTrigger && prevTrigger.isConnected) {
    prevTrigger.focus({ preventScroll: true });
  }
}

function openCopyPopover(triggerBtn, ideaIdx) {
  if (!Number.isInteger(ideaIdx) || !state.signals[ideaIdx]) return;
  if (copyPopoverTrigger === triggerBtn && copyPopoverEl && !copyPopoverEl.hidden) {
    closeCopyPopover();
    return;
  }

  closeCopyPopover();
  const popoverEl = ensureCopyPopover();
  copyPopoverTrigger = triggerBtn;
  copyPopoverIdx = ideaIdx;
  triggerBtn.classList.add('is-open');
  triggerBtn.setAttribute('aria-expanded', 'true');

  popoverEl.hidden = false;
  popoverEl.style.visibility = 'hidden';
  positionCopyPopover(triggerBtn, popoverEl);
  popoverEl.style.visibility = '';
  requestAnimationFrame(() => {
    if (copyPopoverEl && !copyPopoverEl.hidden) {
      copyPopoverEl.classList.add('open');
    }
  });
}

// ========================================================
// Rendering Kartu Sinyal
// ========================================================
function createCardMarkup(entry, idx) {
  const { item, symbol, key, quote, evalInfo } = entry;
  const ideaIdx = state.signals.indexOf(item);
  const entryNum = parsePrice(item.Entry);
  const buys = evalInfo.buys || getSignalBuys(item);
  const buy1 = buys.find((b) => b.key === 'BUY1') || null;
  const extraBuys = buys.filter((b) => b.key !== 'BUY1');
  const hitBuySet = new Set((evalInfo.hitBuys || []).map((b) => b.key));
  const filledBuys = evalInfo.filledBuys || (buy1 ? [buy1] : []);
  const hasMultiBuy = Boolean(evalInfo.hasMultiBuy && extraBuys.length > 0);
  const avgNum =
    Number.isFinite(evalInfo.effectiveAvg) && evalInfo.effectiveAvg > 0
      ? evalInfo.effectiveAvg
      : entryNum;
  const hasAveraged = hasMultiBuy && filledBuys.length > 1;

  const tpNum = parsePrice(item.TP);
  const slNum = parsePrice(item.SL);
  const tpPct = calcPct(avgNum, tpNum);
  const slPct = calcPct(avgNum, slNum);
  const rr = calcRR(avgNum, tpNum, slNum);
  const cur = quote?.currency || (symbol.endsWith('.JK') ? 'IDR' : '');
  const { src: logo, fallbackSrc: logoFallback } = resolveTickerLogo(item);
  const initials = item.Ticker.slice(0, 2) || '??';
  const isStarred = state.watchlist.has(symbol) || state.watchlist.has(item.Ticker);
  const isClosedBepCard =
    evalInfo.status === 'Hit Stoploss' &&
    (evalInfo.isClosedBep === true || String(evalInfo.hitReason || item?.HitReason || '').trim().toUpperCase() === 'BEP');
  const badgeClass = isClosedBepCard ? 'badge-warning' : getStatusBadgeClass(evalInfo.status);
  const badgeText = isClosedBepCard ? 'Closed BEP' : evalInfo.status;
  const analysisText = item.Analysis || 'Tidak ada catatan analisis tambahan.';
  const isCustom = Boolean(item.isCustom);
  const uniqueKey = escapeHtml(`${state.currentTab}-${idx}-${key}`);

  const hasQuote = quote && Number.isFinite(quote.price);
  const changeClass = hasQuote && quote.changePct >= 0 ? 'c-success' : 'c-danger';
  const progressWidth = evalInfo.progressPct !== null ? Math.round(evalInfo.progressPct) : null;
  const targets = evalInfo.targets || getSignalTargets(item);
  const tp1 = targets.find((t) => t.key === 'TP1') || targets[0] || null;
  const extraTargets = targets.filter((t) => t.key === 'TP2' || t.key === 'TP3');
  const hitSet = new Set((evalInfo.hitTargets || []).map((t) => t.key));
  const nextLabel = evalInfo.nextTarget?.shortLabel || 'TP';

  const distText =
    evalInfo.distanceLabel ||
    (evalInfo.status === 'Target Archived'
      ? 'Target Tercapai'
      : evalInfo.status === 'Hit Stoploss'
        ? (isClosedBepCard ? 'BEP Tercapai' : 'SL Tercapai')
        : Number.isFinite(evalInfo.distanceToTpPct)
          ? evalInfo.distanceToTpPct > 0
            ? `Ke ${nextLabel} ${evalInfo.distanceToTpPct.toFixed(1)}%`
            : `Di atas ${nextLabel}`
          : '');

  const progressMarkersHtml = (evalInfo.targetMarkers || [])
    .map((m) => `<span class="tp-progress-marker" style="left: ${m.pct.toFixed(1)}%" title="${escapeHtml(m.label)}"></span>`)
    .join('');

  const buildPriceLadderHtml = () => {
    const lad = evalInfo.ladder;
    if (!lad) return '';
    const meta = evalInfo.distanceMeta || {};
    const toneClass = meta.tone || 'is-neutral';

    const zones = [];
    const ePct = lad.entryPct;
    const sPct = lad.slPct;
    const fPct = lad.finalTpPct;
    const pPct = lad.pricePct;

    if (Number.isFinite(sPct) && Number.isFinite(ePct)) {
      const lo = Math.min(sPct, ePct);
      const w = Math.abs(ePct - sPct);
      if (w > 0) {
        zones.push(`<span class="ladder-zone ladder-zone--risk" style="left: ${lo.toFixed(2)}%; width: ${w.toFixed(2)}%"></span>`);
      }
    }
    if (Number.isFinite(ePct) && Number.isFinite(fPct)) {
      const lo = Math.min(ePct, fPct);
      const w = Math.abs(fPct - ePct);
      if (w > 0) {
        zones.push(`<span class="ladder-zone ladder-zone--reward" style="left: ${lo.toFixed(2)}%; width: ${w.toFixed(2)}%"></span>`);
      }
    }
    if (Number.isFinite(ePct) && Number.isFinite(pPct)) {
      const lo = Math.min(ePct, pPct);
      const w = Math.abs(pPct - ePct);
      if (w > 0.2) {
        const isProfitSide = pPct >= ePct;
        const activeClass = evalInfo.status === 'Target Archived'
          ? 'is-profit'
          : isClosedBepCard
            ? 'is-warn'
            : evalInfo.status === 'Hit Stoploss'
              ? 'is-loss'
            : toneClass === 'is-testing-sl' || toneClass === 'is-near-sl'
              ? 'is-loss'
              : toneClass === 'is-warn-sl'
                ? 'is-warn'
                : isProfitSide
                  ? 'is-profit'
                  : 'is-loss';
        zones.push(`<span class="ladder-zone ladder-zone--active ${activeClass}" style="left: ${lo.toFixed(2)}%; width: ${w.toFixed(2)}%"></span>`);
      }
    }

    const ticks = [];
    if (lad.autoBepActive && Number.isFinite(lad.origSlPct) && Number.isFinite(lad.origSl)) {
      ticks.push(
        `<span class="ladder-marker ladder-marker--orig-sl" style="left: ${lad.origSlPct.toFixed(2)}%" title="${escapeHtml(`SL Awal: ${formatPrice(lad.origSl, '-', cur)}`)}"></span>`
      );
    }
    if (Number.isFinite(sPct) && Number.isFinite(lad.effectiveSl)) {
      const slMarkerClass = lad.autoBepActive ? 'ladder-marker--bep' : 'ladder-marker--sl';
      const slTitle = `${lad.autoBepActive ? 'BEP' : 'SL'}: ${formatPrice(lad.effectiveSl, '-', cur)}`;
      ticks.push(
        `<span class="ladder-marker ${slMarkerClass}" style="left: ${sPct.toFixed(2)}%" title="${escapeHtml(slTitle)}"></span>`
      );
    }
    if (Number.isFinite(ePct) && Number.isFinite(lad.entryPrice)) {
      const eTitle = `${hasAveraged ? 'Avg' : 'Entry'}: ${formatPrice(lad.entryPrice, '-', cur)}`;
      ticks.push(
        `<span class="ladder-marker ladder-marker--entry" style="left: ${ePct.toFixed(2)}%" title="${escapeHtml(eTitle)}"></span>`
      );
    }
    for (const tm of (lad.tpMarkersPct || [])) {
      if (!Number.isFinite(tm.pct)) continue;
      const cls = ['ladder-marker', 'ladder-marker--tp'];
      if (tm.isHit) cls.push('is-hit');
      if (tm.isNext) cls.push('is-next');
      ticks.push(
        `<span class="${cls.join(' ')}" style="left: ${tm.pct.toFixed(2)}%" title="${escapeHtml(`${tm.label}: ${formatPrice(tm.price, '-', cur)}${tm.isHit ? ' (Hit)' : ''}`)}"></span>`
      );
    }

    const dotHtml =
      Number.isFinite(pPct) && Number.isFinite(lad.livePrice)
        ? `<span class="ladder-dot ${toneClass}" style="left: ${pPct.toFixed(2)}%" title="${escapeHtml(`Harga: ${formatPrice(lad.livePrice, '-', cur)}`)}"></span>`
        : '';

    const leftText = meta.leftText || '';
    const rightText = meta.rightText || '';
    const leftTone = meta.leftTone || 'muted';
    const rightTone = meta.rightTone || 'muted';
    const ariaSummary = [leftText, rightText].filter(Boolean).join(' | ') || distText || 'Rentang SL-Entry-TP';

    return `
      <div class="price-ladder-wrap ${toneClass}" role="img" aria-label="${escapeHtml(`Posisi harga terhadap SL, Entry, TP: ${ariaSummary}`)}">
        <div class="price-ladder-track-wrap">
          <div class="price-ladder-track">
            ${zones.join('')}
            ${ticks.join('')}
            ${dotHtml}
          </div>
        </div>
        ${
          leftText || rightText
            ? `<div class="price-ladder-labels">
                <span class="ladder-dist ladder-dist--${escapeHtml(leftTone)}">${escapeHtml(leftText)}</span>
                <span class="ladder-dist ladder-dist--${escapeHtml(rightTone)}">${escapeHtml(rightText)}</span>
              </div>`
            : distText
              ? `<div class="price-ladder-labels"><span class="ladder-dist ladder-dist--muted">${escapeHtml(distText)}</span></div>`
              : ''
        }
      </div>`;
  };
  const priceLadderHtml = buildPriceLadderHtml();

  let hitBanner = '';
  if (evalInfo.status === 'Target Archived') {
    const tgtLabel = evalInfo.hitTargetLabel || evalInfo.finalTarget?.label || 'TP';
    const pricePart = Number.isFinite(evalInfo.hitPrice) ? ` • Hit ${formatPrice(evalInfo.hitPrice, '-', cur)}` : '';
    const refPart = Number.isFinite(evalInfo.targetLevel) ? ` (${tgtLabel} ${formatPrice(evalInfo.targetLevel, '-', cur)})` : '';
    hitBanner = `<div class="archived-banner">✓ Target Archived${escapeHtml(pricePart)}${escapeHtml(refPart)}${evalInfo.hitAt ? ` • ${escapeHtml(formatSavedTime(evalInfo.hitAt))}` : ''}</div>`;
  } else if (evalInfo.status === 'Hit Stoploss') {
    const pricePart = Number.isFinite(evalInfo.hitPrice) ? ` • Hit ${formatPrice(evalInfo.hitPrice, '-', cur)}` : '';
    const refNum = isClosedBepCard
      ? (Number.isFinite(evalInfo.targetLevel) ? evalInfo.targetLevel : avgNum)
      : slNum;
    const refPart = Number.isFinite(refNum) ? ` (${isClosedBepCard ? 'BEP' : 'SL'} ${formatPrice(refNum, '-', cur)})` : '';
    hitBanner = isClosedBepCard
      ? `<div class="bep-banner">🛡️ Closed BEP${escapeHtml(pricePart)}${escapeHtml(refPart)}${evalInfo.hitAt ? ` • ${escapeHtml(formatSavedTime(evalInfo.hitAt))}` : ''}</div>`
      : `<div class="sl-banner">✕ Hit Stoploss${escapeHtml(pricePart)}${escapeHtml(refPart)}${evalInfo.hitAt ? ` • ${escapeHtml(formatSavedTime(evalInfo.hitAt))}` : ''}</div>`;
  } else if ((evalInfo.hitTargets || []).length > 0 && extraTargets.length > 0) {
    const isHoldLockedNoBuy1 = evalInfo.status === 'Hold' && item.StatusLocked === true && evalInfo.buy1Hit !== true;
    const holdNoBuy1Badge = isHoldLockedNoBuy1
      ? `<span class="hold-nobuy-chip" title="Sinyal Hold yang dikunci manual tanpa riwayat Buy 1 terisi tidak dihitung ke kurva + Floating pada grafik performa.">Belum ada jejak Buy 1</span>`
      : '';
    const hitNames = evalInfo.hitTargets.map((t) => t.shortLabel).join(', ');
    const avgSuffix = hasAveraged ? ` • Avg ${formatPrice(avgNum, '-', cur)}` : '';
    const bepSuffix = evalInfo.bepActive && Number.isFinite(evalInfo.bepPrice)
      ? ` • 🛡️ Proteksi BEP @ ${formatPrice(evalInfo.bepPrice, '-', cur)}`
      : '';
    hitBanner = `<div class="partial-tp-banner${isHoldLockedNoBuy1 ? ' has-nobuy-note' : ''}"><span>✓ ${escapeHtml(hitNames)} tercapai • Menuju ${escapeHtml(nextLabel)}${evalInfo.status === 'Hold' ? ' (Hold)' : ''}${escapeHtml(avgSuffix)}${escapeHtml(bepSuffix)}</span>${holdNoBuy1Badge}</div>`;
  } else if (hasAveraged) {
    const isHoldLockedNoBuy1 = evalInfo.status === 'Hold' && item.StatusLocked === true && evalInfo.buy1Hit !== true;
    const holdNoBuy1Badge = isHoldLockedNoBuy1
      ? `<span class="hold-nobuy-chip" title="Sinyal Hold yang dikunci manual tanpa riwayat Buy 1 terisi tidak dihitung ke kurva + Floating pada grafik performa.">Belum ada jejak Buy 1</span>`
      : '';
    const hitBuyNames = (evalInfo.hitBuys || []).map((b) => b.shortLabel).join(', ');
    hitBanner = `<div class="buy-hit-banner${isHoldLockedNoBuy1 ? ' has-nobuy-note' : ''}"><span>✓ ${escapeHtml(hitBuyNames)} terisi • Avg aktif ${escapeHtml(formatPrice(avgNum, '-', cur))}${evalInfo.status === 'Hold' ? ' (Hold)' : ''}</span>${holdNoBuy1Badge}</div>`;
  } else if (evalInfo.status === 'Hold') {
    const isHoldLockedNoBuy1 = item.StatusLocked === true && evalInfo.buy1Hit !== true;
    const holdNoBuy1Badge = isHoldLockedNoBuy1
      ? `<span class="hold-nobuy-chip" title="Sinyal Hold yang dikunci manual tanpa riwayat Buy 1 terisi tidak dihitung ke kurva + Floating pada grafik performa.">Belum ada jejak Buy 1</span>`
      : '';
    hitBanner = `<div class="hold-banner${isHoldLockedNoBuy1 ? ' has-nobuy-note' : ''}"><span>⏸ Hold • Posisi ditahan${item.StatusLocked ? ' (Status Dikunci)' : ''}</span>${holdNoBuy1Badge}</div>`;
  }

  const extraBuysHtml = extraBuys.length > 0
    ? `<div class="extra-buys-row extra-buys-row--${extraBuys.length}">
        ${extraBuys.map((b, bIdx) => {
          const isHit = hitBuySet.has(b.key);
          const projBuys = buys.slice(0, (buy1 ? 1 : 0) + bIdx + 1);
          const projAvg = calcAveragePrice(projBuys);
          const subTxt = isHit
            ? 'Masuk Avg'
            : Number.isFinite(projAvg)
              ? `Avg → ${formatPrice(projAvg, '-', cur)}`
              : '';
          return `
            <div class="extra-buy-item ${isHit ? 'is-hit' : ''}">
              <div class="extra-buy-top">
                <span class="metric-label">${escapeHtml(b.label)}</span>
                ${isHit ? '<span class="buy-hit-chip">✓ Hit</span>' : ''}
              </div>
              <span class="extra-buy-val c-indigo">${escapeHtml(formatPrice(b.price, b.raw, cur))}</span>
              ${subTxt ? `<span class="metric-sub ${isHit ? 'c-primary' : 'metric-sub--muted'}">${escapeHtml(subTxt)}</span>` : ''}
            </div>`;
        }).join('')}
      </div>`
    : '';

  const extraTargetsHtml = extraTargets.length > 0
    ? `<div class="extra-targets-row extra-targets-row--${extraTargets.length}">
        ${extraTargets.map((t) => {
          const pct = calcPct(avgNum, t.price);
          const rrTxt = calcRR(avgNum, t.price, slNum);
          const isHit = hitSet.has(t.key);
          return `
            <div class="extra-target-item ${isHit ? 'is-hit' : ''}">
              <div class="extra-target-top">
                <span class="metric-label">${escapeHtml(t.label)}</span>
                ${isHit ? '<span class="tp-hit-chip">✓ Hit</span>' : ''}
              </div>
              <span class="extra-target-val c-success">${escapeHtml(formatPrice(t.price, t.raw, cur))}</span>
              <span class="metric-sub c-success">${escapeHtml([pct, rrTxt].filter(Boolean).join(' • '))}</span>
            </div>`;
        }).join('')}
      </div>`
    : '';

  const cardStateClass =
    evalInfo.status === 'Target Archived'
      ? 'idea-card--archived'
      : isClosedBepCard
        ? 'idea-card--bep'
        : evalInfo.status === 'Hit Stoploss'
          ? 'idea-card--sl'
          : '';

  const progressFillClass =
    evalInfo.status === 'Target Archived'
      ? 'is-hit'
      : evalInfo.status === 'Hit Stoploss'
        ? 'is-sl'
        : '';

  const hasActionUrl = Boolean(safeUrl(item.ActionURL));
  const rawTickerNorm = normalizeTickerForLink(item.Ticker || symbol);
  const safeTickerLabel = escapeHtml(String(item.Ticker || symbol).trim().replace(/\.JK$/i, ''));
  const waitingInfo = getSignalWaitingDaysInfo(item, evalInfo, Date.now(), DEFAULT_STALE_SIGNAL_DAYS);
  const stalePillHtml = waitingInfo?.isStale
    ? `<span class="stale-pill" title="Menunggu Buy 1 selama ${waitingInfo.waitingDays} hari (batas stale ${waitingInfo.staleDays} hari${waitingInfo.startDateYmd ? ` sejak ${escapeHtml(waitingInfo.startDateYmd)}` : ''})">⏳ ${waitingInfo.waitingDays}h</span>`
    : '';
  const quickCopyBtnHtml = `<button type="button" class="card-quick-copy-btn" data-action="quick-copy-text" data-idx="${ideaIdx}" title="Salin teks plan ${safeTickerLabel}" aria-label="Salin teks plan ${safeTickerLabel}">
            <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
              <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
            </svg>
          </button>`;

  return `
    <article class="idea-card ${cardStateClass}" data-key="${uniqueKey}" data-ticker="${escapeHtml(rawTickerNorm)}">
      <div class="card-top">
        <div class="ticker-wrap">
          <div class="avatar">
            ${logo ? `<img src="${escapeHtml(logo)}"${logoFallback ? ` data-fallback-src="${escapeHtml(logoFallback)}"` : ''} alt="Logo ${escapeHtml(item.Ticker)}" referrerpolicy="no-referrer" decoding="sync" />` : ''}
            <span>${escapeHtml(initials)}</span>
          </div>
          <div class="ticker-stack">
            <span class="ticker-code">${escapeHtml(item.Ticker)}</span>
          </div>
        </div>
        <div class="card-top-right">
          ${item.isUserLocal ? `<span class="local-pill" title="Sinyal pribadi tersimpan lokal di browser ini">Pribadi</span>` : ''}
          ${stalePillHtml}
          ${rr ? `<span class="rr-pill">${escapeHtml(rr)}</span>` : ''}
          ${quickCopyBtnHtml}
        </div>
      </div>

      ${hitBanner}

      <div class="live-quote-strip">
        <div class="live-quote-main">
          <span class="live-quote-label">Harga${quote?.isDemo ? ' (Demo)' : ''}</span>
          <span class="live-quote-price">${hasQuote ? escapeHtml(formatPrice(quote.price, '-', cur)) : '-'}</span>
          ${hasQuote && Number.isFinite(quote.changePct) ? `<span class="live-quote-chg ${changeClass}">${escapeHtml(formatSignedPct(quote.changePct))}</span>` : ''}
        </div>
        <div class="live-quote-meta">
          ${hasQuote && Number.isFinite(quote.dayHigh) && Number.isFinite(quote.dayLow) ? `<span>H ${escapeHtml(formatPrice(quote.dayHigh, '-', cur))} / L ${escapeHtml(formatPrice(quote.dayLow, '-', cur))}</span>` : ''}
          ${hasQuote && Number.isFinite(quote.volume) && quote.volume > 0 ? `<span>Vol ${escapeHtml(formatVolume(quote.volume))}</span>` : ''}
        </div>
        ${
          priceLadderHtml
            ? priceLadderHtml
            : progressWidth !== null
              ? `<div class="tp-progress-wrap">
                  <div class="tp-progress-bar">
                    <div class="tp-progress-fill ${progressFillClass}" style="width: ${progressWidth}%"></div>${progressMarkersHtml}
                  </div>
                  <span class="tp-progress-text">${escapeHtml(distText)}</span>
                </div>`
              : ''
        }
      </div>

      <div class="card-body">
        <div class="metrics-grid">
          <div class="metric metric--entry ${evalInfo.buy1Hit ? 'is-hit' : ''}">
            <div class="metric-label-row">
              <span class="metric-label">${escapeHtml(hasAveraged ? `Avg (${filledBuys.length}/${buys.length})` : hasMultiBuy ? (buy1?.label || 'Buy 1') : 'Entry')}</span>
              ${evalInfo.buy1Hit ? '<span class="buy-hit-chip">✓ Hit</span>' : ''}
            </div>
            <span class="metric-val c-primary">${escapeHtml(formatPrice(avgNum, item.Entry, cur))}</span>
            ${
              hasAveraged
                ? `<span class="metric-sub metric-sub--muted">Buy 1: ${escapeHtml(formatPrice(entryNum, item.Entry, cur))}</span>`
                : hasMultiBuy
                  ? `<span class="metric-sub metric-sub--muted">${filledBuys.length}/${buys.length} terisi</span>`
                  : ''
            }
          </div>
          <div class="metric">
            <span class="metric-label">${escapeHtml(tp1?.label || 'Take Profit')}${hitSet.has('TP1') && extraTargets.length > 0 ? ' ✓' : ''}</span>
            <span class="metric-val c-success">${escapeHtml(formatPrice(tpNum, item.TP, cur))}</span>
            ${tpPct ? `<span class="metric-sub c-success">${escapeHtml(tpPct)}</span>` : ''}
          </div>
          <div class="metric">
            <span class="metric-label">Stop Loss</span>
            <span class="metric-val c-danger">${escapeHtml(formatPrice(slNum, item.SL, cur))}</span>
            ${slPct ? `<span class="metric-sub c-danger">${escapeHtml(slPct)}</span>` : ''}
          </div>
        </div>
        ${extraBuysHtml}
        ${extraTargetsHtml}

        <hr class="divider" />

        <div class="meta-row">
          <span class="period">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true">
              <path d="M12 20a7 7 0 0 1-7-7a7 7 0 0 1 7-7a7 7 0 0 1 7 7a7 7 0 0 1-7 7m0-16a9 9 0 0 0-9 9a9 9 0 0 0 9 9a9 9 0 0 0 9-9a9 9 0 0 0-9-9m.5 4H11v6l4.75 2.85l.75-1.23l-4-2.37z" />
            </svg>
            ${escapeHtml(item.Period || (item.StartDate ? `Sejak ${item.StartDate}` : '-'))}
          </span>
          <span class="badge ${badgeClass}">${escapeHtml(badgeText)}</span>
        </div>

        <hr class="divider" />

        <div class="actions-row">
          ${
            hasActionUrl
              ? `<button type="button" class="btn-buy" data-action="buy" data-idx="${ideaIdx}">Buy / Open</button>`
              : `<button
                  type="button"
                  class="btn-buy btn-copy-trigger"
                  data-action="copy-menu"
                  data-idx="${ideaIdx}"
                  aria-haspopup="menu"
                  aria-expanded="false"
                >
                  <span>Copy Plan</span>
                  <svg class="copy-caret" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                    <path d="m6 9 6 6 6-6" />
                  </svg>
                </button>`
          }
          <button
            type="button"
            class="btn-star ${isStarred ? 'starred' : ''}"
            data-action="star"
            data-symbol="${escapeHtml(symbol)}"
            aria-label="Simpan ${escapeHtml(item.Ticker || symbol.replace(/\.JK$/i, ''))} ke Watchlist"
            title="Watchlist"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="${isStarred ? 'currentColor' : 'none'}" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <path d="m12 17.75l-6.172 3.245l1.179-6.873l-5-4.867l6.9-1l3.086-6.253l3.086 6.253l6.9 1l-5 4.867l1.179 6.873z" />
            </svg>
          </button>
          <button
            type="button"
            class="btn-icon-outline btn-icon-outline--calc"
            data-action="calc"
            data-idx="${ideaIdx}"
            aria-label="Hitung ${escapeHtml(item.Ticker)} di Kalkulator Saham"
            title="Hitung di Kalkulator Saham"
          >
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect width="16" height="20" x="4" y="2" rx="2" />
              <line x1="8" x2="16" y1="6" y2="6" />
              <path d="M16 10h.01M12 10h.01M8 10h.01M12 14h.01M8 14h.01M16 14v4M12 18h.01M8 18h.01" />
            </svg>
          </button>
                    ${
            isAdminMode || (canManageLocalUserSignals && item.isUserLocal)
              ? `<button type="button" class="btn-icon-outline btn-icon-outline--edit" data-action="edit" data-idx="${ideaIdx}" title="${item.isUserLocal ? 'Edit sinyal pribadi' : 'Edit Target 2/3 &amp; Status'}" aria-label="Edit sinyal">✎</button>`
              : ''
          }
          ${
            isAdminMode
              ? `<button type="button" class="btn-icon-outline btn-icon-outline--clone admin-only" data-action="clone" data-idx="${ideaIdx}" title="Clone / Duplikat sinyal" aria-label="Clone sinyal">⧉</button>`
              : ''
          }
          ${
            isAdminMode && (evalInfo.status === 'Target Archived' || evalInfo.status === 'Hit Stoploss') && state.archivedMap[key]
              ? `<button type="button" class="btn-icon-outline admin-only" data-action="unarchive" data-idx="${ideaIdx}" title="Reset status &amp; cek ulang" aria-label="Reset status">↺</button>`
              : ''
          }
          ${
            isAdminMode || (canManageLocalUserSignals && item.isUserLocal)
              ? `<button type="button" class="btn-icon-outline btn-icon-outline--danger" data-action="delete" data-idx="${ideaIdx}" title="${item.isUserLocal ? 'Hapus sinyal pribadi' : 'Hapus sinyal'}" aria-label="Hapus sinyal">✕</button>`
              : ''
          }
        </div>
      </div>

      <div class="card-footer-actions ${hasActionUrl ? 'card-footer-actions--quad' : 'card-footer-actions--triple'}">
        ${
          hasActionUrl
            ? `<button
                type="button"
                class="footer-btn footer-btn-copy"
                data-action="copy-menu"
                data-idx="${ideaIdx}"
                title="Salin plan (Teks / Signal Card)"
                aria-label="Salin plan ${safeTickerLabel}"
                aria-haspopup="menu"
                aria-expanded="false"
              >
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                  <rect width="14" height="14" x="8" y="8" rx="2" ry="2" />
                  <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
                </svg>
                Copy
              </button>
              <span class="footer-sep" aria-hidden="true"></span>`
            : ''
        }
        <button
          type="button"
          class="footer-btn footer-btn-lot"
          data-action="calc-lot"
          data-idx="${ideaIdx}"
          title="Hitung lot &amp; risiko ${safeTickerLabel} di Position Sizing"
          aria-label="Hitung Lot ${safeTickerLabel}"
        >
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
            <path d="m9 12 2 2 4-4" />
          </svg>
          <span class="lot-label-full">Hitung Lot</span>
          <span class="lot-label-short">Lot</span>
        </button>
        <span class="footer-sep" aria-hidden="true"></span>
        <button type="button" class="footer-btn footer-btn-chart" data-action="chart" data-idx="${ideaIdx}" title="Buka chart ${safeTickerLabel}">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M3 3v18h18" />
            <path d="m7 14 4-4 4 3 5-6" />
          </svg>
          Chart
        </button>
        <span class="footer-sep" aria-hidden="true"></span>
        <button type="button" class="footer-btn analysis-toggle" data-action="toggle" aria-expanded="false">
          Read Analysis
          <svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor" aria-hidden="true">
            <path d="M7.41 8.58L12 13.17l4.59-4.59L18 10l-6 6l-6-6z" />
          </svg>
        </button>
      </div>
      <div class="analysis-panel">${escapeHtml(analysisText)}</div>
    </article>
  `;
}

function syncMonthFilterOptions(entries) {
  if (!dom.monthFilterSelect) return 'all';
  const monthKeys = collectUniqueMonthKeys(entries);
  const validValue =
    state.monthFilter !== 'all' && monthKeys.includes(state.monthFilter)
      ? state.monthFilter
      : 'all';

  const optionsKey = monthKeys.join(',');
  if (dom.monthFilterSelect.dataset.optionsKey !== optionsKey) {
    const frag = document.createDocumentFragment();
    const allOpt = document.createElement('option');
    allOpt.value = 'all';
    allOpt.textContent = 'Semua Bulan';
    frag.appendChild(allOpt);

    for (const key of monthKeys) {
      const opt = document.createElement('option');
      opt.value = key;
      opt.textContent = formatMonthKeyLabel(key);
      frag.appendChild(opt);
    }

    dom.monthFilterSelect.innerHTML = '';
    dom.monthFilterSelect.appendChild(frag);
    dom.monthFilterSelect.dataset.optionsKey = optionsKey;
  }

  dom.monthFilterSelect.value = validValue;
  return validValue;
}

function resetQuickFilters() {
  if (searchDebounceTimer) {
    clearTimeout(searchDebounceTimer);
    searchDebounceTimer = null;
  }
  state.searchQuery = '';
  state.monthFilter = 'all';
  if (state.currentTab === 'Active') {
    state.activeSubFilter = 'all';
    dom.activeSubfilter?.querySelectorAll('.subfilter-chip').forEach((el) => {
      el.classList.toggle('active', el.dataset.subfilter === 'all');
    });
  }
  if (dom.tickerSearchInput) dom.tickerSearchInput.value = '';
  if (dom.clearTickerSearchBtn) dom.clearTickerSearchBtn.hidden = true;
  if (dom.monthFilterSelect) dom.monthFilterSelect.value = 'all';
  renderIdeas();
}

function renderIdeas() {
  closeCopyPopover();
  const evaluatedAll = state.signals.map((item) => getEvaluation(item));
  updateCounts(evaluatedAll);

  // Scope watchlist dipakai untuk Winrate, Grafik Performa & sub-count tab Active
  const scopeEntries = state.onlyWatchlist
    ? evaluatedAll.filter(
        ({ item, symbol }) => state.watchlist.has(symbol) || state.watchlist.has(item.Ticker)
      )
    : evaluatedAll;

  const hasUserLocalSignals = canManageLocalUserSignals && evaluatedAll.some(({ item }) => Boolean(item?.isUserLocal));
  if (dom.userLocalStatsWrap) {
    dom.userLocalStatsWrap.hidden = !hasUserLocalSignals;
  }
  const includeLocalInStats = !canManageLocalUserSignals || readIncludeLocalInStats();
  const statsScopeEntries = includeLocalInStats
    ? scopeEntries
    : scopeEntries.filter(({ item }) => !item?.isUserLocal);

  renderWinratePanel(statsScopeEntries);
  void renderCumulativePerfChart(dom.perfChartPanel, statsScopeEntries);

  const activeScope = scopeEntries.filter(({ evalInfo }) => evalInfo.tab !== 'Archived' && evalInfo.tab !== 'Stoploss');
  const ongoingInScope = activeScope.filter(({ evalInfo }) => evalInfo.status !== 'Hold').length;
  const holdInScope = activeScope.filter(({ evalInfo }) => evalInfo.status === 'Hold').length;
  if (dom.subCountAll) dom.subCountAll.textContent = activeScope.length;
  if (dom.subCountOngoing) dom.subCountOngoing.textContent = ongoingInScope;
  if (dom.subCountHold) dom.subCountHold.textContent = holdInScope;

  const isClosedTab = state.currentTab === 'Archived' || state.currentTab === 'Stoploss';
  if (dom.activeSubfilter) dom.activeSubfilter.hidden = false;
  if (dom.activeStatusChips) dom.activeStatusChips.hidden = isClosedTab;
  if (dom.monthFilterWrap) dom.monthFilterWrap.hidden = !isClosedTab;
  if (dom.clearTickerSearchBtn) {
    dom.clearTickerSearchBtn.hidden = state.searchQuery.trim().length === 0;
  }

  // 1. Filter Tab
  const tabEntries = evaluatedAll.filter(({ evalInfo }) => {
    if (state.currentTab === 'Archived') return evalInfo.tab === 'Archived';
    if (state.currentTab === 'Stoploss') return evalInfo.tab === 'Stoploss';
    return evalInfo.tab !== 'Archived' && evalInfo.tab !== 'Stoploss';
  });

  // 2. Filter Watchlist
  const tabWatchlistEntries = state.onlyWatchlist
    ? tabEntries.filter(
        ({ item, symbol }) => state.watchlist.has(symbol) || state.watchlist.has(item.Ticker)
      )
    : tabEntries;

  // 3. Subfilter Status (khusus Active)
  let filtered = isClosedTab
    ? tabWatchlistEntries
    : tabWatchlistEntries.filter(({ evalInfo }) => {
        if (state.activeSubFilter === 'Hold') return evalInfo.status === 'Hold';
        if (state.activeSubFilter === 'Ongoing') return evalInfo.status !== 'Hold';
        return true;
      });

  // 4. Filter Bulan (khusus Archived / Stoploss) — opsi dihitung dari tabWatchlistEntries
  if (isClosedTab) {
    state.monthFilter = syncMonthFilterOptions(tabWatchlistEntries);
    if (state.monthFilter !== 'all') {
      filtered = filtered.filter((entry) => getSignalMonthKeyWIB(entry) === state.monthFilter);
    }
  } else {
    state.monthFilter = 'all';
  }

  // 5. Filter Substring pada Ticker & YahooSymbol (case-insensitive, trim spasi)
  const trimmedQuery = state.searchQuery.trim();
  const normalizedQuery = trimmedQuery.toLowerCase();
  if (normalizedQuery) {
    filtered = filtered.filter(({ item, symbol }) => {
      const ticker = String(item?.Ticker || '').toLowerCase();
      const yahoo = String(item?.YahooSymbol || '').toLowerCase();
      const resolved = String(symbol || '').toLowerCase();
      return (
        ticker.includes(normalizedQuery) ||
        yahoo.includes(normalizedQuery) ||
        resolved.includes(normalizedQuery)
      );
    });
  }

  if (filtered.length === 0) {
    const hasActiveFilter =
      Boolean(normalizedQuery) ||
      (isClosedTab && state.monthFilter !== 'all') ||
      (!isClosedTab && state.activeSubFilter !== 'all');

    let emptyMarkup = '';
    if (tabWatchlistEntries.length > 0 && hasActiveFilter) {
      const monthLabel =
        isClosedTab && state.monthFilter !== 'all' ? formatMonthKeyLabel(state.monthFilter) : '';
      const detail = normalizedQuery
        ? `Tidak ada sinyal yang cocok dengan "<strong>${escapeHtml(trimmedQuery)}</strong>"${monthLabel ? ` pada bulan ${escapeHtml(monthLabel)}` : ''}.`
        : monthLabel
          ? `Tidak ada sinyal pada bulan <strong>${escapeHtml(monthLabel)}</strong>.`
          : `Tidak ada sinyal dengan status <strong>${escapeHtml(state.activeSubFilter)}</strong>.`;

      emptyMarkup = `
        <div class="state-box">
          <div class="state-box-title">Hasil pencarian / filter tidak ditemukan</div>
          <div class="state-box-sub">${detail}</div>
          <button type="button" class="btn-retry reset-filter-btn" data-action="reset-filters">Reset Filter</button>
        </div>`;
    } else {
      emptyMarkup = `
        <div class="state-box">
          <div>${
            state.onlyWatchlist
              ? 'Belum ada emiten di Watchlist tab ini.'
              : state.currentTab === 'Archived'
                ? 'Belum ada sinyal Target Archived. Saat harga menyentuh TP, sinyal akan otomatis pindah ke tab Archived.'
                : state.currentTab === 'Stoploss'
                  ? 'Belum ada sinyal Hit Stoploss atau Closed BEP. Saat harga menyentuh SL atau proteksi BEP, sinyal akan otomatis pindah ke tab Stoploss.'
                  : isAdminMode
                    ? 'Belum ada sinyal aktif. Klik tombol <strong>+</strong> di atas untuk membuat target sinyal baru.'
                    : 'Belum ada sinyal aktif saat ini.'
          }</div>
        </div>`;
    }

    if (emptyMarkup !== lastCardsMarkup) {
      dom.cardsContainer.innerHTML = emptyMarkup;
      lastCardsMarkup = emptyMarkup;
    }
    return;
  }

  // 6. Sorting Cerdas
  const displayEntries = sortActiveSignalEntries(filtered, state.activeSort);
  const nextMarkup = displayEntries.map((entry, idx) => createCardMarkup(entry, idx)).join('');
  if (nextMarkup !== lastCardsMarkup) {
    dom.cardsContainer.innerHTML = nextMarkup;
    lastCardsMarkup = nextMarkup;
  }
}

// ========================================================
// Load Daftar Sinyal & Sinkronisasi Harga Yahoo Finance
// ========================================================
function rebuildSignalsFromBase(baseRows) {
  const custom = isAdminMode ? loadCustomSignals() : (canManageLocalUserSignals ? loadUserLocalSignals() : []);
  const overrides = isAdminMode ? loadSignalOverrides() : {};
  const mappedBase = baseRows.map((item) => {
    const sheetOrig = {
      Tab: item.Tab,
      Ticker: item.Ticker,
      YahooSymbol: item.YahooSymbol,
      Entry: item.Entry,
      TP: item.TP,
      SL: item.SL,
      StartDate: item.StartDate,
      Period: item.Period,
      Status: item.Status,
      AutoBEP: Boolean(item.AutoBEP),
      HitReason: item.HitReason || '',
      HitTargetLabel: item.HitTargetLabel || '',
      TargetLevel: item.TargetLevel || '',
      HitPrice: item.HitPrice || '',
      EffectiveAvg: item.EffectiveAvg || '',
      HitAt: item.HitAt || null,
      Analysis: item.Analysis
    };
    return overrides[item.id]
      ? { ...item, ...overrides[item.id], hasOverride: true, _sheetOrig: sheetOrig }
      : { ...item, _sheetOrig: sheetOrig };
  });
  // Deduplikasi sinyal custom lokal yang sudah ada di baseSignals (Firestore / Google Sheets)
  const baseSignatures = new Set(
    mappedBase.map((s) => [
      String(s.YahooSymbol || s.Ticker || '').trim().toUpperCase(),
      String(s.Entry ?? '').trim(),
      String(s.TP ?? '').trim(),
      String(s.SL ?? '').trim()
    ].join('|'))
  );
  const dedupedCustom = custom.filter((c) => {
    const sig = [
      String(c.YahooSymbol || c.Ticker || '').trim().toUpperCase(),
      String(c.Entry ?? '').trim(),
      String(c.TP ?? '').trim(),
      String(c.SL ?? '').trim()
    ].join('|');
    return !baseSignatures.has(sig);
  });
  // Taruh sinyal custom buatan pengguna di bagian atas agar mudah dipantau
  state.signals = [...dedupedCustom, ...mappedBase];
}

function buildFirebaseMeta() {
  return {
    source: 'firebase',
    version: 'firebase',
    sheet: getSignalsCollectionName(),
    recapSheet: getRecapCollectionName(),
    recapExists: true,
    recapCount: null
  };
}

function ensureFirestoreRealtime() {
  if (!isFirebaseBackendActive()) return Promise.resolve();
  if (state.firestoreLiveConnected && state.firestoreSnapshotRows !== null) {
    return Promise.resolve();
  }
  if (state.firestoreSubStarting) {
    return state.firestoreSubStarting;
  }

  state.firestoreSubStarting = new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    const timer = setTimeout(finish, 8000);

    subscribeFirestoreSignals(
      (rows) => {
        const isFirst = !settled;
        state.firestoreLiveConnected = true;
        state.firestoreSnapshotRows = rows;
        writeJSON(STORAGE_KEYS.sheetCache, rows);
        syncArchivedStateWithSheet(rows);
        state.sheetStatus = {
          configured: true,
          ok: true,
          source: 'firebase',
          count: rows.length,
          error: '',
          recapMeta: buildFirebaseMeta()
        };
        rebuildSignalsFromBase(rows);
        clearTimeout(timer);
        finish();

        // Real-time push setelah snapshot awal: langsung perbarui UI tanpa refresh manual
        if (!isFirst && !state.loading) {
          const missingQuote = state.signals.some((item) => {
            const sym = resolveYahooSymbol(item, CONFIG.DEFAULT_SUFFIX);
            return sym && !state.quotes[sym];
          });
          if (missingQuote && navigator.onLine && !state.demoMode) {
            void refreshData({ notifyArchived: true });
          } else {
            evaluateAndPersistAll(true);
            renderIdeas();
          }
        }
      },
      (err) => {
        state.firestoreLiveConnected = false;
        const message = err?.message || 'Gagal sinkron real-time Firestore';
        console.warn('Firestore onSnapshot error:', err);
        state.sheetStatus = {
          configured: true,
          ok: false,
          source: state.firestoreSnapshotRows ? 'firebase' : 'cache',
          count: state.firestoreSnapshotRows?.length || 0,
          error: message,
          recapMeta: null
        };
        clearTimeout(timer);
        finish();
      }
    ).catch((err) => {
      state.firestoreLiveConnected = false;
      state.sheetStatus = {
        configured: true,
        ok: false,
        source: 'cache',
        count: 0,
        error: err?.message || 'Gagal memuat SDK Firebase',
        recapMeta: null
      };
      clearTimeout(timer);
      finish();
    });
  }).finally(() => {
    state.firestoreSubStarting = null;
  });

  return state.firestoreSubStarting;
}

async function loadSignalList({ forceFetch = false } = {}) {
  let baseSignals = DEFAULT_SIGNALS.map((x) => ({ ...x }));

  if (isFirebaseBackendActive()) {
    await ensureFirestoreRealtime();
    if (!forceFetch && Array.isArray(state.firestoreSnapshotRows)) {
      baseSignals = state.firestoreSnapshotRows;
    } else if (forceFetch || !Array.isArray(state.firestoreSnapshotRows)) {
      try {
        const fbRows = await fetchFirestoreSignals();
        state.firestoreSnapshotRows = fbRows;
        baseSignals = fbRows;
        writeJSON(STORAGE_KEYS.sheetCache, fbRows);
        syncArchivedStateWithSheet(fbRows);
        state.sheetStatus = {
          configured: true,
          ok: true,
          source: 'firebase',
          count: fbRows.length,
          error: '',
          recapMeta: buildFirebaseMeta()
        };
      } catch (err) {
        const message = err?.message || 'Gagal mengambil data Firestore';
        console.warn('Gagal mengambil Firestore, pakai cache/default:', err);
        const cached = readJSON(STORAGE_KEYS.sheetCache, null);
        if (Array.isArray(cached)) {
          baseSignals = cached;
          state.sheetStatus = {
            configured: true,
            ok: false,
            source: 'cache',
            count: cached.length,
            error: message,
            recapMeta: null
          };
        } else {
          state.sheetStatus = {
            configured: true,
            ok: false,
            source: 'default',
            count: baseSignals.length,
            error: message,
            recapMeta: null
          };
        }
      }
    }
    rebuildSignalsFromBase(baseSignals);
    return;
  }

  if (isSheetConfigured()) {
    try {
      const sheetRows = await fetchSheetSignals();
      const sheetMeta = getLastSheetMeta();
      baseSignals = sheetRows;
      writeJSON(STORAGE_KEYS.sheetCache, sheetRows);
      syncArchivedStateWithSheet(sheetRows);
      state.sheetStatus = {
        configured: true,
        ok: true,
        source: 'sheet',
        count: sheetRows.length,
        error: '',
        recapMeta: sheetMeta
      };
    } catch (err) {
      const message = err?.message || 'Gagal mengambil Google Sheet';
      console.warn('Gagal mengambil Google Sheet, pakai cache/default:', err);
      const cachedSheet = readJSON(STORAGE_KEYS.sheetCache, null);
      if (Array.isArray(cachedSheet)) {
        baseSignals = cachedSheet;
        state.sheetStatus = {
          configured: true,
          ok: false,
          source: 'cache',
          count: cachedSheet.length,
          error: message,
          recapMeta: null
        };
      } else {
        state.sheetStatus = {
          configured: true,
          ok: false,
          source: 'default',
          count: baseSignals.length,
          error: message,
          recapMeta: null
        };
      }
    }
  } else {
    state.sheetStatus = {
      configured: false,
      ok: true,
      source: 'default',
      count: baseSignals.length,
      error: '',
      recapMeta: null
    };
  }

  rebuildSignalsFromBase(baseSignals);
}

async function refreshData({ notifyArchived = true, notifySheetError = false, forceFetch = false } = {}) {
  if (state.loading || isAdminGateLocked()) return;
  state.loading = true;
  state.lastRefreshAt = Date.now();
  dom.refreshBtn.classList.add('spinning');

  try {
    await loadSignalList({ forceFetch });
    const { sheetStatus } = state;
    const sheetFailed = sheetStatus.configured && !sheetStatus.ok;
    const sheetSourceLabel = sheetStatus.source === 'cache' ? 'cache' : 'default';
    dom.statusStrip.title = sheetFailed ? sheetStatus.error : '';

    if (!isYahooProxyConfigured()) {
      state.demoMode = true;
      for (const item of state.signals) {
        const symbol = resolveYahooSymbol(item, CONFIG.DEFAULT_SUFFIX);
        if (symbol) state.quotes[symbol] = getDemoQuoteFor(item, symbol);
      }
      const offline = !navigator.onLine;
      dom.statusStrip.classList.toggle('offline', offline);
      dom.statusStrip.classList.toggle('demo', !offline && !sheetFailed);
      dom.statusStrip.classList.toggle('sheet-warn', !offline && sheetFailed);
      if (offline) {
        dom.statusText.textContent = 'Offline • Mode Demo Yahoo Finance';
      } else if (sheetFailed) {
        dom.statusText.textContent = `${getActiveBackendLabel()} gagal sinkron (pakai ${sheetSourceLabel}) • Mode Demo`;
      } else if (sheetStatus.configured) {
        dom.statusText.textContent = 'Mode Demo';
      } else {
        dom.statusText.textContent = 'Mode Demo Yahoo Finance — isi YAHOO_PROXY_URL di js/config.js';
      }
      const didNotifyHit = evaluateAndPersistAll(notifyArchived);
      if (notifySheetError && sheetFailed && !offline && !didNotifyHit) {
        showToast(sheetStatus.error, 3800);
      }
      updateTimestamp();
      syncMarketSocketDot();
      renderIdeas();
      return;
    }

    state.demoMode = false;

    // Fetch setiap simbol unik (dengan startTimestamp paling awal agar tidak false-trigger)
    const symbolMap = new Map();
    for (const item of state.signals) {
      const symbol = resolveYahooSymbol(item, CONFIG.DEFAULT_SUFFIX);
      if (!symbol) continue;
      const startSec = getSignalEvalStartInfo(item, null, CONFIG).startSec;
      if (!symbolMap.has(symbol)) {
        symbolMap.set(symbol, startSec);
      } else {
        const existing = symbolMap.get(symbol);
        if (existing === null || (startSec !== null && startSec < existing)) {
          symbolMap.set(symbol, startSec);
        }
      }
    }

    const entries = [...symbolMap.entries()];
    const results = await Promise.allSettled(
      entries.map(async ([symbol, startSec]) => {
        const quote = await fetchYahooQuote(symbol, startSec);
        return { symbol, quote };
      })
    );

    let okCount = 0;
    let failCount = 0;
    for (const res of results) {
      if (res.status === 'fulfilled' && res.value?.quote) {
        const sym = res.value.symbol;
        const nextQuote = res.value.quote;
        const prevQuote = state.quotes[sym] || null;

        if (!isVerifiedDailyQuote(nextQuote) && isVerifiedDailyQuote(prevQuote)) {
          const useNextCandles = Array.isArray(nextQuote.rawCandles) && nextQuote.rawCandles.length > 0;
          state.quotes[sym] = {
            ...prevQuote,
            rawCandles: useNextCandles ? nextQuote.rawCandles : prevQuote.rawCandles || [],
            rawCandlesInterval: useNextCandles ? nextQuote.rawCandlesInterval : prevQuote.rawCandlesInterval,
            rawCandlesIsIntraday: useNextCandles ? nextQuote.rawCandlesIsIntraday : prevQuote.rawCandlesIsIntraday
          };
        } else {
          state.quotes[sym] = nextQuote;
        }
        okCount++;
      } else {
        failCount++;
        console.warn('Yahoo quote gagal:', res.reason);
      }
    }

    persistQuotesCache();

    const didNotifyHit = evaluateAndPersistAll(notifyArchived);
    void maybeBootstrapRecapSheet();
    const offline = !navigator.onLine;

    if (entries.length === 0 && failCount === 0) {
      dom.statusStrip.classList.toggle('offline', offline);
      dom.statusStrip.classList.remove('demo');
      dom.statusStrip.classList.toggle('sheet-warn', !offline && sheetFailed);
      if (offline) {
        dom.statusText.textContent = 'Offline • 0 sinyal tersimpan';
      } else if (sheetFailed) {
        dom.statusText.textContent = `${getActiveBackendLabel()} gagal sinkron (pakai ${sheetSourceLabel}, 0 sinyal)`;
      } else {
        dom.statusText.textContent = sheetStatus.configured
          ? `Live • ${getActiveBackendLabel()} aktif (0 sinyal)`
          : 'Live • Belum ada sinyal aktif';
      }
      if (!sheetFailed && !offline) updateTimestamp();
      if (notifySheetError && sheetFailed && !offline && !didNotifyHit) {
        showToast(sheetStatus.error, 3800);
      }
    } else if (okCount > 0) {
      dom.statusStrip.classList.remove('demo', 'offline');
      dom.statusStrip.classList.toggle('sheet-warn', sheetFailed);
      if (sheetFailed) {
        dom.statusText.textContent = `${getActiveBackendLabel()} gagal sinkron (pakai ${sheetSourceLabel})`;
      } else {
        const liveLabel = sheetStatus.source === 'firebase' ? 'Live • Firestore' : 'Live';
        dom.statusText.textContent = failCount > 0 ? `${liveLabel} (${failCount} gagal)` : liveLabel;
      }
      if (notifySheetError && sheetFailed && !didNotifyHit) {
        showToast(sheetStatus.error, 3800);
      }
      updateTimestamp();
    } else {
      dom.statusStrip.classList.toggle('offline', offline);
      dom.statusStrip.classList.toggle('sheet-warn', !offline && sheetFailed);
      dom.statusStrip.classList.toggle('demo', !offline && !sheetFailed);
      if (offline) {
        dom.statusText.textContent = 'Offline • data Yahoo tersimpan';
        if (!didNotifyHit) showToast('Menampilkan harga offline tersimpan');
      } else if (sheetFailed) {
        dom.statusText.textContent = `Yahoo & ${getActiveBackendLabel()} gagal sinkron (pakai ${sheetSourceLabel})`;
        if (!didNotifyHit) showToast(sheetStatus.error, 3800);
      } else {
        dom.statusText.textContent = 'Gagal terhubung ke proxy Yahoo Finance';
        if (!didNotifyHit) showToast('Gagal memuat data Yahoo Finance');
      }
      if (sheetStatus.ok && (sheetStatus.source === 'sheet' || sheetStatus.source === 'firebase')) updateTimestamp();
    }
    syncMarketSocketDot();

    renderIdeas();
    if (pendingDeepLinkTicker) {
      const finishedRemoteLoad = Boolean(sheetStatus?.ok || state.demoMode || !isSheetConfigured() && !isFirebaseBackendActive());
      applyPendingDeepLink(finishedRemoteLoad);
    }
    if (dom.chartModal.classList.contains('open') && state.activeChartSignal) {
      const { symbol: activeSym, quote: activeQuote, evalInfo: activeEval } = getEvaluation(state.activeChartSignal);
      if (activeSym) {
        updateChartHeaderAndLevels(state.activeChartSignal, activeSym, activeQuote, activeEval);
      }
    }
  } finally {
    state.loading = false;
    dom.refreshBtn.classList.remove('spinning');
  }
}

// ========================================================
// Event Listeners
// ========================================================
function bindEvents() {
  // Klik pintasan tab, pengaturan batas Portfolio Heat, ekspor CSV & salin ringkasan posisi aktif
  dom.winratePanel?.addEventListener('click', (event) => {
    const tabBtn = event.target.closest('button[data-goto-tab]');
    if (tabBtn) {
      setActiveTab(tabBtn.dataset.gotoTab);
      return;
    }

    const monthlyToggle = event.target.closest('button[data-monthly-action="toggle"]');
    if (monthlyToggle) {
      writeMonthlyPanelOpen(!monthlyPanelOpen);
      if (lastWinrateScope !== null) renderWinratePanel(lastWinrateScope);
      return;
    }

    const monthJumpBtn = event.target.closest('button[data-month-jump]');
    if (monthJumpBtn) {
      const mKey = monthJumpBtn.dataset.monthJump || '';
      if (!mKey) return;
      const winCnt = Number(monthJumpBtn.dataset.monthWin) || 0;
      const lossCnt = Number(monthJumpBtn.dataset.monthLoss) || 0;
      if (state.currentTab === 'Active') {
        const nextTab = winCnt > 0 ? 'Archived' : (lossCnt > 0 ? 'Stoploss' : 'Archived');
        state.currentTab = nextTab;
        dom.tabButtons.forEach((t) => t.classList.toggle('active', t.dataset.tab === nextTab));
        if (dom.activeSubfilter) dom.activeSubfilter.hidden = true;
      }
      if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = null;
      }
      state.searchQuery = '';
      if (dom.tickerSearchInput) dom.tickerSearchInput.value = '';
      if (dom.clearTickerSearchBtn) dom.clearTickerSearchBtn.hidden = true;
      state.monthFilter = state.monthFilter === mKey ? 'all' : mKey;
      renderIdeas();
      const label = state.monthFilter === 'all' ? 'Semua Bulan' : formatMonthKeyLabel(mKey);
      showToast(`Filter bulan: ${label}`);
      return;
    }

    const presetBtn = event.target.closest('button[data-heat-preset]');
    if (presetBtn) {
      const [wStr, mStr] = String(presetBtn.dataset.heatPreset || '').split(',');
      const warnPct = Number(wStr);
      const maxPct = Number(mStr);
      if (Number.isFinite(warnPct) && Number.isFinite(maxPct) && warnPct >= 0.5 && warnPct < maxPct && maxPct <= 100) {
        const saved = writeHeatLimits({ warnPct, maxPct });
        showToast(`Batas heat diatur: Waspada ${formatPctBadge(saved.warnPct)}% • Maks ${formatPctBadge(saved.maxPct)}%`);
        if (lastWinrateScope !== null) renderWinratePanel(lastWinrateScope);
      }
      return;
    }

    const heatBtn = event.target.closest('button[data-heat-action]');
    if (!heatBtn || heatBtn.disabled) return;
    const action = heatBtn.dataset.heatAction;

    if (action === 'toggle-settings') {
      heatSettingsOpen = !heatSettingsOpen;
      if (lastWinrateScope !== null) renderWinratePanel(lastWinrateScope);
      if (heatSettingsOpen) {
        dom.winratePanel.querySelector('input[data-heat-input="warn"]')?.focus();
      }
      return;
    }
    if (action === 'close-settings') {
      heatSettingsOpen = false;
      if (lastWinrateScope !== null) renderWinratePanel(lastWinrateScope);
      return;
    }
    if (action === 'save-limits') {
      const warnInput = dom.winratePanel.querySelector('input[data-heat-input="warn"]');
      const maxInput = dom.winratePanel.querySelector('input[data-heat-input="max"]');
      const warnVal = Number(String(warnInput?.value ?? '').replace(',', '.'));
      const maxVal = Number(String(maxInput?.value ?? '').replace(',', '.'));
      if (!Number.isFinite(maxVal) || maxVal < 1 || maxVal > 100 || !Number.isFinite(warnVal) || warnVal < 0.5 || warnVal >= maxVal) {
        showToast('Batas Waspada harus ≥ 0.5% dan lebih kecil dari Batas Maks (1–100%).');
        return;
      }
      const saved = writeHeatLimits({ warnPct: warnVal, maxPct: maxVal });
      heatSettingsOpen = false;
      showToast(`Batas heat disimpan: Waspada ${formatPctBadge(saved.warnPct)}% • Maks ${formatPctBadge(saved.maxPct)}%`);
      if (lastWinrateScope !== null) renderWinratePanel(lastWinrateScope);
      return;
    }
    if (action === 'reset-limits') {
      const reset = clearHeatLimits();
      showToast(`Batas heat direset ke default (${formatPctBadge(reset.warnPct)}% / ${formatPctBadge(reset.maxPct)}%).`);
      if (lastWinrateScope !== null) renderWinratePanel(lastWinrateScope);
      return;
    }
    if (action === 'export-csv') {
      exportActivePositionsCsv();
      return;
    }
    if (action === 'copy-summary') {
      void copyActivePositionsSummary();
    }
  });

  // Pintasan keyboard (Enter simpan / Esc tutup) pada panel batas Portfolio Heat
  dom.winratePanel?.addEventListener('keydown', (event) => {
    const input = event.target.closest('input[data-heat-input]');
    if (!input) return;
    if (event.key === 'Enter') {
      event.preventDefault();
      dom.winratePanel.querySelector('button[data-heat-action="save-limits"]')?.click();
    } else if (event.key === 'Escape') {
      event.preventDefault();
      heatSettingsOpen = false;
      if (lastWinrateScope !== null) renderWinratePanel(lastWinrateScope);
    }
  });

  // Sinkronkan mode Sum / Compound antara grafik performa & Winrate Panel
  dom.perfChartPanel?.addEventListener('dti:perf-mode-change', () => {
    if (lastWinrateScope !== null) {
      renderWinratePanel(lastWinrateScope);
    }
  });

  // Segarkan Portfolio Heat bila preferensi modal/risiko atau batas heat diubah di tab lain
  window.addEventListener('storage', (event) => {
    if (event.key === MONTHLY_PANEL_STORAGE_KEY) {
      monthlyPanelOpen = readMonthlyPanelOpen();
      if (lastWinrateScope !== null) renderWinratePanel(lastWinrateScope);
      return;
    }
    if (
      (event.key === CALC_PREFS_STORAGE_KEY || event.key === HEAT_LIMITS_STORAGE_KEY) &&
      lastWinrateScope !== null
    ) {
      renderWinratePanel(lastWinrateScope);
    }
  });
  window.addEventListener('pageshow', (event) => {
    if (event.persisted && lastWinrateScope !== null) {
      renderWinratePanel(lastWinrateScope);
    }
  });

  // Fallback logo emiten: coba URL Stockbit cadangan dulu, lalu ke inisial tanpa inline onerror
  dom.cardsContainer.addEventListener(
    'error',
    (event) => {
      if (!(event.target instanceof HTMLImageElement)) return;
      const img = event.target;
      const fallbackSrc = img.dataset.fallbackSrc;
      if (fallbackSrc) {
        delete img.dataset.fallbackSrc;
        img.src = fallbackSrc;
        return;
      }
      img.remove();
    },
    true
  );

  // Delegasi klik pada kartu
  dom.cardsContainer.addEventListener('click', async (event) => {
    const btn = event.target.closest('button[data-action]');
    if (!btn) return;
    const action = btn.dataset.action;

    if (action === 'reset-filters') {
      resetQuickFilters();
      return;
    }

    if (action === 'toggle') {
      const panel = btn.closest('.idea-card')?.querySelector('.analysis-panel');
      if (!panel) return;
      const isOpen = panel.classList.toggle('open');
      btn.classList.toggle('open', isOpen);
      btn.setAttribute('aria-expanded', String(isOpen));
      return;
    }

    if (action === 'calc') {
      const item = state.signals[Number(btn.dataset.idx)];
      if (!item) return;
      window.location.href = buildCalculatorUrl(item);
      return;
    }

    if (action === 'calc-lot') {
      const item = state.signals[Number(btn.dataset.idx)];
      if (!item) return;
      window.location.href = buildCalculatorUrl(item, {
        targetTab: 'money-management',
        preferAvgForMm: true,
      });
      return;
    }

    if (action === 'chart') {
      const item = state.signals[Number(btn.dataset.idx)];
      if (item) openChartModal(item);
      return;
    }

    if (action === 'star') {
      const symbol = btn.dataset.symbol;
      if (state.watchlist.has(symbol)) {
        state.watchlist.delete(symbol);
        showToast(`${symbol} dihapus dari Watchlist`);
      } else {
        state.watchlist.add(symbol);
        showToast(`${symbol} ditambahkan ke Watchlist`);
      }
      writeJSON(STORAGE_KEYS.watchlist, [...state.watchlist]);
      renderIdeas();
      return;
    }

    if (action === 'edit') {
      const item = state.signals[Number(btn.dataset.idx)];
      if (!item) return;
      if (!isAdminMode && !(canManageLocalUserSignals && item.isUserLocal)) return;
      openEditSignalModal(item);
      return;
    }

    if (action === 'clone') {
      if (!isAdminMode) return;
      const item = state.signals[Number(btn.dataset.idx)];
      if (item) openCloneSignalModal(item);
      return;
    }

    if (action === 'unarchive') {
      if (!isAdminMode) return;
      const item = state.signals[Number(btn.dataset.idx)];
      if (!item) return;
      const key = getSignalKey(item);
      const origItem = item._sheetOrig || item;
      const wasClosedInSheet = ['Target Archived', 'Hit Stoploss'].includes(normalizeSignalStatus(origItem?.Status));
      if (isFirebaseBackendActive() && !item.isCustom && wasClosedInSheet && !getCurrentFirebaseUser()) {
        openFirebaseAdminModal('Silakan login Admin Firebase terlebih dahulu untuk mereset status sinyal.', 'err');
        return;
      }
      delete state.archivedMap[key];
      writeJSON(STORAGE_KEYS.archivedState, state.archivedMap);
      delete state.buyHitsMap[key];
      persistBuyHitsMap();
      delete state.recapSyncMap[key];
      persistRecapSyncMap();
      item.Tab = 'Active';
      item.Status = 'Ongoing';
      item.HitReason = '';
      item.HitTargetLabel = '';
      item.TargetLevel = '';
      item.HitPrice = '';
      item.EffectiveAvg = '';
      item.HitAt = null;

      if (isWebAppV19Ready() && !item.isCustom && wasClosedInSheet) {
        const res = await sendRemoteAction(
          {
            action: 'reopen',
            id: item.id || '',
            matchTicker: origItem?.Ticker || item.Ticker || '',
            matchYahooSymbol: origItem?.YahooSymbol || item.YahooSymbol || '',
            matchEntry: origItem?.Entry ?? item.Entry ?? '',
            matchTP: origItem?.TP ?? item.TP ?? '',
            matchStartDate: origItem?.StartDate ?? item.StartDate ?? ''
          },
          { timeoutMs: 15000, allowNoCorsFallback: false }
        );
        if (res.ok) {
          if (item._sheetOrig) {
            item._sheetOrig.Tab = 'Active';
            item._sheetOrig.Status = 'Ongoing';
            item._sheetOrig.HitReason = '';
            item._sheetOrig.HitTargetLabel = '';
            item._sheetOrig.TargetLevel = '';
            item._sheetOrig.HitPrice = '';
            item._sheetOrig.EffectiveAvg = '';
            item._sheetOrig.HitAt = null;
          }
          showToast(
            res.data?.recapAction === 'deleted'
              ? `Status ${item.Ticker} di-reset ke Ongoing & dihapus dari Recap`
              : `Status ${item.Ticker} di-reset ke Ongoing di Signals`
          );
        } else {
          showToast(`Reset lokal berhasil (gagal update ${getActiveBackendLabel()}: ${res.error || 'cek koneksi'})`, 4000);
        }
      } else {
        showToast(`Status ${item.Ticker} di-reset, dicek ulang terhadap harga terbaru`);
      }
      renderIdeas();
      return;
    }

    if (action === 'delete') {
      const item = state.signals[Number(btn.dataset.idx)];
      if (!item) return;
      if (canManageLocalUserSignals && item.isUserLocal && !isAdminMode) {
        const tickerLabel = item.Ticker || item.YahooSymbol || 'sinyal';
        if (!confirm(`Hapus sinyal pribadi ${tickerLabel} dari browser ini?`)) return;
        const nextLocal = loadUserLocalSignals().filter((c) => c.id !== item.id);
        saveUserLocalSignals(nextLocal);
        const key = getSignalKey(item);
        delete state.archivedMap[key];
        writeJSON(STORAGE_KEYS.archivedState, state.archivedMap);
        delete state.buyHitsMap[key];
        persistBuyHitsMap();
        state.signals = state.signals.filter((s) => s.id !== item.id);
        renderIdeas();
        showToast(`Sinyal pribadi ${tickerLabel} dihapus`);
        return;
      }
      if (!isAdminMode) return;
      const tickerLabel = item.Ticker || item.YahooSymbol || 'sinyal';
      const backendTarget = isFirebaseBackendActive() ? 'Cloud Firestore' : 'Google Sheets';
      if (isFirebaseBackendActive() && !item.isCustom && !getCurrentFirebaseUser()) {
        openFirebaseAdminModal(`Login Admin Firebase diperlukan untuk menghapus sinyal ${tickerLabel}.`, 'err');
        return;
      }
      if (!confirm(`Hapus sinyal ${tickerLabel} dari dashboard dan ${backendTarget}?`)) return;

      if (item.isCustom) {
        const custom = loadCustomSignals().filter((c) => c.id !== item.id);
        writeJSON(STORAGE_KEYS.customSignals, custom);
      }

      const key = getSignalKey(item);
      const origItem = item._sheetOrig || item;
      const shouldWriteRemote = isFirebaseBackendActive() ? !item.isCustom : Boolean(CONFIG.SHEET_WEBAPP_URL);
      delete state.archivedMap[key];
      writeJSON(STORAGE_KEYS.archivedState, state.archivedMap);
      delete state.buyHitsMap[key];
      persistBuyHitsMap();
      delete state.recapSyncMap[key];
      persistRecapSyncMap();
      state.signals = state.signals.filter((s) => s.id !== item.id);
      renderIdeas();

      if (shouldWriteRemote) {
        const res = await sendRemoteAction(
          {
            action: 'delete',
            id: item.id || '',
            Ticker: origItem?.Ticker || item.Ticker || '',
            YahooSymbol: origItem?.YahooSymbol || item.YahooSymbol || '',
            Entry: origItem?.Entry ?? item.Entry ?? '',
            TP: origItem?.TP ?? item.TP ?? '',
            StartDate: origItem?.StartDate ?? item.StartDate ?? '',
            matchTicker: origItem?.Ticker || item.Ticker || '',
            matchYahooSymbol: origItem?.YahooSymbol || item.YahooSymbol || '',
            matchEntry: origItem?.Entry ?? item.Entry ?? '',
            matchTP: origItem?.TP ?? item.TP ?? '',
            matchStartDate: origItem?.StartDate ?? item.StartDate ?? ''
          },
          { timeoutMs: 15000, allowNoCorsFallback: !isFirebaseBackendActive() }
        );
        if (res.ok) {
          showToast(
            res.data?.recapAction === 'deleted'
              ? `Sinyal ${tickerLabel} dihapus dari ${getSignalsCollectionName()} & ${getRecapCollectionName()}`
              : `Sinyal ${tickerLabel} dihapus dari ${backendTarget}`
          );
        } else if (res.sentNoCors) {
          showToast(`Hapus ${tickerLabel} dikirim tanpa konfirmasi — cek ${backendTarget}`, 4000);
        } else {
          showToast(`Sinyal ${tickerLabel} dihapus lokal (${res.error || 'gagal hapus'})`, 4000);
        }
      } else {
        showToast(`Sinyal ${tickerLabel} dihapus`);
      }
      return;
    }

    if (action === 'quick-copy-text') {
      const item = state.signals[Number(btn.dataset.idx)];
      if (item) await copyPlanAsText(item);
      return;
    }

    if (action === 'copy-menu') {
      openCopyPopover(btn, Number(btn.dataset.idx));
      return;
    }

    if (action === 'buy') {
      const item = state.signals[Number(btn.dataset.idx)];
      if (!item) return;
      const url = safeUrl(item.ActionURL);
      if (url) {
        window.open(url, '_blank', 'noopener,noreferrer');
        return;
      }
      await copyPlanAsText(item);
    }
  });

  // Panel Admin Firebase (Login, Migrasi Google Sheets -> Firestore, Export CSV)
  if (isAdminMode && dom.firebaseAdminBtn && dom.firebaseAdminModal) {
    dom.firebaseAdminBtn.addEventListener('click', () => openFirebaseAdminModal());
    dom.closeFirebaseAdminBtn?.addEventListener('click', closeFirebaseAdminModal);
    dom.fbAuthCloseBtn?.addEventListener('click', closeFirebaseAdminModal);
    dom.fbAuthBackBtn?.addEventListener('click', () => setFbAuthSubview('login'));
    dom.fbForgotPwdBtn?.addEventListener('click', () => setFbAuthSubview('reset'));
    dom.fbTogglePwdBtn?.addEventListener('click', () => {
      const isText = dom.fbPasswordInput?.type === 'text';
      setFbPasswordVisible(!isText);
      dom.fbPasswordInput?.focus();
    });
    dom.firebaseAdminModal.addEventListener('click', (event) => {
      if (event.target === dom.firebaseAdminModal && !isAdminGateLocked()) closeFirebaseAdminModal();
    });

    dom.fbCopyUidBtn?.addEventListener('click', async () => {
      const uid = getCurrentFirebaseUser()?.uid || '';
      if (!uid) return;
      try {
        await navigator.clipboard.writeText(uid);
        showToast('User UID berhasil disalin');
      } catch {
        setFbAdminLog(`Salin UID manual: ${uid}`, '');
      }
    });

    dom.fbLoginForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const email = dom.fbEmailInput?.value.trim() || '';
      const password = dom.fbPasswordInput?.value || '';
      if (!email || !password) {
        setFbAuthAlert(dom.fbAuthAlert, 'Email/username dan password wajib diisi.', 'err');
        return;
      }
      lastAdminGateNotice = '';
      setFbAuthAlert(dom.fbAuthAlert, '');
      setFbAuthLoading(dom.fbLoginSubmitBtn, true, 'Masuk', 'Memproses...');
      try {
        const res = await signInFirebaseAdmin(email, password, {
          remember: Boolean(dom.fbRememberCheck?.checked)
        });
        if (res.ok) {
          state.firebaseUser = res.user;
          if (dom.fbPasswordInput) dom.fbPasswordInput.value = '';
          setFbPasswordVisible(false);
          unlockAdminGateAndStart();
          setFbAdminLog(`Login berhasil sebagai ${res.user?.email || res.user?.uid}.`, 'ok');
          showToast('Login Admin Firebase berhasil');
        } else {
          if (res.code === ADMIN_UNAUTHORIZED_CODE) {
            lastAdminGateNotice = res.error || getAdminUnauthorizedMessage();
          }
          setFbAuthAlert(dom.fbAuthAlert, res.error || 'Gagal login Admin.', 'err');
        }
      } finally {
        setFbAuthLoading(dom.fbLoginSubmitBtn, false, 'Masuk', 'Memproses...');
      }
    });

    dom.fbResetForm?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const email = dom.fbResetEmailInput?.value.trim() || '';
      if (!email) {
        setFbAuthAlert(dom.fbResetAlert, 'Masukkan email atau username Admin terlebih dahulu.', 'err');
        return;
      }
      setFbAuthAlert(dom.fbResetAlert, '');
      setFbAuthLoading(dom.fbResetSubmitBtn, true, 'Kirim Tautan Reset', 'Mengirim...');
      try {
        const res = await sendFirebaseAdminPasswordReset(email);
        if (res.ok) {
          setFbAuthAlert(
            dom.fbResetAlert,
            'Tautan reset password telah dikirim jika email terdaftar di Firebase Auth. Silakan cek inbox atau folder spam.',
            'ok'
          );
        } else {
          setFbAuthAlert(dom.fbResetAlert, res.error || 'Gagal mengirim tautan reset password.', 'err');
        }
      } finally {
        setFbAuthLoading(dom.fbResetSubmitBtn, false, 'Kirim Tautan Reset', 'Mengirim...');
      }
    });

    dom.fbLogoutBtn?.addEventListener('click', async () => {
      lastAdminGateNotice = '';
      const res = await signOutFirebaseAdmin();
      if (res.ok) {
        if (isAdminGateEnforced()) {
          lockAdminGate('', 'info');
        } else {
          state.firebaseUser = null;
          updateFirebaseAdminUI();
          setFbAdminLog('Berhasil logout dari akun Admin.', '');
        }
        showToast('Logout Admin berhasil');
      } else {
        setFbAdminLog(res.error || 'Gagal logout.', 'err');
      }
    });

    dom.fbMigrateSheetBtn?.addEventListener('click', async () => {
      if (!isFirebaseBackendActive()) {
        setFbAdminLog('DATA_BACKEND bukan "firebase". Periksa js/config.js.', 'err');
        return;
      }
      if (!isSheetConfigured()) {
        setFbAdminLog('SHEET_ID kosong di js/config.js.', 'err');
        return;
      }
      if (!confirm('Impor seluruh baris dari Google Sheets ke koleksi Firestore signals & recap? Dokumen dengan ID sama akan diperbarui.')) return;
      dom.fbMigrateSheetBtn.disabled = true;
      setFbAdminLog('Membaca sinyal dari Google Sheets...', '');
      try {
        const sheetRows = await fetchSheetSignals();
        if (!Array.isArray(sheetRows) || sheetRows.length === 0) {
          setFbAdminLog('Tidak ada data sinyal yang terbaca dari Google Sheets.', 'err');
          return;
        }
        setFbAdminLog(`Mengunggah ${sheetRows.length} sinyal ke Cloud Firestore...`, '');
        const res = await migrateRowsToFirestore(sheetRows);
        if (res.ok) {
          const msg = `Migrasi selesai!\n• ${res.signalsCount} sinyal masuk ke koleksi "${res.signalsCol}"\n• ${res.recapCount} sinyal TP/SL masuk ke koleksi "${res.recapCol}"`;
          setFbAdminLog(msg, 'ok');
          showToast(`Migrasi selesai: ${res.signalsCount} sinyal & ${res.recapCount} recap`);
        } else {
          setFbAdminLog(res.error || 'Gagal migrasi ke Firestore.', 'err');
        }
      } catch (err) {
        setFbAdminLog(`Gagal membaca Google Sheets: ${err?.message || err}`, 'err');
      } finally {
        updateFirebaseAdminUI();
      }
    });

    dom.fbSyncRecapBtn?.addEventListener('click', async () => {
      dom.fbSyncRecapBtn.disabled = true;
      setFbAdminLog('Menyinkronkan ulang koleksi recap...', '');
      try {
        const res = await sendRemoteAction({ action: 'sync_recap' });
        if (res.ok && res.data) {
          const msg = `Koleksi "${res.data.recapSheet}" tersinkron (${res.data.totalClosed ?? 0} sinyal TP/SL).`;
          setFbAdminLog(msg, 'ok');
          showToast(msg);
        } else {
          setFbAdminLog(res.error || 'Gagal menyinkronkan recap.', 'err');
        }
      } finally {
        dom.fbSyncRecapBtn.disabled = false;
      }
    });

    dom.fbExportSignalsCsvBtn?.addEventListener('click', async () => {
      setFbAdminLog('Menyiapkan Export CSV signals...', '');
      try {
        const rows = isFirebaseBackendActive()
          ? await fetchFirestoreSignals()
          : state.signals;
        const ymd = getWibDateYmd();
        const count = downloadRowsAsCsv(rows, SIGNAL_CSV_COLUMNS, `dti-signals-${ymd}.csv`);
        setFbAdminLog(`Berhasil mengunduh ${count} baris sinyal (dti-signals-${ymd}.csv).`, 'ok');
      } catch (err) {
        setFbAdminLog(`Gagal export CSV signals: ${err?.message || err}`, 'err');
      }
    });

    dom.fbExportRecapCsvBtn?.addEventListener('click', async () => {
      if (!isFirebaseBackendActive()) {
        setFbAdminLog('Export CSV recap membutuhkan backend Firestore aktif.', 'err');
        return;
      }
      setFbAdminLog('Menyiapkan Export CSV recap...', '');
      try {
        const rows = await fetchRecapDocsFromFirestore();
        const ymd = getWibDateYmd();
        const count = downloadRowsAsCsv(rows, RECAP_CSV_COLUMNS, `dti-recap-${ymd}.csv`);
        setFbAdminLog(`Berhasil mengunduh ${count} baris recap (dti-recap-${ymd}.csv).`, 'ok');
      } catch (err) {
        setFbAdminLog(`Gagal export CSV recap: ${err?.message || err}`, 'err');
      }
    });

    dom.fbExportBackupJsonBtn?.addEventListener('click', async () => {
      if (!isFirebaseBackendActive()) {
        setFbAdminLog('Export Backup JSON membutuhkan backend Firestore aktif.', 'err');
        return;
      }
      if (!getCurrentFirebaseUser()) {
        setFbAdminLog('Silakan login Admin Firebase terlebih dahulu.', 'err');
        return;
      }
      dom.fbExportBackupJsonBtn.disabled = true;
      setFbAdminLog('Menyiapkan backup JSON lengkap (signals + recap)...', '');
      try {
        const [signalsRows, recapRows] = await Promise.all([
          fetchFirestoreSignals(),
          fetchRecapDocsFromFirestore()
        ]);
        const ymd = getWibDateYmd();
        const fileName = `dti-backup-${ymd}.json`;
        const res = downloadJsonBackup(signalsRows, recapRows, fileName);
        setFbAdminLog(
          `Backup JSON berhasil diunduh (${fileName})\n• ${res.signalsCount} sinyal • ${res.recapCount} recap • versi ${res.meta.version}`,
          'ok'
        );
        showToast(`Backup JSON diunduh: ${res.signalsCount} signals & ${res.recapCount} recap`);
      } catch (err) {
        setFbAdminLog(`Gagal export backup JSON: ${err?.message || err}`, 'err');
      } finally {
        updateFirebaseAdminUI();
      }
    });

    dom.fbImportSignalsCsvBtn?.addEventListener('click', () => {
      if (!isFirebaseBackendActive()) {
        setFbAdminLog('Import CSV membutuhkan backend Firestore aktif.', 'err');
        return;
      }
      if (!getCurrentFirebaseUser()) {
        setFbAdminLog('Silakan login Admin Firebase terlebih dahulu.', 'err');
        return;
      }
      if (dom.fbImportCsvFile) {
        dom.fbImportCsvFile.value = '';
        dom.fbImportCsvFile.click();
      }
    });

    dom.fbRestoreBackupJsonBtn?.addEventListener('click', () => {
      if (!isFirebaseBackendActive()) {
        setFbAdminLog('Restore JSON membutuhkan backend Firestore aktif.', 'err');
        return;
      }
      if (!getCurrentFirebaseUser()) {
        setFbAdminLog('Silakan login Admin Firebase terlebih dahulu.', 'err');
        return;
      }
      if (dom.fbRestoreJsonFile) {
        dom.fbRestoreJsonFile.value = '';
        dom.fbRestoreJsonFile.click();
      }
    });

    dom.fbImportCsvFile?.addEventListener('change', async (event) => {
      const file = event.target?.files?.[0];
      if (!file) return;
      clearPendingImport();
      if (!isFirebaseBackendActive() || !getCurrentFirebaseUser()) {
        setFbAdminLog('Backend Firestore harus aktif & Admin sudah login sebelum import CSV.', 'err');
        return;
      }
      if (file.size === 0) {
        setFbAdminLog('File CSV kosong.', 'err');
        return;
      }
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        setFbAdminLog(`Ukuran file CSV terlalu besar (${(file.size / 1024 / 1024).toFixed(1)} MB). Batas maksimal 10 MB.`, 'err');
        return;
      }
      setFbAdminLog(`Membaca & memvalidasi CSV "${file.name}"...`, '');
      try {
        const text = await file.text();
        const parsed = parseSignalsCsvForImport(text);
        if (!parsed.ok) {
          setFbAdminLog(`${parsed.error}${formatImportIssuesLog(parsed.invalidRows, parsed.warnings)}`, 'err');
          return;
        }
        setFbAdminLog(`Membandingkan ${parsed.signals.length} baris CSV dengan Cloud Firestore...`, '');
        const preview = await previewRestorePayload(parsed.signals, null);
        if (!preview.ok) {
          setFbAdminLog(preview.error || 'Gagal membuat pratinjau CSV.', 'err');
          return;
        }
        showImportPreviewPanel({
          kind: 'csv',
          fileName: file.name,
          signals: parsed.signals,
          recap: null,
          invalidRows: parsed.invalidRows,
          warnings: parsed.warnings,
          meta: null,
          preview
        });
        setFbAdminLog(
          `Pratinjau CSV siap: ${parsed.signals.length} baris valid (${preview.newCount} baru, ${preview.updateCount} update).${formatImportIssuesLog(parsed.invalidRows, parsed.warnings)}`,
          ''
        );
      } catch (err) {
        setFbAdminLog(`Gagal membaca file CSV: ${err?.message || err}`, 'err');
      } finally {
        if (dom.fbImportCsvFile) dom.fbImportCsvFile.value = '';
      }
    });

    dom.fbRestoreJsonFile?.addEventListener('change', async (event) => {
      const file = event.target?.files?.[0];
      if (!file) return;
      clearPendingImport();
      if (!isFirebaseBackendActive() || !getCurrentFirebaseUser()) {
        setFbAdminLog('Backend Firestore harus aktif & Admin sudah login sebelum restore JSON.', 'err');
        return;
      }
      if (file.size === 0) {
        setFbAdminLog('File JSON kosong.', 'err');
        return;
      }
      if (file.size > MAX_IMPORT_FILE_BYTES) {
        setFbAdminLog(`Ukuran file JSON terlalu besar (${(file.size / 1024 / 1024).toFixed(1)} MB). Batas maksimal 10 MB.`, 'err');
        return;
      }
      setFbAdminLog(`Membaca & memvalidasi JSON "${file.name}"...`, '');
      try {
        const text = (await file.text()).replace(/^\uFEFF/, '');
        let jsonData;
        try {
          jsonData = JSON.parse(text);
        } catch (parseErr) {
          setFbAdminLog(`File JSON rusak / gagal di-parse: ${parseErr?.message || parseErr}`, 'err');
          return;
        }
        const validated = validateJsonBackupForImport(jsonData);
        if (!validated.ok) {
          setFbAdminLog(`${validated.error}${formatImportIssuesLog(validated.invalidRows, validated.warnings)}`, 'err');
          return;
        }
        setFbAdminLog(`Membandingkan ${validated.signals.length} sinyal backup dengan Cloud Firestore...`, '');
        const preview = await previewRestorePayload(validated.signals, validated.recap);
        if (!preview.ok) {
          setFbAdminLog(preview.error || 'Gagal membuat pratinjau backup JSON.', 'err');
          return;
        }
        showImportPreviewPanel({
          kind: 'json',
          fileName: file.name,
          signals: validated.signals,
          recap: validated.recap,
          invalidRows: validated.invalidRows,
          warnings: validated.warnings,
          meta: validated.meta,
          preview
        });
        setFbAdminLog(
          `Pratinjau backup JSON siap: ${validated.signals.length} signals (${preview.newCount} baru, ${preview.updateCount} update), ${preview.incomingRecapCount} recap.${formatImportIssuesLog(validated.invalidRows, validated.warnings)}`,
          ''
        );
      } catch (err) {
        setFbAdminLog(`Gagal membaca file JSON: ${err?.message || err}`, 'err');
      } finally {
        if (dom.fbRestoreJsonFile) dom.fbRestoreJsonFile.value = '';
      }
    });

    dom.fbImportPreview?.addEventListener('change', (event) => {
      if (event.target?.name === 'fbImportMode' || event.target === dom.fbReplaceConfirmCheck) {
        syncImportPreviewModeUI();
      }
    });

    dom.fbCancelImportBtn?.addEventListener('click', () => {
      clearPendingImport();
      setFbAdminLog('Pratinjau import dibatalkan.', '');
    });

    dom.fbConfirmImportBtn?.addEventListener('click', async () => {
      const pending = state.pendingImport;
      if (!pending) return;
      if (!isFirebaseBackendActive()) {
        setFbAdminLog('Backend Firestore tidak aktif.', 'err');
        return;
      }
      const user = getCurrentFirebaseUser();
      if (!user) {
        setFbAdminLog('Sesi Admin berakhir. Silakan login kembali.', 'err');
        return;
      }

      const mode = getSelectedImportMode();
      const prev = pending.preview || {};
      if (mode === 'replace') {
        if (!dom.fbReplaceConfirmCheck?.checked) {
          setFbAdminLog('Centang konfirmasi Replace Total terlebih dahulu.', 'err');
          return;
        }
        const okReplace = confirm(
          `PERINGATAN REPLACE TOTAL!\n\n` +
          `• Signals baru: ${prev.newCount ?? 0}, update: ${prev.updateCount ?? 0}, HAPUS: ${prev.deleteCount ?? 0}\n` +
          `• Recap hapus: ${prev.recapDeleteCount ?? 0}\n\n` +
          `Dokumen yang tidak ada di "${pending.fileName}" akan dihapus permanen. Lanjutkan?`
        );
        if (!okReplace) return;
      }

      dom.fbConfirmImportBtn.disabled = true;
      if (dom.fbCancelImportBtn) dom.fbCancelImportBtn.disabled = true;
      if (dom.fbImportSignalsCsvBtn) dom.fbImportSignalsCsvBtn.disabled = true;
      if (dom.fbRestoreBackupJsonBtn) dom.fbRestoreBackupJsonBtn.disabled = true;
      setFbAdminLog(`Menulis batch (${mode.toUpperCase()}) ke Cloud Firestore...`, '');

      try {
        const res = await commitRestoreBatch({
          signals: pending.signals,
          recap: pending.recap,
          mode,
          actor: { uid: user.uid, email: user.email }
        });
        if (!res.ok) {
          setFbAdminLog(`${res.error || 'Gagal commit import ke Firestore.'}`, 'err');
          return;
        }
        const issuesText = formatImportIssuesLog(pending.invalidRows, pending.warnings);
        clearPendingImport();
        const summary = [
          `Import / Restore (${res.mode.toUpperCase()}) selesai dalam ${res.chunks} batch (${res.totalOps} ops)!`,
          `• Signals (${res.signalsCol}): ${res.signalsWritten} ditulis (${res.signalsCreated} baru, ${res.signalsUpdated} update${res.signalsDeleted ? `, ${res.signalsDeleted} dihapus` : ''})`,
          `• Recap (${res.recapCol}): ${res.recapWritten} ditulis${res.recapDeleted ? `, ${res.recapDeleted} dihapus` : ''}`
        ].join('\n');
        setFbAdminLog(`${summary}${issuesText}`, 'ok');
        showToast(`Restore selesai: ${res.signalsWritten} signals & ${res.recapWritten} recap`);
        await refreshData({ notifyArchived: false, forceFetch: true });
      } catch (err) {
        setFbAdminLog(`Gagal commit import: ${err?.message || err}`, 'err');
      } finally {
        if (dom.fbCancelImportBtn) dom.fbCancelImportBtn.disabled = false;
        syncImportPreviewModeUI();
        updateFirebaseAdminUI();
      }
    });
  }

  // Tambah sinyal custom (khusus dashboard admin)
  if (canUseAddSignalModal && dom.addSignalBtn && dom.addSignalModal && dom.addSignalForm) {
    dom.addSignalBtn.addEventListener('click', openAddSignalModal);
    dom.closeAddSignalBtn?.addEventListener('click', closeAddSignalModal);
    dom.cancelAddSignalBtn?.addEventListener('click', closeAddSignalModal);
    dom.addSignalModal.addEventListener('click', (event) => {
      if (event.target === dom.addSignalModal) closeAddSignalModal();
    });

    const periodStartEl = document.getElementById('inputPeriodStart');
    const periodEndEl = document.getElementById('inputPeriodEnd');
    periodStartEl?.addEventListener('change', () => syncPeriodInputs(''));
    periodStartEl?.addEventListener('input', () => syncPeriodInputs(''));
    periodEndEl?.addEventListener('change', () => syncPeriodInputs(''));
    periodEndEl?.addEventListener('input', () => syncPeriodInputs(''));
    document.getElementById('clearPeriodBtn')?.addEventListener('click', () => {
      if (periodStartEl) periodStartEl.value = '';
      if (periodEndEl) periodEndEl.value = '';
      const hiddenEl = document.getElementById('inputPeriod');
      if (hiddenEl) hiddenEl.dataset.periodCleared = '1';
      syncPeriodInputs('');
      periodStartEl?.focus();
    });

    document.getElementById('toggleBuy2Btn')?.addEventListener('click', () => {
      setExtraBuyRowVisible(2, true);
      document.getElementById('inputBuy2')?.focus();
    });
    document.getElementById('toggleBuy3Btn')?.addEventListener('click', () => {
      setExtraBuyRowVisible(3, true);
      document.getElementById('inputBuy3')?.focus();
    });
    dom.addSignalForm.querySelectorAll('.extra-buy-remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => setExtraBuyRowVisible(btn.dataset.removeBuy, false));
    });
    document.getElementById('toggleTP2Btn')?.addEventListener('click', () => {
      setExtraTargetRowVisible(2, true);
      document.getElementById('inputTP2')?.focus();
    });
    document.getElementById('toggleTP3Btn')?.addEventListener('click', () => {
      setExtraTargetRowVisible(3, true);
      document.getElementById('inputTP3')?.focus();
    });
    dom.addSignalForm.querySelectorAll('.extra-tp-remove-btn').forEach((btn) => {
      btn.addEventListener('click', () => setExtraTargetRowVisible(btn.dataset.removeTp, false));
    });
    document.getElementById('inputTP2')?.addEventListener('input', syncAutoBepAvailability);
    document.getElementById('inputTP2')?.addEventListener('change', syncAutoBepAvailability);
    document.getElementById('inputTP3')?.addEventListener('input', syncAutoBepAvailability);
    document.getElementById('inputTP3')?.addEventListener('change', syncAutoBepAvailability);

    dom.resetOverrideBtn?.addEventListener('click', async () => {
      const editId = document.getElementById('inputEditId')?.value || '';
      if (!editId) return;
      const overrides = loadSignalOverrides();
      delete overrides[editId];
      writeJSON(STORAGE_KEYS.signalOverrides, overrides);
      delete state.archivedMap[editId];
      writeJSON(STORAGE_KEYS.archivedState, state.archivedMap);
      delete state.buyHitsMap[editId];
      persistBuyHitsMap();
      closeAddSignalModal();
      showToast('Sinyal dikembalikan ke data asli');
      await refreshData({ notifyArchived: false });
    });

    dom.addSignalForm.addEventListener('submit', async (event) => {
      event.preventDefault();
      const editId = document.getElementById('inputEditId')?.value.trim() || '';
      const rawTicker = document.getElementById('inputTicker').value.trim().toUpperCase();
      const market = document.getElementById('inputMarket').value;
      const entry = parseFloat(document.getElementById('inputEntry').value);
      const buy2Raw = document.getElementById('inputBuy2')?.value.trim() || '';
      const buy2 = buy2Raw ? parseFloat(buy2Raw) : NaN;
      const buy2Label = document.getElementById('inputBuy2Label')?.value.trim() || '';
      const buy3Raw = document.getElementById('inputBuy3')?.value.trim() || '';
      const buy3 = buy3Raw ? parseFloat(buy3Raw) : NaN;
      const buy3Label = document.getElementById('inputBuy3Label')?.value.trim() || '';
      const tp = parseFloat(document.getElementById('inputTP').value);
      const tp1Label = document.getElementById('inputTP1Label').value.trim();
      const tp2Raw = document.getElementById('inputTP2').value.trim();
      const tp2 = tp2Raw ? parseFloat(tp2Raw) : NaN;
      const tp2Label = document.getElementById('inputTP2Label').value.trim();
      const tp3Raw = document.getElementById('inputTP3').value.trim();
      const tp3 = tp3Raw ? parseFloat(tp3Raw) : NaN;
      const tp3Label = document.getElementById('inputTP3Label').value.trim();
      const slRaw = document.getElementById('inputSL').value.trim();
      const sl = slRaw ? parseFloat(slRaw) : NaN;
      const status = normalizeSignalStatus(document.getElementById('inputStatus').value);
      const statusLocked = Boolean(document.getElementById('inputStatusLocked').checked);
      const autoBepRaw = Boolean(document.getElementById('inputAutoBEP')?.checked);
      const periodStart = document.getElementById('inputPeriodStart')?.value || '';
      const periodEnd = document.getElementById('inputPeriodEnd')?.value || '';
      if (periodStart && periodEnd && periodEnd < periodStart) {
        showToast('Tanggal akhir periode tidak boleh lebih awal dari tanggal mulai');
        return;
      }
      const periodCleared = document.getElementById('inputPeriod')?.dataset.periodCleared === '1';
      const period = formatPeriodRange(periodStart, periodEnd);
      const analysis = document.getElementById('inputAnalysis').value.trim();

      if (!rawTicker || !Number.isFinite(entry) || entry <= 0 || !Number.isFinite(tp) || tp <= 0) {
        showToast('Mohon isi Ticker, Entry, dan TP 1 yang valid');
        return;
      }
      if (entry === tp) {
        showToast('Target Price harus berbeda dengan Entry');
        return;
      }
      const isLong = tp > entry;
      if (buy2Raw) {
        if (!Number.isFinite(buy2) || buy2 <= 0) {
          showToast('Buy 2 harus berupa angka lebih dari 0');
          return;
        }
        if ((isLong && buy2 >= tp) || (!isLong && buy2 <= tp)) {
          showToast('Buy 2 harus berada di bawah TP 1 untuk posisi Long (di atas untuk Short)');
          return;
        }
      }
      if (buy3Raw) {
        if (!Number.isFinite(buy3) || buy3 <= 0) {
          showToast('Buy 3 harus berupa angka lebih dari 0');
          return;
        }
        if ((isLong && buy3 >= tp) || (!isLong && buy3 <= tp)) {
          showToast('Buy 3 harus berada di bawah TP 1 untuk posisi Long (di atas untuk Short)');
          return;
        }
      }
      if (tp2Raw) {
        if (!Number.isFinite(tp2) || tp2 <= 0) {
          showToast('Target 2 harus berupa angka lebih dari 0');
          return;
        }
        if ((isLong && tp2 <= entry) || (!isLong && tp2 >= entry)) {
          showToast('Arah Target 2 harus sama dengan TP 1 terhadap Entry');
          return;
        }
      }
      if (tp3Raw) {
        if (!Number.isFinite(tp3) || tp3 <= 0) {
          showToast('Target 3 harus berupa angka lebih dari 0');
          return;
        }
        if ((isLong && tp3 <= entry) || (!isLong && tp3 >= entry)) {
          showToast('Arah Target 3 harus sama dengan TP 1 terhadap Entry');
          return;
        }
      }
      if (slRaw && (!Number.isFinite(sl) || sl <= 0)) {
        showToast('Stop Loss harus berupa angka lebih dari 0');
        return;
      }

      const tempItem = { Ticker: rawTicker, Market: market };
      const yahooSymbol = resolveYahooSymbol(tempItem, CONFIG.DEFAULT_SUFFIX);
      if (!yahooSymbol) {
        showToast('Format ticker tidak valid (contoh: BBCA, AAPL, BTC-USD)');
        return;
      }

      const fields = {
        Ticker: rawTicker.replace(/\.JK$/i, ''),
        YahooSymbol: yahooSymbol,
        Market: market,
        Entry: String(entry),
        Buy2: Number.isFinite(buy2) ? String(buy2) : '',
        Buy2Label: Number.isFinite(buy2) ? buy2Label : '',
        Buy3: Number.isFinite(buy3) ? String(buy3) : '',
        Buy3Label: Number.isFinite(buy3) ? buy3Label : '',
        TP: String(tp),
        TP1Label: tp1Label,
        TP2: Number.isFinite(tp2) ? String(tp2) : '',
        TP2Label: Number.isFinite(tp2) ? tp2Label : '',
        TP3: Number.isFinite(tp3) ? String(tp3) : '',
        TP3Label: Number.isFinite(tp3) ? tp3Label : '',
        SL: Number.isFinite(sl) ? String(sl) : '',
        Period: period,
        Status: status,
        StatusLocked: statusLocked,
        AutoBEP: Boolean(autoBepRaw && (Number.isFinite(tp2) || Number.isFinite(tp3))),
        LogoURL: buildStockbitLogoUrl({ Ticker: rawTicker, YahooSymbol: yahooSymbol, Market: market }),
        Analysis: analysis
      };

      if (canManageLocalUserSignals && !isAdminMode) {
        const nowIso = getWibDateYmd();
        const nowMs = Date.now();
        if (editId) {
          const existingLocal = loadUserLocalSignals().find((c) => c.id === editId);
          if (!existingLocal) {
            showToast('Sinyal pribadi tidak ditemukan.');
            return;
          }
          const updatedLocal = loadUserLocalSignals().map((c) =>
            c.id === editId
              ? { ...c, ...fields, Period: period || (periodCleared ? '' : (c.Period || '')), isCustom: true, isUserLocal: true, updatedAt: nowMs }
              : c
          );
          saveUserLocalSignals(updatedLocal);
          state.signals = state.signals.map((s) =>
            s.id === editId
              ? { ...s, ...fields, Period: period || (periodCleared ? '' : (s.Period || '')), isCustom: true, isUserLocal: true, updatedAt: nowMs }
              : s
          );
          closeAddSignalModal();
          renderIdeas();
          showToast(`Sinyal pribadi ${fields.Ticker} diperbarui`);
          return;
        }
        const newLocalSignal = {
          id: `userlocal-${nowMs}-${Math.random().toString(36).slice(2, 7)}`,
          ...fields,
          Period: period || '',
          StartDate: nowIso,
          createdAt: nowMs,
          updatedAt: nowMs,
          isCustom: true,
          isUserLocal: true
        };
        const nextLocal = [newLocalSignal, ...loadUserLocalSignals()];
        saveUserLocalSignals(nextLocal);
        state.signals = [newLocalSignal, ...state.signals];
        closeAddSignalModal();
        renderIdeas();
        showToast(`Sinyal pribadi ${fields.Ticker} disimpan lokal!`);
        return;
      }

      if (editId) {
        const fbActiveEdit = isFirebaseBackendActive();
        if (isAdminMode && fbActiveEdit && !getCurrentFirebaseUser()) {
          openFirebaseAdminModal('Silakan login Admin Firebase terlebih dahulu sebelum menyimpan perubahan sinyal.', 'err');
          return;
        }
        const existingItem = state.signals.find((s) => s.id === editId);
        const origItem = existingItem?._sheetOrig || existingItem;
        const prevArch = state.archivedMap[editId] || null;
        const clearPeriod = Boolean(periodCleared && !period);
        const finalPeriod = period || (clearPeriod ? '' : (origItem?.Period || existingItem?.Period || ''));
        const isClosedEdit = status === 'Target Archived' || status === 'Hit Stoploss';
        const sameClosedLevels =
          (prevArch &&
            normalizeSignalStatus(prevArch.status) === status &&
            String(prevArch.entryLevel ?? '') === String(entry) &&
            String(prevArch.tpLevel ?? '') === String(tp) &&
            String(prevArch.slLevel ?? '') === (Number.isFinite(sl) ? String(sl) : '')) ||
          (origItem &&
            normalizeSignalStatus(origItem.Status) === status &&
            String(parsePrice(origItem.Entry)) === String(entry) &&
            String(parsePrice(origItem.TP)) === String(tp) &&
            String(Number.isFinite(parsePrice(origItem.SL)) ? parsePrice(origItem.SL) : '') === (Number.isFinite(sl) ? String(sl) : ''));
        const editTargetInfo = status === 'Target Archived'
          ? pickManualFinalTarget(fields, isLong)
          : { label: 'SL', price: sl };
        const preservedReason = prevArch?.hitReason || origItem?.HitReason || existingItem?.HitReason || '';
        const isPreservedBep = status === 'Hit Stoploss' && String(preservedReason).trim().toUpperCase() === 'BEP';
        const recapMetaFields = isClosedEdit
          ? sameClosedLevels
            ? {
                EffectiveAvg: Number.isFinite(prevArch?.effectiveAvg)
                  ? String(prevArch.effectiveAvg)
                  : (origItem?.EffectiveAvg || existingItem?.EffectiveAvg || String(entry)),
                TargetLevel: Number.isFinite(prevArch?.targetLevel)
                  ? String(prevArch.targetLevel)
                  : (origItem?.TargetLevel || existingItem?.TargetLevel || (Number.isFinite(editTargetInfo.price) ? String(editTargetInfo.price) : '')),
                HitTargetLabel: prevArch?.hitTargetLabel || origItem?.HitTargetLabel || existingItem?.HitTargetLabel || (isPreservedBep ? 'BEP' : editTargetInfo.label),
                HitPrice: Number.isFinite(prevArch?.hitPrice)
                  ? String(prevArch.hitPrice)
                  : (origItem?.HitPrice || existingItem?.HitPrice || ''),
                HitAt: prevArch?.hitAt || origItem?.HitAt || existingItem?.HitAt || Date.now(),
                HitReason: preservedReason || (status === 'Target Archived' ? 'TP' : 'SL')
              }
            : {
                EffectiveAvg: String(entry),
                TargetLevel: Number.isFinite(editTargetInfo.price) ? String(editTargetInfo.price) : '',
                HitTargetLabel: editTargetInfo.label,
                HitPrice: '',
                HitAt: Date.now(),
                HitReason: 'Manual'
              }
          : {};

        if (existingItem?.isCustom) {
          const updatedCustom = loadCustomSignals().map((c) =>
            c.id === editId ? { ...c, ...fields, Period: period || (clearPeriod ? '' : c.Period) } : c
          );
          writeJSON(STORAGE_KEYS.customSignals, updatedCustom);
        } else {
          const overrides = loadSignalOverrides();
          overrides[editId] = { ...fields, Period: finalPeriod };
          writeJSON(STORAGE_KEYS.signalOverrides, overrides);
        }
        delete state.archivedMap[editId];
        writeJSON(STORAGE_KEYS.archivedState, state.archivedMap);
        delete state.buyHitsMap[editId];
        persistBuyHitsMap();
        delete state.recapSyncMap[editId];
        persistRecapSyncMap();
        closeAddSignalModal();

        if (isAdminMode && (fbActiveEdit || CONFIG.SHEET_WEBAPP_URL)) {
          const res = await sendRemoteAction(
            {
              action: 'update',
              id: editId,
              Tab: status === 'Target Archived' ? 'Archived' : status === 'Hit Stoploss' ? 'Stoploss' : 'Active',
              ...fields,
              ...recapMetaFields,
              Period: finalPeriod,
              clearPeriod,
              matchTicker: origItem?.Ticker || existingItem?.Ticker || '',
              matchYahooSymbol: origItem?.YahooSymbol || existingItem?.YahooSymbol || '',
              matchEntry: origItem?.Entry ?? existingItem?.Entry ?? '',
              matchTP: origItem?.TP ?? existingItem?.TP ?? '',
              matchStartDate: origItem?.StartDate ?? existingItem?.StartDate ?? ''
            },
            { timeoutMs: 18000, allowNoCorsFallback: !fbActiveEdit }
          );
          let sheetUpdated = false;
          if (res.ok && res.data) {
            sheetUpdated = true;
            const result = res.data;
            const overrides = loadSignalOverrides();
            if (overrides[editId]) {
              delete overrides[editId];
              writeJSON(STORAGE_KEYS.signalOverrides, overrides);
            }
            const recapLabel = result.recapSheet || (fbActiveEdit ? getRecapCollectionName() : (CONFIG.RECAP_SHEET_NAME || 'Recap'));
            const backendName = fbActiveEdit ? 'Firestore' : 'Google Sheets';
            const savedInfo = result.row
              ? ` (baris ${result.row}${result.savedPeriod ? `: ${result.savedPeriod}` : ''})`
              : '';
            if (result.recapAction === 'inserted' || result.recapAction === 'updated') {
              showToast(`Sinyal ${fields.Ticker} tersimpan di ${backendName} & ${recapLabel}${savedInfo}`);
            } else if (result.recapAction === 'deleted') {
              showToast(`Sinyal ${fields.Ticker} diperbarui ke ${status} & dihapus dari ${recapLabel}`);
            } else {
              showToast(`Sinyal ${fields.Ticker} tersimpan di ${backendName}${savedInfo}`);
            }
          } else if (res.sentNoCors) {
            showToast(`Update ${fields.Ticker} dikirim tanpa konfirmasi respons — cek Google Sheets`, 4200);
          } else {
            showToast(res.invalidResponse ? res.error : `Gagal update ${getActiveBackendLabel()}: ${res.error || 'data tidak ditemukan'}`, 4500);
          }
          if (sheetUpdated && !fbActiveEdit) {
            await new Promise((r) => setTimeout(r, 600));
          }
        } else {
          showToast(`Sinyal ${fields.Ticker} diperbarui (${status})`);
        }
        await refreshData({ notifyArchived: false });
        return;
      }

      const todayStr = getWibDateYmd();
      const newSignal = {
        id: `custom_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        isCustom: true,
        Tab: status === 'Target Archived' ? 'Archived' : status === 'Hit Stoploss' ? 'Stoploss' : 'Active',
        ...fields,
        StartDate: todayStr,
        createdAt: Date.now(),
        Period: period || `Mulai ${ymdToDmy(todayStr)}`,
        PostTradeNote: '',
        auditLog: [],
        ...(state.clonedFromId ? { clonedFrom: state.clonedFromId } : {}),
        ActionURL: ''
      };

      const fbActiveAdd = isFirebaseBackendActive();
      if (isAdminMode && fbActiveAdd && !getCurrentFirebaseUser()) {
        openFirebaseAdminModal('Silakan login Admin Firebase terlebih dahulu untuk menambah sinyal baru.', 'err');
        return;
      }

      closeAddSignalModal();

      // Kirim ke Cloud Firestore / Google Sheets (hindari duplikat lokal + remote)
      if (isAdminMode && (fbActiveAdd || CONFIG.SHEET_WEBAPP_URL)) {
        const isClosedNew = status === 'Target Archived' || status === 'Hit Stoploss';
        const newTargetInfo = status === 'Target Archived'
          ? pickManualFinalTarget(fields, isLong)
          : { label: 'SL', price: sl };
        const res = await sendRemoteAction(
          {
            action: 'add',
            ...newSignal,
            ...(isClosedNew
              ? {
                  EffectiveAvg: String(entry),
                  TargetLevel: Number.isFinite(newTargetInfo.price) ? String(newTargetInfo.price) : '',
                  HitTargetLabel: newTargetInfo.label,
                  HitAt: Date.now(),
                  HitReason: 'Manual'
                }
              : {})
          },
          { timeoutMs: 18000, allowNoCorsFallback: !fbActiveAdd }
        );
        if (res.ok && res.data) {
          const recapLabel = res.data.recapSheet || (fbActiveAdd ? getRecapCollectionName() : (CONFIG.RECAP_SHEET_NAME || 'Recap'));
          const backendName = fbActiveAdd ? 'Firestore' : 'Google Sheets';
          showToast(
            res.data.recapRow
              ? `Target ${yahooSymbol} tersimpan di ${backendName} & ${recapLabel}!`
              : `Target ${yahooSymbol} tersimpan di ${backendName}${res.data.row ? ` (baris ${res.data.row})` : ''}!`
          );
          if (!fbActiveAdd) {
            await new Promise((r) => setTimeout(r, 500));
          }
        } else if (res.sentNoCors) {
          showToast(`Target ${yahooSymbol} dikirim ke Google Sheets!`);
        } else {
          // Fallback simpan lokal HANYA jika gagal kirim ke backend
          const custom = [newSignal, ...loadCustomSignals()];
          writeJSON(STORAGE_KEYS.customSignals, custom);
          showToast(`Disimpan lokal (gagal kirim ke ${getActiveBackendLabel()}): ${yahooSymbol}`);
        }
      } else {
        const custom = [newSignal, ...loadCustomSignals()];
        writeJSON(STORAGE_KEYS.customSignals, custom);
        showToast(`Target ${yahooSymbol} disimpan, memeriksa harga...`);
      }

      await refreshData({ notifyArchived: true });
    });
  }

  // Sub-filter status (Active: Semua / Ongoing / Hold)
  dom.activeSubfilter?.addEventListener('click', (event) => {
    const chip = event.target.closest('button[data-subfilter]');
    if (!chip) return;
    state.activeSubFilter = chip.dataset.subfilter || 'all';
    dom.activeSubfilter.querySelectorAll('.subfilter-chip').forEach((el) => {
      el.classList.toggle('active', el.dataset.subfilter === state.activeSubFilter);
    });
    renderIdeas();
  });

  // Pencarian cepat Ticker / YahooSymbol (debounce ringan 150ms)
  if (dom.tickerSearchInput) {
    dom.tickerSearchInput.addEventListener('input', () => {
      const value = dom.tickerSearchInput.value;
      state.searchQuery = value;
      if (dom.clearTickerSearchBtn) {
        dom.clearTickerSearchBtn.hidden = value.trim().length === 0;
      }
      if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      searchDebounceTimer = setTimeout(() => {
        searchDebounceTimer = null;
        renderIdeas();
      }, 150);
    });

    dom.tickerSearchInput.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && dom.tickerSearchInput.value) {
        event.preventDefault();
        if (searchDebounceTimer) {
          clearTimeout(searchDebounceTimer);
          searchDebounceTimer = null;
        }
        state.searchQuery = '';
        dom.tickerSearchInput.value = '';
        if (dom.clearTickerSearchBtn) dom.clearTickerSearchBtn.hidden = true;
        renderIdeas();
      }
    });
  }

  if (dom.clearTickerSearchBtn) {
    dom.clearTickerSearchBtn.addEventListener('click', () => {
      if (searchDebounceTimer) {
        clearTimeout(searchDebounceTimer);
        searchDebounceTimer = null;
      }
      state.searchQuery = '';
      if (dom.tickerSearchInput) {
        dom.tickerSearchInput.value = '';
        dom.tickerSearchInput.focus();
      }
      dom.clearTickerSearchBtn.hidden = true;
      renderIdeas();
    });
  }

  // Filter bulan dinamis (khusus tab Archived / Stoploss; tidak dipersistensi di localStorage)
  if (dom.monthFilterSelect) {
    dom.monthFilterSelect.addEventListener('change', () => {
      state.monthFilter = dom.monthFilterSelect.value || 'all';
      renderIdeas();
    });
  }

  // Toggle opsional user: sertakan sinyal pribadi (lokal) ke Winrate & Portfolio Heat
  if (dom.includeLocalInStatsToggle) {
    dom.includeLocalInStatsToggle.checked = readIncludeLocalInStats();
    dom.includeLocalInStatsToggle.addEventListener('change', () => {
      writeIncludeLocalInStats(dom.includeLocalInStatsToggle.checked);
      renderIdeas();
    });
  }

  document.getElementById('inputStatusLocked')?.addEventListener('change', syncStatusLockUI);
  document.getElementById('inputAutoBEP')?.addEventListener('change', syncAutoBepBadge);
  // Export / Import JSON backup sinyal pribadi (khusus user)
  if (canManageLocalUserSignals && dom.exportUserLocalJsonBtn) {
    dom.exportUserLocalJsonBtn.addEventListener('click', () => exportUserLocalSignalsJson());
  }
  if (canManageLocalUserSignals && dom.importUserLocalJsonBtn && dom.importUserLocalJsonInput) {
    dom.importUserLocalJsonBtn.addEventListener('click', () => {
      dom.importUserLocalJsonInput.value = '';
      dom.importUserLocalJsonInput.click();
    });
    dom.importUserLocalJsonInput.addEventListener('change', (event) => {
      const file = event.target?.files?.[0];
      if (file) void importUserLocalSignalsJsonFile(file);
    });
  }

  // Urutan kartu sinyal cerdas (Active, Archived, Stoploss — tersimpan di localStorage)
  if (dom.activeSortSelect) {
    dom.activeSortSelect.value = state.activeSort;
    dom.activeSortSelect.addEventListener('change', () => {
      const chosen = dom.activeSortSelect.value;
      state.activeSort = ACTIVE_SORT_MODES.includes(chosen) ? chosen : 'newest';
      dom.activeSortSelect.value = state.activeSort;
      persistActiveSort(state.activeSort);
      renderIdeas();
    });
  }

  // Tabs Active / Archived / Stoploss
  dom.tabButtons.forEach((tab) => {
    tab.addEventListener('click', () => {
      setActiveTab(tab.dataset.tab);
    });
  });

  // Filter Watchlist
  dom.starFilterBtn.addEventListener('click', (event) => {
    state.onlyWatchlist = !state.onlyWatchlist;
    event.currentTarget.classList.toggle('active', state.onlyWatchlist);
    renderIdeas();
  });

  // Refresh manual
  dom.refreshBtn.addEventListener('click', () => {
    const needForceFetch = isFirebaseBackendActive() ? !state.firestoreLiveConnected : false;
    refreshData({ notifyArchived: true, notifySheetError: true, forceFetch: needForceFetch });
    showToast(
      isFirebaseBackendActive()
        ? 'Menyinkronkan Firestore & Yahoo Finance...'
        : isSheetConfigured()
          ? 'Menyinkronkan Sheet & Yahoo Finance...'
          : 'Memperbarui harga Yahoo Finance...'
    );
  });

  // Toggle Tema (Ikuti Perangkat -> Terang -> Gelap)
  dom.themeBtn.addEventListener('click', () => {
    const cur = getSavedThemeMode();
    const next = THEME_MODES[(THEME_MODES.indexOf(cur) + 1) % THEME_MODES.length];
    applyThemeMode(next, { persist: true, notify: true, repaint: true });
  });

  // Timeframe chart Yahoo Finance
  dom.tfButtons.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.activeRange = btn.dataset.range;
      state.activeInterval = btn.dataset.interval;
      renderYahooChart();
    });
  });

  dom.idxMarketBadge?.addEventListener('click', openIdxSessionModal);
  dom.closeIdxSessionBtn?.addEventListener('click', () => closeIdxSessionModal({ returnFocus: true }));
  dom.idxSessionModal?.addEventListener('click', (event) => {
    if (event.target === dom.idxSessionModal) closeIdxSessionModal({ returnFocus: true });
  });

  // Modal Chart
  if (dom.shareChartBtn) {
    dom.shareChartBtn.addEventListener('click', openShareChartModal);
  }
  dom.closeChartBtn.addEventListener('click', closeChartModal);
  dom.chartModal.addEventListener('click', (event) => {
    if (event.target === dom.chartModal) closeChartModal();
  });

  // Modal Share Chart
  dom.closeShareChartBtn?.addEventListener('click', () => closeShareChartModal({ returnFocus: true }));
  dom.shareChartModal?.addEventListener('click', (event) => {
    if (event.target === dom.shareChartModal) closeShareChartModal({ returnFocus: true });
  });
  dom.shareChartIndicatorsToggle?.addEventListener('change', handleShareChartIndicatorsChange);
  dom.shareChartSaveBtn?.addEventListener('click', handleShareChartSave);
  dom.shareChartCopyBtn?.addEventListener('click', () => {
    void handleShareChartCopy();
  });
  dom.shareChartNativeBtn?.addEventListener('click', () => {
    void handleShareChartNative();
  });

  // Tutup popover Copy Plan saat klik di luar, scroll, resize, atau Escape
  document.addEventListener('click', (event) => {
    if (!copyPopoverEl || copyPopoverEl.hidden) return;
    if (copyPopoverEl.contains(event.target)) return;
    if (copyPopoverTrigger && copyPopoverTrigger.contains(event.target)) return;
    closeCopyPopover();
  });

  window.addEventListener('scroll', () => closeCopyPopover(), { passive: true, capture: true });
  window.addEventListener('resize', () => closeCopyPopover(), { passive: true });

  // Escape tutup popover / modal
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      if (isAdminGateLocked()) return;
      if (isDisclaimerOpen()) {
        closeDisclaimerModal({ persistChoice: false, acknowledgeSession: true });
        return;
      }
      if (isTourOpen()) {
        closeTour({ markDone: false });
        return;
      }
      if (copyPopoverEl && !copyPopoverEl.hidden) {
        closeCopyPopover({ returnFocus: true });
        return;
      }
      if (dom.shareChartModal?.classList.contains('open')) {
        closeShareChartModal({ returnFocus: true });
        return;
      }
      if (dom.chartModal.classList.contains('open')) closeChartModal();
      if (dom.firebaseAdminModal?.classList.contains('open')) closeFirebaseAdminModal();
      if (dom.addSignalModal?.classList.contains('open')) closeAddSignalModal();
      if (dom.idxSessionModal?.classList.contains('open')) closeIdxSessionModal({ returnFocus: true });
    }
  });

  // Status online / offline
  window.addEventListener('offline', () => {
    dom.statusStrip.classList.remove('demo', 'sheet-warn');
    dom.statusStrip.classList.add('offline');
    dom.statusStrip.title = '';
    dom.statusText.textContent = 'Offline • menampilkan data tersimpan';
    syncMarketSocketDot();
  });

  window.addEventListener('online', () => {
    if (isAdminGateLocked()) return;
    showToast('Koneksi kembali, menyinkronkan harga Yahoo Finance...');
    invalidateIhsgCache();
    refreshData({ notifyArchived: true });
  });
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

function init() {
  initTheme();
  applyAppVersion();
  applyAdminMode();
  bindEvents();
  startLiveClock();
  syncMarketSocketDot();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      startLiveClock();
    } else {
      stopLiveClock();
    }
  });
  initPWA({
    showToast,
    onModalChange: syncBodyScrollLock
  });

  if (isAdminGateEnforced()) {
    setAdminGateChecking(true);
    updateFirebaseAdminUI();
    void initFirebaseAuthListener((user, meta = {}) => {
      if (user && isAuthorizedAdminUser(user)) {
        state.firebaseUser = user;
        unlockAdminGateAndStart();
      } else {
        state.firebaseUser = null;
        if (meta?.unauthorized) {
          lastAdminGateNotice = meta.message || getAdminUnauthorizedMessage();
          lockAdminGate(lastAdminGateNotice, 'err');
        } else {
          lockAdminGate(lastAdminGateNotice, lastAdminGateNotice ? 'err' : 'info');
        }
      }
    }).catch((err) => {
      console.warn('Firebase Auth init gagal:', err);
      lastAdminGateNotice = 'Gagal memverifikasi sesi Admin Firebase. Periksa koneksi internet lalu muat ulang atau masuk kembali.';
      lockAdminGate(lastAdminGateNotice, 'err');
    });
    return;
  }

  document.documentElement.classList.remove('admin-gate-checking', 'admin-gate-locked');
  document.querySelector('main.widget')?.removeAttribute('inert');
  unlockAdminGateAndStart();
}

init();
