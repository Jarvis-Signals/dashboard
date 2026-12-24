import { fetchYahooChart, isYahooProxyConfigured } from './api.js';
import { escapeHtml, parsePrice, parseStartTimestampSec } from './utils.js';

// Semua yahooRange wajib termasuk di ALLOWED_RANGES worker/yahoo-proxy.js:
// 1d, 5d, 1mo, 3mo, 6mo, 1y, 2y, 5y, ytd, max
const RANGES = [
  { id: '1W', label: '1W', yahooRange: '1mo', days: 7 },
  { id: '1M', label: '1M', yahooRange: '1mo', days: 30 },
  { id: '3M', label: '3M', yahooRange: '3mo', days: 90 },
  { id: 'YTD', label: 'YTD', yahooRange: 'ytd', days: null },
  { id: '1Y', label: '1Y', yahooRange: '1y', days: 365 },
  { id: 'ALL', label: 'All', yahooRange: '2y', days: null },
];

const SERIES_META = [
  { key: 'signal', label: 'Signal', color: '#f59e0b' },
  { key: 'ihsg', label: 'IHSG', color: '#64748b' },
];

const IHSG_SYMBOL = '^JKSE';
const IHSG_STORAGE_KEY = 'dti_ihsg_cache_v1';
const IHSG_TTL_MS = 5 * 60 * 1000;
const WIB_OFFSET_SEC = 7 * 3600;
const MINIMIZED_STORAGE_KEY = 'dti_perf_chart_minimized_v1';

function loadMinimizedPref() {
  try {
    return localStorage.getItem(MINIMIZED_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function saveMinimizedPref(minimized) {
  try {
    localStorage.setItem(MINIMIZED_STORAGE_KEY, minimized ? '1' : '0');
  } catch {
    // Abaikan jika storage penuh / diblokir
  }
}

const SVG_W = 640;
const SVG_H = 196;
const PAD_L = 50;
const PAD_R = 14;
const PAD_T = 14;
const PAD_B = 24;

const state = {
  range: '1M',
  calcMode: 'sum',       // 'sum' (cocok dengan Net Winrate) | 'compound' (majemuk)
  includeActive: false,  // false = closed only | true = closed + floating Ongoing/Hold
  visible: { signal: true, ihsg: true },
  ihsgCache: new Map(),  // yahooRange -> { points, source, fetchedAt }
  lastScope: [],
  rendered: null,        // { timeline, series, source, meta, geom }
  hoverIdx: null,
  renderToken: 0,
  isFetching: false,
  minimized: loadMinimizedPref(),
};

function formatSignedPct(val, digits = 1) {
  if (!Number.isFinite(val)) return '-';
  const rounded = Math.abs(val) < 0.005 ? 0 : val;
  return `${rounded >= 0 ? '+' : ''}${rounded.toFixed(digits)}%`;
}

function toWibDayKey(sec) {
  if (!Number.isFinite(sec)) return '';
  const d = new Date((sec + WIB_OFFSET_SEC) * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function formatDayShort(dayKey) {
  if (!dayKey || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return dayKey || '-';
  const [y, m, d] = dayKey.split('-');
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  return `${Number(d)} ${months[Number(m) - 1] || m} ${y.slice(2)}`;
}

function parseDayKeyToSec(dayKey) {
  if (typeof dayKey !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dayKey)) return NaN;
  const ms = Date.parse(`${dayKey}T09:00:00Z`);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : NaN;
}

function getRangeCutoffSec(rangeId, latestSec) {
  const nowSec = Number.isFinite(latestSec) ? latestSec : Math.floor(Date.now() / 1000);
  if (rangeId === 'ALL') return 0;
  if (rangeId === 'YTD') {
    const d = new Date((nowSec + WIB_OFFSET_SEC) * 1000);
    return Math.floor(Date.UTC(d.getUTCFullYear(), 0, 1) / 1000) - WIB_OFFSET_SEC;
  }
  const spec = RANGES.find((r) => r.id === rangeId);
  if (!spec || !spec.days) return 0;
  return nowSec - spec.days * 86400;
}

function loadIhsgStorage() {
  try {
    const raw = localStorage.getItem(IHSG_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function saveIhsgStorage(yahooRange, points) {
  try {
    const store = loadIhsgStorage();
    store[yahooRange] = { points, savedAt: Date.now() };
    localStorage.setItem(IHSG_STORAGE_KEY, JSON.stringify(store));
  } catch {
    // Abaikan jika storage penuh / diblokir
  }
}

function buildSyntheticTimeline(rangeId) {
  const nowSec = Math.floor(Date.now() / 1000);
  const spec = RANGES.find((r) => r.id === rangeId) || RANGES[1];
  const count =
    spec.id === '1W' ? 5 :
    spec.id === '1M' ? 22 :
    spec.id === '3M' ? 60 :
    spec.id === 'YTD' ? 45 :
    spec.id === '1Y' ? 120 : 120;
  const spanDays =
    spec.id === '1W' ? 7 :
    spec.id === '1M' ? 30 :
    spec.id === '3M' ? 90 :
    spec.id === 'YTD' ? 90 :
    spec.id === '1Y' ? 365 : 540;

  const pts = [];
  const baseDay = new Date((nowSec + WIB_OFFSET_SEC) * 1000);
  baseDay.setUTCHours(9, 0, 0, 0);
  const endSec = Math.floor(baseDay.getTime() / 1000) - WIB_OFFSET_SEC;

  const stepSec = Math.max(86400, Math.floor((spanDays * 86400) / Math.max(1, count - 1)));
  for (let i = 0; i < count; i++) {
    const t = endSec - (count - 1 - i) * stepSec;
    const wave = Math.sin(i * 0.38) * 32 + Math.cos(i * 0.16) * 20 + i * 2.1;
    const close = Math.max(5800, 7200 + wave);
    pts.push({ t, day: toWibDayKey(t), close });
  }

  const uniq = new Map();
  for (const p of pts) uniq.set(p.day, p);
  return [...uniq.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

function extractPointsFromParsedChart(parsed) {
  const raw = Array.isArray(parsed?.rawCandles) ? parsed.rawCandles : [];
  const candles = Array.isArray(parsed?.candles) ? parsed.candles : [];
  const byDay = new Map();

  if (raw.length > 0 && raw.length === candles.length) {
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      const day = typeof candles[i]?.time === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(candles[i].time)
        ? candles[i].time
        : toWibDayKey(c?.ts);
      const t = Number.isFinite(c?.ts) ? Math.floor(c.ts) : parseDayKeyToSec(day);
      if (day && Number.isFinite(t) && Number.isFinite(c?.close) && c.close > 0) {
        byDay.set(day, { t, day, close: c.close });
      }
    }
  } else if (raw.length >= 2) {
    for (const c of raw) {
      if (!Number.isFinite(c?.ts) || !Number.isFinite(c?.close) || c.close <= 0) continue;
      const t = Math.floor(c.ts);
      const day = toWibDayKey(t);
      byDay.set(day, { t, day, close: c.close });
    }
  } else {
    for (const c of candles) {
      const day = typeof c?.time === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(c.time)
        ? c.time
        : Number.isFinite(c?.time)
          ? toWibDayKey(c.time)
          : '';
      const t = Number.isFinite(c?.time) ? Math.floor(c.time) : parseDayKeyToSec(day);
      if (day && Number.isFinite(t) && Number.isFinite(c?.close) && c.close > 0) {
        byDay.set(day, { t, day, close: c.close });
      }
    }
  }

  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

function getEarliestSignalSec(entries) {
  let minSec = Infinity;
  for (const entry of entries) {
    const startSec = parseStartTimestampSec(entry?.item);
    if (Number.isFinite(startSec) && startSec > 0 && startSec < minSec) minSec = startSec;
    const hitMs = Number(entry?.evalInfo?.hitAt ?? entry?.archivedRecord?.hitAt);
    if (Number.isFinite(hitMs) && hitMs > 0) {
      const hitSec = Math.floor(hitMs / 1000);
      if (hitSec < minSec) minSec = hitSec;
    }
  }
  return Number.isFinite(minSec) ? minSec : null;
}

function resolveYahooRange(rangeId, entries) {
  const spec = RANGES.find((r) => r.id === rangeId) || RANGES[1];
  if (rangeId === 'ALL') {
    const earliest = getEarliestSignalSec(entries);
    if (earliest && (Date.now() / 1000 - earliest) > 700 * 86400) {
      return '5y';
    }
  }
  return spec.yahooRange;
}

async function getIhsgSeries(rangeId, entries = []) {
  const yahooRange = resolveYahooRange(rangeId, entries);
  const now = Date.now();
  const mem = state.ihsgCache.get(yahooRange);

  if (mem && mem.source === 'yahoo' && (now - mem.fetchedAt) < IHSG_TTL_MS) {
    return mem;
  }

  if (isYahooProxyConfigured()) {
    try {
      let parsed = await fetchYahooChart(IHSG_SYMBOL, { range: yahooRange, interval: '1d' });
      let points = extractPointsFromParsedChart(parsed);

      if (points.length < 2 && yahooRange === 'ytd') {
        parsed = await fetchYahooChart(IHSG_SYMBOL, { range: '1mo', interval: '1d' });
        points = extractPointsFromParsedChart(parsed);
      }

      if (points.length >= 2) {
        const res = { points, source: 'yahoo', fetchedAt: Date.now() };
        state.ihsgCache.set(yahooRange, res);
        saveIhsgStorage(yahooRange, points);
        return res;
      }
    } catch {
      // Lanjut ke cache localStorage / fallback simulasi
    }
  }

  const stored = loadIhsgStorage()[yahooRange];
  if (stored && Array.isArray(stored.points) && stored.points.length >= 2) {
    return { points: stored.points, source: 'cache', fetchedAt: stored.savedAt || 0 };
  }

  return { points: buildSyntheticTimeline(rangeId), source: 'fallback', fetchedAt: 0 };
}

function getPeriodStartDay(periodText) {
  const raw = String(periodText || '').trim();
  if (!raw) return '';
  const firstPart = raw.split(/\s+[-–]\s+/)[0]?.trim();
  if (!firstPart) return '';
  const sec = parseStartTimestampSec({ StartDate: firstPart });
  return Number.isFinite(sec) ? toWibDayKey(sec) : '';
}

function normalizeSignalEvent(entry, lastTimelineDay) {
  const item = entry?.item;
  const evalInfo = entry?.evalInfo;
  const quote = entry?.quote;
  const archivedRecord = entry?.archivedRecord;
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

  const isWin = status === 'Target Archived';
  const isLoss = status === 'Hit Stoploss' || status === 'Stoploss Hit';
  const isBep =
    isLoss &&
    (evalInfo.isClosedBep === true ||
      String(evalInfo.hitReason || archivedRecord?.hitReason || item?.HitReason || '')
        .trim()
        .toUpperCase() === 'BEP');
  const isClosed = isWin || isLoss;

  let refPrice = NaN;
  if (isWin) {
    refPrice = Number.isFinite(evalInfo.targetLevel)
      ? evalInfo.targetLevel
      : Number.isFinite(tpNum)
        ? tpNum
        : Number.isFinite(evalInfo.hitPrice)
          ? evalInfo.hitPrice
          : NaN;
  } else if (isBep) {
    refPrice = entryNum;
  } else if (isLoss) {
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

  const startSec = parseStartTimestampSec(item);
  const startDay = Number.isFinite(startSec) ? toWibDayKey(startSec) : getPeriodStartDay(item.Period);

  let eventDay = lastTimelineDay;
  if (isClosed) {
    const hitMs = Number(evalInfo.hitAt ?? archivedRecord?.hitAt);
    if (Number.isFinite(hitMs) && hitMs > 0) {
      eventDay = toWibDayKey(Math.floor(hitMs / 1000));
    } else if (startDay) {
      eventDay = startDay;
    }
    if (eventDay > lastTimelineDay) eventDay = lastTimelineDay;
  }

  let dailyCloses = null;
  if (!isClosed && Array.isArray(quote?.rawCandles) && quote.rawCandles.length > 0) {
    dailyCloses = new Map();
    for (const c of quote.rawCandles) {
      if (!Number.isFinite(c?.ts) || !Number.isFinite(c?.close) || c.close <= 0) continue;
      dailyCloses.set(toWibDayKey(c.ts), c.close);
    }
  }

  return {
    ticker: String(item.Ticker || ''),
    entryNum,
    dir,
    pct,
    isClosed,
    isWin,
    isBep,
    isLoss,
    startDay: startDay || '',
    eventDay,
    dailyCloses,
  };
}

function computeSeries(evaluatedScope, timeline) {
  const n = timeline.length;
  if (!n) {
    return {
      ihsg: [],
      signal: [],
      meta: {
        closedInRange: 0,
        closedTotal: 0,
        activeCount: 0,
        allTimeClosedSum: 0,
        closedCountByDay: [],
        tickersByDay: [],
      },
    };
  }

  const firstDay = timeline[0].day;
  const lastDay = timeline[n - 1].day;
  const baseIhsg = timeline[0].close || 1;
  const ihsg = timeline.map((pt) => ((pt.close / baseIhsg) - 1) * 100);

  const events = [];
  for (const entry of Array.isArray(evaluatedScope) ? evaluatedScope : []) {
    const ev = normalizeSignalEvent(entry, lastDay);
    if (ev) events.push(ev);
  }

  const closedAll = events
    .filter((e) => e.isClosed)
    .sort((a, b) => (a.eventDay < b.eventDay ? -1 : a.eventDay > b.eventDay ? 1 : 0));
  const activeEvents = events.filter((e) => !e.isClosed);

  const closedInRange = state.range === 'ALL'
    ? closedAll
    : closedAll.filter((e) => e.eventDay >= firstDay);

  const allTimeClosedSum = closedAll.reduce((acc, e) => acc + e.pct, 0);

  const signal = new Array(n).fill(0);
  const closedCountByDay = new Array(n).fill(0);
  const tickersByDay = Array.from({ length: n }, () => []);

  let evIdx = 0;
  let runningSum = 0;
  let runningEq = 1;
  let realizedCount = 0;

  const lastKnownClose = new Map();

  for (let i = 0; i < n; i++) {
    const day = timeline[i].day;

    while (evIdx < closedInRange.length && closedInRange[evIdx].eventDay <= day) {
      const ev = closedInRange[evIdx];
      runningSum += ev.pct;
      runningEq = Math.max(0.01, runningEq * (1 + ev.pct / 100));
      realizedCount++;
      if (ev.ticker) tickersByDay[i].push(`${ev.ticker} ${formatSignedPct(ev.pct, 1)}`);
      evIdx++;
    }

    closedCountByDay[i] = realizedCount;

    let floatingSum = 0;
    let floatingFactor = 1;

    if (state.includeActive && activeEvents.length > 0) {
      for (let j = 0; j < activeEvents.length; j++) {
        const ae = activeEvents[j];
        if (i === n - 1) {
          floatingSum += ae.pct;
          floatingFactor = Math.max(0.01, floatingFactor * (1 + ae.pct / 100));
          continue;
        }
        if (ae.startDay && day < ae.startDay) continue;
        if (ae.dailyCloses && ae.dailyCloses.has(day)) {
          lastKnownClose.set(j, ae.dailyCloses.get(day));
        }
        const closeOnDay = lastKnownClose.get(j);
        if (Number.isFinite(closeOnDay)) {
          const dayPct = ((closeOnDay - ae.entryNum) / ae.entryNum) * 100 * ae.dir;
          if (Number.isFinite(dayPct) && Math.abs(dayPct) <= 500) {
            floatingSum += dayPct;
            floatingFactor = Math.max(0.01, floatingFactor * (1 + dayPct / 100));
          }
        }
      }
    }

    if (state.calcMode === 'compound') {
      signal[i] = (runningEq * floatingFactor - 1) * 100;
    } else {
      signal[i] = runningSum + floatingSum;
    }
  }

  return {
    ihsg,
    signal,
    meta: {
      closedInRange: closedInRange.length,
      closedTotal: closedAll.length,
      activeCount: activeEvents.length,
      allTimeClosedSum,
      closedCountByDay,
      tickersByDay,
    },
  };
}

function buildGeom(timeline, series) {
  const plotW = SVG_W - PAD_L - PAD_R;
  const plotH = SVG_H - PAD_T - PAD_B;
  const activeArrays = SERIES_META
    .filter((m) => state.visible[m.key])
    .map((m) => series[m.key] || []);

  const allVals = activeArrays.flat().filter(Number.isFinite);
  if (!allVals.length) allVals.push(-1, 1);

  let minV = Math.min(...allVals, 0);
  let maxV = Math.max(...allVals, 0);
  if (Math.abs(maxV - minV) < 0.8) {
    minV -= 1;
    maxV += 1;
  }
  const padV = (maxV - minV) * 0.14;
  minV -= padV;
  maxV += padV;

  const n = timeline.length;
  const xAt = (i) => PAD_L + (n > 1 ? (i / (n - 1)) * plotW : plotW / 2);
  const yAt = (v) => PAD_T + (1 - (v - minV) / (maxV - minV)) * plotH;

  return { minV, maxV, xAt, yAt };
}

function buildSmoothSvgPath(pts) {
  const n = pts.length;
  if (n === 0) return '';
  if (n === 1) return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  if (n === 2) {
    return `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)} L ${pts[1].x.toFixed(1)} ${pts[1].y.toFixed(1)}`;
  }

  const h = new Array(n - 1);
  const d = new Array(n - 1);
  for (let i = 0; i < n - 1; i++) {
    h[i] = pts[i + 1].x - pts[i].x;
    d[i] = h[i] !== 0 ? (pts[i + 1].y - pts[i].y) / h[i] : 0;
  }

  const m = new Array(n);
  m[0] = d[0];
  m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) {
    m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  }

  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0;
      m[i + 1] = 0;
    } else {
      const a = m[i] / d[i];
      const b = m[i + 1] / d[i];
      const s = a * a + b * b;
      if (s > 9) {
        const t = 3 / Math.sqrt(s);
        m[i] = t * a * d[i];
        m[i + 1] = t * b * d[i];
      }
    }
  }

  let path = `M ${pts[0].x.toFixed(1)} ${pts[0].y.toFixed(1)}`;
  for (let i = 0; i < n - 1; i++) {
    const cp1x = pts[i].x + h[i] / 3;
    const cp1y = pts[i].y + (m[i] * h[i]) / 3;
    const cp2x = pts[i + 1].x - h[i] / 3;
    const cp2y = pts[i + 1].y - (m[i + 1] * h[i]) / 3;
    path += ` C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${pts[i + 1].x.toFixed(1)} ${pts[i + 1].y.toFixed(1)}`;
  }
  return path;
}

function buildSvgMarkup(timeline, series, geom) {
  const { minV, maxV, xAt, yAt } = geom;
  const n = timeline.length;
  const yTicks = [minV, (minV + maxV) / 2, maxV];

  const gridLines = yTicks
    .map((v) => {
      const y = yAt(v).toFixed(1);
      return `
        <line x1="${PAD_L}" y1="${y}" x2="${SVG_W - PAD_R}" y2="${y}" class="perf-grid-line" />
        <text x="${PAD_L - 6}" y="${Number(y) + 3.5}" text-anchor="end" class="perf-axis-label">${formatSignedPct(v, 1)}</text>
      `;
    })
    .join('');

  const zeroY = yAt(0);
  const zeroLine =
    minV < 0 && maxV > 0
      ? `<line x1="${PAD_L}" y1="${zeroY.toFixed(1)}" x2="${SVG_W - PAD_R}" y2="${zeroY.toFixed(1)}" class="perf-zero-line" />`
      : '';

  const areaMarkup = (() => {
    if (!state.visible.signal) return '';
    const vals = series.signal || [];
    if (vals.length < 2) return '';
    const topPath = vals
      .map((v, i) => `${i === 0 ? 'M' : 'L'} ${xAt(i).toFixed(1)} ${yAt(v).toFixed(1)}`)
      .join(' ');
    const baseY = yAt(Math.max(minV, Math.min(maxV, 0))).toFixed(1);
    const areaD = `${topPath} L ${xAt(n - 1).toFixed(1)} ${baseY} L ${xAt(0).toFixed(1)} ${baseY} Z`;
    return `<path d="${areaD}" class="perf-signal-area" />`;
  })();

  const paths = SERIES_META
    .filter((m) => state.visible[m.key])
    .map((m) => {
      const vals = series[m.key] || [];
      if (!vals.length) return '';
      const pts = vals.map((v, i) => ({ x: xAt(i), y: yAt(v) }));
      const d = m.key === 'ihsg'
        ? buildSmoothSvgPath(pts)
        : pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
      const width = m.key === 'signal' ? '2.4' : '2';
      return `<path d="${d}" fill="none" stroke="${m.color}" stroke-width="${width}" stroke-linecap="round" stroke-linejoin="round" />`;
    })
    .join('');

  const xStartLabel = formatDayShort(timeline[0]?.day);
  const xEndLabel = formatDayShort(timeline[n - 1]?.day);

  return `
    <svg class="perf-svg" viewBox="0 0 ${SVG_W} ${SVG_H}" role="img" aria-label="Grafik perbandingan Cumulative Signal vs IHSG">
      ${gridLines}
      ${zeroLine}
      ${areaMarkup}
      ${paths}
      <g data-perf-hover hidden>
        <line data-perf-crosshair x1="0" y1="${PAD_T}" x2="0" y2="${SVG_H - PAD_B}" class="perf-crosshair" />
        <circle data-perf-dot="signal" r="4" fill="#f59e0b" class="perf-dot" stroke-width="1.4" />
        <circle data-perf-dot="ihsg" r="3.6" fill="#64748b" class="perf-dot" stroke-width="1.4" />
      </g>
      <text x="${PAD_L}" y="${SVG_H - 6}" text-anchor="start" class="perf-axis-label">${escapeHtml(xStartLabel)}</text>
      <text x="${SVG_W - PAD_R}" y="${SVG_H - 6}" text-anchor="end" class="perf-axis-label">${escapeHtml(xEndLabel)}</text>
    </svg>
  `;
}

function updateHoverReadout(container) {
  if (!container || !state.rendered) return;
  const { timeline, series, meta, geom } = state.rendered;
  const n = timeline.length;
  if (!n) return;

  const isHovering = state.hoverIdx !== null && state.hoverIdx >= 0 && state.hoverIdx < n;
  const idx = isHovering ? state.hoverIdx : n - 1;

  const sigVal = series.signal[idx] ?? 0;
  const ihsgVal = series.ihsg[idx] ?? 0;
  const alpha = sigVal - ihsgVal;

  const sigEl = container.querySelector('[data-perf-val="signal"]');
  if (sigEl) sigEl.textContent = formatSignedPct(sigVal, 1);

  const ihsgEl = container.querySelector('[data-perf-val="ihsg"]');
  if (ihsgEl) ihsgEl.textContent = formatSignedPct(ihsgVal, 1);

  const alphaEl = container.querySelector('[data-perf-val="alpha"]');
  if (alphaEl) {
    alphaEl.textContent = formatSignedPct(alpha, 1);
    alphaEl.classList.toggle('c-success', alpha >= 0);
    alphaEl.classList.toggle('c-danger', alpha < 0);
  }

  const dateEl = container.querySelector('[data-perf-date]');
  if (dateEl) {
    const tickers = meta.tickersByDay[idx] || [];
    const baseText = `${formatDayShort(timeline[idx]?.day)} • ${meta.closedCountByDay[idx] ?? 0} closed`;
    dateEl.textContent = tickers.length ? `${baseText} (${tickers.join(', ')})` : baseText;
  }

  const hoverGroup = container.querySelector('[data-perf-hover]');
  if (!hoverGroup) return;

  if (!isHovering) {
    hoverGroup.setAttribute('hidden', '');
    return;
  }

  hoverGroup.removeAttribute('hidden');
  const hx = geom.xAt(idx).toFixed(1);
  const line = container.querySelector('[data-perf-crosshair]');
  if (line) {
    line.setAttribute('x1', hx);
    line.setAttribute('x2', hx);
  }

  for (const m of SERIES_META) {
    const dot = container.querySelector(`[data-perf-dot="${m.key}"]`);
    if (!dot) continue;
    if (!state.visible[m.key]) {
      dot.setAttribute('hidden', '');
      continue;
    }
    dot.removeAttribute('hidden');
    dot.setAttribute('cx', hx);
    dot.setAttribute('cy', geom.yAt(series[m.key][idx] ?? 0).toFixed(1));
  }
}

function paintPerfChart(container) {
  if (!container || !state.rendered) return;
  const { timeline, series, source, meta, geom } = state.rendered;
  if (!timeline.length) return;

  const lastIdx = timeline.length - 1;
  const sigVal = series.signal[lastIdx] ?? 0;
  const ihsgVal = series.ihsg[lastIdx] ?? 0;
  const alpha = sigVal - ihsgVal;

  const isMin = state.minimized;
  const badgeHtml =
    source === 'fallback'
      ? `<span class="perf-badge is-fallback">Estimasi${state.isFetching ? ' • ...' : ''}</span>`
      : state.isFetching
        ? `<span class="perf-badge">Memuat...</span>`
        : '';

  const rangeButtons = RANGES.map(
    (r) =>
      `<button type="button" class="perf-range-btn ${state.range === r.id ? 'is-active' : ''}" data-perf-range="${r.id}">${r.label}</button>`
  ).join('');

  const legendItems = SERIES_META.map((m) => {
    const val = m.key === 'signal' ? sigVal : ihsgVal;
    const active = state.visible[m.key];
    return `
      <button type="button" class="perf-legend-btn ${active ? 'is-on' : 'is-off'}" data-perf-series="${m.key}" aria-pressed="${active}">
        <span class="perf-legend-swatch" style="background:${m.color}"></span>
        <span>${m.label}${m.key === 'signal' && state.includeActive ? ' (+Active)' : ''}</span>
        <strong data-perf-val="${m.key}">${formatSignedPct(val, 1)}</strong>
      </button>
    `;
  }).join('');

  const hintText =
    meta.closedInRange === 0 && !state.includeActive
      ? meta.closedTotal > 0
        ? `0 closed di periode ini (All-time ${formatSignedPct(meta.allTimeClosedSum, 1)})`
        : 'Belum ada sinyal closed (TP/SL)'
      : `${state.calcMode === 'compound' ? 'Compound' : 'Sum'} • ${meta.closedInRange} closed${state.includeActive ? ` + ${meta.activeCount} active` : ''}`;

  const miniSummaryHtml = isMin
    ? `<span class="perf-mini-summary">Signal <strong>${formatSignedPct(sigVal, 1)}</strong> · IHSG <strong>${formatSignedPct(ihsgVal, 1)}</strong> · Alpha <strong class="${alpha >= 0 ? 'c-success' : 'c-danger'}">${formatSignedPct(alpha, 1)}</strong></span>`
    : '';

  const toggleLabel = isMin ? 'Tampilkan grafik' : 'Minimize grafik';

  container.innerHTML = `
    <div class="perf-card ${isMin ? 'is-minimized' : ''}">
      <div class="perf-head">
        <div class="perf-title-wrap">
          <span class="perf-title">Cumulative Signal vs IHSG</span>
          ${badgeHtml}
          ${miniSummaryHtml}
        </div>
        <div class="perf-ranges" role="tablist" aria-label="Rentang waktu Cumulative Signal vs IHSG" ${isMin ? 'hidden' : ''}>
          ${rangeButtons}
        </div>
        <button
          type="button"
          class="perf-toggle-btn"
          data-perf-toggle
          aria-expanded="${!isMin}"
          aria-controls="perfChartBody"
          title="${toggleLabel}"
          aria-label="${toggleLabel}"
        >
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M6 15l6-6 6 6" />
          </svg>
        </button>
      </div>

      <div id="perfChartBody" class="perf-body" ${isMin ? 'hidden' : ''}>
        <div class="perf-legend-row">
          ${legendItems}
          <span class="perf-alpha" title="Selisih performa kumulatif Signal dibanding IHSG (Alpha)">
            Alpha: <strong data-perf-val="alpha" class="${alpha >= 0 ? 'c-success' : 'c-danger'}">${formatSignedPct(alpha, 1)}</strong>
          </span>
        </div>

        <div class="perf-controls-row">
          <div class="perf-mode-group" role="group" aria-label="Metode perhitungan kumulatif">
            <button type="button" class="perf-chip ${state.calcMode === 'sum' ? 'is-active' : ''}" data-perf-mode="sum" title="Penjumlahan % (cocok dengan Net % di panel Winrate)">Sum %</button>
            <button type="button" class="perf-chip ${state.calcMode === 'compound' ? 'is-active' : ''}" data-perf-mode="compound" title="Ekuitas majemuk berurutan">Compound</button>
          </div>
          <button type="button" class="perf-chip ${state.includeActive ? 'is-active' : ''}" data-perf-active-toggle aria-pressed="${state.includeActive}">
            + Floating (${meta.activeCount})
          </button>
        </div>

        <div class="perf-canvas-wrap" data-perf-plot>
          ${buildSvgMarkup(timeline, series, geom)}
        </div>

        <div class="perf-foot">
          <span data-perf-date>${escapeHtml(`${formatDayShort(timeline[lastIdx]?.day)} • ${meta.closedCountByDay[lastIdx] ?? 0} closed`)}</span>
          <span>${escapeHtml(hintText)}</span>
        </div>
      </div>
    </div>
  `;

  if (!isMin) updateHoverReadout(container);
}

function rerenderFromCurrentTimeline(container) {
  if (!state.rendered?.timeline?.length) return;
  const { timeline, source } = state.rendered;
  const { ihsg, signal, meta } = computeSeries(state.lastScope, timeline);
  const series = { ihsg, signal };
  const geom = buildGeom(timeline, series);
  state.rendered = { timeline, series, source, meta, geom };
  paintPerfChart(container);
}

function setHoverFromClientX(container, plot, clientX) {
  if (!state.rendered?.timeline?.length) return;
  const rect = plot.getBoundingClientRect();
  if (!rect.width) return;
  const minX = (PAD_L / SVG_W) * rect.width;
  const maxX = ((SVG_W - PAD_R) / SVG_W) * rect.width;
  const span = Math.max(1, maxX - minX);
  const ratio = Math.max(0, Math.min(1, (clientX - rect.left - minX) / span));
  const nextIdx = Math.round(ratio * (state.rendered.timeline.length - 1));
  if (nextIdx !== state.hoverIdx) {
    state.hoverIdx = nextIdx;
    updateHoverReadout(container);
  }
}

function bindEvents(container) {
  if (container.dataset.perfBound) return;
  container.dataset.perfBound = '1';

  container.addEventListener('click', (e) => {
    if (e.target.closest('[data-perf-toggle]')) {
      state.minimized = !state.minimized;
      state.hoverIdx = null;
      saveMinimizedPref(state.minimized);
      paintPerfChart(container);
      return;
    }

    const rangeBtn = e.target.closest('[data-perf-range]');
    if (rangeBtn) {
      state.range = rangeBtn.dataset.perfRange;
      state.hoverIdx = null;
      void renderCumulativePerfChart(container, state.lastScope);
      return;
    }

    const modeBtn = e.target.closest('[data-perf-mode]');
    if (modeBtn) {
      const nextMode = modeBtn.dataset.perfMode;
      if (nextMode !== state.calcMode) {
        state.calcMode = nextMode;
        rerenderFromCurrentTimeline(container);
      }
      return;
    }

    if (e.target.closest('[data-perf-active-toggle]')) {
      state.includeActive = !state.includeActive;
      rerenderFromCurrentTimeline(container);
      return;
    }

    const seriesBtn = e.target.closest('[data-perf-series]');
    if (seriesBtn) {
      const key = seriesBtn.dataset.perfSeries;
      const activeCount = Object.values(state.visible).filter(Boolean).length;
      if (state.visible[key] && activeCount <= 1) return;
      state.visible[key] = !state.visible[key];
      rerenderFromCurrentTimeline(container);
    }
  });

  container.addEventListener('pointermove', (e) => {
    const plot = e.target.closest('[data-perf-plot]');
    if (!plot) return;
    setHoverFromClientX(container, plot, e.clientX);
  });

  container.addEventListener('pointerdown', (e) => {
    const plot = e.target.closest('[data-perf-plot]');
    if (!plot) return;
    setHoverFromClientX(container, plot, e.clientX);
  });

  container.addEventListener('pointerleave', () => {
    if (state.hoverIdx !== null) {
      state.hoverIdx = null;
      updateHoverReadout(container);
    }
  });

  container.addEventListener('pointercancel', () => {
    if (state.hoverIdx !== null) {
      state.hoverIdx = null;
      updateHoverReadout(container);
    }
  });
}

export function invalidateIhsgCache() {
  state.ihsgCache.clear();
}

export async function renderCumulativePerfChart(container, evaluatedScope = []) {
  if (!container) return;
  bindEvents(container);

  state.lastScope = Array.isArray(evaluatedScope) ? evaluatedScope : [];
  const token = ++state.renderToken;
  state.isFetching = true;

  const ihsgData = await getIhsgSeries(state.range, state.lastScope);
  if (token !== state.renderToken) return;
  state.isFetching = false;

  const latestT = ihsgData.points[ihsgData.points.length - 1]?.t;
  const cutoffSec = getRangeCutoffSec(state.range, latestT);
  const filtered = ihsgData.points.filter((p) => p.t >= cutoffSec);
  const effectiveTimeline =
    filtered.length >= 2
      ? filtered
      : state.range === '1W'
        ? ihsgData.points.slice(-5)
        : ihsgData.points;

  const { ihsg, signal, meta } = computeSeries(state.lastScope, effectiveTimeline);
  const series = { ihsg, signal };
  const geom = buildGeom(effectiveTimeline, series);

  if (state.hoverIdx !== null && state.hoverIdx >= effectiveTimeline.length) {
    state.hoverIdx = null;
  }

  state.rendered = {
    timeline: effectiveTimeline,
    series,
    source: ihsgData.source,
    meta,
    geom,
  };

  paintPerfChart(container);
}
