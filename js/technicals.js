/**
 * Engine Indikator Teknikal Murni (tanpa dependensi eksternal) untuk Screener Teknikal IDX.
 * Menghitung:
 * - Moving Averages: SMA & EMA (5, 10, 20, 50, 100, 200) + deteksi Golden/Death Cross
 * - Oscillators: RSI(14), Stochastic(14,3,3), CCI(20), ADX(14), Williams %R(14),
 *   MACD(12,26,9), ATR(14), Momentum(10)
 * - Pivot Points Klasik BEI (dibulatkan sesuai fraksi harga BEI)
 * - Volume Spike (vs rata-rata 20 bar sebelumnya) & Breakout High/Low 20/50 bar
 * - Agregasi skor & rating gaya Investing.com: Strong Buy / Buy / Neutral / Sell / Strong Sell
 */

import { getIdxTickSize } from './utils.js';

export const MA_PERIODS = [5, 10, 20, 50, 100, 200];

const RATING_META_MAP = {
  strong_buy: { key: 'strong_buy', label: 'Strong Buy', shortLabel: 'S. Buy', rank: 5 },
  buy: { key: 'buy', label: 'Buy', shortLabel: 'Buy', rank: 4 },
  neutral: { key: 'neutral', label: 'Neutral', shortLabel: 'Neutral', rank: 3 },
  sell: { key: 'sell', label: 'Sell', shortLabel: 'Sell', rank: 2 },
  strong_sell: { key: 'strong_sell', label: 'Strong Sell', shortLabel: 'S. Sell', rank: 1 }
};

export function getRatingMeta(keyOrLabel) {
  const raw = String(keyOrLabel || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  return RATING_META_MAP[raw] || RATING_META_MAP.neutral;
}

export function roundToIdxTick(price) {
  if (!Number.isFinite(price) || price <= 0) return null;
  const tick = getIdxTickSize(price);
  return Math.round(price / tick) * tick;
}

function roundNum(val, decimals = 2) {
  if (!Number.isFinite(val)) return null;
  const p = 10 ** decimals;
  return Math.round(val * p) / p;
}

export function calcSMA(values, period) {
  if (!Array.isArray(values) || values.length < period || period <= 0) return null;
  let sum = 0;
  for (let i = values.length - period; i < values.length; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) return null;
    sum += v;
  }
  return sum / period;
}

export function calcEMAArray(values, period) {
  const len = values.length;
  const out = new Array(len).fill(null);
  if (len < period || period <= 0) return out;
  let seedSum = 0;
  for (let i = 0; i < period; i++) {
    if (!Number.isFinite(values[i])) return out;
    seedSum += values[i];
  }
  let prev = seedSum / period;
  out[period - 1] = prev;
  const k = 2 / (period + 1);
  for (let i = period; i < len; i++) {
    const v = values[i];
    if (!Number.isFinite(v)) {
      out[i] = prev;
      continue;
    }
    prev = v * k + prev * (1 - k);
    out[i] = prev;
  }
  return out;
}

export function calcSMAArray(values, period) {
  const len = values.length;
  const out = new Array(len).fill(null);
  if (len < period || period <= 0) return out;
  let sum = 0;
  for (let i = 0; i < len; i++) {
    sum += values[i];
    if (i >= period) sum -= values[i - period];
    if (i >= period - 1) out[i] = sum / period;
  }
  return out;
}

export function calcSMASeries(candles, period) {
  if (!Array.isArray(candles) || candles.length < period) return [];
  const closes = candles.map((c) => Number(c.close));
  const arr = calcSMAArray(closes, period);
  const out = [];
  for (let i = 0; i < candles.length; i++) {
    if (Number.isFinite(arr[i])) {
      out.push({ time: candles[i].time, value: arr[i] });
    }
  }
  return out;
}

export function calcEMASeries(candles, period) {
  if (!Array.isArray(candles) || candles.length < period) return [];
  const closes = candles.map((c) => Number(c.close));
  const arr = calcEMAArray(closes, period);
  const out = [];
  for (let i = 0; i < candles.length; i++) {
    if (Number.isFinite(arr[i])) {
      out.push({ time: candles[i].time, value: arr[i] });
    }
  }
  return out;
}

export function calcRSI(closes, period = 14) {
  if (!Array.isArray(closes) || closes.length <= period) return null;
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) gainSum += diff;
    else lossSum -= diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
  }
  if (avgLoss === 0) return avgGain === 0 ? 50 : 100;
  const rs = avgGain / avgLoss;
  return 100 - 100 / (1 + rs);
}

export function calcRSISeries(candles, period = 14) {
  if (!Array.isArray(candles) || candles.length <= period) return [];
  let gainSum = 0;
  let lossSum = 0;
  for (let i = 1; i <= period; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    if (diff >= 0) gainSum += diff;
    else lossSum += -diff;
  }
  let avgGain = gainSum / period;
  let avgLoss = lossSum / period;
  const out = [];
  const firstRsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  out.push({ time: candles[period].time, value: roundNum(firstRsi, 2) });

  for (let i = period + 1; i < candles.length; i++) {
    const diff = candles[i].close - candles[i - 1].close;
    const gain = diff > 0 ? diff : 0;
    const loss = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + gain) / period;
    avgLoss = (avgLoss * (period - 1) + loss) / period;
    const rsi = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
    out.push({ time: candles[i].time, value: roundNum(rsi, 2) });
  }
  return out;
}

export function calcStochasticSeries(candles, kPeriod = 14, kSmooth = 3, dPeriod = 3) {
  if (!Array.isArray(candles) || candles.length < kPeriod + kSmooth + dPeriod) return [];
  const rawK = [];
  for (let i = kPeriod - 1; i < candles.length; i++) {
    let hh = -Infinity;
    let ll = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (candles[j].high > hh) hh = candles[j].high;
      if (candles[j].low < ll) ll = candles[j].low;
    }
    const val = hh === ll ? 50 : ((candles[i].close - ll) / (hh - ll)) * 100;
    rawK.push({ time: candles[i].time, value: val });
  }
  const smoothK = [];
  for (let i = kSmooth - 1; i < rawK.length; i++) {
    let sum = 0;
    for (let j = i - kSmooth + 1; j <= i; j++) sum += rawK[j].value;
    smoothK.push({ time: rawK[i].time, k: sum / kSmooth });
  }
  const out = [];
  for (let i = dPeriod - 1; i < smoothK.length; i++) {
    let sum = 0;
    for (let j = i - dPeriod + 1; j <= i; j++) sum += smoothK[j].k;
    out.push({
      time: smoothK[i].time,
      k: roundNum(smoothK[i].k, 2),
      d: roundNum(sum / dPeriod, 2)
    });
  }
  return out;
}

export function calcMACDSeries(candles, fast = 12, slow = 26, signalPeriod = 9) {
  if (!Array.isArray(candles) || candles.length < slow + signalPeriod) return [];
  const closes = candles.map((c) => c.close);
  const emaFast = calcEMAArray(closes, fast);
  const emaSlow = calcEMAArray(closes, slow);
  const macdLine = [];
  const times = [];
  for (let i = 0; i < candles.length; i++) {
    if (Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i])) {
      macdLine.push(emaFast[i] - emaSlow[i]);
      times.push(candles[i].time);
    }
  }
  if (macdLine.length < signalPeriod) return [];
  const sigArr = calcEMAArray(macdLine, signalPeriod);
  const out = [];
  for (let i = 0; i < macdLine.length; i++) {
    if (Number.isFinite(sigArr[i])) {
      const m = macdLine[i];
      const s = sigArr[i];
      out.push({
        time: times[i],
        macd: roundNum(m, 2),
        signal: roundNum(s, 2),
        hist: roundNum(m - s, 2)
      });
    }
  }
  return out;
}

export function calcFisherSeries(candles, period = 9) {
  if (!Array.isArray(candles) || candles.length < period) return [];
  const out = [];
  let value = 0;
  let fisher = 0;
  for (let i = period - 1; i < candles.length; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - period + 1; j <= i; j++) {
      const mid = (candles[j].high + candles[j].low) / 2;
      if (mid > hi) hi = mid;
      if (mid < lo) lo = mid;
    }
    const mid = (candles[i].high + candles[i].low) / 2;
    const raw = hi === lo ? 0 : 2 * ((mid - lo) / (hi - lo) - 0.5);
    value = Math.max(-0.999, Math.min(0.999, 0.33 * raw + 0.67 * value));
    const prevFisher = fisher;
    fisher = 0.5 * Math.log((1 + value) / (1 - value)) + 0.5 * prevFisher;
    out.push({
      time: candles[i].time,
      fisher: roundNum(fisher, 2),
      trigger: roundNum(prevFisher, 2)
    });
  }
  return out;
}

export function calcMACD(closes, fast = 12, slow = 26, signalPeriod = 9) {
  if (!Array.isArray(closes) || closes.length < slow + signalPeriod) return null;
  const emaFast = calcEMAArray(closes, fast);
  const emaSlow = calcEMAArray(closes, slow);
  const macdLine = [];
  for (let i = 0; i < closes.length; i++) {
    if (Number.isFinite(emaFast[i]) && Number.isFinite(emaSlow[i])) {
      macdLine.push(emaFast[i] - emaSlow[i]);
    }
  }
  if (macdLine.length < signalPeriod) return null;
  const signalArr = calcEMAArray(macdLine, signalPeriod);
  const lastIdx = macdLine.length - 1;
  const macd = macdLine[lastIdx];
  const signal = signalArr[lastIdx];
  if (!Number.isFinite(macd) || !Number.isFinite(signal)) return null;
  const prevHist = lastIdx > 0 && Number.isFinite(signalArr[lastIdx - 1])
    ? macdLine[lastIdx - 1] - signalArr[lastIdx - 1]
    : null;
  return {
    macd,
    signal,
    hist: macd - signal,
    prevHist
  };
}

export function calcStochastic(highs, lows, closes, kPeriod = 14, kSmooth = 3, dPeriod = 3) {
  const n = closes.length;
  if (n < kPeriod + kSmooth + dPeriod - 2) return null;
  const rawK = [];
  for (let i = kPeriod - 1; i < n; i++) {
    let hi = -Infinity;
    let lo = Infinity;
    for (let j = i - kPeriod + 1; j <= i; j++) {
      if (highs[j] > hi) hi = highs[j];
      if (lows[j] < lo) lo = lows[j];
    }
    rawK.push(hi === lo ? 50 : ((closes[i] - lo) / (hi - lo)) * 100);
  }
  const slowK = calcSMAArray(rawK, kSmooth).filter((v) => Number.isFinite(v));
  const slowD = calcSMAArray(slowK, dPeriod).filter((v) => Number.isFinite(v));
  if (!slowK.length || !slowD.length) return null;
  return {
    k: slowK[slowK.length - 1],
    d: slowD[slowD.length - 1]
  };
}

export function calcCCI(highs, lows, closes, period = 20) {
  const n = closes.length;
  if (n < period) return null;
  const tps = [];
  for (let i = n - period; i < n; i++) {
    tps.push((highs[i] + lows[i] + closes[i]) / 3);
  }
  const mean = tps.reduce((a, b) => a + b, 0) / period;
  const mad = tps.reduce((a, b) => a + Math.abs(b - mean), 0) / period;
  if (mad === 0) return 0;
  return (tps[tps.length - 1] - mean) / (0.015 * mad);
}

export function calcWilliamsR(highs, lows, closes, period = 14) {
  const n = closes.length;
  if (n < period) return null;
  let hi = -Infinity;
  let lo = Infinity;
  for (let i = n - period; i < n; i++) {
    if (highs[i] > hi) hi = highs[i];
    if (lows[i] < lo) lo = lows[i];
  }
  if (hi === lo) return -50;
  return ((hi - closes[n - 1]) / (hi - lo)) * -100;
}

export function calcATR(highs, lows, closes, period = 14) {
  const n = closes.length;
  if (n <= period) return null;
  const trs = [];
  for (let i = 1; i < n; i++) {
    const tr = Math.max(
      highs[i] - lows[i],
      Math.abs(highs[i] - closes[i - 1]),
      Math.abs(lows[i] - closes[i - 1])
    );
    trs.push(tr);
  }
  let atr = trs.slice(0, period).reduce((a, b) => a + b, 0) / period;
  for (let i = period; i < trs.length; i++) {
    atr = (atr * (period - 1) + trs[i]) / period;
  }
  return atr;
}

export function calcADX(highs, lows, closes, period = 14) {
  const n = closes.length;
  if (n < period * 2 + 1) return null;
  const trs = [];
  const plusDMs = [];
  const minusDMs = [];
  for (let i = 1; i < n; i++) {
    const upMove = highs[i] - highs[i - 1];
    const downMove = lows[i - 1] - lows[i];
    plusDMs.push(upMove > downMove && upMove > 0 ? upMove : 0);
    minusDMs.push(downMove > upMove && downMove > 0 ? downMove : 0);
    trs.push(
      Math.max(
        highs[i] - lows[i],
        Math.abs(highs[i] - closes[i - 1]),
        Math.abs(lows[i] - closes[i - 1])
      )
    );
  }
  let trSmooth = trs.slice(0, period).reduce((a, b) => a + b, 0);
  let pSmooth = plusDMs.slice(0, period).reduce((a, b) => a + b, 0);
  let mSmooth = minusDMs.slice(0, period).reduce((a, b) => a + b, 0);

  const dxs = [];
  const pushDx = () => {
    const pDI = trSmooth > 0 ? (pSmooth / trSmooth) * 100 : 0;
    const mDI = trSmooth > 0 ? (mSmooth / trSmooth) * 100 : 0;
    const sumDI = pDI + mDI;
    const dx = sumDI > 0 ? (Math.abs(pDI - mDI) / sumDI) * 100 : 0;
    dxs.push({ dx, plusDI: pDI, minusDI: mDI });
  };
  pushDx();

  for (let i = period; i < trs.length; i++) {
    trSmooth = trSmooth - trSmooth / period + trs[i];
    pSmooth = pSmooth - pSmooth / period + plusDMs[i];
    mSmooth = mSmooth - mSmooth / period + minusDMs[i];
    pushDx();
  }

  if (dxs.length < period) return null;
  let adx = dxs.slice(0, period).reduce((a, b) => a + b.dx, 0) / period;
  for (let i = period; i < dxs.length; i++) {
    adx = (adx * (period - 1) + dxs[i].dx) / period;
  }
  const last = dxs[dxs.length - 1];
  return { adx, plusDI: last.plusDI, minusDI: last.minusDI };
}

export function calcMomentum(closes, period = 10) {
  const n = closes.length;
  if (n <= period) return null;
  const prev = closes[n - 1 - period];
  if (!Number.isFinite(prev) || prev === 0) return null;
  return {
    diff: closes[n - 1] - prev,
    pct: ((closes[n - 1] - prev) / prev) * 100
  };
}

export function calcPivotPoints(candles) {
  if (!Array.isArray(candles) || candles.length < 2) return null;
  // Gunakan bar sebelumnya yang sudah selesai agar level Pivot stabil selama sesi berjalan
  const ref = candles[candles.length - 2];
  const h = Number(ref.high);
  const l = Number(ref.low);
  const c = Number(ref.close);
  if (![h, l, c].every((v) => Number.isFinite(v) && v > 0)) return null;
  const p = (h + l + c) / 3;
  const r1 = 2 * p - l;
  const s1 = 2 * p - h;
  const r2 = p + (h - l);
  const s2 = p - (h - l);
  return {
    p: roundToIdxTick(p),
    r1: roundToIdxTick(r1),
    r2: roundToIdxTick(r2),
    s1: roundToIdxTick(s1),
    s2: roundToIdxTick(s2)
  };
}

function tallySignals(rows) {
  let buy = 0;
  let neutral = 0;
  let sell = 0;
  for (const r of rows) {
    if (r.signal === 'buy') buy++;
    else if (r.signal === 'sell') sell++;
    else if (r.signal === 'neutral') neutral++;
  }
  const total = buy + neutral + sell;
  const score = total > 0 ? Math.round(((buy - sell) / total) * 100) : 0;
  return { buy, neutral, sell, total, score, ratingKey: scoreToRatingKey(score) };
}

export function scoreToRatingKey(score) {
  if (!Number.isFinite(score)) return 'neutral';
  if (score >= 45) return 'strong_buy';
  if (score >= 15) return 'buy';
  if (score <= -45) return 'strong_sell';
  if (score <= -15) return 'sell';
  return 'neutral';
}

export function downsampleSparkline(closes, points = 18) {
  if (!Array.isArray(closes) || !closes.length) return [];
  const clean = closes.filter((v) => Number.isFinite(v));
  if (clean.length <= points) return clean.map((v) => roundNum(v, 2));
  const out = [];
  const step = (clean.length - 1) / (points - 1);
  for (let i = 0; i < points; i++) {
    out.push(roundNum(clean[Math.round(i * step)], 2));
  }
  return out;
}

export function analyzeCandlesTechnical(candles, quote = null) {
  const valid = (Array.isArray(candles) ? candles : []).filter(
    (c) =>
      c &&
      Number.isFinite(Number(c.open)) &&
      Number.isFinite(Number(c.high)) &&
      Number.isFinite(Number(c.low)) &&
      Number.isFinite(Number(c.close)) &&
      Number(c.close) > 0
  );

  if (valid.length < 5) {
    return null;
  }

  const highs = valid.map((c) => Number(c.high));
  const lows = valid.map((c) => Number(c.low));
  const closes = valid.map((c) => Number(c.close));
  const vols = valid.map((c) => Math.max(0, Number(c.volume || 0)));
  const lastBar = valid[valid.length - 1];
  const prevBar = valid.length >= 2 ? valid[valid.length - 2] : null;
  const price = Number.isFinite(Number(quote?.price)) && Number(quote.price) > 0
    ? Number(quote.price)
    : closes[closes.length - 1];
  const prevClose = Number.isFinite(Number(quote?.previousClose)) && Number(quote.previousClose) > 0
    ? Number(quote.previousClose)
    : prevBar?.close ?? price;
  const changePct = prevClose > 0 ? ((price - prevClose) / prevClose) * 100 : 0;

  // Moving Averages (SMA & EMA)
  const movingAverages = [];
  for (const period of MA_PERIODS) {
    const smaVal = calcSMA(closes, period);
    if (Number.isFinite(smaVal)) {
      const diffPct = ((price - smaVal) / smaVal) * 100;
      const signal = Math.abs(diffPct) < 0.05 ? 'neutral' : price > smaVal ? 'buy' : 'sell';
      movingAverages.push({
        id: `SMA${period}`,
        name: `SMA ${period}`,
        type: 'SMA',
        period,
        value: roundNum(smaVal, 2),
        signal
      });
    }
    const emaArr = calcEMAArray(closes, period);
    const emaVal = emaArr[emaArr.length - 1];
    if (Number.isFinite(emaVal)) {
      const diffPct = ((price - emaVal) / emaVal) * 100;
      const signal = Math.abs(diffPct) < 0.05 ? 'neutral' : price > emaVal ? 'buy' : 'sell';
      movingAverages.push({
        id: `EMA${period}`,
        name: `EMA ${period}`,
        type: 'EMA',
        period,
        value: roundNum(emaVal, 2),
        signal
      });
    }
  }

  // Oscillators
  const oscillators = [];
  const rsi14 = calcRSI(closes, 14);
  if (Number.isFinite(rsi14)) {
    const sig = rsi14 < 30 ? 'buy' : rsi14 > 70 ? 'sell' : rsi14 >= 55 ? 'buy' : rsi14 <= 45 ? 'sell' : 'neutral';
    oscillators.push({
      id: 'RSI14',
      name: 'RSI (14)',
      value: roundNum(rsi14, 1),
      display: roundNum(rsi14, 1).toFixed(1),
      note: rsi14 < 30 ? 'Oversold' : rsi14 > 70 ? 'Overbought' : 'Normal',
      signal: sig
    });
  }

  const stoch = calcStochastic(highs, lows, closes, 14, 3, 3);
  if (stoch) {
    let sig = 'neutral';
    if (stoch.k < 20 && stoch.k > stoch.d) sig = 'buy';
    else if (stoch.k > 80 && stoch.k < stoch.d) sig = 'sell';
    else if (stoch.k < 20) sig = 'buy';
    else if (stoch.k > 80) sig = 'sell';
    oscillators.push({
      id: 'STOCH',
      name: 'STOCH (14,3,3)',
      value: roundNum(stoch.k, 1),
      d: roundNum(stoch.d, 1),
      display: `${roundNum(stoch.k, 1).toFixed(1)} / ${roundNum(stoch.d, 1).toFixed(1)}`,
      note: stoch.k < 20 ? 'Oversold' : stoch.k > 80 ? 'Overbought' : '',
      signal: sig
    });
  }

  const cci = calcCCI(highs, lows, closes, 20);
  if (Number.isFinite(cci)) {
    const sig = cci < -100 ? 'buy' : cci > 100 ? 'sell' : 'neutral';
    oscillators.push({
      id: 'CCI20',
      name: 'CCI (20)',
      value: roundNum(cci, 1),
      display: roundNum(cci, 1).toFixed(1),
      note: cci < -100 ? 'Oversold' : cci > 100 ? 'Overbought' : '',
      signal: sig
    });
  }

  const adx = calcADX(highs, lows, closes, 14);
  if (adx) {
    const sig = adx.adx >= 20 ? (adx.plusDI > adx.minusDI ? 'buy' : 'sell') : 'neutral';
    oscillators.push({
      id: 'ADX14',
      name: 'ADX (14)',
      value: roundNum(adx.adx, 1),
      plusDI: roundNum(adx.plusDI, 1),
      minusDI: roundNum(adx.minusDI, 1),
      display: roundNum(adx.adx, 1).toFixed(1),
      note: adx.adx >= 25 ? 'Tren kuat' : adx.adx < 20 ? 'Sideways' : 'Sedang',
      signal: sig
    });
  }

  const willr = calcWilliamsR(highs, lows, closes, 14);
  if (Number.isFinite(willr)) {
    const sig = willr < -80 ? 'buy' : willr > -20 ? 'sell' : 'neutral';
    oscillators.push({
      id: 'WILLR14',
      name: 'Williams %R (14)',
      value: roundNum(willr, 1),
      display: roundNum(willr, 1).toFixed(1),
      note: willr < -80 ? 'Oversold' : willr > -20 ? 'Overbought' : '',
      signal: sig
    });
  }

  const macd = calcMACD(closes, 12, 26, 9);
  if (macd) {
    const sig = macd.macd > macd.signal ? 'buy' : macd.macd < macd.signal ? 'sell' : 'neutral';
    oscillators.push({
      id: 'MACD',
      name: 'MACD (12,26,9)',
      value: roundNum(macd.macd, 2),
      signalLine: roundNum(macd.signal, 2),
      hist: roundNum(macd.hist, 2),
      display: `${roundNum(macd.macd, 2).toFixed(2)}`,
      note: macd.hist > 0 ? 'Bullish hist' : macd.hist < 0 ? 'Bearish hist' : '',
      signal: sig
    });
  }

  const mom = calcMomentum(closes, 10);
  if (mom) {
    const sig = mom.pct > 0.5 ? 'buy' : mom.pct < -0.5 ? 'sell' : 'neutral';
    oscillators.push({
      id: 'MOM10',
      name: 'Momentum (10)',
      value: roundNum(mom.pct, 2),
      display: `${mom.pct >= 0 ? '+' : ''}${roundNum(mom.pct, 2).toFixed(2)}%`,
      note: '',
      signal: sig
    });
  }

  const fishSeries = calcFisherSeries(candles, 9);
  if (fishSeries.length) {
    const fLast = fishSeries[fishSeries.length - 1];
    const sig = fLast.fisher > fLast.trigger ? 'buy' : fLast.fisher < fLast.trigger ? 'sell' : 'neutral';
    oscillators.push({
      id: 'FISHER9',
      name: 'Fisher (9)',
      value: roundNum(fLast.fisher, 2),
      trigger: roundNum(fLast.trigger, 2),
      display: `${roundNum(fLast.fisher, 2).toFixed(2)} / ${roundNum(fLast.trigger, 2).toFixed(2)}`,
      note: fLast.fisher > fLast.trigger ? 'Bullish cross' : fLast.fisher < fLast.trigger ? 'Bearish cross' : '',
      signal: sig
    });
  }

  const atr14 = calcATR(highs, lows, closes, 14);
  const atrPct = Number.isFinite(atr14) && price > 0 ? (atr14 / price) * 100 : null;
  if (Number.isFinite(atr14)) {
    oscillators.push({
      id: 'ATR14',
      name: 'ATR (14)',
      value: roundNum(atr14, 1),
      display: `${roundNum(atr14, 1)} (${roundNum(atrPct, 2)}%)`,
      note: atrPct >= 4 ? 'Volatilitas tinggi' : atrPct >= 2 ? 'Sedang' : 'Rendah',
      signal: 'neutral',
      informational: true
    });
  }

  const maSummary = tallySignals(movingAverages);
  const oscVoteRows = oscillators.filter((o) => !o.informational);
  const oscSummary = tallySignals(oscVoteRows);
  const overall = tallySignals([...movingAverages, ...oscVoteRows]);

  // Volume & Breakout khas IDX
  const latestVol = Number.isFinite(Number(quote?.volume)) && Number(quote.volume) >= 0
    ? Number(quote.volume)
    : vols[vols.length - 1];
  const prevVolSlice = vols.length > 20 ? vols.slice(-21, -1) : vols.slice(0, -1);
  const avgVol20 = prevVolSlice.length
    ? prevVolSlice.reduce((a, b) => a + b, 0) / prevVolSlice.length
    : 0;
  const volRatio = avgVol20 > 0 ? latestVol / avgVol20 : null;

  const prevHighs20 = highs.length > 20 ? highs.slice(-21, -1) : highs.slice(0, -1);
  const prevLows20 = lows.length > 20 ? lows.slice(-21, -1) : lows.slice(0, -1);
  const high20 = prevHighs20.length ? Math.max(...prevHighs20) : null;
  const low20 = prevLows20.length ? Math.min(...prevLows20) : null;

  const prevHighs50 = highs.length > 50 ? highs.slice(-51, -1) : [];
  const high50 = prevHighs50.length ? Math.max(...prevHighs50) : null;

  // Golden Cross / Death Cross detection (SMA50 vs SMA200 dalam 10 bar terakhir)
  const sma50Arr = calcSMAArray(closes, 50);
  const sma200Arr = calcSMAArray(closes, 200);
  let goldenCross = false;
  let deathCross = false;
  let trendMa50_200 = 'none';
  if (closes.length >= 200) {
    const last50 = sma50Arr[closes.length - 1];
    const last200 = sma200Arr[closes.length - 1];
    if (Number.isFinite(last50) && Number.isFinite(last200)) {
      trendMa50_200 = last50 > last200 ? 'bullish' : 'bearish';
      const lookbackStart = Math.max(200, closes.length - 10);
      for (let i = lookbackStart; i < closes.length; i++) {
        if (sma50Arr[i - 1] <= sma200Arr[i - 1] && sma50Arr[i] > sma200Arr[i]) goldenCross = true;
        if (sma50Arr[i - 1] >= sma200Arr[i - 1] && sma50Arr[i] < sma200Arr[i]) deathCross = true;
      }
    }
  }

  const pivots = calcPivotPoints(valid);

  return {
    price: roundNum(price, 2),
    previousClose: roundNum(prevClose, 2),
    changePct: roundNum(changePct, 2),
    volume: Math.round(latestVol || 0),
    avgVol20: Math.round(avgVol20 || 0),
    volRatio: roundNum(volRatio, 2),
    high20: roundNum(high20, 2),
    low20: roundNum(low20, 2),
    high50: roundNum(high50, 2),
    isVolumeSpike: Number.isFinite(volRatio) && volRatio >= 1.5,
    isBreakout20: Number.isFinite(high20) && price >= high20,
    isBreakdown20: Number.isFinite(low20) && price <= low20,
    goldenCross,
    deathCross,
    trendMa50_200,
    rsi14: roundNum(rsi14, 1),
    macd: macd ? roundNum(macd.macd, 2) : null,
    macdHist: macd ? roundNum(macd.hist, 2) : null,
    stochK: stoch ? roundNum(stoch.k, 1) : null,
    cci20: roundNum(cci, 1),
    adx14: adx ? roundNum(adx.adx, 1) : null,
    willr14: roundNum(willr, 1),
    atr14: roundNum(atr14, 1),
    atrPct: roundNum(atrPct, 2),
    lastBar,
    pivots,
    movingAverages,
    oscillators,
    maSummary,
    oscSummary,
    overall,
    ratingKey: overall.ratingKey,
    ratingLabel: getRatingMeta(overall.ratingKey).label,
    score: overall.score,
    spark: downsampleSparkline(closes, 18),
    barCount: valid.length
  };
}

export function summarizeForSnapshot(meta, quote, candles, timeframe = '1d') {
  const analysis = analyzeCandlesTechnical(candles, quote);
  if (!analysis) return null;
  const ratingMeta = getRatingMeta(analysis.ratingKey);
  return {
    t: meta.ticker,
    s: `${meta.ticker}.JK`,
    n: meta.name || meta.ticker,
    sec: meta.sector || 'Lainnya',
    tf: timeframe,
    p: analysis.price,
    pc: analysis.previousClose,
    chg: analysis.changePct,
    v: analysis.volume,
    av: analysis.avgVol20,
    vr: analysis.volRatio,
    sc: analysis.score,
    rk: analysis.ratingKey,
    rl: ratingMeta.label,
    mb: analysis.maSummary.buy,
    mn: analysis.maSummary.neutral,
    ms: analysis.maSummary.sell,
    msc: analysis.maSummary.score,
    ob: analysis.oscSummary.buy,
    on: analysis.oscSummary.neutral,
    os: analysis.oscSummary.sell,
    osc: analysis.oscSummary.score,
    rsi: analysis.rsi14,
    macd: analysis.macd,
    mh: analysis.macdHist,
    stk: analysis.stochK,
    adx: analysis.adx14,
    cci: analysis.cci20,
    atr: analysis.atr14,
    atrp: analysis.atrPct,
    pv: analysis.pivots,
    vs: analysis.isVolumeSpike ? 1 : 0,
    bo20: analysis.isBreakout20 ? 1 : 0,
    bd20: analysis.isBreakdown20 ? 1 : 0,
    gc: analysis.goldenCross ? 1 : 0,
    dc: analysis.deathCross ? 1 : 0,
    spk: analysis.spark
  };
}

export function computeSnapshotStats(items) {
  const stats = {
    total: 0,
    strongBuy: 0,
    buy: 0,
    neutral: 0,
    sell: 0,
    strongSell: 0,
    volSpike: 0,
    breakout20: 0,
    oversold: 0,
    overbought: 0,
    goldenCross: 0,
    avgRsi: null
  };
  if (!Array.isArray(items) || !items.length) return stats;
  let rsiSum = 0;
  let rsiCnt = 0;
  for (const it of items) {
    stats.total++;
    if (it.rk === 'strong_buy') stats.strongBuy++;
    else if (it.rk === 'buy') stats.buy++;
    else if (it.rk === 'sell') stats.sell++;
    else if (it.rk === 'strong_sell') stats.strongSell++;
    else stats.neutral++;
    if (it.vs) stats.volSpike++;
    if (it.bo20) stats.breakout20++;
    if (it.gc) stats.goldenCross++;
    if (Number.isFinite(it.rsi)) {
      rsiSum += it.rsi;
      rsiCnt++;
      if (it.rsi < 30) stats.oversold++;
      if (it.rsi > 70) stats.overbought++;
    }
  }
  stats.avgRsi = rsiCnt > 0 ? roundNum(rsiSum / rsiCnt, 1) : null;
  return stats;
}
