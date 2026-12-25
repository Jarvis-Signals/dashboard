/**
 * Mesin Analisis Teknikal Saham IDX (Pure ESM — tanpa DOM / dependency eksternal)
 * Berjalan identik di browser (screener.js) maupun Node.js (scripts/update-screener.mjs).
 */

export const MA_PERIODS = [5, 10, 20, 50, 100, 200];
export const TICKER_REGEX = /^[A-Z0-9]{1,10}$/;

function isFinitePos(n) {
  return typeof n === 'number' && Number.isFinite(n) && n > 0;
}

function round(n, decimals = 2) {
  if (typeof n !== 'number' || !Number.isFinite(n)) return null;
  const f = 10 ** decimals;
  return Math.round(n * f) / f;
}

/**
 * Normalisasi input ticker bebas (mis. "bbca.jk" -> "BBCA").
 */
export function normalizeIdxTicker(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\.JK$/i, '')
    .replace(/[^A-Z0-9]/g, '');
  if (!TICKER_REGEX.test(cleaned)) return '';
  return cleaned;
}

export function buildYahooIdxSymbol(ticker) {
  const clean = normalizeIdxTicker(ticker);
  return clean ? `${clean}.JK` : '';
}

/**
 * Format unix timestamp (detik) menjadi YYYY-MM-DD pada offset zona waktu (default WIB +07:00).
 */
export function formatDateYmd(tsSec, offsetSec = 25200) {
  const d = new Date((tsSec + offsetSec) * 1000);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * Mengambil candle bersih (sorted ascending, dedup berdasarkan tanggal)
 * dari respons mentah Yahoo Finance /v8/finance/chart/.
 */
export function extractCandlesFromYahooJson(json) {
  const apiError = json?.chart?.error;
  if (apiError) {
    throw new Error(apiError.description || apiError.code || 'Yahoo Finance error');
  }

  const result = json?.chart?.result?.[0];
  if (!result || !result.meta) {
    throw new Error('Data Yahoo Finance tidak ditemukan untuk ticker ini');
  }

  const meta = result.meta;
  const offsetSec = Number.isFinite(meta.gmtoffset) ? meta.gmtoffset : 25200;
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
  const quote = result.indicators?.quote?.[0] || {};
  const opens = Array.isArray(quote.open) ? quote.open : [];
  const highs = Array.isArray(quote.high) ? quote.high : [];
  const lows = Array.isArray(quote.low) ? quote.low : [];
  const closes = Array.isArray(quote.close) ? quote.close : [];
  const volumes = Array.isArray(quote.volume) ? quote.volume : [];

  const byDate = new Map();
  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const open = opens[i];
    const high = highs[i];
    const low = lows[i];
    const close = closes[i];
    const volume = Number.isFinite(volumes[i]) && volumes[i] >= 0 ? volumes[i] : 0;
    if (
      !Number.isFinite(ts) ||
      !isFinitePos(open) ||
      !isFinitePos(high) ||
      !isFinitePos(low) ||
      !isFinitePos(close)
    ) {
      continue;
    }
    const time = formatDateYmd(ts, offsetSec);
    byDate.set(time, { ts: Math.floor(ts), time, open, high, low, close, volume });
  }

  const candles = [...byDate.values()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
  return { meta, offsetSec, candles };
}

/**
 * Agregasi candle harian menjadi candle mingguan (Senin-Minggu berbasis UTC date key).
 */
export function aggregateWeeklyCandles(dailyCandles) {
  if (!Array.isArray(dailyCandles) || dailyCandles.length === 0) return [];
  const buckets = new Map();

  for (const c of dailyCandles) {
    const [y, m, d] = c.time.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    const day = dt.getUTCDay(); // 0=Sun..6=Sat
    const diffToMon = day === 0 ? -6 : 1 - day;
    dt.setUTCDate(dt.getUTCDate() + diffToMon);
    const weekKey = `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;

    const existing = buckets.get(weekKey);
    if (!existing) {
      buckets.set(weekKey, {
        ts: c.ts,
        time: weekKey,
        open: c.open,
        high: c.high,
        low: c.low,
        close: c.close,
        volume: c.volume || 0
      });
    } else {
      existing.high = Math.max(existing.high, c.high);
      existing.low = Math.min(existing.low, c.low);
      existing.close = c.close;
      existing.ts = c.ts;
      existing.volume += c.volume || 0;
    }
  }

  return [...buckets.values()].sort((a, b) => (a.time < b.time ? -1 : a.time > b.time ? 1 : 0));
}

// ==============================================================================
// Fungsi Deret Indikator
// ==============================================================================

export function calcSMASeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function calcEMASeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  const k = 2 / (period + 1);
  let seed = 0;
  for (let i = 0; i < period; i++) seed += values[i];
  let ema = seed / period;
  out[period - 1] = ema;
  for (let i = period; i < values.length; i++) {
    ema = values[i] * k + ema * (1 - k);
    out[i] = ema;
  }
  return out;
}

function calcRMASeries(values, period) {
  const out = new Array(values.length).fill(null);
  if (period <= 0 || values.length < period) return out;
  let sum = 0;
  for (let i = 0; i < period; i++) sum += values[i];
  let prev = sum / period;
  out[period - 1] = prev;
  for (let i = period; i < values.length; i++) {
    prev = (prev * (period - 1) + values[i]) / period;
    out[i] = prev;
  }
  return out;
}

function calcRSISeries(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;

  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }

  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  out[period] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);

  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff >= 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    out[i] = avgLoss === 0 ? (avgGain === 0 ? 50 : 100) : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcStochastic(candles, kPeriod = 14, smoothK = 3, dPeriod = 3) {
  const n = candles.length;
  if (n < kPeriod + smoothK) return { k: null, d: null };

  const rawK = [];
  for (let i = kPeriod - 1; i < n; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    const range = hh - ll;
    rawK.push(range === 0 ? 50 : ((candles[i].close - ll) / range) * 100);
  }

  const slowKSeries = calcSMASeries(rawK, smoothK).filter((v) => v !== null);
  if (slowKSeries.length === 0) return { k: null, d: null };
  const slowDSeries = calcSMASeries(slowKSeries, dPeriod).filter((v) => v !== null);

  return {
    k: slowKSeries[slowKSeries.length - 1],
    d: slowDSeries.length ? slowDSeries[slowDSeries.length - 1] : null
  };
}

function calcStochRSI(closes, rsiPeriod = 14, stochPeriod = 14, kSmooth = 3, dSmooth = 3) {
  const rsiSeries = calcRSISeries(closes, rsiPeriod).filter((v) => v !== null);
  if (rsiSeries.length < stochPeriod + kSmooth) return { k: null, d: null };

  const rawStoch = [];
  for (let i = stochPeriod - 1; i < rsiSeries.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - stochPeriod + 1; j <= i; j++) {
      if (rsiSeries[j] > hh) hh = rsiSeries[j];
      if (rsiSeries[j] < ll) ll = rsiSeries[j];
    }
    const range = hh - ll;
    rawStoch.push(range === 0 ? 50 : ((rsiSeries[i] - ll) / range) * 100);
  }

  const kSeries = calcSMASeries(rawStoch, kSmooth).filter((v) => v !== null);
  if (!kSeries.length) return { k: null, d: null };
  const dSeries = calcSMASeries(kSeries, dSmooth).filter((v) => v !== null);

  return {
    k: kSeries[kSeries.length - 1],
    d: dSeries.length ? dSeries[dSeries.length - 1] : null
  };
}

function calcMACD(closes, fast = 12, slow = 26, signal = 9) {
  if (closes.length < slow + signal) {
    return { macd: null, signal: null, hist: null, bullCrossRecent: false, bearCrossRecent: false };
  }
  const emaFast = calcEMASeries(closes, fast);
  const emaSlow = calcEMASeries(closes, slow);
  const macdRaw = [];
  for (let i = 0; i < closes.length; i++) {
    if (emaFast[i] !== null && emaSlow[i] !== null) {
      macdRaw.push(emaFast[i] - emaSlow[i]);
    }
  }
  if (macdRaw.length < signal) {
    return { macd: null, signal: null, hist: null, bullCrossRecent: false, bearCrossRecent: false };
  }
  const sigSeries = calcEMASeries(macdRaw, signal);
  const pairs = [];
  for (let i = 0; i < macdRaw.length; i++) {
    if (sigSeries[i] !== null) {
      pairs.push({ m: macdRaw[i], s: sigSeries[i], h: macdRaw[i] - sigSeries[i] });
    }
  }
  if (!pairs.length) {
    return { macd: null, signal: null, hist: null, bullCrossRecent: false, bearCrossRecent: false };
  }

  const last = pairs[pairs.length - 1];
  let bullCrossRecent = false;
  let bearCrossRecent = false;
  const lookbackStart = Math.max(1, pairs.length - 3);
  for (let i = lookbackStart; i < pairs.length; i++) {
    if (pairs[i - 1].h <= 0 && pairs[i].h > 0) bullCrossRecent = true;
    if (pairs[i - 1].h >= 0 && pairs[i].h < 0) bearCrossRecent = true;
  }

  return { macd: last.m, signal: last.s, hist: last.h, bullCrossRecent, bearCrossRecent };
}

function calcADXAndATR(candles, period = 14) {
  const n = candles.length;
  if (n < period + 2) return { atr: null, adx: null, plusDI: null, minusDI: null };

  const tr = [];
  const plusDM = [];
  const minusDM = [];
  for (let i = 1; i < n; i++) {
    const cur = candles[i];
    const prev = candles[i - 1];
    const highDiff = cur.high - prev.high;
    const lowDiff = prev.low - cur.low;
    plusDM.push(highDiff > lowDiff && highDiff > 0 ? highDiff : 0);
    minusDM.push(lowDiff > highDiff && lowDiff > 0 ? lowDiff : 0);
    tr.push(Math.max(cur.high - cur.low, Math.abs(cur.high - prev.close), Math.abs(cur.low - prev.close)));
  }

  const atrSeries = calcRMASeries(tr, period);
  const pDMSeries = calcRMASeries(plusDM, period);
  const mDMSeries = calcRMASeries(minusDM, period);
  const lastAtr = atrSeries[atrSeries.length - 1];

  const dx = [];
  let lastPlusDI = null;
  let lastMinusDI = null;
  for (let i = 0; i < atrSeries.length; i++) {
    if (atrSeries[i] === null || atrSeries[i] === 0 || pDMSeries[i] === null || mDMSeries[i] === null) continue;
    const pDI = (pDMSeries[i] / atrSeries[i]) * 100;
    const mDI = (mDMSeries[i] / atrSeries[i]) * 100;
    const sum = pDI + mDI;
    dx.push(sum === 0 ? 0 : (Math.abs(pDI - mDI) / sum) * 100);
    lastPlusDI = pDI;
    lastMinusDI = mDI;
  }

  const adxSeries = dx.length >= period ? calcRMASeries(dx, period) : [];
  const lastAdx = adxSeries.length ? adxSeries[adxSeries.length - 1] : null;

  return {
    atr: lastAtr,
    adx: lastAdx,
    plusDI: lastPlusDI,
    minusDI: lastMinusDI
  };
}

function calcCCI(candles, period = 14) {
  if (candles.length < period) return null;
  const slice = candles.slice(-period);
  const tps = slice.map((c) => (c.high + c.low + c.close) / 3);
  const mean = tps.reduce((a, b) => a + b, 0) / period;
  const meanDev = tps.reduce((a, b) => a + Math.abs(b - mean), 0) / period;
  if (meanDev === 0) return 0;
  return (tps[tps.length - 1] - mean) / (0.015 * meanDev);
}

function calcWilliamsR(candles, period = 14) {
  if (candles.length < period) return null;
  const slice = candles.slice(-period);
  let hh = -Infinity;
  let ll = Infinity;
  for (const c of slice) {
    if (c.high > hh) hh = c.high;
    if (c.low < ll) ll = c.low;
  }
  const range = hh - ll;
  if (range === 0) return -50;
  return ((hh - slice[slice.length - 1].close) / range) * -100;
}

function calcMFI(candles, period = 14) {
  if (candles.length < period + 1) return null;
  let posFlow = 0;
  let negFlow = 0;
  for (let i = candles.length - period; i < candles.length; i++) {
    const tpCur = (candles[i].high + candles[i].low + candles[i].close) / 3;
    const tpPrev = (candles[i - 1].high + candles[i - 1].low + candles[i - 1].close) / 3;
    const flow = tpCur * (candles[i].volume || 0);
    if (tpCur > tpPrev) posFlow += flow;
    else if (tpCur < tpPrev) negFlow += flow;
  }
  if (posFlow === 0 && negFlow === 0) return 50;
  if (negFlow === 0) return 100;
  const ratio = posFlow / negFlow;
  return 100 - 100 / (1 + ratio);
}

function calcROC(closes, period = 12) {
  if (closes.length <= period) return null;
  const prev = closes[closes.length - 1 - period];
  if (!isFinitePos(prev)) return null;
  return ((closes[closes.length - 1] - prev) / prev) * 100;
}

function calcClassicPivots(candle) {
  if (!candle) return null;
  const { high: h, low: l, close: c } = candle;
  const p = (h + l + c) / 3;
  return {
    r3: round(h + 2 * (p - l), 2),
    r2: round(p + (h - l), 2),
    r1: round(2 * p - l, 2),
    p: round(p, 2),
    s1: round(2 * p - h, 2),
    s2: round(p - (h - l), 2),
    s3: round(l - 2 * (h - p), 2)
  };
}

export function scoreToRating(buy, sell, neutral) {
  const total = buy + sell + neutral;
  if (total === 0) {
    return {
      rating: 'Neutral',
      labelId: 'Data Kurang',
      buy: 0,
      sell: 0,
      neutral: 0,
      total: 0,
      score: 0
    };
  }
  const ratio = (buy - sell) / total;
  const score = Math.round(ratio * 100);
  let rating = 'Neutral';
  let labelId = 'Netral';
  if (ratio >= 0.5) {
    rating = 'Strong Buy';
    labelId = 'Sangat Beli';
  } else if (ratio >= 0.15) {
    rating = 'Buy';
    labelId = 'Beli';
  } else if (ratio <= -0.5) {
    rating = 'Strong Sell';
    labelId = 'Sangat Jual';
  } else if (ratio <= -0.15) {
    rating = 'Sell';
    labelId = 'Jual';
  }
  return { rating, labelId, buy, sell, neutral, total, score };
}

function summarizeList(items) {
  let buy = 0;
  let sell = 0;
  let neutral = 0;
  for (const it of items) {
    if (it.action === 'Buy') buy += 1;
    else if (it.action === 'Sell') sell += 1;
    else if (it.action === 'Neutral') neutral += 1;
  }
  return scoreToRating(buy, sell, neutral);
}

/**
 * Hitung ringkasan teknikal lengkap untuk satu timeframe (Daily atau Weekly).
 */
export function analyzeTimeframe(candles, priceOverride = null) {
  if (!Array.isArray(candles) || candles.length < 2) {
    return null;
  }

  const closes = candles.map((c) => c.close);
  const lastCandle = candles[candles.length - 1];
  const prevCandle = candles[candles.length - 2];
  const price = isFinitePos(priceOverride) ? priceOverride : lastCandle.close;

  // 1. Moving Averages (12 baris: SMA & EMA 5/10/20/50/100/200)
  const maRows = [];
  const maLookup = {};
  for (const period of MA_PERIODS) {
    const smaSeries = calcSMASeries(closes, period);
    const emaSeries = calcEMASeries(closes, period);
    const sma = smaSeries[smaSeries.length - 1];
    const ema = emaSeries[emaSeries.length - 1];

    if (sma !== null) {
      const diffPct = ((price - sma) / sma) * 100;
      const action = price > sma ? 'Buy' : price < sma ? 'Sell' : 'Neutral';
      maRows.push({ id: `SMA${period}`, label: `SMA ${period}`, type: 'SMA', period, value: round(sma, 2), diffPct: round(diffPct, 2), action });
      maLookup[`SMA${period}`] = sma;
    } else {
      maRows.push({ id: `SMA${period}`, label: `SMA ${period}`, type: 'SMA', period, value: null, diffPct: null, action: 'N/A' });
    }

    if (ema !== null) {
      const diffPct = ((price - ema) / ema) * 100;
      const action = price > ema ? 'Buy' : price < ema ? 'Sell' : 'Neutral';
      maRows.push({ id: `EMA${period}`, label: `EMA ${period}`, type: 'EMA', period, value: round(ema, 2), diffPct: round(diffPct, 2), action });
      maLookup[`EMA${period}`] = ema;
    } else {
      maRows.push({ id: `EMA${period}`, label: `EMA ${period}`, type: 'EMA', period, value: null, diffPct: null, action: 'N/A' });
    }
  }

  // Golden Cross / Death Cross (SMA50 vs SMA200)
  const sma50Series = calcSMASeries(closes, 50);
  const sma200Series = calcSMASeries(closes, 200);
  let goldenCross = false;
  let deathCross = false;
  let freshGoldenCross = false;
  if (maLookup.SMA50 !== undefined && maLookup.SMA200 !== undefined) {
    goldenCross = maLookup.SMA50 > maLookup.SMA200;
    deathCross = maLookup.SMA50 < maLookup.SMA200;
    const startIdx = Math.max(1, closes.length - 10);
    for (let i = startIdx; i < closes.length; i++) {
      if (
        sma50Series[i - 1] !== null &&
        sma200Series[i - 1] !== null &&
        sma50Series[i] !== null &&
        sma200Series[i] !== null &&
        sma50Series[i - 1] <= sma200Series[i - 1] &&
        sma50Series[i] > sma200Series[i]
      ) {
        freshGoldenCross = true;
      }
    }
  }

  // 2. Oscillators (9 baris)
  const rsiSeries = calcRSISeries(closes, 14);
  const rsi = rsiSeries[rsiSeries.length - 1];
  const stoch = calcStochastic(candles, 14, 3, 3);
  const stochRsi = calcStochRSI(closes, 14, 14, 3, 3);
  const macd = calcMACD(closes, 12, 26, 9);
  const { atr, adx, plusDI, minusDI } = calcADXAndATR(candles, 14);
  const cci = calcCCI(candles, 14);
  const willR = calcWilliamsR(candles, 14);
  const mfi = calcMFI(candles, 14);
  const roc = calcROC(closes, 12);

  const oscRows = [];

  if (rsi !== null) {
    const action = rsi < 30 ? 'Buy' : rsi > 70 ? 'Sell' : 'Neutral';
    const note = rsi < 30 ? 'Oversold (<30)' : rsi > 70 ? 'Overbought (>70)' : 'Netral (30–70)';
    oscRows.push({ id: 'RSI14', label: 'RSI (14)', value: round(rsi, 2), display: round(rsi, 2).toFixed(2), note, action });
  } else {
    oscRows.push({ id: 'RSI14', label: 'RSI (14)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  if (stoch.k !== null) {
    const action = stoch.k < 20 ? 'Buy' : stoch.k > 80 ? 'Sell' : 'Neutral';
    const note = stoch.k < 20 ? 'Oversold (<20)' : stoch.k > 80 ? 'Overbought (>80)' : (stoch.d !== null ? `%D ${stoch.d.toFixed(1)}` : 'Netral');
    oscRows.push({ id: 'STOCH', label: 'Stoch (14,3,3)', value: round(stoch.k, 2), display: stoch.d !== null ? `${stoch.k.toFixed(1)} / ${stoch.d.toFixed(1)}` : stoch.k.toFixed(1), note, action });
  } else {
    oscRows.push({ id: 'STOCH', label: 'Stoch (14,3,3)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  if (stochRsi.k !== null) {
    const action = stochRsi.k < 20 ? 'Buy' : stochRsi.k > 80 ? 'Sell' : 'Neutral';
    const note = stochRsi.k < 20 ? 'Oversold (<20)' : stochRsi.k > 80 ? 'Overbought (>80)' : 'Netral';
    oscRows.push({ id: 'STOCHRSI', label: 'StochRSI (14)', value: round(stochRsi.k, 2), display: round(stochRsi.k, 2).toFixed(1), note, action });
  } else {
    oscRows.push({ id: 'STOCHRSI', label: 'StochRSI (14)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  if (macd.macd !== null && macd.signal !== null) {
    const action = macd.macd > macd.signal ? 'Buy' : macd.macd < macd.signal ? 'Sell' : 'Neutral';
    const note = macd.bullCrossRecent
      ? 'Bullish Cross!'
      : macd.bearCrossRecent
        ? 'Bearish Cross!'
        : macd.macd > macd.signal
          ? 'MACD > Signal'
          : 'MACD < Signal';
    oscRows.push({ id: 'MACD', label: 'MACD (12,26,9)', value: round(macd.macd, 2), display: `${macd.macd.toFixed(2)}`, note, action });
  } else {
    oscRows.push({ id: 'MACD', label: 'MACD (12,26,9)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  if (adx !== null && plusDI !== null && minusDI !== null) {
    let action = 'Neutral';
    if (adx >= 20 && plusDI > minusDI) action = 'Buy';
    else if (adx >= 20 && minusDI > plusDI) action = 'Sell';
    const trendTxt = adx >= 25 ? 'Tren kuat' : adx >= 20 ? 'Mulai tren' : 'Sideways';
    const note = `${trendTxt} (+DI ${plusDI.toFixed(0)} / -DI ${minusDI.toFixed(0)})`;
    oscRows.push({ id: 'ADX14', label: 'ADX (14)', value: round(adx, 2), display: adx.toFixed(1), note, action });
  } else {
    oscRows.push({ id: 'ADX14', label: 'ADX (14)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  if (willR !== null) {
    const action = willR < -80 ? 'Buy' : willR > -20 ? 'Sell' : 'Neutral';
    const note = willR < -80 ? 'Oversold (<-80)' : willR > -20 ? 'Overbought (>-20)' : 'Netral';
    oscRows.push({ id: 'WILLR', label: 'Williams %R (14)', value: round(willR, 2), display: willR.toFixed(1), note, action });
  } else {
    oscRows.push({ id: 'WILLR', label: 'Williams %R (14)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  if (cci !== null) {
    const action = cci < -100 ? 'Buy' : cci > 100 ? 'Sell' : 'Neutral';
    const note = cci < -100 ? 'Oversold (<-100)' : cci > 100 ? 'Overbought (>100)' : 'Netral';
    oscRows.push({ id: 'CCI14', label: 'CCI (14)', value: round(cci, 2), display: cci.toFixed(1), note, action });
  } else {
    oscRows.push({ id: 'CCI14', label: 'CCI (14)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  if (mfi !== null) {
    const action = mfi < 20 ? 'Buy' : mfi > 80 ? 'Sell' : 'Neutral';
    const note = mfi < 20 ? 'Oversold (<20)' : mfi > 80 ? 'Overbought (>80)' : 'Aliran dana normal';
    oscRows.push({ id: 'MFI14', label: 'MFI (14)', value: round(mfi, 2), display: mfi.toFixed(1), note, action });
  } else {
    oscRows.push({ id: 'MFI14', label: 'MFI (14)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  if (roc !== null) {
    const action = roc > 0 ? 'Buy' : roc < 0 ? 'Sell' : 'Neutral';
    const note = roc > 0 ? 'Momentum positif' : roc < 0 ? 'Momentum negatif' : 'Datar';
    oscRows.push({ id: 'ROC12', label: 'ROC (12)', value: round(roc, 2), display: `${roc > 0 ? '+' : ''}${roc.toFixed(2)}%`, note, action });
  } else {
    oscRows.push({ id: 'ROC12', label: 'ROC (12)', value: null, display: '-', note: 'Data kurang', action: 'N/A' });
  }

  const maSummary = summarizeList(maRows);
  const oscSummary = summarizeList(oscRows);
  const overall = scoreToRating(
    maSummary.buy + oscSummary.buy,
    maSummary.sell + oscSummary.sell,
    maSummary.neutral + oscSummary.neutral
  );

  // Pivots klasik dari candle sebelumnya yang sudah selesai
  const pivots = calcClassicPivots(prevCandle);

  return {
    bars: candles.length,
    summary: overall,
    maSummary,
    oscSummary,
    maRows,
    oscRows,
    pivots,
    metrics: {
      rsi: round(rsi, 2),
      macd: round(macd.macd, 2),
      macdSignal: round(macd.signal, 2),
      macdHist: round(macd.hist, 2),
      adx: round(adx, 2),
      atr: round(atr, 2),
      atrPct: atr !== null && isFinitePos(price) ? round((atr / price) * 100, 2) : null,
      sma20: maLookup.SMA20 !== undefined ? round(maLookup.SMA20, 2) : null,
      sma50: maLookup.SMA50 !== undefined ? round(maLookup.SMA50, 2) : null,
      sma200: maLookup.SMA200 !== undefined ? round(maLookup.SMA200, 2) : null,
      ema20: maLookup.EMA20 !== undefined ? round(maLookup.EMA20, 2) : null
    },
    flags: {
      goldenCross,
      deathCross,
      freshGoldenCross,
      aboveMa200: maLookup.SMA200 !== undefined ? price > maLookup.SMA200 : false,
      aboveMa50: maLookup.SMA50 !== undefined ? price > maLookup.SMA50 : false,
      aboveMa20: maLookup.SMA20 !== undefined ? price > maLookup.SMA20 : false,
      rsiOversold: rsi !== null && rsi < 30,
      rsiOverbought: rsi !== null && rsi > 70,
      macdBullCross: macd.bullCrossRecent,
      macdBearCross: macd.bearCrossRecent
    }
  };
}

/**
 * Bangun 1 objek screener lengkap (1D + agregasi 1W) dari respons JSON Yahoo Finance.
 */
export function buildScreenerRecordFromYahoo(json, info = {}) {
  const { meta, offsetSec, candles } = extractCandlesFromYahooJson(json);
  if (candles.length < 5) {
    throw new Error('Riwayat candle terlalu sedikit untuk analisis teknikal');
  }

  const last = candles[candles.length - 1];
  const prev = candles[candles.length - 2];

  const ticker = normalizeIdxTicker(info.ticker || meta.symbol || '');
  const yahooSymbol = buildYahooIdxSymbol(ticker) || String(meta.symbol || '');
  const name = info.name || meta.shortName || meta.longName || ticker;
  const sector = info.sector || 'Bebas / Kustom';
  const tier = info.tier || 'Bebas';

  const price = isFinitePos(meta.regularMarketPrice) ? meta.regularMarketPrice : last.close;
  const prevClose = isFinitePos(prev.close) ? prev.close : (isFinitePos(meta.previousClose) ? meta.previousClose : last.open);
  const change = price - prevClose;
  const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;

  // Volume & Nilai transaksi (vs rata-rata 20 hari sebelum candle terakhir)
  const volSlice = candles.slice(Math.max(0, candles.length - 21), candles.length - 1);
  const avgVol20 = volSlice.length
    ? volSlice.reduce((s, c) => s + (c.volume || 0), 0) / volSlice.length
    : 0;
  const latestVol = last.volume || 0;
  const volRatio = avgVol20 > 0 ? latestVol / avgVol20 : null;
  const valueIdr = price * latestVol;

  // High/Low 20 hari (sebelum candle terakhir untuk cek breakout) & 52 minggu
  const prior20 = candles.slice(Math.max(0, candles.length - 21), candles.length - 1);
  const high20 = prior20.length ? Math.max(...prior20.map((c) => c.high)) : last.high;
  const low20 = prior20.length ? Math.min(...prior20.map((c) => c.low)) : last.low;
  const high52w = Math.max(...candles.map((c) => c.high));
  const low52w = Math.min(...candles.map((c) => c.low));

  const daily = analyzeTimeframe(candles, price);
  const weeklyCandles = aggregateWeeklyCandles(candles);
  const weekly = analyzeTimeframe(weeklyCandles, price);

  const breakout20d = prior20.length >= 10 && price >= high20;
  const breakdown20d = prior20.length >= 10 && price <= low20;
  const volumeSpike = volRatio !== null && volRatio >= 1.5;
  const near52wHigh = high52w > 0 && price >= high52w * 0.95;
  const near52wLow = low52w > 0 && price <= low52w * 1.05;

  const marketDate = last.time;
  const marketTs = Number.isFinite(meta.regularMarketTime) ? meta.regularMarketTime : last.ts;
  const marketTimeStr = formatDateYmd(marketTs, offsetSec);

  return {
    ticker,
    yahooSymbol,
    name,
    sector,
    tier,
    isCustom: Boolean(info.isCustom),
    currency: meta.currency || 'IDR',
    price: round(price, 2),
    prevClose: round(prevClose, 2),
    change: round(change, 2),
    changePct: round(changePct, 2),
    dayHigh: round(last.high, 2),
    dayLow: round(last.low, 2),
    volume: Math.round(latestVol),
    avgVol20: Math.round(avgVol20),
    volRatio: round(volRatio, 2),
    valueIdr: Math.round(valueIdr),
    high20: round(high20, 2),
    low20: round(low20, 2),
    high52w: round(high52w, 2),
    low52w: round(low52w, 2),
    marketDate: marketDate || marketTimeStr,
    updatedAt: new Date().toISOString(),
    flags: {
      breakout20d,
      breakdown20d,
      volumeSpike,
      near52wHigh,
      near52wLow
    },
    timeframes: {
      '1d': daily,
      '1w': weekly
    }
  };
}

/**
 * Bangun data garis MA/EMA untuk overlay Lightweight Charts di modal detail.
 */
export function buildLineOverlaySeries(candles, type = 'SMA', period = 20) {
  const closes = candles.map((c) => c.close);
  const values = type === 'EMA' ? calcEMASeries(closes, period) : calcSMASeries(closes, period);
  const out = [];
  for (let i = 0; i < candles.length; i++) {
    if (values[i] !== null) {
      out.push({ time: candles[i].time, value: round(values[i], 2) });
    }
  }
  return out;
}

export function buildEmptySnapshot(totalUniverse = 80) {
  return {
    schemaVersion: '1.0',
    source: 'yahoo-finance-eod',
    status: 'pending',
    generatedAt: null,
    marketDate: null,
    timeframe: '1d',
    totalUniverse,
    processedCount: 0,
    failedTickers: [],
    items: []
  };
}
