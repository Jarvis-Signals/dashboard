import {
  CONFIG,
  ADMIN_UNAUTHORIZED_CODE,
  isAuthorizedAdminUser,
  getAdminUnauthorizedMessage
} from './config.js';
import { isYahooProxyConfigured, fetchYahooChart, ensureLightweightCharts } from './api.js';
import { initDisclaimer, isDisclaimerOpen, closeDisclaimerModal } from './disclaimer.js';
import { initTour, isTourOpen, closeTour } from './tour.js';
import { initPWA } from './pwa.js';
import {
  escapeHtml,
  formatPrice,
  formatVolume,
  formatSignedPct,
  buildStockbitLogoUrl,
  getIdxMarketStatus
} from './utils.js';
import {
  DEFAULT_LQ45,
  DEFAULT_IDX80,
  DEFAULT_CUSTOM_TICKERS,
  MAX_UNIVERSE_TICKERS,
  parseCustomTickerList,
  UNIVERSE_LABELS,
  normalizeTickerCode,
  toYahooIdxSymbol,
  getStockMeta,
  resolveUniverseEntries
} from './idx-universe.js';
import {
  getRatingMeta,
  analyzeCandlesTechnical,
  calcSMASeries,
  calcEMASeries,
  calcRSISeries,
  calcStochasticSeries,
  calcMACDSeries,
  calcFisherSeries,
  summarizeForSnapshot,
  computeSnapshotStats,
} from './technicals.js';
import {
  isScreenerFirebaseConfigured,
  getScreenerUser,
  initScreenerAuth,
  formatScreenerAuthError,
  signInScreenerAdmin,
  sendScreenerPasswordReset,
  signOutScreenerAdmin,
  subscribeScreenerSnapshot,
  unsubscribeScreenerSnapshot,
  subscribeUniverseConfig,
  unsubscribeUniverseConfig,
  saveScreenerSnapshot,
  saveUniverseConfig
} from './screener-firebase.js';

const THEME_KEY = 'dti_theme';
const SNAP_CACHE_PREFIX = 'dti_screener_snap_v1_';

const TIMEFRAME_CONFIG = {
  '15m': { label: '15m', yahooInterval: '15m', chartRange: '1mo', scanRange: '1mo', isIntraday: true },
  '1h':  { label: '1H',  yahooInterval: '1h',  chartRange: '3mo', scanRange: '3mo', isIntraday: true },
  '1d':  { label: '1D',  yahooInterval: '1d',  chartRange: '1y',  scanRange: '1y',  isIntraday: false },
  '1w':  { label: '1W',  yahooInterval: '1wk', chartRange: '5y',  scanRange: '5y',  isIntraday: false }
};

const OVERLAY_COLORS = {
  ema20: '#38bdf8',
  sma50: '#f59e0b',
  sma200: '#a78bfa'
};

const $ = (id) => document.getElementById(id);

const dom = {
  widgetTop: $('scWidgetTop'),
  themeBtn: $('themeBtn'),
  themeColorMeta: $('themeColorMeta'),
  statusText: $('statusText'),
  notice: $('scNotice'),
  noticeText: $('scNoticeText'),
  marketBadge: $('scMarketBadge'),
  countMeta: $('scCountMeta'),
  lastScanText: $('scLastScanText'),
  kpiTotal: $('scKpiTotal'),
  kpiUniverseSub: $('scKpiUniverseSub'),
  kpiBullish: $('scKpiBullish'),
  kpiStrongBuySub: $('scKpiStrongBuySub'),
  kpiNeutral: $('scKpiNeutral'),
  kpiBearish: $('scKpiBearish'),
  kpiStrongSellSub: $('scKpiStrongSellSub'),
  kpiVolSpike: $('scKpiVolSpike'),
  kpiBreakout: $('scKpiBreakout'),
  kpiAvgRsiSub: $('scKpiAvgRsiSub'),
  chartCard: $('scChartCard'),
  symbolLogo: $('scSymbolLogo'),
  symbolCode: $('scSymbolCode'),
  symbolSector: $('scSymbolSector'),
  symbolRatingBadge: $('scSymbolRatingBadge'),
  symbolName: $('scSymbolName'),
  priceNow: $('scPriceNow'),
  priceChg: $('scPriceChg'),
  refreshChartBtn: $('scRefreshChartBtn'),
  quickForm: $('scQuickForm'),
  quickInput: $('scQuickInput'),
  ohlcBar: $('scOhlcBar'),
  chartMeta: $('scChartMeta'),
  chartMount: $('scChartMount'),
  chartState: $('scChartState'),
  gaugeMA: $('scGaugeMA'),
  gaugeMALabel: $('scGaugeMALabel'),
  gaugeMACounts: $('scGaugeMACounts'),
  gaugeSummary: $('scGaugeSummary'),
  gaugeSummaryLabel: $('scGaugeSummaryLabel'),
  gaugeSummaryCounts: $('scGaugeSummaryCounts'),
  gaugeOsc: $('scGaugeOsc'),
  gaugeOscLabel: $('scGaugeOscLabel'),
  gaugeOscCounts: $('scGaugeOscCounts'),
  quickTechStrip: $('scQuickTechStrip'),
  toggleDetailBtn: $('scToggleDetailBtn'),
  detailPanel: $('scDetailPanel'),
  maDetailBadge: $('scMaDetailBadge'),
  maTableBody: $('scMaTableBody'),
  oscDetailBadge: $('scOscDetailBadge'),
  oscTableBody: $('scOscTableBody'),
  pivotTableBody: $('scPivotTableBody'),
  searchInput: $('scSearchInput'),
  sectorSelect: $('scSectorSelect'),
  signalFilter: $('scSignalFilter'),
  sortSelect: $('scSortSelect'),
  exportCsvBtn: $('scExportCsvBtn'),
  ratingChips: $('scRatingChips'),
  tableWrap: $('scTableWrap'),
  tableBody: $('scTableBody'),
  cardsGrid: $('scCardsGrid'),
  emptyState: $('scEmptyState'),
  emptyTitle: $('scEmptyTitle'),
  emptyDesc: $('scEmptyDesc'),
  toast: $('toast'),
  adminAuthBtn: $('scAdminAuthBtn'),
  manageUniverseBtn: $('scManageUniverseBtn'),
  runScanBtn: $('scRunScanBtn'),
  cancelScanBtn: $('scCancelScanBtn'),
  progressCard: $('scProgressCard'),
  progressLabel: $('scProgressLabel'),
  progressPct: $('scProgressPct'),
  progressFill: $('scProgressFill'),
  authModal: $('scAuthModal'),
  authBackBtn: $('scAuthBackBtn'),
  closeAuthBtn: $('scCloseAuthBtn'),
  authLoginView: $('scAuthLoginView'),
  authResetView: $('scAuthResetView'),
  authSessionView: $('scAuthSessionView'),
  authAlert: $('scAuthAlert'),
  authForm: $('scAuthForm'),
  authEmail: $('scAuthEmail'),
  authPassword: $('scAuthPassword'),
  authTogglePwdBtn: $('scAuthTogglePwdBtn'),
  authForgotBtn: $('scAuthForgotBtn'),
  authRemember: $('scAuthRemember'),
  authSubmitBtn: $('scAuthSubmitBtn'),
  authResetAlert: $('scAuthResetAlert'),
  authResetForm: $('scAuthResetForm'),
  authResetEmail: $('scAuthResetEmail'),
  authResetSubmitBtn: $('scAuthResetSubmitBtn'),
  authAvatar: $('scAuthAvatar'),
  authUserEmail: $('scAuthUserEmail'),
  authUserUid: $('scAuthUserUid'),
  authCopyUidBtn: $('scAuthCopyUidBtn'),
  authLogoutBtn: $('scAuthLogoutBtn'),
  authStateText: $('scAuthStateText'),
  universeModal: $('scUniverseModal'),
  closeUniverseBtn: $('scCloseUniverseBtn'),
  cancelUniverseBtn: $('scCancelUniverseBtn'),
  resetUniverseBtn: $('scResetUniverseBtn'),
  saveUniverseBtn: $('scSaveUniverseBtn'),
  universeTextarea: $('scUniverseTextarea'),
  universeEditCount: $('scUniverseEditCount'),
  universeModalMsg: $('scUniverseModalMsg'),
};

const state = {
  universe: 'lq45',
  snapTf: '1d',
  chartTf: '1d',
  universeConfig: null,
  snapshot: null,
  search: '',
  sector: '',
  signal: '',
  rating: '',
  sort: 'score_desc',
  viewMode: window.innerWidth < 768 ? 'cards' : 'table',
  selectedTicker: '',
  selectedMeta: null,
  selectedCandles: [],
  selectedQuote: null,
  selectedAnalysis: null,
  overlays: {
    ema20: true,
    sma50: true,
    sma200: false,
    pivot: true
  },
  oscillators: {
    stoch: true,
    rsi: false,
    fisher: false,
    macd: false
  },
  detailOpen: false,
  chartReqSeq: 0,
  user: null,
  authReady: false,
  isScanning: false,
  scanAbort: false,
  editUniverseKey: 'lq45',
  authView: 'login',
};

let chartInstance = null;
let chartLwc = null;
let candleSeries = null;
let volumeSeries = null;
let overlaySeriesMap = {};
let pivotLines = [];
let oscSeriesList = [];
let chartResizeObserver = null;
let toastTimer = null;

function showToast(message) {
  if (!dom.toast) return;
  dom.toast.textContent = String(message || '');
  dom.toast.classList.add('show');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    dom.toast?.classList.remove('show');
  }, 2900);
}

function setStatus(msg) {
  if (dom.statusText) dom.statusText.textContent = String(msg || '');
}

function applyAppVersion() {
  const label = `v${String(CONFIG.APP_VERSION || '1.4.0').replace(/^v/i, '')}`;
  document.querySelectorAll('[data-app-version]').forEach((el) => {
    el.textContent = label;
  });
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

function applyTheme(theme, { persist = true, notify = false } = {}) {
  const mode = normalizeThemeMode(theme);
  const t = mode === 'system' ? getSystemTheme() : mode;
  document.documentElement.setAttribute('data-theme', t);
  document.documentElement.setAttribute('data-theme-mode', mode);
  if (dom.themeColorMeta) {
    dom.themeColorMeta.setAttribute('content', t === 'light' ? '#ffffff' : '#12151b');
  }
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', t);
  if (persist) {
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {}
  }
  syncThemeButtonUI(mode, t);
  updateChartTheme();
  if (notify) {
    const label = mode === 'system'
      ? `Tema: Ikuti perangkat (${t === 'light' ? 'Terang' : 'Gelap'})`
      : `Tema: ${mode === 'light' ? 'Terang' : 'Gelap'}`;
    showToast(label, 1800);
  }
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
  } catch {}
  window.addEventListener('storage', (e) => {
    if (e.key === THEME_KEY || e.key === null) {
      applyTheme(getSavedThemeMode(), { persist: false, notify: false });
    }
  });
}

function syncModalOpenClass() {
  const anyOpen = Boolean(
    dom.authModal?.classList.contains('open') ||
    dom.universeModal?.classList.contains('open') ||
    isDisclaimerOpen()
  );
  document.body.classList.toggle('modal-open', anyOpen);
}

function mergeCandlesWithVolume(candles, volume) {
  const volMap = new Map();
  if (Array.isArray(volume)) {
    for (const v of volume) {
      if (v && v.time !== undefined) volMap.set(v.time, Number(v.value) || 0);
    }
  }
  return (Array.isArray(candles) ? candles : []).map((c) => ({
    ...c,
    volume: volMap.has(c.time) ? volMap.get(c.time) : (Number(c.volume) || 0)
  }));
}

function readSnapCache(docId) {
  try {
    const raw = localStorage.getItem(`${SNAP_CACHE_PREFIX}${docId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && Array.isArray(parsed.items) ? parsed : null;
  } catch {
    return null;
  }
}

function writeSnapCache(docId, data) {
  try {
    localStorage.setItem(`${SNAP_CACHE_PREFIX}${docId}`, JSON.stringify(data));
  } catch {}
}

function formatRelativeTime(ms) {
  if (!Number.isFinite(Number(ms)) || Number(ms) <= 0) return 'Belum ada snapshot';
  const ts = Number(ms);
  const diffSec = Math.floor((Date.now() - ts) / 1000);
  if (diffSec < 60) return 'Baru saja';
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} mnt lalu`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)} jam lalu`;
  const d = new Date(ts);
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' }) + ' ' +
    d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
}

function updateMarketNotice() {
  try {
    const ms = getIdxMarketStatus();
    if (dom.marketBadge) {
      dom.marketBadge.textContent = ms?.label ? `BEI · ${ms.label}` : 'BEI (WIB)';
    }
  } catch {
    if (dom.marketBadge) dom.marketBadge.textContent = 'BEI (WIB)';
  }

  const proxyOk = isYahooProxyConfigured();
  const fbOk = isScreenerFirebaseConfigured();
  if (!dom.notice || !dom.noticeText) return;
  dom.notice.classList.remove('is-warn', 'is-ok', 'is-success');

  if (!fbOk && !proxyOk) {
    dom.notice.classList.add('is-warn');
    dom.noticeText.textContent = 'Database & server data harga belum dikonfigurasi — menampilkan mode offline.';
  } else if (!proxyOk) {
    dom.notice.classList.add('is-warn');
    dom.noticeText.textContent = 'Server data harga belum aktif — chart live & scan otomatis dinonaktifkan.';
  } else if (!fbOk) {
    dom.notice.classList.add('is-warn');
    dom.noticeText.textContent = 'Snapshot belum terhubung — gunakan kotak Cek kode untuk analisa live satuan.';
  } else {
    dom.notice.classList.add('is-success');
    dom.noticeText.textContent = 'Terhubung ke Cloud Firestore — data & chart live siap digunakan.';
  }
}

function getSnapshotItems() {
  return Array.isArray(state.snapshot?.items) ? state.snapshot.items : [];
}

function updateHeaderMeta() {
  const items = getSnapshotItems();
  const entries = resolveUniverseEntries(state.universe, state.universeConfig);
  const label = UNIVERSE_LABELS[state.universe] || state.universe.toUpperCase();
  if (dom.countMeta) {
    dom.countMeta.innerHTML = items.length
      ? `<strong>${items.length}</strong> / ${entries.length} emiten (${escapeHtml(label)})`
      : `<strong>${entries.length}</strong> emiten terdaftar (${escapeHtml(label)})`;
  }
  if (dom.lastScanText) {
    if (state.snapshot?.updatedAtMs) {
      const d = new Date(Number(state.snapshot.updatedAtMs));
      const clock = d.toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
      dom.lastScanText.textContent = `Snapshot: ${formatRelativeTime(state.snapshot.updatedAtMs)} (${clock})`;
    } else {
      dom.lastScanText.textContent = 'Belum ada snapshot';
    }
  }
}

function syncSegmentedButtons() {
  document.querySelectorAll('[data-universe]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.universe === state.universe);
  });
  document.querySelectorAll('[data-snap-tf]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.snapTf === state.snapTf);
  });
  document.querySelectorAll('[data-chart-tf]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.chartTf === state.chartTf);
  });
  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === state.viewMode);
  });
  document.querySelectorAll('[data-ov]').forEach((btn) => {
    const key = btn.dataset.ov;
    btn.classList.toggle('active', Boolean(state.overlays[key]));
  });
  document.querySelectorAll('[data-osc]').forEach((btn) => {
    const key = btn.dataset.osc;
    btn.classList.toggle('active', Boolean(state.oscillators[key]));
  });
}

function renderKpis() {
  const items = getSnapshotItems();
  const stats = state.snapshot?.stats || null;
  let strongBuy = 0, buy = 0, neutral = 0, sell = 0, strongSell = 0, volSpike = 0, breakout = 0;
  let avgRsi = null;

  if (stats && Number.isFinite(stats.total) && stats.total === items.length) {
    strongBuy = Number(stats.strongBuy) || 0;
    buy = Number(stats.buy) || 0;
    neutral = Number(stats.neutral) || 0;
    sell = Number(stats.sell) || 0;
    strongSell = Number(stats.strongSell) || 0;
    volSpike = Number(stats.volSpike) || 0;
    breakout = Number(stats.breakout20) || 0;
    avgRsi = Number.isFinite(stats.avgRsi) ? stats.avgRsi : null;
  } else {
    let rsiSum = 0, rsiCnt = 0;
    for (const it of items) {
      if (it.rk === 'strong_buy') strongBuy++;
      else if (it.rk === 'buy') buy++;
      else if (it.rk === 'sell') sell++;
      else if (it.rk === 'strong_sell') strongSell++;
      else neutral++;
      if (it.vs) volSpike++;
      if (it.bo20) breakout++;
      if (Number.isFinite(it.rsi)) { rsiSum += it.rsi; rsiCnt++; }
    }
    avgRsi = rsiCnt ? rsiSum / rsiCnt : null;
  }

  if (dom.kpiTotal) dom.kpiTotal.textContent = String(items.length);
  if (dom.kpiUniverseSub) dom.kpiUniverseSub.textContent = `${UNIVERSE_LABELS[state.universe] || state.universe} · ${TIMEFRAME_CONFIG[state.snapTf]?.label || state.snapTf}`;
  if (dom.kpiBullish) dom.kpiBullish.textContent = String(strongBuy + buy);
  if (dom.kpiStrongBuySub) dom.kpiStrongBuySub.textContent = `${strongBuy} Strong Buy`;
  if (dom.kpiNeutral) dom.kpiNeutral.textContent = String(neutral);
  if (dom.kpiBearish) dom.kpiBearish.textContent = String(strongSell + sell);
  if (dom.kpiStrongSellSub) dom.kpiStrongSellSub.textContent = `${strongSell} Strong Sell`;
  if (dom.kpiVolSpike) dom.kpiVolSpike.textContent = String(volSpike);
  if (dom.kpiBreakout) dom.kpiBreakout.textContent = String(breakout);
  if (dom.kpiAvgRsiSub) dom.kpiAvgRsiSub.textContent = `Avg RSI: ${Number.isFinite(avgRsi) ? avgRsi.toFixed(1) : '-'}`;

  // Update rating chip counts
  const counts = {
    '': items.length,
    strong_buy: strongBuy,
    buy,
    neutral,
    sell,
    strong_sell: strongSell
  };
  const labels = {
    '': 'Semua',
    strong_buy: 'Strong Buy',
    buy: 'Buy',
    neutral: 'Neutral',
    sell: 'Sell',
    strong_sell: 'Strong Sell'
  };
  dom.ratingChips?.querySelectorAll('.sc-chip').forEach((chip) => {
    const k = chip.dataset.rating || '';
    chip.textContent = `${labels[k]} (${counts[k] ?? 0})`;
    chip.classList.toggle('active', k === state.rating);
  });

  // Refresh sector dropdown options without losing selection
  if (dom.sectorSelect) {
    const sectors = Array.from(new Set(items.map((it) => it.sec || 'Lainnya'))).sort();
    const prev = state.sector;
    dom.sectorSelect.innerHTML = '<option value="">Semua Sektor</option>' +
      sectors.map((sec) => `<option value="${escapeHtml(sec)}">${escapeHtml(sec)}</option>`).join('');
    if (prev && sectors.includes(prev)) dom.sectorSelect.value = prev;
    else {
      state.sector = '';
      dom.sectorSelect.value = '';
    }
  }
}

function getFilteredSortedItems() {
  const items = getSnapshotItems();
  const q = state.search.trim().toLowerCase();

  let list = items.filter((it) => {
    if (q) {
      const hay = `${it.t || ''} ${it.n || ''} ${it.sec || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (state.sector && (it.sec || 'Lainnya') !== state.sector) return false;
    if (state.rating && it.rk !== state.rating) return false;
    if (state.signal) {
      if (state.signal === 'vol_spike' && !it.vs) return false;
      if (state.signal === 'breakout' && !it.bo20) return false;
      if (state.signal === 'breakdown' && !it.bd20) return false;
      if (state.signal === 'rsi_oversold' && !(Number.isFinite(it.rsi) && it.rsi < 30)) return false;
      if (state.signal === 'rsi_overbought' && !(Number.isFinite(it.rsi) && it.rsi > 70)) return false;
      if (state.signal === 'golden_cross' && !it.gc) return false;
    }
    return true;
  });

  const sortKey = state.sort || 'score_desc';
  list.sort((a, b) => {
    switch (sortKey) {
      case 'score_asc': return (Number(a.sc) || 0) - (Number(b.sc) || 0);
      case 'chg_desc': return (Number(b.chg) || -999) - (Number(a.chg) || -999);
      case 'chg_asc': return (Number(a.chg) || 999) - (Number(b.chg) || 999);
      case 'vr_desc': return (Number(b.vr) || 0) - (Number(a.vr) || 0);
      case 'rsi_asc': return (Number.isFinite(a.rsi) ? a.rsi : 999) - (Number.isFinite(b.rsi) ? b.rsi : 999);
      case 'rsi_desc': return (Number.isFinite(b.rsi) ? b.rsi : -1) - (Number.isFinite(a.rsi) ? a.rsi : -1);
      case 'ticker_asc': return String(a.t || '').localeCompare(String(b.t || ''));
      case 'score_desc':
      default:
        return (Number(b.sc) || -999) - (Number(a.sc) || -999);
    }
  });

  return list;
}

let sparkGradSeq = 0;

function buildSparklineSvg(points, positive) {
  if (!Array.isArray(points) || points.length < 2) {
    return '<span class="sc-spark-empty" aria-hidden="true"></span>';
  }
  const nums = points.filter((v) => Number.isFinite(Number(v))).map(Number);
  if (nums.length < 2) {
    return '<span class="sc-spark-empty" aria-hidden="true"></span>';
  }
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const span = max - min;
  const w = 92;
  const h = 32;
  const padX = 3;
  const padY = 4;
  const step = (w - padX * 2) / (nums.length - 1);

  const coords = nums.map((v, i) => {
    const x = padX + i * step;
    const y = span === 0
      ? h / 2
      : h - padY - ((v - min) / span) * (h - padY * 2);
    return [x, y];
  });

  const lineD = coords
    .map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${x.toFixed(1)},${y.toFixed(1)}`)
    .join(' ');
  const [lastX, lastY] = coords[coords.length - 1];
  const areaD = `${lineD} L${lastX.toFixed(1)},${h} L${coords[0][0].toFixed(1)},${h} Z`;
  const stroke = positive ? 'var(--success)' : 'var(--danger)';
  const gid = `sc-spk-${++sparkGradSeq}`;

  return `
    <svg class="sc-spark" viewBox="0 0 ${w} ${h}" aria-hidden="true">
      <defs>
        <linearGradient id="${gid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${stroke}" stop-opacity="0.22"></stop>
          <stop offset="100%" stop-color="${stroke}" stop-opacity="0"></stop>
        </linearGradient>
      </defs>
      <path d="${areaD}" fill="url(#${gid})"></path>
      <path d="${lineD}" fill="none" stroke="${stroke}" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path>
      <circle cx="${lastX.toFixed(1)}" cy="${lastY.toFixed(1)}" r="2.4" fill="${stroke}"></circle>
    </svg>`;
}

function buildLogoHtml(ticker) {
  const code = normalizeTickerCode(ticker);
  const fallbackRaw = code || String(ticker || '').replace(/\.JK$/i, '').trim().slice(0, 4);
  const safeCode = escapeHtml(fallbackRaw);
  const safeFallback = escapeHtml(fallbackRaw.slice(0, 4));
  const url = buildStockbitLogoUrl({ Ticker: code, Market: 'IDX' });
  if (!url) return safeFallback;
  return `<img src="${escapeHtml(url)}" alt="Logo ${safeCode}" loading="lazy" data-logo-fallback="${safeFallback}" />`;
}

function buildCardFooterHtml(it) {
  const flags = [];
  if (it.vs) flags.push('<span class="sc-flag sc-flag--vol">Vol Spike</span>');
  if (it.bo20) flags.push('<span class="sc-flag sc-flag--bo">Breakout</span>');
  if (it.bd20) flags.push('<span class="sc-flag sc-flag--bd">Breakdown</span>');
  if (it.gc) flags.push('<span class="sc-flag sc-flag--gc">Golden X</span>');
  if (it.dc) flags.push('<span class="sc-flag sc-flag--dc">Death X</span>');

  let leftHtml;
  if (flags.length) {
    leftHtml = `<div class="sc-flags">${flags.join('')}</div>`;
  } else if (Number.isFinite(it.mb) && Number.isFinite(it.ms)) {
    leftHtml = `<span class="sc-card-foot-note">MA ${it.mb}B · ${it.ms}S</span>`;
  } else {
    leftHtml = '<span class="sc-card-foot-note">Tanpa flag khusus</span>';
  }

  return `
    <div class="sc-card-foot">
      ${leftHtml}
      <span class="sc-card-cta" aria-hidden="true">Chart →</span>
    </div>`;
}

function buildFlagsHtml(it) {
  const out = [];
  if (it.vs) out.push('<span class="sc-flag sc-flag--vol">Vol Spike</span>');
  if (it.bo20) out.push('<span class="sc-flag sc-flag--bo">Breakout</span>');
  if (it.bd20) out.push('<span class="sc-flag sc-flag--bd">Breakdown</span>');
  if (it.gc) out.push('<span class="sc-flag sc-flag--gc">Golden X</span>');
  if (it.dc) out.push('<span class="sc-flag sc-flag--dc">Death X</span>');
  if (!out.length) return '<span style="color:var(--text-muted);font-size:0.7rem;">-</span>';
  return `<div class="sc-flags">${out.join('')}</div>`;
}

function renderRatingBadgeClass(rk) {
  return `sc-badge sc-badge--${['strong_buy', 'buy', 'neutral', 'sell', 'strong_sell'].includes(rk) ? rk : 'neutral'}`;
}

function renderScoreColor(score) {
  if (score >= 15) return 'var(--success)';
  if (score <= -15) return 'var(--danger)';
  return 'var(--text-muted)';
}

function renderList() {
  const allItems = getSnapshotItems();
  const rows = getFilteredSortedItems();

  const showTable = state.viewMode === 'table';
  if (dom.tableWrap) dom.tableWrap.hidden = !showTable || rows.length === 0;
  if (dom.cardsGrid) dom.cardsGrid.hidden = showTable || rows.length === 0;
  if (dom.emptyState) dom.emptyState.hidden = rows.length > 0;

  if (!rows.length) {
    if (!allItems.length) {
      if (dom.emptyTitle) dom.emptyTitle.textContent = `Belum ada snapshot ${UNIVERSE_LABELS[state.universe] || ''} (${TIMEFRAME_CONFIG[state.snapTf]?.label || state.snapTf})`;
      if (dom.emptyDesc) dom.emptyDesc.innerHTML = 'Klik tombol <strong>Scan &amp; Publish</strong> (login Admin terlebih dahulu) untuk memindai indeks ini, atau gunakan kotak <strong>Cek kode</strong> di atas.';
    } else {
      if (dom.emptyTitle) dom.emptyTitle.textContent = 'Tidak ada emiten yang cocok dengan filter';
      if (dom.emptyDesc) dom.emptyDesc.textContent = 'Coba bersihkan kata kunci pencarian, sektor, atau filter sinyal khusus.';
    }
    return;
  }

  // Update table sort header active indicator
  document.querySelectorAll('[data-sort-col]').forEach((th) => {
    th.classList.remove('is-sort-active');
    const col = th.dataset.sortCol;
    if (state.sort.startsWith(col + '_') || (col === 'sc' && state.sort.startsWith('score_')) || (col === 't' && state.sort.startsWith('ticker_'))) {
      th.classList.add('is-sort-active');
    }
  });

  if (dom.tableBody) {
    dom.tableBody.innerHTML = rows.map((it) => {
      const chg = Number(it.chg);
      const chgCls = !Number.isFinite(chg) || chg === 0 ? 'is-flat' : chg > 0 ? 'is-up' : 'is-down';
      const isSel = it.t === state.selectedTicker;
      const rsiText = Number.isFinite(it.rsi) ? it.rsi.toFixed(1) : '-';
      const rsiCls = Number.isFinite(it.rsi) ? (it.rsi < 30 ? 'c-buy' : it.rsi > 70 ? 'c-sell' : '') : '';
      const vrText = Number.isFinite(it.vr) ? `${it.vr.toFixed(2)}×` : '-';
      const meta = getRatingMeta(it.rk);
      const scNum = Number(it.sc) || 0;
      const spkPos = Number.isFinite(chg) ? chg >= 0 : scNum >= 0;
      return `
        <tr data-select-ticker="${escapeHtml(it.t)}" class="${isSel ? 'is-selected' : ''}">
          <td>
            <div class="sc-ticker-cell">
              <div class="sc-logo-sm">${buildLogoHtml(it.t)}</div>
              <div class="sc-ticker-stack">
                <span class="sc-ticker-code">${escapeHtml(it.t)}</span>
                <span class="sc-ticker-sub">${escapeHtml(it.sec || 'Lainnya')} · ${escapeHtml(it.n || it.t)}</span>
              </div>
            </div>
          </td>
          <td class="ta-r" style="font-weight:700;">${formatPrice(Number(it.p), '-', 'IDR')}</td>
          <td class="ta-r"><span class="sc-price-chg ${chgCls}">${Number.isFinite(chg) ? formatSignedPct(chg) : '-'}</span></td>
          <td class="ta-c"><span class="${renderRatingBadgeClass(meta.key)}">${escapeHtml(meta.label)}</span></td>
          <td class="ta-r" style="font-weight:700;color:${renderScoreColor(scNum)};">${scNum > 0 ? '+' : ''}${scNum}</td>
          <td class="ta-r ${rsiCls}" style="font-weight:600;">${rsiText}</td>
          <td class="ta-r" style="${it.vs ? 'color:var(--warning);font-weight:700;' : ''}">${vrText}</td>
          <td>${buildFlagsHtml(it)}</td>
          <td class="ta-c">${buildSparklineSvg(it.spk, spkPos)}</td>
        </tr>`;
    }).join('');
  }

  if (dom.cardsGrid) {
    dom.cardsGrid.innerHTML = rows.map((it) => {
      const chg = Number(it.chg);
      const chgCls = !Number.isFinite(chg) || chg === 0 ? 'is-flat' : chg > 0 ? 'is-up' : 'is-down';
      const isSel = it.t === state.selectedTicker;
      const rsiNum = Number(it.rsi);
      const rsiText = Number.isFinite(rsiNum) ? rsiNum.toFixed(1) : '-';
      const rsiCls = Number.isFinite(rsiNum) ? (rsiNum < 30 ? 'is-pos' : rsiNum > 70 ? 'is-neg' : '') : '';
      const vrText = Number.isFinite(it.vr) ? `${it.vr.toFixed(2)}×` : '-';
      const meta = getRatingMeta(it.rk);
      const scNum = Number(it.sc) || 0;
      const scCls = scNum >= 15 ? 'is-pos' : scNum <= -15 ? 'is-neg' : '';
      const spkPos = Number.isFinite(chg) ? chg >= 0 : scNum >= 0;

      return `
        <article
          class="sc-item-card${isSel ? ' is-selected' : ''}"
          data-select-ticker="${escapeHtml(it.t)}"
          data-rating="${escapeHtml(meta.key)}"
          role="button"
          tabindex="0"
          aria-pressed="${isSel ? 'true' : 'false'}"
        >
          <div class="sc-card-top">
            <div class="sc-ticker-cell">
              <div class="sc-logo-sm">${buildLogoHtml(it.t)}</div>
              <div class="sc-ticker-stack">
                <span class="sc-ticker-code">${escapeHtml(it.t)}</span>
                <span class="sc-ticker-sub">${escapeHtml(it.sec || 'Lainnya')}</span>
              </div>
            </div>
            <span class="${renderRatingBadgeClass(meta.key)}">${escapeHtml(meta.label)}</span>
          </div>
          <div class="sc-card-price-row">
            <div class="sc-card-price-group">
              <span class="sc-card-price">${formatPrice(Number(it.p), '-', 'IDR')}</span>
              <span class="sc-price-chg ${chgCls}">${Number.isFinite(chg) ? formatSignedPct(chg) : '-'}</span>
            </div>
            ${buildSparklineSvg(it.spk, spkPos)}
          </div>
          <div class="sc-card-metrics">
            <div class="sc-metric-box">
              <span>Skor</span>
              <b class="${scCls}">${scNum > 0 ? '+' : ''}${scNum}</b>
            </div>
            <div class="sc-metric-box">
              <span>RSI(14)</span>
              <b class="${rsiCls}">${rsiText}</b>
            </div>
            <div class="sc-metric-box">
              <span>Vol R</span>
              <b class="${it.vs ? 'is-warn' : ''}">${vrText}</b>
            </div>
          </div>
          ${buildCardFooterHtml(it)}
        </article>`;
    }).join('');
  }
}

function renderGaugeSvg(score) {
  const s = Math.max(-100, Math.min(100, Number(score) || 0));
  const angleDeg = (s / 100) * 78; // -78° (Strong Sell) to +78° (Strong Buy)
  return `
    <svg class="sc-gauge-svg" viewBox="0 0 180 100" aria-hidden="true">
      <g fill="none" stroke-width="14" stroke-linecap="butt">
        <path d="M 20 88 A 70 70 0 0 1 39.2 39.8" stroke="#ef4444" />
        <path d="M 41.2 37.8 A 70 70 0 0 1 73.2 20.1" stroke="#f87171" />
        <path d="M 76.2 19.3 A 70 70 0 0 1 103.8 19.3" stroke="#94a3b8" />
        <path d="M 106.8 20.1 A 70 70 0 0 1 138.8 37.8" stroke="#34d399" />
        <path d="M 140.8 39.8 A 70 70 0 0 1 160 88" stroke="#10b981" />
      </g>
      <g transform="translate(90, 88) rotate(${angleDeg.toFixed(1)})">
        <polygon points="-3.2,0 0,-60 3.2,0" fill="currentColor" opacity="0.92" />
        <circle cx="0" cy="0" r="6.5" fill="currentColor" />
        <circle cx="0" cy="0" r="2.6" fill="var(--bg-card)" />
      </g>
    </svg>`;
}

function updateGaugeCard(svgEl, labelEl, countsEl, summary) {
  const sum = summary || { buy: 0, neutral: 0, sell: 0, score: 0, ratingKey: 'neutral' };
  const meta = getRatingMeta(sum.ratingKey);
  if (svgEl) svgEl.innerHTML = renderGaugeSvg(sum.score);
  if (labelEl) {
    labelEl.textContent = meta.label;
    labelEl.className = `sc-gauge-rating sc-rating-text--${meta.key}`;
  }
  if (countsEl) {
    countsEl.innerHTML = `Beli <b class="c-buy">${sum.buy || 0}</b> · Netral <b class="c-neu">${sum.neutral || 0}</b> · Jual <b class="c-sell">${sum.sell || 0}</b>`;
  }
}

function signalLabelId(sig) {
  if (sig === 'buy') return 'Beli';
  if (sig === 'sell') return 'Jual';
  return 'Netral';
}

function renderTechnicalDetails(analysis) {
  if (!analysis) {
    updateGaugeCard(dom.gaugeMA, dom.gaugeMALabel, dom.gaugeMACounts, null);
    updateGaugeCard(dom.gaugeSummary, dom.gaugeSummaryLabel, dom.gaugeSummaryCounts, null);
    updateGaugeCard(dom.gaugeOsc, dom.gaugeOscLabel, dom.gaugeOscCounts, null);
    if (dom.quickTechStrip) dom.quickTechStrip.textContent = 'Pivot P: - · Vol Ratio: - · ATR(14): -';
    if (dom.maTableBody) dom.maTableBody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);">Belum ada data</td></tr>';
    if (dom.oscTableBody) dom.oscTableBody.innerHTML = '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);">Belum ada data</td></tr>';
    if (dom.pivotTableBody) dom.pivotTableBody.innerHTML = '<tr><td colspan="2" style="text-align:center;color:var(--text-muted);">Belum ada data</td></tr>';
    return;
  }

  updateGaugeCard(dom.gaugeMA, dom.gaugeMALabel, dom.gaugeMACounts, analysis.maSummary);
  updateGaugeCard(dom.gaugeSummary, dom.gaugeSummaryLabel, dom.gaugeSummaryCounts, analysis.overall);
  updateGaugeCard(dom.gaugeOsc, dom.gaugeOscLabel, dom.gaugeOscCounts, analysis.oscSummary);

  const meta = getRatingMeta(analysis.ratingKey);
  if (dom.symbolRatingBadge) {
    dom.symbolRatingBadge.textContent = meta.label;
    dom.symbolRatingBadge.className = renderRatingBadgeClass(meta.key);
  }

  const pvP = analysis.pivots ? formatPrice(analysis.pivots.p, '-', 'IDR') : '-';
  const vr = Number.isFinite(analysis.volRatio) ? `${analysis.volRatio.toFixed(2)}×` : '-';
  const atr = Number.isFinite(analysis.atr14)
    ? `${formatPrice(analysis.atr14, '-', 'IDR')}${Number.isFinite(analysis.atrPct) ? ` (${analysis.atrPct.toFixed(1)}%)` : ''}`
    : '-';
  const extras = [];
  if (analysis.goldenCross) extras.push('Golden Cross');
  if (analysis.deathCross) extras.push('Death Cross');
  if (analysis.isBreakout20) extras.push('Breakout 20');
  if (analysis.isBreakdown20) extras.push('Breakdown 20');
  if (dom.quickTechStrip) {
    dom.quickTechStrip.textContent = `Pivot P: ${pvP} · Vol Ratio: ${vr} · ATR(14): ${atr}${extras.length ? ' · ' + extras.join(' · ') : ''}`;
  }

  if (dom.maDetailBadge) {
    const maM = getRatingMeta(analysis.maSummary.ratingKey);
    dom.maDetailBadge.textContent = maM.label;
    dom.maDetailBadge.className = `sc-sig-pill ${analysis.maSummary.score >= 15 ? 'is-buy' : analysis.maSummary.score <= -15 ? 'is-sell' : 'is-neutral'}`;
  }
  if (dom.maTableBody) {
    dom.maTableBody.innerHTML = (analysis.movingAverages || []).map((row) => `
      <tr>
        <td>${escapeHtml(row.name)}</td>
        <td class="ta-r">${formatPrice(Number(row.value), '-', 'IDR')}</td>
        <td class="ta-r"><span class="sc-sig-pill is-${row.signal || 'neutral'}">${signalLabelId(row.signal)}</span></td>
      </tr>`).join('') || '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);">Data bar kurang</td></tr>';
  }

  if (dom.oscDetailBadge) {
    const osM = getRatingMeta(analysis.oscSummary.ratingKey);
    dom.oscDetailBadge.textContent = osM.label;
    dom.oscDetailBadge.className = `sc-sig-pill ${analysis.oscSummary.score >= 15 ? 'is-buy' : analysis.oscSummary.score <= -15 ? 'is-sell' : 'is-neutral'}`;
  }
  if (dom.oscTableBody) {
    dom.oscTableBody.innerHTML = (analysis.oscillators || []).map((row) => `
      <tr>
        <td>${escapeHtml(row.name)}</td>
        <td class="ta-r">${escapeHtml(row.display ?? (Number.isFinite(row.value) ? String(row.value) : '-'))}</td>
        <td class="ta-r"><span class="sc-sig-pill is-${row.signal || 'neutral'}">${signalLabelId(row.signal)}</span></td>
      </tr>`).join('') || '<tr><td colspan="3" style="text-align:center;color:var(--text-muted);">Data bar kurang</td></tr>';
  }

  if (dom.pivotTableBody) {
    const p = analysis.pivots;
    if (p) {
      dom.pivotTableBody.innerHTML = [
        ['Resistance 2 (R2)', p.r2, 'c-sell'],
        ['Resistance 1 (R1)', p.r1, 'c-sell'],
        ['Pivot Point (P)', p.p, ''],
        ['Support 1 (S1)', p.s1, 'c-buy'],
        ['Support 2 (S2)', p.s2, 'c-buy']
      ].map(([lbl, val, cls]) => `<tr><td>${lbl}</td><td class="ta-r ${cls}" style="font-weight:700;">${formatPrice(Number(val), '-', 'IDR')}</td></tr>`).join('');
    } else {
      dom.pivotTableBody.innerHTML = '<tr><td colspan="2" style="text-align:center;color:var(--text-muted);">Belum ada data</td></tr>';
    }
  }
}

function renderChartHeader(meta, quoteOrAnalysis) {
  const ticker = normalizeTickerCode(meta?.ticker || state.selectedTicker || 'BBCA') || 'BBCA';
  if (dom.symbolLogo) dom.symbolLogo.innerHTML = buildLogoHtml(ticker);
  if (dom.symbolCode) dom.symbolCode.textContent = ticker;
  if (dom.symbolSector) dom.symbolSector.textContent = meta?.sector || 'IDX';
  if (dom.symbolName) dom.symbolName.textContent = meta?.name || ticker;

  const price = Number(quoteOrAnalysis?.price ?? quoteOrAnalysis?.p);
  const chg = Number(quoteOrAnalysis?.changePct ?? quoteOrAnalysis?.chg);
  if (dom.priceNow) dom.priceNow.textContent = Number.isFinite(price) ? `Rp ${formatPrice(price, '-', 'IDR')}` : '-';
  if (dom.priceChg) {
    dom.priceChg.textContent = Number.isFinite(chg) ? formatSignedPct(chg) : '-';
    dom.priceChg.className = `sc-price-chg ${!Number.isFinite(chg) || chg === 0 ? 'is-flat' : chg > 0 ? 'is-up' : 'is-down'}`;
  }
}

function getChartThemeColors() {
  const isLight = document.documentElement.getAttribute('data-theme') === 'light';
  return isLight
    ? { bg: '#ffffff', text: '#334155', grid: 'rgba(15, 23, 42, 0.08)', border: 'rgba(15, 23, 42, 0.14)' }
    : { bg: '#101319', text: '#8a93a2', grid: 'rgba(138, 147, 162, 0.10)', border: 'rgba(138, 147, 162, 0.18)' };
}

function updateChartTheme() {
  if (!chartInstance) return;
  const c = getChartThemeColors();
  chartInstance.applyOptions({
    layout: { background: { type: chartLwc.ColorType.Solid, color: c.bg }, textColor: c.text },
    grid: { vertLines: { color: c.grid }, horzLines: { color: c.grid } },
    rightPriceScale: { borderColor: c.border },
    timeScale: { borderColor: c.border }
  });
}

function clearOverlaysAndPivots() {
  if (chartInstance) {
    for (const s of Object.values(overlaySeriesMap)) {
      try { chartInstance.removeSeries(s); } catch {}
    }
  }
  overlaySeriesMap = {};
  if (candleSeries && pivotLines.length) {
    for (const pl of pivotLines) {
      try { candleSeries.removePriceLine(pl); } catch {}
    }
  }
  pivotLines = [];
}

function applyChartOverlays() {
  if (!chartInstance || !chartLwc || !candleSeries || !state.selectedCandles.length) return;
  clearOverlaysAndPivots();
  const candles = state.selectedCandles;

  if (state.overlays.ema20) {
    const data = calcEMASeries(candles, 20);
    if (data.length) {
      const s = chartInstance.addSeries(chartLwc.LineSeries, {
        color: OVERLAY_COLORS.ema20, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false
      });
      s.setData(data);
      overlaySeriesMap.ema20 = s;
    }
  }
  if (state.overlays.sma50) {
    const data = calcSMASeries(candles, 50);
    if (data.length) {
      const s = chartInstance.addSeries(chartLwc.LineSeries, {
        color: OVERLAY_COLORS.sma50, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false
      });
      s.setData(data);
      overlaySeriesMap.sma50 = s;
    }
  }
  if (state.overlays.sma200) {
    const data = calcSMASeries(candles, 200);
    if (data.length) {
      const s = chartInstance.addSeries(chartLwc.LineSeries, {
        color: OVERLAY_COLORS.sma200, lineWidth: 2, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false
      });
      s.setData(data);
      overlaySeriesMap.sma200 = s;
    }
  }
  if (state.overlays.pivot && state.selectedAnalysis?.pivots) {
    const p = state.selectedAnalysis.pivots;
    const defs = [
      ['R1', p.r1, '#f87171', chartLwc.LineStyle.Dashed],
      ['P', p.p, '#94a3b8', chartLwc.LineStyle.Solid],
      ['S1', p.s1, '#34d399', chartLwc.LineStyle.Dashed]
    ];
    for (const [title, price, color, lineStyle] of defs) {
      if (Number.isFinite(price)) {
        pivotLines.push(candleSeries.createPriceLine({
          price, color, lineWidth: 1, lineStyle, axisLabelVisible: true, title
        }));
      }
    }
  }
}

function clearOscillatorPanes() {
  if (chartInstance) {
    for (const s of oscSeriesList) {
      try { chartInstance.removeSeries(s); } catch {}
    }
  }
  oscSeriesList = [];
}

function getActiveOscCount() {
  if (!state.oscillators) return 0;
  return ['stoch', 'rsi', 'fisher', 'macd'].filter((k) => Boolean(state.oscillators[k])).length;
}

function syncChartMountHeight() {
  if (!dom.chartMount) return;
  const count = getActiveOscCount();
  dom.chartMount.classList.remove('has-1-pane', 'has-2-panes', 'has-3-panes', 'has-4-panes');
  if (count >= 1) dom.chartMount.classList.add(`has-${Math.min(count, 4)}-pane${count === 1 ? '' : 's'}`);
  if (chartInstance) {
    chartInstance.applyOptions({
      width: dom.chartMount.clientWidth || 640,
      height: dom.chartMount.clientHeight || 390
    });
  }
}

function applyOscillatorPanes() {
  if (!chartInstance || !chartLwc || !state.selectedCandles.length) return;
  clearOscillatorPanes();
  syncChartMountHeight();

  const candles = state.selectedCandles;
  const osc = state.oscillators || {};
  let paneIdx = 1;

  if (osc.stoch) {
    const data = calcStochasticSeries(candles, 14, 3, 3);
    if (data.length) {
      const kSeries = chartInstance.addSeries(chartLwc.LineSeries, {
        color: '#22d3ee',
        lineWidth: 1.5,
        priceLineVisible: false,
        title: '%K(14,3)'
      }, paneIdx);
      kSeries.setData(data.map((d) => ({ time: d.time, value: d.k })));
      kSeries.createPriceLine({ price: 80, color: 'rgba(240, 68, 68, 0.55)', lineWidth: 1, lineStyle: chartLwc.LineStyle.Dashed, axisLabelVisible: false, title: '80' });
      kSeries.createPriceLine({ price: 20, color: 'rgba(0, 200, 117, 0.55)', lineWidth: 1, lineStyle: chartLwc.LineStyle.Dashed, axisLabelVisible: false, title: '20' });
      oscSeriesList.push(kSeries);

      const dSeries = chartInstance.addSeries(chartLwc.LineSeries, {
        color: '#f59e0b',
        lineWidth: 1.3,
        priceLineVisible: false,
        title: '%D(3)'
      }, paneIdx);
      dSeries.setData(data.map((d) => ({ time: d.time, value: d.d })));
      oscSeriesList.push(dSeries);
      paneIdx += 1;
    }
  }

  if (osc.rsi) {
    const data = calcRSISeries(candles, 14);
    if (data.length) {
      const s = chartInstance.addSeries(chartLwc.LineSeries, {
        color: '#a855f7',
        lineWidth: 1.6,
        priceLineVisible: false,
        title: 'RSI(14)'
      }, paneIdx);
      s.setData(data);
      s.createPriceLine({ price: 70, color: 'rgba(240, 68, 68, 0.55)', lineWidth: 1, lineStyle: chartLwc.LineStyle.Dashed, axisLabelVisible: false, title: '70' });
      s.createPriceLine({ price: 50, color: 'rgba(138, 147, 162, 0.45)', lineWidth: 1, lineStyle: chartLwc.LineStyle.Dotted, axisLabelVisible: false });
      s.createPriceLine({ price: 30, color: 'rgba(0, 200, 117, 0.55)', lineWidth: 1, lineStyle: chartLwc.LineStyle.Dashed, axisLabelVisible: false, title: '30' });
      oscSeriesList.push(s);
      paneIdx += 1;
    }
  }

  if (osc.fisher) {
    const data = calcFisherSeries(candles, 9);
    if (data.length) {
      const fSeries = chartInstance.addSeries(chartLwc.LineSeries, {
        color: '#00c875',
        lineWidth: 1.6,
        priceLineVisible: false,
        title: 'Fisher(9)'
      }, paneIdx);
      fSeries.setData(data.map((d) => ({ time: d.time, value: d.fisher })));
      fSeries.createPriceLine({ price: 0, color: 'rgba(138, 147, 162, 0.45)', lineWidth: 1, lineStyle: chartLwc.LineStyle.Dotted, axisLabelVisible: false });
      oscSeriesList.push(fSeries);

      const tSeries = chartInstance.addSeries(chartLwc.LineSeries, {
        color: '#f59e0b',
        lineWidth: 1.3,
        priceLineVisible: false,
        title: 'Trigger'
      }, paneIdx);
      tSeries.setData(data.map((d) => ({ time: d.time, value: d.trigger })));
      oscSeriesList.push(tSeries);
      paneIdx += 1;
    }
  }

  if (osc.macd) {
    const data = calcMACDSeries(candles, 12, 26, 9);
    if (data.length) {
      const hSeries = chartInstance.addSeries(chartLwc.HistogramSeries, {
        priceLineVisible: false,
        lastValueVisible: false,
        title: 'Hist'
      }, paneIdx);
      hSeries.setData(data.map((d) => ({
        time: d.time,
        value: d.hist,
        color: d.hist >= 0 ? 'rgba(0, 200, 117, 0.55)' : 'rgba(240, 68, 68, 0.55)'
      })));
      oscSeriesList.push(hSeries);

      const mSeries = chartInstance.addSeries(chartLwc.LineSeries, {
        color: '#3b82f6',
        lineWidth: 1.5,
        priceLineVisible: false,
        title: 'MACD'
      }, paneIdx);
      mSeries.setData(data.map((d) => ({ time: d.time, value: d.macd })));
      oscSeriesList.push(mSeries);

      const sSeries = chartInstance.addSeries(chartLwc.LineSeries, {
        color: '#f59e0b',
        lineWidth: 1.3,
        priceLineVisible: false,
        title: 'Signal'
      }, paneIdx);
      sSeries.setData(data.map((d) => ({ time: d.time, value: d.signal })));
      oscSeriesList.push(sSeries);
      paneIdx += 1;
    }
  }
}

function formatOhlcText(bar, vol) {
  if (!bar) return 'O: - · H: - · L: - · C: - · Vol: -';
  return `O: ${formatPrice(bar.open, '-', 'IDR')} · H: ${formatPrice(bar.high, '-', 'IDR')} · L: ${formatPrice(bar.low, '-', 'IDR')} · C: ${formatPrice(bar.close, '-', 'IDR')} · Vol: ${formatVolume(Number(vol) || 0)}`;
}

function showChartOverlayMessage(msg) {
  if (!dom.chartState) return;
  if (!msg) {
    dom.chartState.hidden = true;
    return;
  }
  dom.chartState.textContent = msg;
  dom.chartState.hidden = false;
}

async function renderCandlestickChart(candles, isIntraday) {
  if (!dom.chartMount) return;
  const LWC = await ensureLightweightCharts();
  chartLwc = LWC;

  if (!chartInstance) {
    const colors = getChartThemeColors();
    chartInstance = LWC.createChart(dom.chartMount, {
      width: dom.chartMount.clientWidth || 640,
      height: dom.chartMount.clientHeight || 350,
      layout: { background: { type: LWC.ColorType.Solid, color: colors.bg }, textColor: colors.text },
      grid: { vertLines: { color: colors.grid }, horzLines: { color: colors.grid } },
      crosshair: { mode: LWC.CrosshairMode.Normal },
      rightPriceScale: { borderColor: colors.border },
      timeScale: { borderColor: colors.border, timeVisible: isIntraday, secondsVisible: false }
    });

    candleSeries = chartInstance.addSeries(LWC.CandlestickSeries, {
      upColor: '#00c875',
      downColor: '#f04444',
      borderVisible: false,
      wickUpColor: '#00c875',
      wickDownColor: '#f04444'
    });

    volumeSeries = chartInstance.addSeries(LWC.HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: ''
    });
    volumeSeries.priceScale().applyOptions({
      scaleMargins: { top: 0.78, bottom: 0 }
    });

    chartInstance.subscribeCrosshairMove((param) => {
      const last = state.selectedCandles[state.selectedCandles.length - 1];
      if (!param || !param.time) {
        if (dom.ohlcBar) dom.ohlcBar.textContent = formatOhlcText(last, last?.volume);
        return;
      }
      const bar = param.seriesData.get(candleSeries);
      const vol = param.seriesData.get(volumeSeries);
      if (dom.ohlcBar && bar) {
        dom.ohlcBar.textContent = formatOhlcText(bar, vol?.value ?? 0);
      }
    });

    if (typeof ResizeObserver !== 'undefined' && !chartResizeObserver) {
      chartResizeObserver = new ResizeObserver((entries) => {
        const cr = entries[0]?.contentRect;
        if (cr && chartInstance && cr.width > 0 && cr.height > 0) {
          chartInstance.applyOptions({ width: Math.floor(cr.width), height: Math.floor(cr.height) });
        }
      });
      chartResizeObserver.observe(dom.chartMount);
    }
  } else {
    chartInstance.timeScale().applyOptions({ timeVisible: isIntraday });
  }

  const candleData = candles.map((c) => ({
    time: c.time,
    open: c.open,
    high: c.high,
    low: c.low,
    close: c.close
  }));
  const volumeData = candles.map((c) => ({
    time: c.time,
    value: Number(c.volume) || 0,
    color: c.close >= c.open ? 'rgba(16, 185, 129, 0.42)' : 'rgba(239, 68, 68, 0.42)'
  }));

  candleSeries.setData(candleData);
  volumeSeries.setData(volumeData);
  applyChartOverlays();
  applyOscillatorPanes();
  chartInstance.timeScale().fitContent();

  const last = candles[candles.length - 1];
  if (dom.ohlcBar) dom.ohlcBar.textContent = formatOhlcText(last, last?.volume);
}

let scDisclaimerStarted = false;
let scTourStarted = false;
let scDataStarted = false;
let scLastGateNotice = '';

function isScreenerAdminAuthed() {
  return isAuthorizedAdminUser(state.user || getScreenerUser());
}

function isAdminGateEnforced() {
  return Boolean(CONFIG.ADMIN_MODE) && isScreenerFirebaseConfigured();
}

function isAdminGateLocked() {
  return isAdminGateEnforced() && !isScreenerAdminAuthed();
}

function setAdminGateChecking(checking) {
  document.documentElement.classList.toggle('admin-gate-checking', Boolean(checking));
  if (checking) {
    document.querySelector('main.widget')?.setAttribute('inert', '');
  }
}

function clearScreenerChartData() {
  try {
    candleSeries?.setData([]);
    volumeSeries?.setData([]);
  } catch {
    // Abaikan jika chart belum siap
  }
}

function lockAdminGate(initialMsg = '', isSuccess = false) {
  if (!isAdminGateEnforced()) return;
  document.documentElement.classList.remove('admin-gate-checking');
  document.documentElement.classList.add('admin-gate-locked');
  document.querySelector('main.widget')?.setAttribute('inert', '');
  unsubscribeScreenerSnapshot();
  unsubscribeUniverseConfig();
  scDataStarted = false;
  state.user = null;
  state.snapshot = null;
  state.universeConfig = null;
  state.selectedTicker = '';
  state.selectedMeta = null;
  state.selectedCandles = [];
  state.selectedQuote = null;
  state.selectedAnalysis = null;
  state.chartReqSeq++;
  state.isScanning = false;
  state.scanAbort = true;
  clearScreenerChartData();
  if (isDisclaimerOpen()) closeDisclaimerModal();
  if (isTourOpen()) closeTour({ markDone: false, restoreFocus: false });
  if (dom.universeModal?.classList.contains('open')) closeUniverseModal();
  renderAll();
  syncAdminAuthUI();
  openAuthModal(initialMsg, isSuccess);
}

function unlockAdminGateAndStart() {
  document.documentElement.classList.remove('admin-gate-checking', 'admin-gate-locked');
  document.querySelector('main.widget')?.removeAttribute('inert');
  scLastGateNotice = '';
  syncAdminAuthUI();
  if (!scDisclaimerStarted) {
    scDisclaimerStarted = true;
    initDisclaimer({ onModalChange: syncModalOpenClass, bindEscape: false });
  }
  if (!scTourStarted) {
    scTourStarted = true;
    initTour({ mode: 'admin', page: 'screener', auto: false, onModalChange: syncModalOpenClass });
  }
  if (!scDataStarted) {
    scDataStarted = true;
    if (isScreenerFirebaseConfigured()) {
      subscribeUniverseConfig((cfg) => {
        if (isAdminGateLocked()) return;
        state.universeConfig = cfg || null;
        updateHeaderMeta();
      }).catch((err) => console.warn('subscribeUniverseConfig error:', err));
    }
    void subscribeCurrentSnapshot();
  }
}

async function loadTickerChart(ticker, { scrollToChart = false } = {}) {
  if (isAdminGateLocked()) return;
  const code = normalizeTickerCode(ticker);
  if (!code) return;
  const seq = ++state.chartReqSeq;
  state.selectedTicker = code;

  // Prefer snapshot metadata if present
  const snapItem = getSnapshotItems().find((it) => it.t === code);
  const meta = snapItem
    ? { ticker: snapItem.t, name: snapItem.n, sector: snapItem.sec }
    : getStockMeta(code);
  state.selectedMeta = meta;

  renderChartHeader(meta, snapItem || null);
  renderList(); // highlight selected row/card

  if (scrollToChart && window.innerWidth < 860 && dom.chartCard) {
    dom.chartCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  if (!isYahooProxyConfigured()) {
    showChartOverlayMessage('Koneksi data harga belum aktif — chart live tidak tersedia.');
    renderTechnicalDetails(null);
    return;
  }

  const tfCfg = TIMEFRAME_CONFIG[state.chartTf] || TIMEFRAME_CONFIG['1d'];
  showChartOverlayMessage(`Memuat chart ${code} (${tfCfg.label})...`);
  if (dom.chartMeta) dom.chartMeta.textContent = `Memuat data (${tfCfg.label})...`;

  try {
    const res = await fetchYahooChart(toYahooIdxSymbol(code), {
      range: tfCfg.chartRange,
      interval: tfCfg.yahooInterval
    });
    if (seq !== state.chartReqSeq) return; // stale request
    const candles = mergeCandlesWithVolume(res?.candles, res?.volume);
    if (!candles.length) {
      showChartOverlayMessage(`Data chart kosong untuk ${code}.`);
      renderTechnicalDetails(null);
      return;
    }

    state.selectedCandles = candles;
    state.selectedQuote = res?.quote || null;
    state.selectedAnalysis = analyzeCandlesTechnical(candles, res?.quote || {});

    if (res?.quote?.shortName && (!snapItem || snapItem.n === code)) {
      meta.name = res.quote.shortName;
      state.selectedMeta = meta;
    }

    renderChartHeader(meta, state.selectedAnalysis || res?.quote || snapItem);
    renderTechnicalDetails(state.selectedAnalysis);
    await renderCandlestickChart(candles, tfCfg.isIntraday);
    if (seq !== state.chartReqSeq) return;
    showChartOverlayMessage('');
    if (dom.chartMeta) {
      dom.chartMeta.textContent = `${code} · ${tfCfg.label} · ${candles.length} bar`;
    }
  } catch (err) {
    if (seq !== state.chartReqSeq) return;
    console.warn('loadTickerChart error:', err);
    showChartOverlayMessage(`Gagal memuat chart ${code} (${err?.message || 'cek koneksi proxy'}).`);
    if (dom.chartMeta) dom.chartMeta.textContent = 'Gagal memuat chart';
    renderTechnicalDetails(null);
  }
}

function selectTicker(ticker, { loadChart = true, scrollToChart = false } = {}) {
  const code = normalizeTickerCode(ticker);
  if (!code) return;
  state.selectedTicker = code;
  if (loadChart) {
    loadTickerChart(code, { scrollToChart });
  } else {
    renderList();
  }
}

function renderAll() {
  syncSegmentedButtons();
  updateHeaderMeta();
  renderKpis();
  renderList();
}

function csvCell(val) {
  const s = String(val ?? '');
  return `"${s.replace(/"/g, '""')}"`;
}

function exportFilteredCsv() {
  const rows = getFilteredSortedItems();
  if (!rows.length) {
    showToast('Tidak ada data untuk diekspor.');
    return;
  }
  const header = ['Ticker', 'Nama', 'Sektor', 'Timeframe', 'Harga', 'Change_%', 'Rating', 'Skor', 'RSI_14', 'Vol_Ratio', 'Vol_Spike', 'Breakout_20', 'Breakdown_20', 'Golden_Cross', 'Pivot_P', 'Pivot_R1', 'Pivot_S1'];
  const lines = [header.map(csvCell).join(',')];
  for (const it of rows) {
    lines.push([
      it.t, it.n, it.sec, it.tf || state.snapTf,
      it.p, it.chg, it.rl || getRatingMeta(it.rk).label, it.sc,
      it.rsi ?? '', it.vr ?? '',
      it.vs ? 'Ya' : 'Tidak', it.bo20 ? 'Ya' : 'Tidak', it.bd20 ? 'Ya' : 'Tidak', it.gc ? 'Ya' : 'Tidak',
      it.pv?.p ?? '', it.pv?.r1 ?? '', it.pv?.s1 ?? ''
    ].map(csvCell).join(','));
  }
  const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `screener-${state.universe}-${state.snapTf}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  showToast(`CSV diunduh (${rows.length} emiten).`);
}

async function subscribeCurrentSnapshot() {
  if (isAdminGateLocked()) return;
  const docId = `${state.universe}_${state.snapTf}`;
  const cached = readSnapCache(docId);
  state.snapshot = cached || null;
  renderAll();

  if (cached?.items?.length && !state.selectedTicker) {
    selectTicker(cached.items[0].t, { loadChart: true });
  }

  if (!isScreenerFirebaseConfigured()) {
    setStatus('Mode langsung (tanpa Firestore).');
    if (!state.selectedTicker) selectTicker('BBCA', { loadChart: true });
    return;
  }

  setStatus(`Sinkronisasi snapshot ${UNIVERSE_LABELS[state.universe]} (${TIMEFRAME_CONFIG[state.snapTf]?.label})...`);
  try {
    await subscribeScreenerSnapshot(
      docId,
      (data) => {
        if (isAdminGateLocked() || docId !== `${state.universe}_${state.snapTf}`) return;
        state.snapshot = data && Array.isArray(data.items) ? data : null;
        if (state.snapshot) writeSnapCache(docId, state.snapshot);
        renderAll();
        if (state.snapshot?.items?.length) {
          setStatus(`Snapshot ${UNIVERSE_LABELS[state.universe]} · ${TIMEFRAME_CONFIG[state.snapTf]?.label} aktif (${state.snapshot.items.length} emiten).`);
          if (!state.selectedTicker) {
            selectTicker(state.snapshot.items[0].t, { loadChart: true });
          }
        } else {
          setStatus(`Snapshot ${UNIVERSE_LABELS[state.universe]} · ${TIMEFRAME_CONFIG[state.snapTf]?.label} belum tersedia.`);
          if (!state.selectedTicker) {
            selectTicker('BBCA', { loadChart: true });
          }
        }
      },
      (err) => {
        console.warn('subscribeScreenerSnapshot error:', err);
        setStatus('Gagal membaca snapshot Firestore.');
      }
    );
  } catch (err) {
    console.warn('subscribeScreenerSnapshot init error:', err);
    setStatus('Gagal terhubung ke Firestore.');
    if (!state.selectedTicker) selectTicker('BBCA', { loadChart: true });
  }
}

function bindEvents() {
  document.querySelectorAll('[data-universe]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.universe;
      if (!next || next === state.universe) return;
      state.universe = next;
      state.selectedTicker = '';
      subscribeCurrentSnapshot();
    });
  });

  document.querySelectorAll('[data-snap-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.snapTf;
      if (!next || next === state.snapTf) return;
      state.snapTf = next;
      state.chartTf = next;
      syncSegmentedButtons();
      subscribeCurrentSnapshot();
      if (state.selectedTicker) loadTickerChart(state.selectedTicker);
    });
  });

  document.querySelectorAll('[data-chart-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.chartTf;
      if (!next || next === state.chartTf) return;
      state.chartTf = next;
      syncSegmentedButtons();
      if (state.selectedTicker) loadTickerChart(state.selectedTicker);
    });
  });

  document.querySelectorAll('[data-ov]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.ov;
      if (!key) return;
      state.overlays[key] = !state.overlays[key];
      syncSegmentedButtons();
      applyChartOverlays();
    });
  });

  document.querySelectorAll('[data-osc]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const key = btn.dataset.osc;
      if (!key) return;
      state.oscillators[key] = !state.oscillators[key];
      syncSegmentedButtons();
      applyOscillatorPanes();
    });
  });

  dom.refreshChartBtn?.addEventListener('click', () => {
    if (state.selectedTicker) {
      loadTickerChart(state.selectedTicker);
      showToast(`Memuat ulang ${state.selectedTicker}...`);
    }
  });

  dom.quickForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = dom.quickInput?.value || '';
    const code = normalizeTickerCode(raw);
    if (!code) {
      showToast('Masukkan kode saham IDX yang valid (contoh: ADRO).');
      return;
    }
    if (dom.quickInput) dom.quickInput.value = code;
    selectTicker(code, { loadChart: true, scrollToChart: true });
  });

  dom.toggleDetailBtn?.addEventListener('click', () => {
    state.detailOpen = !state.detailOpen;
    if (dom.detailPanel) dom.detailPanel.hidden = !state.detailOpen;
    dom.toggleDetailBtn.setAttribute('aria-expanded', String(state.detailOpen));
    dom.toggleDetailBtn.textContent = state.detailOpen ? 'Sembunyikan Rincian Indikator' : 'Tampilkan Rincian Indikator';
  });

  dom.searchInput?.addEventListener('input', () => {
    state.search = dom.searchInput.value || '';
    renderList();
  });

  dom.sectorSelect?.addEventListener('change', () => {
    state.sector = dom.sectorSelect.value || '';
    renderList();
  });

  dom.signalFilter?.addEventListener('change', () => {
    state.signal = dom.signalFilter.value || '';
    renderList();
  });

  dom.sortSelect?.addEventListener('change', () => {
    state.sort = dom.sortSelect.value || 'score_desc';
    renderList();
  });

  dom.ratingChips?.addEventListener('click', (e) => {
    const chip = e.target.closest('.sc-chip');
    if (!chip) return;
    state.rating = chip.dataset.rating || '';
    renderKpis();
    renderList();
  });

  document.querySelectorAll('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const v = btn.dataset.view === 'cards' ? 'cards' : 'table';
      state.viewMode = v;
      syncSegmentedButtons();
      renderList();
    });
  });

  document.querySelectorAll('[data-sort-col]').forEach((th) => {
    th.addEventListener('click', () => {
      const col = th.dataset.sortCol;
      if (col === 't') state.sort = 'ticker_asc';
      else if (col === 'p' || col === 'chg') state.sort = state.sort === 'chg_desc' ? 'chg_asc' : 'chg_desc';
      else if (col === 'sc') state.sort = state.sort === 'score_desc' ? 'score_asc' : 'score_desc';
      else if (col === 'rsi') state.sort = state.sort === 'rsi_asc' ? 'rsi_desc' : 'rsi_asc';
      else if (col === 'vr') state.sort = 'vr_desc';
      if (dom.sortSelect) dom.sortSelect.value = state.sort;
      renderList();
    });
  });

  const onRowClick = (e) => {
    if (e.target.closest('a')) return;
    const row = e.target.closest('[data-select-ticker]');
    if (!row) return;
    selectTicker(row.dataset.selectTicker, { loadChart: true, scrollToChart: true });
  };
  dom.tableBody?.addEventListener('click', onRowClick);
  dom.cardsGrid?.addEventListener('click', onRowClick);
  dom.cardsGrid?.addEventListener('keydown', (e) => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const card = e.target.closest('[data-select-ticker]');
    if (!card) return;
    e.preventDefault();
    selectTicker(card.dataset.selectTicker, { loadChart: true, scrollToChart: true });
  });

  // Fallback logo emiten jika CDN Stockbit gagal dimuat (capture phase karena event error tidak bubble)
  document.addEventListener('error', (e) => {
    const img = e.target;
    if (!(img instanceof HTMLImageElement) || !img.dataset.logoFallback) return;
    const parent = img.parentNode;
    if (parent) parent.textContent = img.dataset.logoFallback;
  }, true);

  dom.exportCsvBtn?.addEventListener('click', exportFilteredCsv);

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isAdminGateLocked()) return;
      if (isDisclaimerOpen()) {
        closeDisclaimerModal();
        return;
      }
      if (isTourOpen()) {
        closeTour({ markDone: false });
        return;
      }
      if (dom.authModal?.classList.contains('open')) {
        closeAuthModal();
        return;
      }
      if (dom.universeModal?.classList.contains('open')) {
        closeUniverseModal();
        return;
      }
    }
  });
}

function applyAdminMode() {
  document.body.classList.add('role-admin');
  dom.adminAuthBtn?.removeAttribute('hidden');
  dom.manageUniverseBtn?.removeAttribute('hidden');
  dom.runScanBtn?.removeAttribute('hidden');
}

function syncAdminAuthUI() {
  const authed = isScreenerAdminAuthed();
  dom.adminAuthBtn?.classList.toggle('is-authed', authed);
  if (dom.adminAuthBtn) {
    dom.adminAuthBtn.title = authed
      ? `Admin aktif: ${state.user.email || state.user.uid}`
      : 'Login Admin Firebase';
  }
  if (dom.authStateText) {
    dom.authStateText.textContent = authed
      ? `Aktif sebagai ${state.user.email || 'Admin'}`
      : 'Panel Admin • Stock Screener';
  }
  if (authed) {
    const email = String(state.user.email || '-');
    if (dom.authAvatar) dom.authAvatar.textContent = (email[0] || 'A').toUpperCase();
    if (dom.authUserEmail) dom.authUserEmail.textContent = email;
    if (dom.authUserUid) dom.authUserUid.textContent = String(state.user.uid || '-');
  }
  setAuthView(authed ? 'session' : state.authView === 'reset' ? 'reset' : 'login');
}

function setAuthView(view) {
  state.authView = view;
  const isLogin = view === 'login';
  const isReset = view === 'reset';
  const isSession = view === 'session';
  if (dom.authLoginView) dom.authLoginView.hidden = !isLogin;
  if (dom.authResetView) dom.authResetView.hidden = !isReset;
  if (dom.authSessionView) dom.authSessionView.hidden = !isSession;
  if (dom.authBackBtn) dom.authBackBtn.hidden = !isReset;
}

function showAuthAlert(el, msg, isSuccess = false) {
  if (!el) return;
  if (!msg) {
    el.hidden = true;
    el.textContent = '';
    el.classList.remove('is-success', 'is-error');
    return;
  }
  el.textContent = msg;
  el.classList.toggle('is-success', Boolean(isSuccess));
  el.classList.toggle('is-error', !isSuccess);
  el.hidden = false;
}

function openAuthModal(initialMsg = '', isSuccess = false) {
  if (!dom.authModal) return;
  showAuthAlert(dom.authAlert, initialMsg, isSuccess);
  showAuthAlert(dom.authResetAlert, '');
  setAuthView(isScreenerAdminAuthed() ? 'session' : 'login');
  dom.authModal.hidden = false;
  dom.authModal.classList.add('open');
  syncModalOpenClass();
  if (!isScreenerAdminAuthed()) {
    setTimeout(() => dom.authEmail?.focus(), 60);
  }
}

function closeAuthModal() {
  if (!dom.authModal || isAdminGateLocked()) return;
  dom.authModal.classList.remove('open');
  dom.authModal.hidden = true;
  syncModalOpenClass();
}

function getDefaultTickerCodes(key) {
  if (key === 'idx80') return DEFAULT_IDX80.map((x) => x.ticker);
  if (key === 'custom') return DEFAULT_CUSTOM_TICKERS.slice();
  return DEFAULT_LQ45.map((x) => x.ticker);
}

function loadEditUniverseTextarea(key) {
  state.editUniverseKey = ['lq45', 'idx80', 'custom'].includes(key) ? key : 'lq45';
  document.querySelectorAll('[data-edit-universe]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.editUniverse === state.editUniverseKey);
  });
  const cfgList = state.universeConfig && Array.isArray(state.universeConfig[state.editUniverseKey]) && state.universeConfig[state.editUniverseKey].length
    ? state.universeConfig[state.editUniverseKey]
    : getDefaultTickerCodes(state.editUniverseKey);
  if (dom.universeTextarea) {
    dom.universeTextarea.value = cfgList.join(', ');
  }
  updateUniverseEditCount();
  if (dom.universeModalMsg) {
    dom.universeModalMsg.hidden = true;
    dom.universeModalMsg.textContent = '';
  }
}

function updateUniverseEditCount() {
  const list = parseCustomTickerList(dom.universeTextarea?.value || '', MAX_UNIVERSE_TICKERS);
  if (dom.universeEditCount) dom.universeEditCount.textContent = String(list.length);
  return list;
}

function openUniverseModal() {
  if (!state.user) {
    showToast('Login Admin terlebih dahulu untuk mengelola daftar emiten.');
    openAuthModal();
    return;
  }
  loadEditUniverseTextarea(state.universe);
  if (dom.universeModal) {
    dom.universeModal.hidden = false;
    dom.universeModal.classList.add('open');
    syncModalOpenClass();
  }
}

function closeUniverseModal() {
  if (!dom.universeModal) return;
  dom.universeModal.classList.remove('open');
  dom.universeModal.hidden = true;
  syncModalOpenClass();
}

async function handleSaveUniverse() {
  if (!state.user) {
    openAuthModal();
    return;
  }
  const key = state.editUniverseKey;
  const parsed = parseCustomTickerList(dom.universeTextarea?.value || '', MAX_UNIVERSE_TICKERS);
  if (!parsed.length) {
    if (dom.universeModalMsg) {
      dom.universeModalMsg.textContent = 'Masukkan minimal 1 kode emiten IDX yang valid.';
      dom.universeModalMsg.hidden = false;
    }
    return;
  }
  const cur = state.universeConfig || {};
  const payload = {
    lq45: Array.isArray(cur.lq45) && cur.lq45.length ? cur.lq45 : getDefaultTickerCodes('lq45'),
    idx80: Array.isArray(cur.idx80) && cur.idx80.length ? cur.idx80 : getDefaultTickerCodes('idx80'),
    custom: Array.isArray(cur.custom) && cur.custom.length ? cur.custom : getDefaultTickerCodes('custom')
  };
  payload[key] = parsed;

  if (dom.saveUniverseBtn) dom.saveUniverseBtn.disabled = true;
  try {
    const saved = await saveUniverseConfig(payload);
    state.universeConfig = saved;
    showToast(`Daftar ${UNIVERSE_LABELS[key]} disimpan (${parsed.length} emiten).`);
    closeUniverseModal();
    updateHeaderMeta();
  } catch (err) {
    console.error('saveUniverseConfig error:', err);
    if (dom.universeModalMsg) {
      dom.universeModalMsg.textContent = `Gagal menyimpan: ${err?.message || 'periksa izin Firestore.'}`;
      dom.universeModalMsg.hidden = false;
    }
  } finally {
    if (dom.saveUniverseBtn) dom.saveUniverseBtn.disabled = false;
  }
}

function setScanProgress(visible, label = '', pct = 0) {
  if (!dom.progressCard) return;
  dom.progressCard.hidden = !visible;
  if (dom.progressLabel) dom.progressLabel.textContent = label;
  const safePct = Math.max(0, Math.min(100, Math.round(pct)));
  if (dom.progressPct) dom.progressPct.textContent = `${safePct}%`;
  if (dom.progressFill) dom.progressFill.style.width = `${safePct}%`;
}

function delay(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function fetchTickerSummaryWithRetry(entry, timeframe) {
  const tfCfg = TIMEFRAME_CONFIG[timeframe] || TIMEFRAME_CONFIG['1d'];
  const symbol = toYahooIdxSymbol(entry.ticker);
  if (!symbol) return null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetchYahooChart(symbol, { range: tfCfg.scanRange, interval: tfCfg.yahooInterval });
      const candles = mergeCandlesWithVolume(res?.candles, res?.volume);
      if (!candles.length) return null;
      const summary = summarizeForSnapshot(entry, res?.quote || {}, candles, timeframe);
      if (summary) return summary;
    } catch (err) {
      if (attempt === 0) await delay(280);
    }
  }
  return null;
}

async function runBatchScanAndPublish() {
  if (state.isScanning) return;
  if (!isScreenerFirebaseConfigured()) {
    showToast('Firebase belum dikonfigurasi.');
    return;
  }
  if (!isYahooProxyConfigured()) {
    showToast('YAHOO_PROXY_URL belum diisi di config.js.');
    return;
  }
  if (!state.user) {
    showToast('Silakan login Admin terlebih dahulu untuk Scan & Publish.');
    openAuthModal();
    return;
  }

  const universe = state.universe;
  const tf = state.snapTf;
  const docId = `${universe}_${tf}`;
  const entries = resolveUniverseEntries(universe, state.universeConfig);
  if (!entries.length) {
    showToast('Daftar emiten kosong.');
    return;
  }

  state.isScanning = true;
  state.scanAbort = false;
  if (dom.runScanBtn) dom.runScanBtn.disabled = true;
  if (dom.manageUniverseBtn) dom.manageUniverseBtn.disabled = true;
  if (dom.cancelScanBtn) dom.cancelScanBtn.hidden = false;

  const total = entries.length;
  const results = [];
  let done = 0;
  let failed = 0;
  const CONCURRENCY = 4;

  setScanProgress(true, `Memindai ${UNIVERSE_LABELS[universe]} · ${tf.toUpperCase()} (0/${total})...`, 0);
  setStatus(`Memindai ${total} emiten ${UNIVERSE_LABELS[universe]} (${tf.toUpperCase()})...`);

  try {
    for (let i = 0; i < total; i += CONCURRENCY) {
      if (state.scanAbort) break;
      const chunk = entries.slice(i, i + CONCURRENCY);
      const batchOut = await Promise.all(chunk.map((entry) => fetchTickerSummaryWithRetry(entry, tf)));
      for (const item of batchOut) {
        done++;
        if (item) results.push(item);
        else failed++;
      }
      const pct = (done / total) * 100;
      setScanProgress(
        true,
        `Memindai ${UNIVERSE_LABELS[universe]} · ${tf.toUpperCase()} (${done}/${total} · gagal ${failed})...`,
        pct
      );
      if (i + CONCURRENCY < total && !state.scanAbort) {
        await delay(150);
      }
    }

    if (state.scanAbort) {
      showToast(`Pemindaian dibatalkan (${results.length} berhasil).`);
      setStatus(`Pemindaian dibatalkan.`);
      return;
    }

    if (!results.length) {
      showToast('Tidak ada data emiten yang berhasil diambil dari server data harga.');
      setStatus('Scan gagal: 0 hasil.');
      return;
    }

    // Sort default by technical score descending
    results.sort((a, b) => (b.sc ?? -999) - (a.sc ?? -999));

    const payload = {
      universe,
      timeframe: tf,
      updatedAtMs: Date.now(),
      updatedAtIso: new Date().toISOString(),
      updatedBy: state.user.email || state.user.uid,
      totalRequested: total,
      totalSuccess: results.length,
      totalFailed: failed,
      stats: computeSnapshotStats(results),
      items: results
    };

    setScanProgress(true, `Menyimpan snapshot ${docId} ke Firestore (${results.length} emiten)...`, 99);
    await saveScreenerSnapshot(docId, payload);
    writeSnapCache(docId, payload);
    state.snapshot = payload;
    renderAll();

    if (results.length && !state.selectedTicker) {
      selectTicker(results[0].t, { loadChart: true });
    }

    const msg = `Snapshot ${UNIVERSE_LABELS[universe]} (${tf.toUpperCase()}) dipublikasikan: ${results.length}/${total} emiten${failed ? `, ${failed} gagal` : ''}.`;
    showToast(msg);
    setStatus(msg);
  } catch (err) {
    console.error('Batch scan error:', err);
    showToast(`Gagal publish snapshot: ${err?.message || 'error tidak dikenal'}`);
    setStatus('Gagal mempublikasikan snapshot.');
  } finally {
    state.isScanning = false;
    state.scanAbort = false;
    if (dom.runScanBtn) dom.runScanBtn.disabled = false;
    if (dom.manageUniverseBtn) dom.manageUniverseBtn.disabled = false;
    if (dom.cancelScanBtn) dom.cancelScanBtn.hidden = true;
    setTimeout(() => {
      if (!state.isScanning) setScanProgress(false);
    }, 1200);
  }
}

function bindAdminEvents() {
  dom.adminAuthBtn?.addEventListener('click', openAuthModal);
  dom.closeAuthBtn?.addEventListener('click', closeAuthModal);
  dom.authModal?.addEventListener('click', (e) => {
    if (e.target === dom.authModal && !isAdminGateLocked()) closeAuthModal();
  });

  dom.authTogglePwdBtn?.addEventListener('click', () => {
    if (!dom.authPassword) return;
    const isPwd = dom.authPassword.type === 'password';
    dom.authPassword.type = isPwd ? 'text' : 'password';
    dom.authTogglePwdBtn.setAttribute('aria-checked', String(isPwd));
  });

  dom.authForgotBtn?.addEventListener('click', () => {
    if (dom.authResetEmail && dom.authEmail?.value) {
      dom.authResetEmail.value = dom.authEmail.value.trim();
    }
    showAuthAlert(dom.authResetAlert, '');
    setAuthView('reset');
  });

  dom.authBackBtn?.addEventListener('click', () => {
    showAuthAlert(dom.authAlert, '');
    setAuthView('login');
  });

  dom.authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = dom.authEmail?.value.trim() || '';
    const pwd = dom.authPassword?.value || '';
    const remember = Boolean(dom.authRemember?.checked);
    if (!email || !pwd) {
      showAuthAlert(dom.authAlert, 'Email/username dan password wajib diisi.');
      return;
    }
    scLastGateNotice = '';
    showAuthAlert(dom.authAlert, '');
    if (dom.authSubmitBtn) {
      dom.authSubmitBtn.disabled = true;
      dom.authSubmitBtn.classList.add('is-loading');
    }
    try {
      const user = await signInScreenerAdmin(email, pwd, { remember });
      state.user = user;
      if (dom.authPassword) dom.authPassword.value = '';
      unlockAdminGateAndStart();
      showToast('Login Admin berhasil.');
      closeAuthModal();
    } catch (err) {
      const msg = formatScreenerAuthError(err, 'Login gagal.');
      if (err?.code === ADMIN_UNAUTHORIZED_CODE) scLastGateNotice = msg;
      showAuthAlert(dom.authAlert, msg);
    } finally {
      if (dom.authSubmitBtn) {
        dom.authSubmitBtn.disabled = false;
        dom.authSubmitBtn.classList.remove('is-loading');
      }
    }
  });

  dom.authResetForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const email = dom.authResetEmail?.value.trim() || '';
    if (!email) {
      showAuthAlert(dom.authResetAlert, 'Masukkan email atau username Admin.');
      return;
    }
    showAuthAlert(dom.authResetAlert, '');
    if (dom.authResetSubmitBtn) {
      dom.authResetSubmitBtn.disabled = true;
      dom.authResetSubmitBtn.classList.add('is-loading');
    }
    try {
      await sendScreenerPasswordReset(email);
      showAuthAlert(dom.authResetAlert, 'Tautan reset password telah dikirim jika email terdaftar.', true);
    } catch (err) {
      showAuthAlert(dom.authResetAlert, formatScreenerAuthError(err, 'Gagal mengirim reset password.'));
    } finally {
      if (dom.authResetSubmitBtn) {
        dom.authResetSubmitBtn.disabled = false;
        dom.authResetSubmitBtn.classList.remove('is-loading');
      }
    }
  });

  dom.authCopyUidBtn?.addEventListener('click', async () => {
    const uid = String(state.user?.uid || '');
    if (!uid) return;
    try {
      await navigator.clipboard.writeText(uid);
      showToast('UID Admin disalin.');
    } catch {
      showToast('Tidak dapat menyalin UID.');
    }
  });

  dom.authLogoutBtn?.addEventListener('click', async () => {
    scLastGateNotice = '';
    try {
      await signOutScreenerAdmin();
      if (isAdminGateEnforced()) {
        lockAdminGate('', false);
      } else {
        closeAuthModal();
      }
      showToast('Logout Admin berhasil.');
    } catch (err) {
      showToast(`Gagal logout: ${err?.message || ''}`);
    }
  });

  dom.manageUniverseBtn?.addEventListener('click', openUniverseModal);
  dom.closeUniverseBtn?.addEventListener('click', closeUniverseModal);
  dom.cancelUniverseBtn?.addEventListener('click', closeUniverseModal);
  dom.universeModal?.addEventListener('click', (e) => {
    if (e.target === dom.universeModal) closeUniverseModal();
  });

  document.querySelectorAll('[data-edit-universe]').forEach((btn) => {
    btn.addEventListener('click', () => loadEditUniverseTextarea(btn.dataset.editUniverse));
  });

  dom.universeTextarea?.addEventListener('input', updateUniverseEditCount);

  dom.resetUniverseBtn?.addEventListener('click', () => {
    const defaults = getDefaultTickerCodes(state.editUniverseKey);
    if (dom.universeTextarea) dom.universeTextarea.value = defaults.join(', ');
    updateUniverseEditCount();
    if (dom.universeModalMsg) {
      dom.universeModalMsg.textContent = `Diisi ulang ke bawaan (${defaults.length} emiten). Klik "Simpan Daftar" untuk menyimpan ke Firestore.`;
      dom.universeModalMsg.hidden = false;
    }
  });

  dom.saveUniverseBtn?.addEventListener('click', handleSaveUniverse);

  dom.runScanBtn?.addEventListener('click', runBatchScanAndPublish);
  dom.cancelScanBtn?.addEventListener('click', () => {
    state.scanAbort = true;
    showToast('Menghentikan pemindaian...');
  });
}


async function init() {
  initTheme();
  applyAppVersion();
  applyAdminMode();
  bindAdminEvents();
  updateMarketNotice();
  syncSegmentedButtons();
  bindEvents();
  initPWA({ showToast, onModalChange: syncModalOpenClass });

  if (isAdminGateEnforced()) {
    setAdminGateChecking(true);
    try {
      await initScreenerAuth((user, meta = {}) => {
        state.authReady = true;
        if (user && isAuthorizedAdminUser(user)) {
          state.user = user;
          unlockAdminGateAndStart();
        } else {
          state.user = null;
          if (meta?.unauthorized) {
            scLastGateNotice = meta.message || getAdminUnauthorizedMessage();
            lockAdminGate(scLastGateNotice, false);
          } else {
            lockAdminGate(scLastGateNotice, false);
          }
        }
      });
    } catch (err) {
      console.warn('Screener auth init error:', err);
      state.authReady = true;
      scLastGateNotice = 'Gagal memverifikasi sesi Admin Firebase. Periksa koneksi internet lalu muat ulang atau masuk kembali.';
      lockAdminGate(scLastGateNotice, false);
    }
    return;
  }

  document.documentElement.classList.remove('admin-gate-checking', 'admin-gate-locked');
  document.querySelector('main.widget')?.removeAttribute('inert');
  unlockAdminGateAndStart();
}

init();
