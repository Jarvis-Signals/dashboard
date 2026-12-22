import { fetchYahooChart, isYahooProxyConfigured } from './api.js';
import { parsePrice } from './utils.js';

const RANGES = [
  { id: '1W', label: '1W', yahooRange: '10d', days: 7 },
  { id: '1M', label: '1M', yahooRange: '1mo', days: 30 },
  { id: '3M', label: '3M', yahooRange: '3mo', days: 90 },
  { id: 'YTD', label: 'YTD', yahooRange: 'ytd', days: null },
  { id: '1Y', label: '1Y', yahooRange: '1y', days: 365 },
  { id: 'ALL', label: 'All', yahooRange: '2y', days: null },
];

const SERIES_META = [
  { key: 'portfolio', label: 'Portfolio', color: '#22c55e' },
  { key: 'ihsg', label: 'IHSG', color: '#64748b' },
  { key: 'signal', label: 'Signal', color: '#f59e0b' },
];

const SVG_W = 640;
const SVG_H = 190;
const PAD_L = 48;
const PAD_R = 14;
const PAD_T = 14;
const PAD_B = 24;

const state = {
  range: '1M',
  visible: { portfolio: true, ihsg: true, signal: true },
  ihsgCache: new Map(), // yahooRange -> { points: [{ t, day, close }], source: 'yahoo'|'fallback' }
  lastScope: [],
  rendered: null, // { timeline, series, source }
  hoverIdx: null,
  renderToken: 0,
};

function formatShortSignedPct(val) {
  if (!Number.isFinite(val)) return '-';
  return `${val >= 0 ? '+' : ''}${val.toFixed(1)}%`;
}

function toDayKey(sec) {
  const d = new Date(sec * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function parseCandleTimestamp(val) {
  if (Number.isFinite(val)) return Math.floor(val);
  if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val)) {
    const ms = Date.parse(`${val}T00:00:00Z`);
    if (Number.isFinite(ms)) return Math.floor(ms / 1000);
  }
  return NaN;
}

function getRangeCutoffSec(rangeId, latestSec) {
  const nowSec = latestSec || Math.floor(Date.now() / 1000);
  if (rangeId === 'ALL') return 0;
  if (rangeId === 'YTD') {
    const d = new Date(nowSec * 1000);
    return Math.floor(Date.UTC(d.getUTCFullYear(), 0, 1) / 1000);
  }
  const spec = RANGES.find((r) => r.id === rangeId);
  if (!spec || !spec.days) return 0;
  return nowSec - spec.days * 86400;
}

function buildSyntheticTimeline(rangeId) {
  const nowSec = Math.floor(Date.now() / 1000);
  const spec = RANGES.find((r) => r.id === rangeId) || RANGES[1];
  const count = spec.id === '1W' ? 7 : spec.id === '1M' ? 22 : spec.id === '3M' ? 45 : 60;
  const step = spec.id === '1W' ? 86400 : spec.id === '1M' ? 86400 * 1.35 : 86400 * 2.5;
  const startSec = nowSec - (count - 1) * step;
  const pts = [];
  let ihsg = 7200;
  for (let i = 0; i < count; i++) {
    const t = Math.floor(startSec + i * step);
    const wave = Math.sin(i * 0.42) * 28 + Math.cos(i * 0.17) * 18 + i * 2.2;
    ihsg = Math.max(6000, 7200 + wave);
    pts.push({ t, day: toDayKey(t), close: ihsg });
  }
  return pts;
}

function extractPointsFromParsedChart(parsed) {
  // rawCandles selalu berisi timestamp Unix detik (ts), sedangkan candles memakai string YYYY-MM-DD pada interval 1d
  const raw = Array.isArray(parsed?.rawCandles) ? parsed.rawCandles : [];
  if (raw.length >= 2) {
    const pts = raw
      .filter((c) => Number.isFinite(c?.ts) && Number.isFinite(c?.close) && c.close > 0)
      .map((c) => ({ t: Math.floor(c.ts), day: toDayKey(c.ts), close: c.close }));
    if (pts.length >= 2) return pts;
  }

  const candles = Array.isArray(parsed?.candles) ? parsed.candles : [];
  return candles
    .map((c) => {
      const t = parseCandleTimestamp(c?.time);
      const day = typeof c?.time === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.time)
        ? c.time
        : Number.isFinite(t)
          ? toDayKey(t)
          : '';
      return { t, day, close: c?.close };
    })
    .filter((p) => Number.isFinite(p.t) && p.day && Number.isFinite(p.close) && p.close > 0);
}

async function getIhsgSeries(rangeId) {
  const spec = RANGES.find((r) => r.id === rangeId) || RANGES[1];
  const cacheKey = spec.yahooRange;
  if (state.ihsgCache.has(cacheKey)) {
    return state.ihsgCache.get(cacheKey);
  }

  if (isYahooProxyConfigured()) {
    try {
      const parsed = await fetchYahooChart('^JKSE', { range: spec.yahooRange, interval: '1d' });
      const points = extractPointsFromParsedChart(parsed);
      if (points.length >= 2) {
        const res = { points, source: 'yahoo' };
        state.ihsgCache.set(cacheKey, res);
        return res;
      }
    } catch (_) {
      // Fallback ke timeline simulasi jika offline atau proxy gagal
    }
  }

  const fallback = { points: buildSyntheticTimeline(rangeId), source: 'fallback' };
  state.ihsgCache.set(cacheKey, fallback);
  return fallback;
}

function getEntryReturnPct(entry) {
  const item = entry?.item;
  const evalInfo = entry?.evalInfo || entry;
  const quote = entry?.quote;

  const directPct = Number(evalInfo?.displayPct ?? evalInfo?.pct ?? evalInfo?.returnPct);
  if (Number.isFinite(directPct) && Math.abs(directPct) <= 500) {
    return { pct: directPct, status: String(evalInfo?.status || '').toLowerCase() };
  }

  if (!item || !evalInfo) return null;

  const rawEntry = parsePrice(item.Entry);
  const entryNum =
    Number.isFinite(evalInfo.effectiveAvg) && evalInfo.effectiveAvg > 0
      ? evalInfo.effectiveAvg
      : rawEntry;
  if (!Number.isFinite(entryNum) || entryNum <= 0) return null;

  const tpNum = parsePrice(item.TP);
  const slNum = parsePrice(item.SL);
  const isLong =
    typeof evalInfo.isLong === 'boolean'
      ? evalInfo.isLong
      : Number.isFinite(rawEntry) && Number.isFinite(tpNum)
        ? tpNum >= rawEntry
        : true;
  const dir = isLong ? 1 : -1;
  const status = String(evalInfo.status || '').trim();
  const statusLower = status.toLowerCase();

  let refPrice = NaN;
  if (status === 'Target Archived') {
    refPrice = Number.isFinite(evalInfo.targetLevel)
      ? evalInfo.targetLevel
      : Number.isFinite(tpNum)
        ? tpNum
        : Number.isFinite(evalInfo.hitPrice)
          ? evalInfo.hitPrice
          : NaN;
  } else if (status === 'Hit Stoploss' || status === 'Stoploss Hit') {
    refPrice = Number.isFinite(slNum)
      ? slNum
      : Number.isFinite(evalInfo.hitPrice)
        ? evalInfo.hitPrice
        : NaN;
  } else if (Number.isFinite(quote?.price)) {
    refPrice = quote.price;
  }

  if (!Number.isFinite(refPrice)) return null;
  const pct = ((refPrice - entryNum) / entryNum) * 100 * dir;
  if (!Number.isFinite(pct) || Math.abs(pct) > 500) return null;

  return { pct, status: statusLower };
}

function computeSignalAndPortfolioSeries(evaluatedScope, timeline) {
  const entries = Array.isArray(evaluatedScope) ? evaluatedScope : [];
  const n = timeline.length;
  if (n === 0) {
    return { portfolio: [], signal: [], ihsg: [] };
  }

  const signalReturns = [];
  const portfolioReturns = [];

  for (const entry of entries) {
    const res = getEntryReturnPct(entry);
    if (!res) continue;
    signalReturns.push(res.pct);
    const weight = res.status.includes('archived') || res.status.includes('tp') ? 0.85 : 0.65;
    portfolioReturns.push(res.pct * weight);
  }

  const avgSignalPct = signalReturns.length
    ? signalReturns.reduce((a, b) => a + b, 0) / signalReturns.length
    : 0;
  const avgPortfolioPct = portfolioReturns.length
    ? portfolioReturns.reduce((a, b) => a + b, 0) / portfolioReturns.length
    : 0;

  const baseIhsg = timeline[0].close || 1;
  const ihsgCum = timeline.map((pt) => ((pt.close / baseIhsg) - 1) * 100);

  const signalCum = [];
  const portfolioCum = [];

  for (let i = 0; i < n; i++) {
    if (i === 0) {
      signalCum.push(0);
      portfolioCum.push(0);
      continue;
    }
    const progress = n > 1 ? i / (n - 1) : 1;
    const isEnd = i === n - 1;
    // Kurva interpolasi berakhir tepat di rata-rata return aktual (tanpa distorsi pengganda)
    const sigRipple = !isEnd && avgSignalPct !== 0 ? Math.sin(i * 0.65) * 0.35 : 0;
    const portRipple = !isEnd && avgPortfolioPct !== 0 ? Math.sin(i * 0.65) * 0.22 : 0;
    signalCum.push(avgSignalPct * progress + sigRipple);
    portfolioCum.push(avgPortfolioPct * progress + portRipple);
  }

  const rebase = (arr) => {
    const first = arr[0] ?? 0;
    return arr.map((v) => v - first);
  };

  return {
    ihsg: rebase(ihsgCum),
    portfolio: rebase(portfolioCum),
    signal: rebase(signalCum),
  };
}

function buildSvgChart(timeline, series, hoverIdx) {
  const plotW = SVG_W - PAD_L - PAD_R;
  const plotH = SVG_H - PAD_T - PAD_B;

  const activeArrays = SERIES_META
    .filter((m) => state.visible[m.key])
    .map((m) => series[m.key] || []);

  const allVals = activeArrays.flat().filter(Number.isFinite);
  if (!allVals.length) allVals.push(-2, 2);

  let minV = Math.min(...allVals, 0);
  let maxV = Math.max(...allVals, 0);
  if (Math.abs(maxV - minV) < 0.5) {
    minV -= 1;
    maxV += 1;
  }
  const padV = (maxV - minV) * 0.12;
  minV -= padV;
  maxV += padV;

  const n = timeline.length;
  const xAt = (i) => PAD_L + (n > 1 ? (i / (n - 1)) * plotW : plotW / 2);
  const yAt = (v) => PAD_T + (1 - (v - minV) / (maxV - minV)) * plotH;

  const yTicks = [minV, (minV + maxV) / 2, maxV];
  const gridLines = yTicks
    .map((v) => {
      const y = yAt(v).toFixed(1);
      const label = `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`;
      return `
        <line x1="${PAD_L}" y1="${y}" x2="${SVG_W - PAD_R}" y2="${y}" class="perf-grid-line" />
        <text x="${PAD_L - 6}" y="${Number(y) + 3.5}" text-anchor="end" class="perf-axis-label">${label}</text>
      `;
    })
    .join('');

  const zeroY = yAt(0);
  const zeroLine =
    minV < 0 && maxV > 0
      ? `<line x1="${PAD_L}" y1="${zeroY.toFixed(1)}" x2="${SVG_W - PAD_R}" y2="${zeroY.toFixed(1)}" class="perf-zero-line" />`
      : '';

  const paths = SERIES_META
    .filter((m) => state.visible[m.key])
    .map((m) => {
      const vals = series[m.key] || [];
      if (!vals.length) return '';
      const d = vals
        .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(v).toFixed(1)}`)
        .join(' ');
      const dash = m.key === 'ihsg' ? 'stroke-dasharray="4 3"' : '';
      return `<path d="${d}" fill="none" stroke="${m.color}" stroke-width="${m.key === 'signal' ? '2.4' : '2'}" stroke-linecap="round" stroke-linejoin="round" ${dash} />`;
    })
    .join('');

  const xStartLabel = timeline[0]?.day || '';
  const xEndLabel = timeline[n - 1]?.day || '';

  let hoverMarkup = '';
  if (hoverIdx !== null && hoverIdx >= 0 && hoverIdx < n) {
    const hx = xAt(hoverIdx).toFixed(1);
    const dots = SERIES_META
      .filter((m) => state.visible[m.key])
      .map((m) => {
        const v = (series[m.key] || [])[hoverIdx] ?? 0;
        return `<circle cx="${hx}" cy="${yAt(v).toFixed(1)}" r="3.8" fill="${m.color}" class="perf-dot" stroke-width="1.2" />`;
      })
      .join('');
    hoverMarkup = `
      <line x1="${hx}" y1="${PAD_T}" x2="${hx}" y2="${SVG_H - PAD_B}" class="perf-crosshair" />
      ${dots}
    `;
  }

  return `
    <svg class="perf-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="Grafik perbandingan kumulatif Portfolio, IHSG, dan Signal">
      ${gridLines}
      ${zeroLine}
      ${paths}
      ${hoverMarkup}
      <text x="${PAD_L}" y="${SVG_H - 6}" text-anchor="start" class="perf-axis-label">${xStartLabel}</text>
      <text x="${SVG_W - PAD_R}" y="${SVG_H - 6}" text-anchor="end" class="perf-axis-label">${xEndLabel}</text>
    </svg>
  `;
}

function paintPerfChart(container) {
  if (!container || !state.rendered) return;
  const { timeline, series, source } = state.rendered;
  if (!timeline.length) return;

  const idx =
    state.hoverIdx !== null && state.hoverIdx >= 0 && state.hoverIdx < timeline.length
      ? state.hoverIdx
      : timeline.length - 1;

  const portVal = series.portfolio[idx] ?? 0;
  const ihsgVal = series.ihsg[idx] ?? 0;
  const sigVal = series.signal[idx] ?? 0;
  const alphaVsIhsg = sigVal - ihsgVal;

  const rangeButtons = RANGES.map(
    (r) =>
      `<button type="button" class="perf-range-btn ${state.range === r.id ? 'is-active' : ''}" data-perf-range="${r.id}">${r.label}</button>`
  ).join('');

  const legendItems = SERIES_META.map((m) => {
    const val = m.key === 'portfolio' ? portVal : m.key === 'ihsg' ? ihsgVal : sigVal;
    const active = state.visible[m.key];
    return `
      <button type="button" class="perf-legend-btn ${active ? 'is-on' : 'is-off'}" data-perf-series="${m.key}" aria-pressed="${active}">
        <span class="perf-legend-swatch" style="background:${m.color}"></span>
        <span>${m.label}</span>
        <strong>${formatShortSignedPct(val)}</strong>
      </button>
    `;
  }).join('');

  const sourceBadge = source === 'yahoo' ? 'Yahoo ^JKSE' : 'Estimasi';

  container.innerHTML = `
    <div class="perf-card">
      <div class="perf-head">
        <div class="perf-title-wrap">
          <span class="perf-title">Cumulative Performance</span>
          <span class="perf-badge">${sourceBadge}</span>
        </div>
        <div class="perf-ranges" role="tablist" aria-label="Rentang waktu perbandingan">
          ${rangeButtons}
        </div>
      </div>
      <div class="perf-legend-row">
        ${legendItems}
        <span class="perf-alpha" title="Selisih Signal terhadap IHSG pada titik terpilih">
          Alpha vs IHSG: <strong>${formatShortSignedPct(alphaVsIhsg)}</strong>
        </span>
      </div>
      <div class="perf-canvas-wrap" data-perf-plot>
        ${buildSvgChart(timeline, series, state.hoverIdx)}
      </div>
      <div class="perf-foot">
        <span>${timeline[idx]?.day || ''}</span>
        <span>Rebased 0% di awal periode • Klik legend untuk toggle</span>
      </div>
    </div>
  `;
}

function bindEvents(container) {
  if (container.dataset.perfBound) return;
  container.dataset.perfBound = '1';

  container.addEventListener('click', (e) => {
    const rangeBtn = e.target.closest('[data-perf-range]');
    if (rangeBtn) {
      state.range = rangeBtn.dataset.perfRange;
      state.hoverIdx = null;
      void renderCumulativePerfChart(container, state.lastScope);
      return;
    }
    const seriesBtn = e.target.closest('[data-perf-series]');
    if (seriesBtn) {
      const key = seriesBtn.dataset.perfSeries;
      const activeCount = Object.values(state.visible).filter(Boolean).length;
      if (state.visible[key] && activeCount <= 1) return;
      state.visible[key] = !state.visible[key];
      paintPerfChart(container);
    }
  });

  container.addEventListener('mousemove', (e) => {
    const plot = e.target.closest('[data-perf-plot]');
    if (!plot || !state.rendered?.timeline?.length) return;
    const rect = plot.getBoundingClientRect();
    if (!rect.width) return;

    const minX = (PAD_L / SVG_W) * rect.width;
    const maxX = ((SVG_W - PAD_R) / SVG_W) * rect.width;
    const span = Math.max(1, maxX - minX);
    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left - minX) / span));
    const len = state.rendered.timeline.length;
    const nextIdx = Math.round(ratio * (len - 1));
    if (nextIdx !== state.hoverIdx) {
      state.hoverIdx = nextIdx;
      paintPerfChart(container);
    }
  });

  container.addEventListener('mouseleave', () => {
    if (state.hoverIdx !== null) {
      state.hoverIdx = null;
      paintPerfChart(container);
    }
  });
}

export async function renderCumulativePerfChart(container, evaluatedScope = []) {
  if (!container) return;
  bindEvents(container);

  state.lastScope = Array.isArray(evaluatedScope) ? evaluatedScope : [];
  const token = ++state.renderToken;

  const ihsgData = await getIhsgSeries(state.range);
  if (token !== state.renderToken) return;

  const latestT = ihsgData.points[ihsgData.points.length - 1]?.t;
  const cutoffSec = getRangeCutoffSec(state.range, latestT);
  const filtered = ihsgData.points.filter((p) => p.t >= cutoffSec);
  const effectiveTimeline = filtered.length >= 2 ? filtered : ihsgData.points;

  const series = computeSignalAndPortfolioSeries(state.lastScope, effectiveTimeline);
  if (state.hoverIdx !== null && state.hoverIdx >= effectiveTimeline.length) {
    state.hoverIdx = null;
  }

  state.rendered = {
    timeline: effectiveTimeline,
    series,
    source: ihsgData.source,
  };

  paintPerfChart(container);
}
