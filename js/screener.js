import { CONFIG, STORAGE_KEYS } from './config.js';
import {
  isYahooProxyConfigured,
  fetchYahooChart,
  ensureLightweightCharts
} from './api.js';
import {
  escapeHtml,
  safeUrl,
  formatPrice,
  formatVolume,
  buildStockbitLogoUrl,
  buildYahooFinanceUrl
} from './utils.js';
import { initDisclaimer, isDisclaimerOpen, closeDisclaimerModal } from './disclaimer.js';
import { initPWA } from './pwa.js';
import {
  normalizeIdxTicker,
  buildYahooIdxSymbol,
  extractCandlesFromYahooJson,
  aggregateWeeklyCandles,
  buildScreenerRecordFromYahoo,
  buildLineOverlaySeries
} from './screener-engine.js';

const THEME_KEY = STORAGE_KEYS.theme || 'dti_theme';
const CACHE_KEY = STORAGE_KEYS.screenerCache || 'dti_screener_cache_v1';
const BOOKMARKS_KEY = STORAGE_KEYS.screenerBookmarks || 'dti_screener_bookmarks_v1';

const state = {
  universe: [],
  universeMap: new Map(),
  records: [],
  customRecords: new Map(), // ticker -> record (Cek Bebas)
  candlesCache: new Map(),  // ticker -> raw daily candles array (in-memory session)
  chartRange: 'ytd',
  chartHidden: false,
  bookmarks: new Set(),
  sourceMode: 'pending',    // 'eod' | 'cache' | 'live' | 'pending'
  marketDate: null,
  generatedAt: null,
  timeframe: '1d',
  search: '',
  ratingFilter: 'All',
  sectorFilter: 'All',
  tierFilter: 'All',
  minValueIdr: 0,
  sortMode: 'score_desc',
  preset: 'All',
  scanning: false,
  cancelScanRequested: false,
  activeDetailTicker: null,
  detailTimeframe: '1d',
  detailTab: 'overview',
  chartInstance: null,
  chartLoadedTicker: null,
  showMaOverlay: true
};

const dom = {};
let toastTimer = null;

function cacheDom() {
  const ids = [
    'scWidgetTop', 'themeBtn', 'themeColorMeta', 'statusText', 'modeBadge',
    'lookupForm', 'lookupInput', 'lookupSubmitBtn',
    'kpiTotal', 'kpiStrongBuy', 'kpiBuy', 'kpiNeutral', 'kpiSell',
    'distSbuy', 'distBuy', 'distNeut', 'distSell', 'distSsell',
    'scanTop20Btn', 'scanCoreBtn', 'scanAllBtn', 'cancelScanBtn',
    'reloadJsonBtn', 'exportJsonBtn',
    'scanProgressWrap', 'scanProgressText', 'scanProgressPct', 'scanProgressFill',
    'searchInput', 'ratingFilter', 'sectorFilter', 'tierFilter', 'liqFilter',
    'sortSelect', 'resultCountText', 'resetFilterBtn',
    'emptyStateBox', 'emptyTitle', 'emptyDesc', 'emptyScanTop20Btn', 'emptyScanAllBtn',
    'tableWrap', 'tableBody', 'cardList',
    'detailModal', 'detailLogoBox', 'detailModalTitle', 'detailModalSub',
    'detailBookmarkBtn', 'closeDetailBtn', 'detailPrice', 'detailChange',
    'detailMetaDate', 'detailGaugeGrid', 'detailChartLabel', 'loadChartBtn',
    'toggleMaBtn', 'toggleChartVisBtn', 'chartRangeBar', 'detailChartMount', 'detailTabContent',
    'detailCalcLink', 'detailShareCardBtn', 'detailCopyBtn', 'detailRefreshBtn', 'detailYahooLink',
    'toast'
  ];
  ids.forEach((id) => {
    dom[id] = document.getElementById(id);
  });
}

function showToast(msg, duration = 2600) {
  if (!dom.toast) return;
  dom.toast.textContent = msg;
  dom.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('show'), duration);
}

function initTheme() {
  let saved = 'dark';
  try {
    saved = localStorage.getItem(THEME_KEY) || 'dark';
  } catch {
    saved = 'dark';
  }
  applyTheme(saved);
  dom.themeBtn?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    applyTheme(cur === 'dark' ? 'light' : 'dark');
    if (state.activeDetailTicker && state.chartLoadedTicker === state.activeDetailTicker) {
      renderDetailChart(state.activeDetailTicker);
    }
  });
}

function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {}
  if (dom.themeColorMeta) {
    dom.themeColorMeta.setAttribute('content', t === 'light' ? '#ffffff' : '#111827');
  }
}

function syncModalOpenClass() {
  const open = dom.detailModal?.classList.contains('open') ||
    document.getElementById('iosInstallModal')?.classList.contains('open') ||
    isDisclaimerOpen();
  document.body.classList.toggle('modal-open', Boolean(open));
}

function loadBookmarks() {
  try {
    const raw = JSON.parse(localStorage.getItem(BOOKMARKS_KEY) || '[]');
    state.bookmarks = new Set(Array.isArray(raw) ? raw.filter(Boolean) : []);
  } catch {
    state.bookmarks = new Set();
  }
}

function saveBookmarks() {
  try {
    localStorage.setItem(BOOKMARKS_KEY, JSON.stringify([...state.bookmarks]));
  } catch {}
}

function toggleBookmark(ticker) {
  const tk = normalizeIdxTicker(ticker);
  if (!tk) return;
  if (state.bookmarks.has(tk)) {
    state.bookmarks.delete(tk);
    showToast(`${tk} dihapus dari tersimpan.`);
  } else {
    state.bookmarks.add(tk);
    showToast(`${tk} disimpan ke favorit lokal.`);
  }
  saveBookmarks();
  renderAll();
  if (state.activeDetailTicker === tk) syncDetailBookmarkBtn(tk);
}

function formatIdrCompact(val) {
  if (!Number.isFinite(val) || val <= 0) return '-';
  if (val >= 1e12) return `Rp ${(val / 1e12).toFixed(2)} T`;
  if (val >= 1e9) return `Rp ${(val / 1e9).toFixed(1)} M`;
  if (val >= 1e6) return `Rp ${(val / 1e6).toFixed(0)} Jt`;
  return `Rp ${Math.round(val).toLocaleString('id-ID')}`;
}

function formatWibDateTime(isoStr) {
  if (!isoStr) return '';
  const dt = new Date(isoStr);
  if (Number.isNaN(dt.getTime())) return String(isoStr);
  try {
    return new Intl.DateTimeFormat('id-ID', {
      timeZone: 'Asia/Jakarta',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    }).format(dt) + ' WIB';
  } catch {
    return dt.toLocaleString('id-ID');
  }
}

function ratingClass(rating) {
  switch (rating) {
    case 'Strong Buy': return 'sbuy';
    case 'Buy': return 'buy';
    case 'Sell': return 'sell';
    case 'Strong Sell': return 'ssell';
    default: return 'neut';
  }
}

function formatChg(pct) {
  if (!Number.isFinite(pct)) return '-';
  return `${pct > 0 ? '+' : ''}${pct.toFixed(2)}%`;
}

function chgClass(pct) {
  if (!Number.isFinite(pct) || pct === 0) return 'sc-flat';
  return pct > 0 ? 'sc-up' : 'sc-down';
}

function buildLogoHtml(ticker) {
  const safeTk = escapeHtml(ticker);
  const url = safeUrl(buildStockbitLogoUrl({ Ticker: ticker, Market: 'IDX' }));
  if (!url) return safeTk.slice(0, 4);
  return `<img src="${escapeHtml(url)}" alt="${safeTk}" loading="lazy" onerror="const p=this.parentNode;if(p)p.textContent='${safeTk.slice(0, 4)}';" />`;
}

function getAllRecords() {
  const map = new Map();
  for (const r of state.records) {
    if (r && r.ticker) map.set(r.ticker, r);
  }
  for (const [tk, r] of state.customRecords.entries()) {
    map.set(tk, r);
  }
  return [...map.values()];
}

function getRecord(ticker) {
  return state.customRecords.get(ticker) || state.records.find((r) => r.ticker === ticker) || null;
}

function getTfData(rec, tf = state.timeframe) {
  if (!rec || !rec.timeframes) return null;
  return rec.timeframes[tf] || rec.timeframes['1d'] || null;
}

function buildSignalTags(rec, tfData) {
  const tags = [];
  if (rec.isCustom) tags.push({ label: 'Bebas', cls: 'custom' });
  if (rec.flags?.breakout20d) tags.push({ label: 'Breakout 20H', cls: 'bull' });
  if (rec.flags?.volumeSpike) tags.push({ label: `Vol ${rec.volRatio?.toFixed(1) || ''}x`, cls: 'info' });
  if (tfData?.flags?.freshGoldenCross) tags.push({ label: 'Fresh GC', cls: 'bull' });
  else if (tfData?.flags?.goldenCross) tags.push({ label: 'GC', cls: 'bull' });
  else if (tfData?.flags?.deathCross) tags.push({ label: 'DC', cls: 'bear' });
  if (tfData?.flags?.macdBullCross) tags.push({ label: 'MACD↑', cls: 'bull' });
  if (tfData?.flags?.macdBearCross) tags.push({ label: 'MACD↓', cls: 'bear' });
  if (tfData?.flags?.rsiOversold) tags.push({ label: 'Oversold', cls: 'bull' });
  if (tfData?.flags?.rsiOverbought) tags.push({ label: 'Overbought', cls: 'bear' });
  if (rec.flags?.near52wHigh) tags.push({ label: '52W High', cls: 'info' });
  return tags;
}

function setStatusUI() {
  if (!dom.modeBadge || !dom.statusText) return;
  dom.modeBadge.className = 'sc-mode-badge';
  const totalCount = getAllRecords().length;
  const datePart = state.marketDate ? `Data ${state.marketDate}` : '';
  const updPart = state.generatedAt ? `update ${formatWibDateTime(state.generatedAt)}` : '';

  if (state.sourceMode === 'eod') {
    dom.modeBadge.classList.add('is-eod');
    dom.modeBadge.textContent = 'EOD JSON';
    dom.statusText.textContent = [datePart, updPart, `${totalCount} saham`].filter(Boolean).join(' · ');
  } else if (state.sourceMode === 'live') {
    dom.modeBadge.classList.add('is-live');
    dom.modeBadge.textContent = 'Live Scan';
    dom.statusText.textContent = [datePart, updPart, `${totalCount} saham`].filter(Boolean).join(' · ');
  } else if (state.sourceMode === 'cache') {
    dom.modeBadge.classList.add('is-live');
    dom.modeBadge.textContent = 'Cache Browser';
    dom.statusText.textContent = [datePart, updPart, `${totalCount} saham`].filter(Boolean).join(' · ');
  } else {
    dom.modeBadge.classList.add('is-pending');
    dom.modeBadge.textContent = 'Menunggu';
    dom.statusText.textContent = totalCount > 0
      ? `${totalCount} hasil Cek Bebas · snapshot kurasi belum terisi`
      : 'Snapshot EOD belum terisi — gunakan Scan Kurasi atau Cek 1 Ticker Bebas';
  }
}

function populateSectorFilter() {
  if (!dom.sectorFilter) return;
  const prev = dom.sectorFilter.value || 'All';
  const sectors = new Set();
  state.universe.forEach((u) => { if (u.sector) sectors.add(u.sector); });
  getAllRecords().forEach((r) => { if (r.sector) sectors.add(r.sector); });
  const sorted = [...sectors].sort((a, b) => a.localeCompare(b, 'id'));
  dom.sectorFilter.innerHTML =
    '<option value="All">Semua Sektor</option>' +
    sorted.map((s) => `<option value="${escapeHtml(s)}">${escapeHtml(s)}</option>`).join('');
  dom.sectorFilter.value = sorted.includes(prev) ? prev : 'All';
}

function saveBrowserCache(mode = 'cache') {
  try {
    const payload = {
      sourceMode: mode,
      generatedAt: state.generatedAt || new Date().toISOString(),
      marketDate: state.marketDate || null,
      items: state.records
    };
    localStorage.setItem(CACHE_KEY, JSON.stringify(payload));
  } catch {}
}

function loadBrowserCache() {
  try {
    const raw = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
    if (raw && Array.isArray(raw.items) && raw.items.length > 0) {
      return raw;
    }
  } catch {}
  return null;
}

async function fetchUniverse() {
  try {
    const res = await fetch('./data/idx-universe.json', { cache: 'no-cache' });
    if (!res.ok) return;
    const json = await res.json();
    const list = Array.isArray(json.items) ? json.items : [];
    state.universe = list;
    state.universeMap = new Map(list.map((u) => [u.ticker, u]));
    populateSectorFilter();
  } catch {}
}

async function loadSnapshotJson({ preferRemote = false } = {}) {
  try {
    const res = await fetch(`./data/screener-idx.json?_=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error('JSON not found');
    const data = await res.json();
    if (data && data.status !== 'pending' && Array.isArray(data.items) && data.items.length > 0) {
      state.records = data.items;
      state.sourceMode = 'eod';
      state.marketDate = data.marketDate || data.items[0]?.marketDate || null;
      state.generatedAt = data.generatedAt || null;
      populateSectorFilter();
      renderAll();
      return true;
    }
  } catch {}

  if (!preferRemote) {
    const cached = loadBrowserCache();
    if (cached) {
      state.records = cached.items;
      state.sourceMode = 'cache';
      state.marketDate = cached.marketDate || cached.items[0]?.marketDate || null;
      state.generatedAt = cached.generatedAt || null;
      populateSectorFilter();
      renderAll();
      return true;
    }
  }

  state.sourceMode = 'pending';
  renderAll();
  return false;
}

async function fetchRawYahooJson(yahooSymbol) {
  if (!isYahooProxyConfigured()) {
    throw new Error('YAHOO_PROXY_URL belum dikonfigurasi di js/config.js');
  }
  const base = String(CONFIG.YAHOO_PROXY_URL).trim().replace(/\/+$/, '');
  const url = `${base}/?symbol=${encodeURIComponent(yahooSymbol)}&range=1y&interval=1d`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 14000);
  try {
    const res = await fetch(url, { cache: 'no-store', signal: controller.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

async function scanSingleTicker(tickerInput, { isCustom = false } = {}) {
  const tk = normalizeIdxTicker(tickerInput);
  if (!tk) throw new Error('Format kode saham tidak valid (contoh: BBCA, BRPT).');
  const metaInfo = state.universeMap.get(tk) || null;
  const rawJson = await fetchRawYahooJson(buildYahooIdxSymbol(tk));
  const { candles } = extractCandlesFromYahooJson(rawJson);
  state.candlesCache.set(tk, candles);

  const info = metaInfo
    ? { ...metaInfo, isCustom: false }
    : { ticker: tk, name: null, sector: 'Bebas / Kustom', tier: 'Bebas', isCustom: Boolean(isCustom) };
  return buildScreenerRecordFromYahoo(rawJson, info);
}

function setScanButtonsBusy(busy) {
  state.scanning = busy;
  [dom.scanTop20Btn, dom.scanCoreBtn, dom.scanAllBtn, dom.emptyScanTop20Btn, dom.emptyScanAllBtn, dom.reloadJsonBtn]
    .forEach((btn) => { if (btn) btn.disabled = busy; });
  if (dom.cancelScanBtn) dom.cancelScanBtn.hidden = !busy;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function runCuratedScan(targetMode = 'all') {
  if (state.scanning) return;
  if (!isYahooProxyConfigured()) {
    showToast('YAHOO_PROXY_URL belum diatur di js/config.js.');
    return;
  }
  if (!state.universe.length) {
    await fetchUniverse();
  }
  let targets = state.universe;
  if (targetMode === 'top20') targets = state.universe.slice(0, 20);
  else if (targetMode === 'core') targets = state.universe.filter((u) => u.tier === 'Core');

  if (!targets.length) {
    showToast('Daftar emiten kurasi kosong.');
    return;
  }

  state.cancelScanRequested = false;
  setScanButtonsBusy(true);
  if (dom.scanProgressWrap) dom.scanProgressWrap.hidden = false;

  const total = targets.length;
  const resultsMap = new Map(state.records.map((r) => [r.ticker, r]));
  let done = 0;
  let failed = 0;
  let idx = 0;
  const CONCURRENCY = 3;

  const updateProgress = (curTicker = '') => {
    const pct = Math.round((done / total) * 100);
    if (dom.scanProgressFill) dom.scanProgressFill.style.width = `${pct}%`;
    if (dom.scanProgressPct) dom.scanProgressPct.textContent = `${pct}%`;
    if (dom.scanProgressText) {
      dom.scanProgressText.textContent = curTicker
        ? `Memindai ${done}/${total} (${curTicker})${failed ? ` · ${failed} gagal` : ''}`
        : `Selesai ${done}/${total}${failed ? ` · ${failed} gagal` : ''}`;
    }
  };

  updateProgress(targets[0].ticker);

  const worker = async () => {
    while (idx < targets.length && !state.cancelScanRequested) {
      const item = targets[idx++];
      try {
        const rec = await scanSingleTicker(item.ticker, { isCustom: false });
        resultsMap.set(rec.ticker, rec);
        state.marketDate = rec.marketDate || state.marketDate;
      } catch {
        failed += 1;
      } finally {
        done += 1;
        updateProgress(item.ticker);
        if (done % 5 === 0 || done === total) {
          state.records = [...resultsMap.values()];
          state.sourceMode = 'live';
          state.generatedAt = new Date().toISOString();
          renderAll();
        }
        await sleep(220);
      }
    }
  };

  await Promise.all(Array.from({ length: CONCURRENCY }, () => worker()));

  state.records = [...resultsMap.values()];
  state.sourceMode = 'live';
  state.generatedAt = new Date().toISOString();
  saveBrowserCache('cache');
  populateSectorFilter();
  renderAll();
  setScanButtonsBusy(false);

  if (state.cancelScanRequested) {
    showToast(`Pemindaian dihentikan (${done - failed} berhasil disimpan ke cache).`);
  } else {
    showToast(`Selesai scan ${done - failed}/${total} emiten${failed ? ` (${failed} gagal)` : ''}.`);
  }
  setTimeout(() => {
    if (!state.scanning && dom.scanProgressWrap) dom.scanProgressWrap.hidden = true;
  }, 2400);
}

async function handleLookupSubmit(rawValue) {
  const tk = normalizeIdxTicker(rawValue);
  if (!tk) {
    showToast('Masukkan kode saham IDX yang valid (mis. BRPT, BUMI).');
    dom.lookupInput?.focus();
    return;
  }

  if (dom.lookupSubmitBtn) {
    dom.lookupSubmitBtn.disabled = true;
    dom.lookupSubmitBtn.textContent = 'Memuat...';
  }
  try {
    const inUniverse = state.universeMap.has(tk);
    const rec = await scanSingleTicker(tk, { isCustom: !inUniverse });
    if (inUniverse) {
      const rest = state.records.filter((r) => r.ticker !== tk);
      state.records = [rec, ...rest];
      saveBrowserCache('cache');
    } else {
      state.customRecords.set(tk, rec);
    }
    populateSectorFilter();
    renderAll();
    openDetailModal(tk);
    showToast(`Data teknikal ${tk} berhasil diperbarui.`);
  } catch (err) {
    showToast(`Gagal cek ${tk}: ${err?.message || 'error'}`);
  } finally {
    if (dom.lookupSubmitBtn) {
      dom.lookupSubmitBtn.disabled = false;
      dom.lookupSubmitBtn.textContent = 'Cek Teknikal';
    }
  }
}

function getFilteredAndSorted() {
  const q = state.search.trim().toLowerCase();
  const tf = state.timeframe;

  const list = getAllRecords().filter((rec) => {
    const tfData = getTfData(rec, tf);
    if (!tfData) return false;

    if (q) {
      const hay = `${rec.ticker} ${rec.name || ''} ${rec.sector || ''}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }

    if (state.sectorFilter !== 'All' && rec.sector !== state.sectorFilter) return false;

    if (state.tierFilter === 'Core' && rec.tier !== 'Core') return false;
    if (state.tierFilter === 'Likuid' && rec.tier !== 'Likuid') return false;
    if (state.tierFilter === 'Saved' && !state.bookmarks.has(rec.ticker)) return false;
    if (state.tierFilter === 'Custom' && !rec.isCustom) return false;

    if (state.minValueIdr > 0 && (rec.valueIdr || 0) < state.minValueIdr) return false;

    const r = tfData.summary.rating;
    if (state.ratingFilter === 'BuyOrStrong' && r !== 'Buy' && r !== 'Strong Buy') return false;
    else if (state.ratingFilter === 'SellOrStrong' && r !== 'Sell' && r !== 'Strong Sell') return false;
    else if (
      state.ratingFilter !== 'All' &&
      state.ratingFilter !== 'BuyOrStrong' &&
      state.ratingFilter !== 'SellOrStrong' &&
      r !== state.ratingFilter
    ) {
      return false;
    }

    switch (state.preset) {
      case 'StrongBuy': return r === 'Strong Buy';
      case 'VolSpike': return Boolean(rec.flags?.volumeSpike);
      case 'RsiOversold': return Boolean(tfData.flags?.rsiOversold);
      case 'RsiOverbought': return Boolean(tfData.flags?.rsiOverbought);
      case 'Breakout20': return Boolean(rec.flags?.breakout20d);
      case 'GoldenCross': return Boolean(tfData.flags?.goldenCross);
      case 'MacdBullCross': return Boolean(tfData.flags?.macdBullCross);
      case 'AboveMa200': return Boolean(tfData.flags?.aboveMa200);
      case 'Near52wHigh': return Boolean(rec.flags?.near52wHigh);
      default: return true;
    }
  });

  const numOr = (v, fallback) => (Number.isFinite(v) ? v : fallback);
  list.sort((a, b) => {
    const ta = getTfData(a, tf);
    const tb = getTfData(b, tf);
    switch (state.sortMode) {
      case 'score_asc': return (ta?.summary?.score ?? 0) - (tb?.summary?.score ?? 0);
      case 'chg_desc': return numOr(b.changePct, -999) - numOr(a.changePct, -999);
      case 'chg_asc': return numOr(a.changePct, 999) - numOr(b.changePct, 999);
      case 'rsi_asc': return numOr(ta?.metrics?.rsi, 999) - numOr(tb?.metrics?.rsi, 999);
      case 'rsi_desc': return numOr(tb?.metrics?.rsi, -999) - numOr(ta?.metrics?.rsi, -999);
      case 'vol_desc': return numOr(b.volRatio, -1) - numOr(a.volRatio, -1);
      case 'val_desc': return numOr(b.valueIdr, -1) - numOr(a.valueIdr, -1);
      case 'ticker_asc': return a.ticker.localeCompare(b.ticker);
      case 'score_desc':
      default:
        return (tb?.summary?.score ?? 0) - (ta?.summary?.score ?? 0) || (b.valueIdr || 0) - (a.valueIdr || 0);
    }
  });

  return list;
}

function renderSummaryKpis() {
  const all = getAllRecords();
  let sbuy = 0, buy = 0, neut = 0, sell = 0, ssell = 0;
  for (const rec of all) {
    const r = getTfData(rec)?.summary?.rating;
    if (r === 'Strong Buy') sbuy += 1;
    else if (r === 'Buy') buy += 1;
    else if (r === 'Neutral') neut += 1;
    else if (r === 'Sell') sell += 1;
    else if (r === 'Strong Sell') ssell += 1;
  }
  const total = all.length;
  if (dom.kpiTotal) dom.kpiTotal.textContent = String(total);
  if (dom.kpiStrongBuy) dom.kpiStrongBuy.textContent = String(sbuy);
  if (dom.kpiBuy) dom.kpiBuy.textContent = String(buy);
  if (dom.kpiNeutral) dom.kpiNeutral.textContent = String(neut);
  if (dom.kpiSell) dom.kpiSell.textContent = String(sell + ssell);

  const pct = (n) => (total > 0 ? `${(n / total) * 100}%` : '0%');
  if (dom.distSbuy) dom.distSbuy.style.width = pct(sbuy);
  if (dom.distBuy) dom.distBuy.style.width = pct(buy);
  if (dom.distNeut) dom.distNeut.style.width = pct(neut);
  if (dom.distSell) dom.distSell.style.width = pct(sell);
  if (dom.distSsell) dom.distSsell.style.width = pct(ssell);

  document.querySelectorAll('[data-kpi-rating]').forEach((el) => {
    el.classList.toggle('is-active', el.dataset.kpiRating === state.ratingFilter);
  });
}

function renderTableAndCards(items) {
  const totalAll = getAllRecords().length;
  if (dom.resultCountText) {
    dom.resultCountText.textContent = `Menampilkan ${items.length} dari ${totalAll} saham (${state.timeframe.toUpperCase()})`;
  }

  if (totalAll === 0) {
    if (dom.emptyStateBox) dom.emptyStateBox.hidden = false;
    if (dom.emptyTitle) dom.emptyTitle.textContent = 'Snapshot EOD Belum Terisi';
    if (dom.tableWrap) dom.tableWrap.hidden = true;
    if (dom.cardList) dom.cardList.hidden = true;
    return;
  }

  if (items.length === 0) {
    if (dom.emptyStateBox) dom.emptyStateBox.hidden = false;
    if (dom.emptyTitle) dom.emptyTitle.textContent = 'Tidak Ada Emiten Cocok dengan Filter';
    if (dom.emptyDesc) dom.emptyDesc.textContent = 'Coba longgarkan filter sektor, likuiditas, atau reset preset sinyal teknikal.';
    if (dom.tableWrap) dom.tableWrap.hidden = true;
    if (dom.cardList) dom.cardList.hidden = true;
    return;
  }

  if (dom.emptyStateBox) dom.emptyStateBox.hidden = true;
  if (dom.tableWrap) dom.tableWrap.hidden = false;
  if (dom.cardList) dom.cardList.hidden = false;

  // Desktop Table
  dom.tableBody.innerHTML = items.map((rec) => {
    const tf = getTfData(rec);
    const rCls = ratingClass(tf.summary.rating);
    const tags = buildSignalTags(rec, tf).slice(0, 3);
    const saved = state.bookmarks.has(rec.ticker);
    const calcHref = `./kalkulator?ticker=${encodeURIComponent(rec.ticker)}&price=${encodeURIComponent(rec.price || '')}`;
    return `
      <tr data-open-ticker="${escapeHtml(rec.ticker)}">
        <td>
          <div class="sc-ticker-cell">
            <button type="button" class="sc-star-btn ${saved ? 'is-saved' : ''}" data-star-ticker="${escapeHtml(rec.ticker)}" title="Simpan favorit">${saved ? '★' : '☆'}</button>
            <div class="sc-logo-box">${buildLogoHtml(rec.ticker)}</div>
            <div class="sc-ticker-meta">
              <div class="sc-ticker-code">${escapeHtml(rec.ticker)}</div>
              <div class="sc-ticker-name" title="${escapeHtml(rec.name || '')}">${escapeHtml(rec.name || rec.sector)}</div>
            </div>
          </div>
        </td>
        <td class="num"><strong>${escapeHtml(formatPrice(rec.price, '-', 'IDR'))}</strong></td>
        <td class="num ${chgClass(rec.changePct)}"><strong>${escapeHtml(formatChg(rec.changePct))}</strong></td>
        <td class="center">
          <span class="sc-rating ${rCls}">${escapeHtml(tf.summary.rating)}</span>
          <div class="sc-mini-bns">
            <span class="sc-up">${tf.summary.buy}B</span>
            <span class="sc-flat">${tf.summary.neutral}N</span>
            <span class="sc-down">${tf.summary.sell}S</span>
          </div>
        </td>
        <td class="center"><span class="sc-rating ${ratingClass(tf.maSummary.rating)}">${tf.maSummary.buy}/${tf.maSummary.neutral}/${tf.maSummary.sell}</span></td>
        <td class="center"><span class="sc-rating ${ratingClass(tf.oscSummary.rating)}">${tf.oscSummary.buy}/${tf.oscSummary.neutral}/${tf.oscSummary.sell}</span></td>
        <td class="num ${tf.flags.rsiOversold ? 'sc-up' : tf.flags.rsiOverbought ? 'sc-down' : ''}">${tf.metrics.rsi !== null ? tf.metrics.rsi.toFixed(1) : '-'}</td>
        <td class="num ${tf.metrics.macd !== null && tf.metrics.macdSignal !== null ? (tf.metrics.macd > tf.metrics.macdSignal ? 'sc-up' : 'sc-down') : ''}">${tf.metrics.macd !== null ? tf.metrics.macd.toFixed(2) : '-'}</td>
        <td class="num ${rec.flags?.volumeSpike ? 'sc-up' : ''}">${rec.volRatio !== null ? `${rec.volRatio.toFixed(2)}x` : '-'}</td>
        <td class="num">${escapeHtml(formatIdrCompact(rec.valueIdr))}</td>
        <td>
          <div class="sc-tag-list">${tags.map((t) => `<span class="sc-tag ${t.cls}">${escapeHtml(t.label)}</span>`).join('') || '<span class="sc-flat">—</span>'}</div>
        </td>
        <td class="center">
          <div class="sc-row-actions">
            <button type="button" class="sc-mini-btn" data-open-ticker="${escapeHtml(rec.ticker)}">Detail</button>
            <a class="sc-mini-btn" href="${calcHref}" data-stop-row>Kalk</a>
            ${rec.isCustom ? `<button type="button" class="sc-mini-btn del" data-remove-custom="${escapeHtml(rec.ticker)}" title="Hapus dari daftar">✕</button>` : ''}
          </div>
        </td>
      </tr>
    `;
  }).join('');

  // Mobile Cards
  dom.cardList.innerHTML = items.map((rec) => {
    const tf = getTfData(rec);
    const rCls = ratingClass(tf.summary.rating);
    const tags = buildSignalTags(rec, tf).slice(0, 4);
    const saved = state.bookmarks.has(rec.ticker);
    return `
      <article class="sc-card" data-open-ticker="${escapeHtml(rec.ticker)}">
        <div class="sc-card-top">
          <div class="sc-ticker-cell" style="min-width:0">
            <button type="button" class="sc-star-btn ${saved ? 'is-saved' : ''}" data-star-ticker="${escapeHtml(rec.ticker)}" aria-label="Simpan favorit">${saved ? '★' : '☆'}</button>
            <div class="sc-logo-box">${buildLogoHtml(rec.ticker)}</div>
            <div class="sc-ticker-meta">
              <div class="sc-ticker-code">${escapeHtml(rec.ticker)} <span class="sc-rating ${rCls}">${escapeHtml(tf.summary.rating)}</span></div>
              <div class="sc-ticker-name">${escapeHtml(rec.name || rec.sector)}</div>
            </div>
          </div>
          <div class="sc-card-price-col">
            <div class="sc-card-price">${escapeHtml(formatPrice(rec.price, '-', 'IDR'))}</div>
            <div class="sc-card-chg ${chgClass(rec.changePct)}">${escapeHtml(formatChg(rec.changePct))}</div>
          </div>
        </div>
        <div class="sc-card-metrics">
          <div class="sc-metric-box"><span>MA (B/N/S)</span><strong>${tf.maSummary.buy}/${tf.maSummary.neutral}/${tf.maSummary.sell}</strong></div>
          <div class="sc-metric-box"><span>Osc (B/N/S)</span><strong>${tf.oscSummary.buy}/${tf.oscSummary.neutral}/${tf.oscSummary.sell}</strong></div>
          <div class="sc-metric-box"><span>RSI (14)</span><strong class="${tf.flags.rsiOversold ? 'sc-up' : tf.flags.rsiOverbought ? 'sc-down' : ''}">${tf.metrics.rsi !== null ? tf.metrics.rsi.toFixed(1) : '-'}</strong></div>
          <div class="sc-metric-box"><span>Vol ×</span><strong class="${rec.flags?.volumeSpike ? 'sc-up' : ''}">${rec.volRatio !== null ? `${rec.volRatio.toFixed(2)}x` : '-'}</strong></div>
        </div>
        <div class="sc-card-foot">
          <div class="sc-tag-list" style="max-width:none">${tags.map((t) => `<span class="sc-tag ${t.cls}">${escapeHtml(t.label)}</span>`).join('') || `<span class="sc-tag">${escapeHtml(rec.sector)}</span>`}</div>
          <span style="font-size:0.68rem;color:var(--text-muted)">${escapeHtml(formatIdrCompact(rec.valueIdr))}</span>
        </div>
      </article>
    `;
  }).join('');
}

function renderAll() {
  setStatusUI();
  renderSummaryKpis();
  const filtered = getFilteredAndSorted();
  renderTableAndCards(filtered);
}

// ==============================================================================
// Detail Modal Bottom Sheet
// ==============================================================================

function syncDetailBookmarkBtn(ticker) {
  if (!dom.detailBookmarkBtn) return;
  const saved = state.bookmarks.has(ticker);
  dom.detailBookmarkBtn.classList.toggle('is-saved', saved);
  dom.detailBookmarkBtn.textContent = saved ? '★' : '☆';
}

function renderDetailGauges(tf) {
  const mk = (title, s) => {
    const pos = Math.max(4, Math.min(96, ((s.score + 100) / 200) * 100));
    return `
      <div class="sc-gauge-card">
        <div class="sc-gauge-title">${escapeHtml(title)}</div>
        <span class="sc-rating ${ratingClass(s.rating)}">${escapeHtml(s.rating)}</span>
        <div class="sc-gauge-meter"><div class="sc-gauge-marker" style="left:${pos}%"></div></div>
        <div class="sc-gauge-counts">
          <span class="sc-up">Beli ${s.buy}</span> · <span>Net ${s.neutral}</span> · <span class="sc-down">Jual ${s.sell}</span>
        </div>
      </div>
    `;
  };
  dom.detailGaugeGrid.innerHTML =
    mk('Keseluruhan', tf.summary) +
    mk('Moving Averages', tf.maSummary) +
    mk('Oscillators', tf.oscSummary);
}

function renderDetailTabContent(rec, tf) {
  const tab = state.detailTab;
  if (tab === 'ma') {
    dom.detailTabContent.innerHTML = `
      <table class="sc-ind-table">
        <thead><tr><th>Indikator</th><th class="num">Nilai</th><th class="num">vs Harga</th><th class="num">Aksi</th></tr></thead>
        <tbody>
          ${tf.maRows.map((row) => {
            const actCls = row.action === 'N/A' ? 'NA' : row.action;
            const actLbl = row.action === 'Buy' ? 'Beli' : row.action === 'Sell' ? 'Jual' : row.action === 'Neutral' ? 'Netral' : 'N/A';
            const diffStr = row.diffPct !== null ? `${row.diffPct > 0 ? '+' : ''}${row.diffPct.toFixed(2)}%` : '-';
            return `<tr>
              <td><strong>${escapeHtml(row.label)}</strong></td>
              <td class="num">${row.value !== null ? escapeHtml(formatPrice(row.value, '-', 'IDR')) : '-'}</td>
              <td class="num ${row.diffPct !== null ? chgClass(row.diffPct) : ''}">${escapeHtml(diffStr)}</td>
              <td class="num"><span class="sc-action-label ${actCls}">${actLbl}</span></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;
    return;
  }

  if (tab === 'osc') {
    dom.detailTabContent.innerHTML = `
      <table class="sc-ind-table">
        <thead><tr><th>Indikator</th><th class="num">Nilai</th><th>Keterangan</th><th class="num">Aksi</th></tr></thead>
        <tbody>
          ${tf.oscRows.map((row) => {
            const actCls = row.action === 'N/A' ? 'NA' : row.action;
            const actLbl = row.action === 'Buy' ? 'Beli' : row.action === 'Sell' ? 'Jual' : row.action === 'Neutral' ? 'Netral' : 'N/A';
            return `<tr>
              <td><strong>${escapeHtml(row.label)}</strong></td>
              <td class="num">${escapeHtml(row.display)}</td>
              <td style="font-size:0.7rem;color:var(--text-muted)">${escapeHtml(row.note)}</td>
              <td class="num"><span class="sc-action-label ${actCls}">${actLbl}</span></td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
    `;
    return;
  }

  if (tab === 'pivot') {
    const pv = tf.pivots;
    if (!pv) {
      dom.detailTabContent.innerHTML = '<p style="font-size:0.78rem;color:var(--text-muted);padding:10px 0">Data pivot belum mencukupi.</p>';
      return;
    }
    const levels = [
      ['R3', pv.r3], ['R2', pv.r2], ['R1', pv.r1],
      ['Pivot (P)', pv.p],
      ['S1', pv.s1], ['S2', pv.s2], ['S3', pv.s3]
    ];
    dom.detailTabContent.innerHTML = `
      <table class="sc-ind-table">
        <thead><tr><th>Level Pivot Klasik</th><th class="num">Harga</th><th class="num">Jarak %</th></tr></thead>
        <tbody>
          ${levels.map(([lbl, val]) => {
            const dist = val && rec.price ? ((val - rec.price) / rec.price) * 100 : null;
            const cls = lbl.startsWith('R') ? 'sc-down' : lbl.startsWith('S') ? 'sc-up' : '';
            return `<tr>
              <td><strong class="${cls}">${escapeHtml(lbl)}</strong></td>
              <td class="num">${escapeHtml(formatPrice(val, '-', 'IDR'))}</td>
              <td class="num ${dist !== null ? (dist >= 0 ? 'sc-up' : 'sc-down') : ''}">${dist !== null ? `${dist > 0 ? '+' : ''}${dist.toFixed(2)}%` : '-'}</td>
            </tr>`;
          }).join('')}
        </tbody>
      </table>
      <p style="font-size:0.68rem;color:var(--text-muted);margin-top:6px">Dihitung dari H/L/C candle sebelumnya (${state.detailTimeframe === '1w' ? 'mingguan' : 'harian'}).</p>
    `;
    return;
  }

  // Overview tab
  const r52Low = rec.low52w || 0;
  const r52High = rec.high52w || 0;
  const r52Pos = r52High > r52Low ? Math.max(0, Math.min(100, ((rec.price - r52Low) / (r52High - r52Low)) * 100)) : 50;
  const tags = buildSignalTags(rec, tf);

  dom.detailTabContent.innerHTML = `
    <div style="display:flex;flex-wrap:wrap;gap:5px;margin-bottom:10px">
      ${tags.map((t) => `<span class="sc-tag ${t.cls}">${escapeHtml(t.label)}</span>`).join('') || '<span class="sc-tag">Tidak ada sinyal khusus</span>'}
    </div>
    <div class="sc-kv-grid">
      <div class="sc-kv-item"><span>RSI (14)</span><strong>${tf.metrics.rsi !== null ? tf.metrics.rsi.toFixed(2) : '-'}</strong></div>
      <div class="sc-kv-item"><span>MACD (12,26,9)</span><strong>${tf.metrics.macd !== null ? tf.metrics.macd.toFixed(2) : '-'}</strong></div>
      <div class="sc-kv-item"><span>ADX (14)</span><strong>${tf.metrics.adx !== null ? tf.metrics.adx.toFixed(1) : '-'}</strong></div>
      <div class="sc-kv-item"><span>ATR (14)</span><strong>${tf.metrics.atr !== null ? `${formatPrice(tf.metrics.atr, '-', 'IDR')} (${tf.metrics.atrPct?.toFixed(1)}%)` : '-'}</strong></div>
      <div class="sc-kv-item"><span>Volume</span><strong>${escapeHtml(formatVolume(rec.volume))}</strong></div>
      <div class="sc-kv-item"><span>Rasio Vol (vs 20H)</span><strong>${rec.volRatio !== null ? `${rec.volRatio.toFixed(2)}x` : '-'}</strong></div>
      <div class="sc-kv-item"><span>Nilai Transaksi</span><strong>${escapeHtml(formatIdrCompact(rec.valueIdr))}</strong></div>
      <div class="sc-kv-item"><span>SMA 50 / 200</span><strong>${tf.metrics.sma50 ? Math.round(tf.metrics.sma50).toLocaleString('id-ID') : '-'} / ${tf.metrics.sma200 ? Math.round(tf.metrics.sma200).toLocaleString('id-ID') : '-'}</strong></div>
    </div>
    <div style="margin-top:12px;background:var(--bg-card-inner);border:1px solid var(--border);border-radius:var(--radius-sm);padding:9px 10px">
      <div style="display:flex;justify-content:space-between;font-size:0.68rem;color:var(--text-muted)">
        <span>Rentang 52 Minggu</span>
        <span>${escapeHtml(formatPrice(rec.price, '-', 'IDR'))}</span>
      </div>
      <div class="sc-range-bar"><div class="sc-range-dot" style="left:${r52Pos}%"></div></div>
      <div style="display:flex;justify-content:space-between;font-size:0.69rem;font-variant-numeric:tabular-nums">
        <span>Low: ${escapeHtml(formatPrice(r52Low, '-', 'IDR'))}</span>
        <span>High: ${escapeHtml(formatPrice(r52High, '-', 'IDR'))}</span>
      </div>
    </div>
  `;
}

function destroyDetailChart() {
  if (state.chartInstance) {
    try { state.chartInstance.remove(); } catch {}
    state.chartInstance = null;
  }
  state.chartLoadedTicker = null;
}


function applyChartTimeRange(chart, candles, rangeKey) {
  if (!chart || !Array.isArray(candles) || !candles.length) return;
  const key = String(rangeKey || 'ytd').toLowerCase();
  if (key === '1y' || key === 'all') {
    chart.timeScale().fitContent();
    return;
  }
  const last = candles[candles.length - 1];
  const lastStr = String(last.time || '');
  const lastDate = new Date(`${lastStr}T00:00:00Z`);
  if (Number.isNaN(lastDate.getTime())) {
    chart.timeScale().fitContent();
    return;
  }
  let fromDate = new Date(lastDate);
  if (key === '1d') {
    const startIdx = Math.max(0, candles.length - 2);
    chart.timeScale().setVisibleRange({ from: candles[startIdx].time, to: last.time });
    return;
  }
  if (key === '5d') fromDate.setUTCDate(fromDate.getUTCDate() - 7);
  else if (key === '1m') fromDate.setUTCMonth(fromDate.getUTCMonth() - 1);
  else if (key === '3m') fromDate.setUTCMonth(fromDate.getUTCMonth() - 3);
  else if (key === '6m') fromDate.setUTCMonth(fromDate.getUTCMonth() - 6);
  else if (key === 'ytd') fromDate = new Date(Date.UTC(lastDate.getUTCFullYear(), 0, 1));
  else {
    chart.timeScale().fitContent();
    return;
  }
  const fromIso = fromDate.toISOString().slice(0, 10);
  const firstCand = candles.find((c) => c.time >= fromIso) || candles[0];
  chart.timeScale().setVisibleRange({ from: firstCand.time, to: last.time });
}

async function generateTechnicalShareCardBlob(rec, tf) {
  const w = 1080;
  const h = 1080;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  // Background gradient
  const bg = ctx.createLinearGradient(0, 0, w, h);
  bg.addColorStop(0, '#0b1220');
  bg.addColorStop(1, '#111c33');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, w, h);

  // Subtle card frame
  ctx.strokeStyle = 'rgba(148, 163, 184, 0.22)';
  ctx.lineWidth = 2;
  ctx.strokeRect(48, 48, w - 96, h - 96);

  // Header brand
  ctx.fillStyle = '#38bdf8';
  ctx.font = '700 26px Inter, -apple-system, sans-serif';
  ctx.fillText('CEK TEKNIKAL · DAILY TRADING IDEAS', 88, 118);

  ctx.fillStyle = '#94a3b8';
  ctx.font = '500 22px Inter, -apple-system, sans-serif';
  ctx.fillText(`Timeframe: ${(state.detailTimeframe || '1d').toUpperCase()} · Data ${rec.marketDate || '-'}`, 88, 154);

  // Ticker & Company
  ctx.fillStyle = '#f8fafc';
  ctx.font = '800 84px Inter, -apple-system, sans-serif';
  ctx.fillText(String(rec.ticker || '-'), 88, 270);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '500 30px Inter, -apple-system, sans-serif';
  const sub = `${rec.name || rec.ticker} · ${rec.sector || 'IDX'}`.slice(0, 44);
  ctx.fillText(sub, 88, 316);

  // Price & Change
  ctx.fillStyle = '#ffffff';
  ctx.font = '800 72px Inter, -apple-system, sans-serif';
  ctx.fillText(formatPrice(rec.price, '-', 'IDR'), 88, 430);

  const chgVal = Number(rec.changePct);
  const chgColor = chgVal > 0 ? '#10b981' : chgVal < 0 ? '#ef4444' : '#94a3b8';
  ctx.fillStyle = chgColor;
  ctx.font = '700 38px Inter, -apple-system, sans-serif';
  ctx.fillText(formatChg(rec.changePct), 88, 480);

  // Overall Rating Pill
  const ratingText = String(tf?.summary?.rating || 'Neutral');
  const rColor = /Strong Buy/i.test(ratingText) ? '#10b981'
    : /Buy/i.test(ratingText) ? '#22c55e'
    : /Strong Sell/i.test(ratingText) ? '#ef4444'
    : /Sell/i.test(ratingText) ? '#f97316' : '#f59e0b';
  ctx.fillStyle = rColor;
  ctx.fillRect(88, 520, 320, 66);
  ctx.fillStyle = '#0b1220';
  ctx.font = '800 34px Inter, -apple-system, sans-serif';
  ctx.fillText(ratingText.toUpperCase(), 116, 565);

  ctx.fillStyle = '#cbd5e1';
  ctx.font = '600 28px Inter, -apple-system, sans-serif';
  ctx.fillText(`Beli ${tf?.summary?.buy ?? 0}  ·  Netral ${tf?.summary?.neutral ?? 0}  ·  Jual ${tf?.summary?.sell ?? 0}`, 435, 562);

  // Metric Grid (2x3)
  const metrics = [
    ['Moving Averages', `${tf?.maSummary?.rating || '-'} (${tf?.maSummary?.buy ?? 0}/${tf?.maSummary?.neutral ?? 0}/${tf?.maSummary?.sell ?? 0})`],
    ['Oscillators', `${tf?.oscSummary?.rating || '-'} (${tf?.oscSummary?.buy ?? 0}/${tf?.oscSummary?.neutral ?? 0}/${tf?.oscSummary?.sell ?? 0})`],
    ['RSI (14)', tf?.metrics?.rsi != null ? tf.metrics.rsi.toFixed(2) : '-'],
    ['MACD (12,26,9)', tf?.metrics?.macd != null ? tf.metrics.macd.toFixed(2) : '-'],
    ['ADX (14)', tf?.metrics?.adx != null ? tf.metrics.adx.toFixed(1) : '-'],
    ['Rasio Vol (vs 20H)', rec.volRatio != null ? `${rec.volRatio.toFixed(2)}x` : '-']
  ];

  metrics.forEach(([label, val], idx) => {
    const col = idx % 2;
    const row = Math.floor(idx / 2);
    const x = 88 + col * 462;
    const y = 630 + row * 116;
    ctx.fillStyle = 'rgba(30, 41, 59, 0.72)';
    ctx.fillRect(x, y, 440, 96);
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.18)';
    ctx.strokeRect(x, y, 440, 96);
    ctx.fillStyle = '#94a3b8';
    ctx.font = '500 22px Inter, -apple-system, sans-serif';
    ctx.fillText(label, x + 22, y + 36);
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 30px Inter, -apple-system, sans-serif';
    ctx.fillText(val, x + 22, y + 74);
  });

  // Footer
  ctx.fillStyle = '#64748b';
  ctx.font = '500 20px Inter, -apple-system, sans-serif';
  ctx.fillText('Bukan ajakan beli/jual. Analisis teknikal otomatis berbasis data Yahoo Finance.', 88, 1004);

  return new Promise((resolve) => canvas.toBlob((blob) => resolve(blob), 'image/png'));
}

async function renderDetailChart(ticker) {
  if (!dom.detailChartMount) return;
  dom.detailChartMount.textContent = 'Memuat candlestick & indikator...';
  if (dom.loadChartBtn) dom.loadChartBtn.disabled = true;

  try {
    let dailyCandles = state.candlesCache.get(ticker);
    if (!dailyCandles) {
      const rawJson = await fetchRawYahooJson(buildYahooIdxSymbol(ticker));
      const parsed = extractCandlesFromYahooJson(rawJson);
      dailyCandles = parsed.candles;
      state.candlesCache.set(ticker, dailyCandles);
    }

    const candles = state.detailTimeframe === '1w' ? aggregateWeeklyCandles(dailyCandles) : dailyCandles;
    if (!candles.length) throw new Error('Data candle kosong');

    const LWC = await ensureLightweightCharts();
    destroyDetailChart();

    const isLight = document.documentElement.getAttribute('data-theme') === 'light';
    const bgColor = isLight ? '#ffffff' : '#0b1220';
    const textColor = isLight ? '#334155' : '#cbd5e1';
    const gridColor = isLight ? 'rgba(15, 23, 42, 0.08)' : 'rgba(148, 163, 184, 0.1)';
    const borderColor = isLight ? '#e2e8f0' : '#263248';

    dom.detailChartMount.innerHTML = '';
    const chart = LWC.createChart(dom.detailChartMount, {
      autoSize: true,
      layout: {
        background: { type: LWC.ColorType.Solid, color: bgColor },
        textColor,
        attributionLogo: true,
        fontFamily: "'Inter', -apple-system, BlinkMacSystemFont, sans-serif"
      },
      grid: { vertLines: { color: gridColor }, horzLines: { color: gridColor } },
      rightPriceScale: { borderColor, scaleMargins: { top: 0.08, bottom: 0.24 } },
      timeScale: { borderColor, timeVisible: false },
      crosshair: { mode: LWC.CrosshairMode ? LWC.CrosshairMode.Normal : 0 }
    });

    const candleSeries = chart.addSeries(LWC.CandlestickSeries, {
      upColor: '#10b981',
      downColor: '#ef4444',
      borderVisible: false,
      wickUpColor: '#10b981',
      wickDownColor: '#ef4444'
    });
    candleSeries.setData(candles.map((c) => ({
      time: c.time, open: c.open, high: c.high, low: c.low, close: c.close
    })));

    const volSeries = chart.addSeries(LWC.HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: ''
    });
    volSeries.priceScale().applyOptions({ scaleMargins: { top: 0.8, bottom: 0 } });
    volSeries.setData(candles.map((c) => ({
      time: c.time,
      value: c.volume || 0,
      color: c.close >= c.open ? 'rgba(16, 185, 129, 0.4)' : 'rgba(239, 68, 68, 0.4)'
    })));

    if (state.showMaOverlay) {
      const addMA = (type, period, color) => {
        const data = buildLineOverlaySeries(candles, type, period);
        if (!data.length) return;
        const ls = chart.addSeries(LWC.LineSeries, {
          color, lineWidth: 1.5, priceLineVisible: false, lastValueVisible: false
        });
        ls.setData(data);
      };
      addMA('EMA', 20, '#38bdf8');
      addMA('SMA', 50, '#f59e0b');
      addMA('SMA', 200, '#a855f7');
    }

    applyChartTimeRange(chart, candles, state.chartRange || 'ytd');
    state.chartInstance = chart;
    state.chartLoadedTicker = ticker;
    if (dom.toggleMaBtn) {
      dom.toggleMaBtn.hidden = false;
      dom.toggleMaBtn.textContent = state.showMaOverlay ? 'Sembunyikan MA' : 'Tampilkan MA';
    }
    if (dom.toggleChartVisBtn) {
      dom.toggleChartVisBtn.hidden = false;
      dom.toggleChartVisBtn.textContent = state.chartHidden ? 'Tampilkan Lagi' : 'Sembunyikan Chart';
      dom.toggleChartVisBtn.dataset.chartHidden = state.chartHidden ? '1' : '0';
    }
    if (dom.chartRangeBar) {
      dom.chartRangeBar.hidden = false;
      dom.chartRangeBar.querySelectorAll('[data-chart-range]').forEach((b) => {
        b.classList.toggle('is-active', b.dataset.chartRange === (state.chartRange || 'ytd'));
      });
    }
    if (dom.detailChartMount) {
      dom.detailChartMount.classList.toggle('is-collapsed', !!state.chartHidden);
    }
    if (dom.loadChartBtn) dom.loadChartBtn.textContent = 'Muat Ulang Chart';
  } catch (err) {
    dom.detailChartMount.textContent = `Gagal memuat chart: ${err?.message || 'error'}`;
  } finally {
    if (dom.loadChartBtn) dom.loadChartBtn.disabled = false;
  }
}

function renderDetailModalBody() {
  const rec = getRecord(state.activeDetailTicker);
  if (!rec) return;
  const tf = getTfData(rec, state.detailTimeframe);
  if (!tf) return;

  dom.detailLogoBox.innerHTML = buildLogoHtml(rec.ticker);
  dom.detailModalTitle.innerHTML = `${escapeHtml(rec.ticker)} ${rec.isCustom ? '<span class="sc-tag custom">Bebas</span>' : ''}`;
  dom.detailModalSub.textContent = `${rec.name || rec.ticker} · ${rec.sector}`;
  dom.detailPrice.textContent = formatPrice(rec.price, '-', 'IDR');
  dom.detailChange.className = chgClass(rec.changePct);
  dom.detailChange.textContent = formatChg(rec.changePct);
  dom.detailMetaDate.textContent = `Data ${rec.marketDate || '-'} · ${state.detailTimeframe === '1w' ? 'Agregasi Mingguan (1W)' : 'Candle Harian (1D)'}`;
  syncDetailBookmarkBtn(rec.ticker);

  document.querySelectorAll('[data-detail-tf]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.detailTf === state.detailTimeframe);
  });
  document.querySelectorAll('[data-detail-tab]').forEach((b) => {
    b.classList.toggle('is-active', b.dataset.detailTab === state.detailTab);
  });

  renderDetailGauges(tf);
  renderDetailTabContent(rec, tf);

  if (dom.detailCalcLink) {
    dom.detailCalcLink.href = `./kalkulator?ticker=${encodeURIComponent(rec.ticker)}&price=${encodeURIComponent(rec.price || '')}`;
  }
  if (dom.detailYahooLink) {
    dom.detailYahooLink.href = safeUrl(buildYahooFinanceUrl(rec.yahooSymbol)) || 'https://finance.yahoo.com';
  }
}

function openDetailModal(ticker) {
  const rec = getRecord(ticker);
  if (!rec || !dom.detailModal) return;
  state.activeDetailTicker = ticker;
  state.detailTimeframe = state.timeframe;
  state.detailTab = 'overview';
  destroyDetailChart();
  state.chartHidden = false;
  if (dom.toggleMaBtn) dom.toggleMaBtn.hidden = true;
  if (dom.toggleChartVisBtn) dom.toggleChartVisBtn.hidden = true;
  if (dom.chartRangeBar) dom.chartRangeBar.hidden = true;
  dom.detailChartMount.classList.remove('is-collapsed');
  if (dom.loadChartBtn) dom.loadChartBtn.textContent = 'Tampilkan Chart';
  dom.detailChartMount.innerHTML = 'Klik <strong>Tampilkan Chart</strong> untuk memuat grafik candlestick interaktif.';

  renderDetailModalBody();
  dom.detailModal.classList.add('open');
  syncModalOpenClass();

  if (state.candlesCache.has(ticker)) {
    renderDetailChart(ticker);
  }
}

function closeDetailModal() {
  if (!dom.detailModal) return;
  dom.detailModal.classList.remove('open');
  destroyDetailChart();
  state.activeDetailTicker = null;
  syncModalOpenClass();
}

function buildCopySummary(rec) {
  const tf1d = getTfData(rec, '1d');
  const tf1w = getTfData(rec, '1w');
  const lines = [
    `[Folk Trader — Screener Teknikal IDX]`,
    `Emiten: ${rec.ticker} (${rec.name || '-'})`,
    `Harga: ${formatPrice(rec.price, '-', 'IDR')} (${formatChg(rec.changePct)}) · Data ${rec.marketDate || '-'}`,
    `Rating 1D: ${tf1d?.summary?.rating || '-'} (MA ${tf1d?.maSummary?.buy}/${tf1d?.maSummary?.neutral}/${tf1d?.maSummary?.sell} | Osc ${tf1d?.oscSummary?.buy}/${tf1d?.oscSummary?.neutral}/${tf1d?.oscSummary?.sell})`,
    `Rating 1W: ${tf1w?.summary?.rating || '-'} (Skor ${tf1w?.summary?.score ?? '-'})`,
    `RSI(14): ${tf1d?.metrics?.rsi ?? '-'} | MACD: ${tf1d?.metrics?.macd ?? '-'} | ADX: ${tf1d?.metrics?.adx ?? '-'}`,
    `Vol Ratio: ${rec.volRatio !== null ? `${rec.volRatio}x` : '-'} | Nilai Trx: ${formatIdrCompact(rec.valueIdr)}`
  ];
  if (tf1d?.pivots) {
    lines.push(`Pivot 1D: S1 ${formatPrice(tf1d.pivots.s1, '-', 'IDR')} | P ${formatPrice(tf1d.pivots.p, '-', 'IDR')} | R1 ${formatPrice(tf1d.pivots.r1, '-', 'IDR')}`);
  }
  lines.push(`*Indikatif rule-based dari Yahoo Finance, bukan rekomendasi beli/jual.`);
  return lines.join('\n');
}

function exportSnapshotJson() {
  if (!state.records.length) {
    showToast('Belum ada data kurasi untuk diekspor. Jalankan Scan terlebih dahulu.');
    return;
  }
  const payload = {
    schemaVersion: '1.0',
    source: 'yahoo-finance-eod',
    status: 'ready',
    generatedAt: state.generatedAt || new Date().toISOString(),
    marketDate: state.marketDate || state.records[0]?.marketDate || null,
    timeframe: '1d',
    totalUniverse: state.universe.length || state.records.length,
    processedCount: state.records.length,
    failedTickers: [],
    items: state.records
  };
  const blob = new Blob([JSON.stringify(payload, null, 2) + '\n'], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'screener-idx.json';
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    URL.revokeObjectURL(a.href);
    a.remove();
  }, 500);
  showToast('File screener-idx.json diunduh.');
}

function bindEvents() {
  dom.lookupForm?.addEventListener('submit', (e) => {
    e.preventDefault();
    handleLookupSubmit(dom.lookupInput?.value || '');
  });

  document.querySelectorAll('[data-quick-ticker]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tk = btn.dataset.quickTicker;
      if (dom.lookupInput) dom.lookupInput.value = tk;
      handleLookupSubmit(tk);
    });
  });

  dom.scanTop20Btn?.addEventListener('click', () => runCuratedScan('top20'));
  dom.emptyScanTop20Btn?.addEventListener('click', () => runCuratedScan('top20'));
  dom.scanCoreBtn?.addEventListener('click', () => runCuratedScan('core'));
  dom.scanAllBtn?.addEventListener('click', () => runCuratedScan('all'));
  dom.emptyScanAllBtn?.addEventListener('click', () => runCuratedScan('all'));
  dom.cancelScanBtn?.addEventListener('click', () => {
    state.cancelScanRequested = true;
    showToast('Menghentikan pemindaian...');
  });
  dom.reloadJsonBtn?.addEventListener('click', async () => {
    const ok = await loadSnapshotJson({ preferRemote: true });
    showToast(ok ? 'Snapshot JSON diperbarui.' : 'Snapshot ./data/screener-idx.json masih kosong.');
  });
  dom.exportJsonBtn?.addEventListener('click', exportSnapshotJson);

  dom.searchInput?.addEventListener('input', (e) => {
    state.search = e.target.value || '';
    renderAll();
  });

  document.querySelectorAll('[data-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.timeframe = btn.dataset.tf === '1w' ? '1w' : '1d';
      document.querySelectorAll('[data-tf]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderAll();
    });
  });

  dom.ratingFilter?.addEventListener('change', (e) => {
    state.ratingFilter = e.target.value;
    renderAll();
  });
  dom.sectorFilter?.addEventListener('change', (e) => {
    state.sectorFilter = e.target.value;
    renderAll();
  });
  dom.tierFilter?.addEventListener('change', (e) => {
    state.tierFilter = e.target.value;
    renderAll();
  });
  dom.liqFilter?.addEventListener('change', (e) => {
    state.minValueIdr = Number(e.target.value) || 0;
    renderAll();
  });
  dom.sortSelect?.addEventListener('change', (e) => {
    state.sortMode = e.target.value;
    renderAll();
  });

  document.querySelectorAll('[data-kpi-rating]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.ratingFilter = btn.dataset.kpiRating || 'All';
      if (dom.ratingFilter) dom.ratingFilter.value = state.ratingFilter;
      renderAll();
    });
  });

  document.querySelectorAll('[data-preset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.preset = btn.dataset.preset || 'All';
      document.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('is-active', b === btn));
      renderAll();
    });
  });

  dom.resetFilterBtn?.addEventListener('click', () => {
    state.search = '';
    state.ratingFilter = 'All';
    state.sectorFilter = 'All';
    state.tierFilter = 'All';
    state.minValueIdr = 0;
    state.preset = 'All';
    state.sortMode = 'score_desc';
    if (dom.searchInput) dom.searchInput.value = '';
    if (dom.ratingFilter) dom.ratingFilter.value = 'All';
    if (dom.sectorFilter) dom.sectorFilter.value = 'All';
    if (dom.tierFilter) dom.tierFilter.value = 'All';
    if (dom.liqFilter) dom.liqFilter.value = '0';
    if (dom.sortSelect) dom.sortSelect.value = 'score_desc';
    document.querySelectorAll('[data-preset]').forEach((b) => b.classList.toggle('is-active', b.dataset.preset === 'All'));
    renderAll();
  });

  const handleRowClick = (e) => {
    if (e.target.closest('[data-stop-row]')) return;
    const starBtn = e.target.closest('[data-star-ticker]');
    if (starBtn) {
      e.stopPropagation();
      toggleBookmark(starBtn.dataset.starTicker);
      return;
    }
    const delBtn = e.target.closest('[data-remove-custom]');
    if (delBtn) {
      e.stopPropagation();
      state.customRecords.delete(delBtn.dataset.removeCustom);
      renderAll();
      showToast(`${delBtn.dataset.removeCustom} dihapus.`);
      return;
    }
    const trigger = e.target.closest('[data-open-ticker]');
    if (trigger) {
      openDetailModal(trigger.dataset.openTicker);
    }
  };
  dom.tableBody?.addEventListener('click', handleRowClick);
  dom.cardList?.addEventListener('click', handleRowClick);

  // Detail modal events
  dom.closeDetailBtn?.addEventListener('click', closeDetailModal);
  dom.detailModal?.addEventListener('click', (e) => {
    if (e.target === dom.detailModal) closeDetailModal();
  });
  dom.detailBookmarkBtn?.addEventListener('click', () => {
    if (state.activeDetailTicker) toggleBookmark(state.activeDetailTicker);
  });

  document.querySelectorAll('[data-detail-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.detailTimeframe = btn.dataset.detailTf === '1w' ? '1w' : '1d';
      renderDetailModalBody();
      if (state.activeDetailTicker && state.chartLoadedTicker === state.activeDetailTicker) {
        renderDetailChart(state.activeDetailTicker);
      }
    });
  });

  document.querySelectorAll('[data-detail-tab]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.detailTab = btn.dataset.detailTab || 'overview';
      renderDetailModalBody();
    });
  });

  dom.loadChartBtn?.addEventListener('click', () => {
    if (state.activeDetailTicker) renderDetailChart(state.activeDetailTicker);
  });

  dom.toggleMaBtn?.addEventListener('click', () => {
    state.showMaOverlay = !state.showMaOverlay;
    if (state.activeDetailTicker) renderDetailChart(state.activeDetailTicker);
  });

  dom.toggleChartVisBtn?.addEventListener('click', () => {
    state.chartHidden = !state.chartHidden;
    if (dom.detailChartMount) dom.detailChartMount.classList.toggle('is-collapsed', state.chartHidden);
    dom.toggleChartVisBtn.dataset.chartHidden = state.chartHidden ? '1' : '0';
    dom.toggleChartVisBtn.textContent = state.chartHidden ? 'Tampilkan Lagi' : 'Sembunyikan Chart';
  });

  dom.chartRangeBar?.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-chart-range]');
    if (!btn) return;
    state.chartRange = btn.dataset.chartRange || 'ytd';
    dom.chartRangeBar.querySelectorAll('[data-chart-range]').forEach((b) => {
      b.classList.toggle('is-active', b === btn);
    });
    const dailyCandles = state.candlesCache.get(state.activeDetailTicker);
    if (state.chartInstance && dailyCandles && dailyCandles.length) {
      const candles = state.detailTimeframe === '1w' ? aggregateWeeklyCandles(dailyCandles) : dailyCandles;
      applyChartTimeRange(state.chartInstance, candles, state.chartRange);
    }
  });

  dom.detailShareCardBtn?.addEventListener('click', async () => {
    const rec = getRecord(state.activeDetailTicker);
    if (!rec) return;
    const tf = getTfData(rec, state.detailTimeframe);
    try {
      const blob = await generateTechnicalShareCardBlob(rec, tf);
      if (!blob) throw new Error('Gagal membuat gambar');
      const fileName = `cek-teknikal-${rec.ticker}-${state.detailTimeframe || '1d'}.png`;
      const file = new File([blob], fileName, { type: 'image/png' });
      if (navigator.canShare && navigator.canShare({ files: [file] })) {
        await navigator.share({
          title: `Cek Teknikal ${rec.ticker}`,
          text: buildCopySummary(rec),
          files: [file]
        });
        showToast('Share card berhasil dibagikan.');
      } else {
        const a = document.createElement('a');
        const url = URL.createObjectURL(blob);
        a.href = url;
        a.download = fileName;
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 4000);
        showToast(`Share card diunduh: ${fileName}`);
      }
    } catch (err) {
      if (err?.name !== 'AbortError') {
        showToast(`Gagal membuat share card: ${err?.message || 'error'}`);
      }
    }
  });

  dom.detailRefreshBtn?.addEventListener('click', async () => {
    if (!state.activeDetailTicker) return;
    await handleLookupSubmit(state.activeDetailTicker);
  });

  dom.detailCopyBtn?.addEventListener('click', async () => {
    const rec = getRecord(state.activeDetailTicker);
    if (!rec) return;
    const text = buildCopySummary(rec);
    try {
      await navigator.clipboard.writeText(text);
      showToast('Ringkasan teknikal disalin ke clipboard.');
    } catch {
      showToast('Gagal menyalin otomatis. Coba izinkan clipboard browser.');
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (isDisclaimerOpen()) {
        closeDisclaimerModal();
      } else if (dom.detailModal?.classList.contains('open')) {
        closeDetailModal();
      }
    }
  });
}

function applyAppVersion() {
  const raw = String(CONFIG.APP_VERSION || '1.4.0').trim().replace(/^v/i, '');
  const label = `v${raw || '1.4.0'}`;
  document.querySelectorAll('[data-app-version]').forEach((el) => {
    el.textContent = label;
  });
}

async function init() {
  cacheDom();
  initTheme();
  applyAppVersion();
  loadBookmarks();
  if (CONFIG.ADMIN_MODE) document.body.classList.add('role-admin');
  bindEvents();
  initDisclaimer({ onModalChange: syncModalOpenClass, bindEscape: false });
  initPWA({
    showToast,
    onModalChange: syncModalOpenClass
  });
  await fetchUniverse();
  await loadSnapshotJson();
}

init();
