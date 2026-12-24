/**
 * Fungsi bantu murni: sanitasi, format harga, resolusi simbol Yahoo Finance,
 * parser JSON v8/finance/chart, evaluasi otomatis Target Archived, dan parser CSV.
 */

export function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (m) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[m]);
}

export function safeUrl(url) {
  if (!url) return '';
  try {
    const parsed = new URL(String(url).trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : '';
  } catch {
    return '';
  }
}

export function parsePrice(val) {
  if (val === null || val === undefined || val === '') return NaN;
  if (typeof val === 'number') return Number.isFinite(val) ? val : NaN;

  let cleaned = String(val).trim();
  if (!cleaned) return NaN;

  // Hilangkan awalan mata uang (mis. "Rp.", "IDR", "USD", "$"), akhiran ",-" khas rupiah, dan karakter non-angka
  cleaned = cleaned
    .replace(/^(?:rp\.?|idr\.?|usd\.?|\$)\s*/i, '')
    .replace(/,-\s*$/, '')
    .replace(/[^\d.,-]/g, '')
    .trim();
  if (!cleaned || cleaned === '-') return NaN;

  // Ribuan Indonesia + desimal koma: 2.300,50 atau 1.250.000,75
  if (/^-?\d{1,3}(\.\d{3})+,\d+$/.test(cleaned)) {
    return parseFloat(cleaned.replace(/\./g, '').replace(',', '.'));
  }
  // Ribuan US + desimal titik: 2,300.50 atau 1,250,000.75
  if (/^-?\d{1,3}(,\d{3})+\.\d+$/.test(cleaned)) {
    return parseFloat(cleaned.replace(/,/g, ''));
  }
  // Ribuan murni tanpa desimal: 2.300, 2,300, 1.000.000
  if (/^-?\d{1,3}([.,]\d{3})+$/.test(cleaned)) {
    return parseFloat(cleaned.replace(/[.,]/g, ''));
  }
  // Desimal koma tanpa pemisah ribuan: 12,5 atau 0,85 atau 2300,00
  if (/^-?\d+,\d+$/.test(cleaned)) {
    return parseFloat(cleaned.replace(',', '.'));
  }

  const normalized = cleaned.replace(/,/g, '');
  if (!/^-?(\d+(\.\d+)?|\.\d+)$/.test(normalized)) return NaN;
  return parseFloat(normalized);
}

export function normalizePriceKey(val) {
  const num = parsePrice(val);
  if (Number.isFinite(num)) return String(num);
  return String(val ?? '').trim().toLowerCase();
}

export function formatPrice(num, fallback = '-', currency = '') {
  if (!Number.isFinite(num)) return fallback ? String(fallback) : '-';
  const cur = String(currency || '').toUpperCase();
  const isWholeCurrency = cur === 'IDR' || cur === 'JPY' || cur === 'KRW';
  if (isWholeCurrency || (Number.isInteger(num) && Math.abs(num) >= 100)) {
    return Math.round(num).toLocaleString('en-US');
  }
  const decimals = Math.abs(num) < 1 ? 4 : 2;
  return num.toLocaleString('en-US', {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals
  });
}

export function formatVolume(vol) {
  if (!Number.isFinite(vol) || vol < 0) return '-';
  if (vol >= 1e9) return `${(vol / 1e9).toFixed(2)}B`;
  if (vol >= 1e6) return `${(vol / 1e6).toFixed(2)}M`;
  if (vol >= 1e3) return `${(vol / 1e3).toFixed(1)}K`;
  return String(Math.round(vol));
}

export function formatSignedPct(val) {
  if (!Number.isFinite(val)) return '';
  return `${val >= 0 ? '+' : ''}${val.toFixed(2)}%`;
}

export function calcPct(entry, target) {
  if (!Number.isFinite(entry) || !Number.isFinite(target) || entry <= 0) return '';
  const pct = ((target - entry) / entry) * 100;
  return `${pct >= 0 ? '+' : ''}${pct.toFixed(1)}%`;
}

export function calcRR(entry, tp, sl) {
  if (!Number.isFinite(entry) || !Number.isFinite(tp) || !Number.isFinite(sl)) return '';
  const reward = Math.abs(tp - entry);
  const risk = Math.abs(entry - sl);
  if (reward <= 0 || risk <= 0) return '';
  // Pastikan arah TP dan SL berlawanan terhadap Entry
  const isLong = tp > entry && sl < entry;
  const isShort = tp < entry && sl > entry;
  if (!isLong && !isShort) return '';
  return `R:R 1:${(reward / risk).toFixed(1)}`;
}

/**
 * Resolusi ticker ke simbol Yahoo Finance.
 * - 'IDX:ADRO' -> 'ADRO.JK'
 * - 'US:AAPL' / 'GLOBAL:BTC-USD' -> 'AAPL' / 'BTC-USD'
 * - 'BBCA.JK', '^JKSE', 'GC=F', 'BTC-USD' -> apa adanya
 * - 'ADRO' (bare) -> 'ADRO.JK' (mengikuti defaultSuffix)
 */
export function resolveYahooSymbol(item, defaultSuffix = '.JK') {
  const explicit = String(item?.YahooSymbol || item?.TVSymbol || '').trim().toUpperCase();
  const market = String(item?.Market || '').trim().toUpperCase();
  const base = explicit || String(item?.Ticker || '').trim().toUpperCase();
  if (!base) return '';

  let result = base;

  if (base.includes(':')) {
    const [prefix, code] = base.split(':');
    if (prefix === 'IDX') {
      result = code.includes('.') ? code : `${code}${defaultSuffix}`;
    } else {
      result = code;
    }
  } else if (market === 'RAW' || market === 'GLOBAL' || market === 'US') {
    result = base;
  } else if (
    !explicit &&
    defaultSuffix &&
    !/[.^=\-]/.test(base)
  ) {
    result = `${base}${defaultSuffix}`;
  }

  return /^[A-Z0-9^._=-]{1,20}$/.test(result) ? result : '';
}

export function buildYahooFinanceUrl(yahooSymbol) {
  if (!yahooSymbol) return 'https://finance.yahoo.com/';
  return `https://finance.yahoo.com/quote/${encodeURIComponent(yahooSymbol)}/`;
}

export const STOCKBIT_LOGO_BASE_URL = 'https://assets.stockbit.com/logos/companies/';

/**
 * Ekstrak kode ticker bersih untuk logo Stockbit (contoh: 'BBCA', 'ADRO', 'IHSG').
 * Mengembalikan '' untuk instrumen global/non-IDX agar tidak memicu request 404.
 */
export function resolveStockbitLogoCode(item) {
  const rawYahoo = String(item?.YahooSymbol || item?.TVSymbol || '').trim().toUpperCase();
  const rawTicker = String(item?.Ticker || '').trim().toUpperCase();
  const market = String(item?.Market || '').trim().toUpperCase();

  // Dukungan indeks komposit IDX (^JKSE / IHSG)
  if (
    rawYahoo === '^JKSE' ||
    rawYahoo === 'IHSG' ||
    rawYahoo === 'IDX:IHSG' ||
    rawYahoo === 'IDX:COMPOSITE' ||
    rawTicker === '^JKSE' ||
    rawTicker === 'IHSG' ||
    rawTicker === 'IDX:IHSG' ||
    rawTicker === 'IDX:COMPOSITE' ||
    rawTicker === 'COMPOSITE'
  ) {
    return 'IHSG';
  }

  if (market === 'RAW' || market === 'GLOBAL' || market === 'US') {
    return '';
  }

  // Jika YahooSymbol eksplisit menunjuk instrumen non-IDX, jangan paksa logo Stockbit
  if (rawYahoo) {
    if (rawYahoo.includes(':')) {
      const [prefix] = rawYahoo.split(':');
      if (prefix !== 'IDX') return '';
    } else if (rawYahoo.includes('.')) {
      if (!rawYahoo.endsWith('.JK')) return '';
    } else if (/[=\-^]/.test(rawYahoo)) {
      return '';
    } else if (market !== 'IDX') {
      return '';
    }
  }

  const candidate = rawTicker || rawYahoo;
  if (!candidate) return '';

  let clean = candidate;
  if (clean.includes(':')) {
    const [prefix, code] = clean.split(':');
    if (prefix !== 'IDX') return '';
    clean = code;
  }

  clean = clean.replace(/\.JK$/i, '').trim();
  return /^[A-Z0-9]{1,10}$/.test(clean) ? clean : '';
}

export function buildStockbitLogoUrl(item) {
  const code = resolveStockbitLogoCode(item);
  if (!code) return '';
  return `${STOCKBIT_LOGO_BASE_URL}${encodeURIComponent(code)}.png`;
}

/**
 * Resolusi URL logo ticker:
 * - Otomatis membentuk https://assets.stockbit.com/logos/companies/<TICKER>.png untuk ticker IDX/IHSG
 *   ketika LogoURL kosong, memakai host legacy profits.co.id, atau memakai URL Stockbit lama yang
 *   tidak lagi sesuai dengan Ticker terbaru (mis. Ticker diubah ke BBCA tanpa mengubah kolom LogoURL).
 * - Jika pengguna mengisi LogoURL kustom dari domain lain, pertahankan sebagai primary dan sediakan
 *   URL Stockbit sebagai fallbackSrc.
 */
export function resolveTickerLogo(item) {
  const stockbitUrl = buildStockbitLogoUrl(item);
  const explicit = safeUrl(item?.LogoURL);

  if (!explicit) {
    return { src: stockbitUrl, fallbackSrc: '' };
  }

  let host = '';
  let pathname = '';
  try {
    const parsed = new URL(explicit);
    host = parsed.hostname.toLowerCase();
    pathname = parsed.pathname.toLowerCase();
  } catch {
    return { src: stockbitUrl, fallbackSrc: '' };
  }

  const isLegacyProfits = host === 'assets.profits.co.id' || host.endsWith('.profits.co.id');
  const isStockbitLogo = host === 'assets.stockbit.com' && pathname.startsWith('/logos/companies/');

  if (isLegacyProfits || isStockbitLogo) {
    if (stockbitUrl) {
      return { src: stockbitUrl, fallbackSrc: '' };
    }
    return isStockbitLogo ? { src: explicit, fallbackSrc: '' } : { src: '', fallbackSrc: '' };
  }

  return { src: explicit, fallbackSrc: stockbitUrl };
}

export function normalizeSignalStatus(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (
    s.includes('target archived') ||
    s.includes('archived') ||
    s.includes('achieved') ||
    s.includes('hit tp') ||
    s.includes('tp hit')
  ) {
    return 'Target Archived';
  }
  if (
    s.includes('hit stoploss') ||
    s.includes('stoploss hit') ||
    s.includes('stop loss') ||
    s.includes('stoploss') ||
    s.includes('cutloss') ||
    s.includes('cut loss') ||
    s.includes('sl hit') ||
    s.includes('hit sl') ||
    s === 'sl'
  ) {
    return 'Hit Stoploss';
  }
  if (s === 'hold' || s.includes('hold') || s.includes('ditahan') || s.includes('tahan')) {
    return 'Hold';
  }
  return 'Ongoing';
}

export function getStatusBadgeClass(status) {
  const norm = normalizeSignalStatus(status);
  if (norm === 'Target Archived') return 'badge-success';
  if (norm === 'Hit Stoploss') return 'badge-danger';
  if (norm === 'Hold') return 'badge-warning';
  return 'badge-primary';
}

function cleanTargetLabel(raw, fallback) {
  const label = String(raw || '').trim().slice(0, 24);
  return label || fallback;
}

export function getSignalTargets(item) {
  const tp1Num = parsePrice(item?.TP);
  const tp2Num = parsePrice(item?.TP2);
  const tp3Num = parsePrice(item?.TP3);

  const validExtraCount =
    (Number.isFinite(tp2Num) && tp2Num > 0 ? 1 : 0) +
    (Number.isFinite(tp3Num) && tp3Num > 0 ? 1 : 0);
  const hasMulti = validExtraCount > 0;

  const targets = [];
  if (Number.isFinite(tp1Num) && tp1Num > 0) {
    const def = hasMulti ? 'TP 1' : 'Take Profit';
    const shortDef = hasMulti ? 'TP1' : 'TP';
    targets.push({
      key: 'TP1',
      field: 'TP',
      label: cleanTargetLabel(item?.TP1Label || item?.TPLabel, def),
      shortLabel: cleanTargetLabel(item?.TP1Label || item?.TPLabel, shortDef),
      price: tp1Num,
      raw: item.TP
    });
  }
  if (Number.isFinite(tp2Num) && tp2Num > 0) {
    targets.push({
      key: 'TP2',
      field: 'TP2',
      label: cleanTargetLabel(item?.TP2Label, 'TP 2'),
      shortLabel: cleanTargetLabel(item?.TP2Label, 'TP2'),
      price: tp2Num,
      raw: item.TP2
    });
  }
  if (Number.isFinite(tp3Num) && tp3Num > 0) {
    targets.push({
      key: 'TP3',
      field: 'TP3',
      label: cleanTargetLabel(item?.TP3Label, 'TP 3'),
      shortLabel: cleanTargetLabel(item?.TP3Label, 'TP3'),
      price: tp3Num,
      raw: item.TP3
    });
  }
  return targets;
}

export function getHighestTarget(targets, isLong = true) {
  if (!Array.isArray(targets) || targets.length === 0) return null;
  return targets.reduce((best, cur) => {
    if (!best) return cur;
    return isLong ? (cur.price > best.price ? cur : best) : (cur.price < best.price ? cur : best);
  }, null);
}

export function getSignalBuys(item) {
  const buy1Num = parsePrice(item?.Entry);
  const buy2Num = parsePrice(item?.Buy2);
  const buy3Num = parsePrice(item?.Buy3);

  const hasMulti =
    (Number.isFinite(buy2Num) && buy2Num > 0) ||
    (Number.isFinite(buy3Num) && buy3Num > 0);

  const buys = [];
  if (Number.isFinite(buy1Num) && buy1Num > 0) {
    const def = hasMulti ? 'Buy 1' : 'Entry';
    buys.push({
      key: 'BUY1',
      field: 'Entry',
      label: cleanTargetLabel(item?.Buy1Label || item?.EntryLabel, def),
      shortLabel: cleanTargetLabel(item?.Buy1Label || item?.EntryLabel, def),
      price: buy1Num,
      raw: item.Entry
    });
  }
  if (Number.isFinite(buy2Num) && buy2Num > 0) {
    buys.push({
      key: 'BUY2',
      field: 'Buy2',
      label: cleanTargetLabel(item?.Buy2Label, 'Buy 2'),
      shortLabel: cleanTargetLabel(item?.Buy2Label, 'Buy 2'),
      price: buy2Num,
      raw: item.Buy2
    });
  }
  if (Number.isFinite(buy3Num) && buy3Num > 0) {
    buys.push({
      key: 'BUY3',
      field: 'Buy3',
      label: cleanTargetLabel(item?.Buy3Label, 'Buy 3'),
      shortLabel: cleanTargetLabel(item?.Buy3Label, 'Buy 3'),
      price: buy3Num,
      raw: item.Buy3
    });
  }
  return buys;
}

export function calcAveragePrice(buys = []) {
  let sum = 0;
  let count = 0;
  for (const b of buys) {
    const p = typeof b === 'number' ? b : parsePrice(b?.price);
    if (Number.isFinite(p) && p > 0) {
      sum += p;
      count += 1;
    }
  }
  return count > 0 ? sum / count : NaN;
}

export function getSignalKey(item) {
  if (item?.id) return String(item.id);
  const sym = String(item?.YahooSymbol || item?.Ticker || '').toUpperCase();
  const entry = String(item?.Entry || '');
  const tp = String(item?.TP || '');
  const start = String(item?.StartDate || '');
  return `${sym}|${entry}|${tp}|${start}`;
}

const MONTH_MAP = {
  jan: 1, january: 1, januari: 1,
  feb: 2, february: 2, februari: 2,
  mar: 3, march: 3, maret: 3,
  apr: 4, april: 4,
  may: 5, mei: 5,
  jun: 6, june: 6, juni: 6,
  jul: 7, july: 7, juli: 7,
  aug: 8, august: 8, agu: 8, agt: 8, agustus: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10, okt: 10, oktober: 10,
  nov: 11, november: 11,
  dec: 12, december: 12, des: 12, desember: 12
};

function makeWibTimestampSec(year, month, day, hour = 0, minute = 0, second = 0) {
  if (
    !Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day) ||
    month < 1 || month > 12 || day < 1 || day > 31 ||
    hour < 0 || hour > 23 || minute < 0 || minute > 59 || second < 0 || second > 59
  ) {
    return null;
  }
  const check = new Date(Date.UTC(year, month - 1, day));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month - 1 ||
    check.getUTCDate() !== day
  ) {
    return null;
  }
  return Math.floor(Date.UTC(year, month - 1, day, hour - 7, minute, second) / 1000);
}

export function getWibDateYmd(ms = Date.now()) {
  if (!Number.isFinite(ms)) return '';
  const shifted = new Date(ms + 7 * 3600 * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function isIdxStockSymbol(item, quote = null) {
  const symbolStr = String(quote?.symbol || item?.YahooSymbol || item?.Symbol || item?.Ticker || '')
    .trim()
    .toUpperCase();
  const marketStr = String(item?.Market || '').trim().toUpperCase();
  if (marketStr === 'IDX' || marketStr === 'BEI' || marketStr === 'JK') return true;
  if (marketStr === 'RAW' || marketStr === 'GLOBAL' || marketStr === 'US') return false;
  if (symbolStr.startsWith('IDX:')) return true;
  if (quote?.currency === 'IDR') return true;
  if (quote?.currency && quote.currency !== 'IDR') return false;
  return symbolStr.endsWith('.JK') || (symbolStr.length > 0 && !/[.=^\-]/.test(symbolStr));
}

function buildDateDetails(year, month, day, hour = 0, minute = 0, second = 0, hasExplicitTime = false) {
  const timestampSec = makeWibTimestampSec(year, month, day, hour, minute, second);
  if (timestampSec === null) return null;
  const dateYmd = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    hasExplicitTime: Boolean(hasExplicitTime && !(hour === 0 && minute === 0 && second === 0)),
    dateYmd,
    timestampSec
  };
}

const RANGE_SEPARATOR_RE = /\s+(?:[-–—]|s\.?d\.?|sd|sampai(?:\s+dengan)?|hingga|to|until)\s+/i;

function normalizeTwoDigitYear(rawYear) {
  const num = Number(rawYear);
  if (!Number.isInteger(num)) return NaN;
  if (String(rawYear).length === 2) {
    return num < 70 ? 2000 + num : 1900 + num;
  }
  return num;
}

function parseStartDateDetails(rawStartDate) {
  const sd = String(rawStartDate || '')
    .trim()
    .replace(/^(?:mulai|sejak|start|dari|from)\s+/i, '')
    .trim();
  if (!sd) return null;

  // ISO dengan zona waktu eksplisit (mis. 2026-12-23T09:30:00+07:00 atau 2026-12-22T17:00:00.000Z)
  if (/^\d{4}-\d{2}-\d{2}T.*(?:Z|[+-]\d{2}:?\d{2})$/i.test(sd)) {
    const parsed = Date.parse(sd);
    if (!Number.isFinite(parsed)) return null;
    const shifted = new Date(parsed + 7 * 3600 * 1000);
    return buildDateDetails(
      shifted.getUTCFullYear(),
      shifted.getUTCMonth() + 1,
      shifted.getUTCDate(),
      shifted.getUTCHours(),
      shifted.getUTCMinutes(),
      shifted.getUTCSeconds(),
      true
    );
  }

  // YYYY-MM-DD / YYYY/MM/DD / YYYY.MM.DD (+ jam opsional WIB)
  const ymdMatch = sd.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*WIB)?$/i);
  if (ymdMatch) {
    return buildDateDetails(
      Number(ymdMatch[1]),
      Number(ymdMatch[2]),
      Number(ymdMatch[3]),
      Number(ymdMatch[4] || 0),
      Number(ymdMatch[5] || 0),
      Number(ymdMatch[6] || 0),
      Boolean(ymdMatch[4])
    );
  }

  // DD/MM/YYYY atau DD/MM/YY (+ varian '-', '.'; auto-deteksi MM/DD jika angka kedua > 12, atau YY/MM/DD jika angka pertama > 31)
  const dmyMatch = sd.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*WIB)?$/i);
  if (dmyMatch) {
    const a = Number(dmyMatch[1]);
    const b = Number(dmyMatch[2]);
    const rawY = dmyMatch[3];
    const hour = Number(dmyMatch[4] || 0);
    const minute = Number(dmyMatch[5] || 0);
    const second = Number(dmyMatch[6] || 0);
    const hasTime = Boolean(dmyMatch[4]);

    if (rawY.length === 2 && a > 31) {
      return buildDateDetails(normalizeTwoDigitYear(a), b, Number(rawY), hour, minute, second, hasTime);
    }

    const year = normalizeTwoDigitYear(rawY);
    const isMDY = b > 12 && a <= 12;
    return buildDateDetails(
      year,
      isMDY ? a : b,
      isMDY ? b : a,
      hour,
      minute,
      second,
      hasTime
    );
  }

  // Format teks ID/EN: "23 Des 2026", "23-Des-2026", "23/Des/26", "23.Agu.2026 09:00"
  const textDmyMatch = sd.match(/^(\d{1,2})[-/.\s]+([A-Za-z]+)(?:,[-/.\s]*|[-/.\s]+)(\d{2}|\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*WIB)?$/i);
  if (textDmyMatch) {
    const mon = MONTH_MAP[textDmyMatch[2].toLowerCase()];
    if (mon) {
      return buildDateDetails(
        normalizeTwoDigitYear(textDmyMatch[3]),
        mon,
        Number(textDmyMatch[1]),
        Number(textDmyMatch[4] || 0),
        Number(textDmyMatch[5] || 0),
        Number(textDmyMatch[6] || 0),
        Boolean(textDmyMatch[4])
      );
    }
  }

  // Format teks EN/ID: "Dec 23, 2026", "Des-23-2026", "Dec 23, 26"
  const textMdyMatch = sd.match(/^([A-Za-z]+)[-/.\s]+(\d{1,2})(?:,[-/.\s]*|[-/.\s]+)(\d{2}|\d{4})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2}))?)?(?:\s*WIB)?$/i);
  if (textMdyMatch) {
    const mon = MONTH_MAP[textMdyMatch[1].toLowerCase()];
    if (mon) {
      return buildDateDetails(
        normalizeTwoDigitYear(textMdyMatch[3]),
        mon,
        Number(textMdyMatch[2]),
        Number(textMdyMatch[4] || 0),
        Number(textMdyMatch[5] || 0),
        Number(textMdyMatch[6] || 0),
        Boolean(textMdyMatch[4])
      );
    }
  }

  // Hindari fallback Date.parse() untuk string rentang atau tanpa tahun 4 digit
  if (RANGE_SEPARATOR_RE.test(sd) || !/\b\d{4}\b/.test(sd)) return null;

  const parsed = Date.parse(sd);
  if (!Number.isFinite(parsed)) return null;
  const hasExplicitTime = /\d{1,2}:\d{2}/.test(sd);
  const shifted = new Date(parsed + 7 * 3600 * 1000);
  return buildDateDetails(
    shifted.getUTCFullYear(),
    shifted.getUTCMonth() + 1,
    shifted.getUTCDate(),
    hasExplicitTime ? shifted.getUTCHours() : 0,
    hasExplicitTime ? shifted.getUTCMinutes() : 0,
    hasExplicitTime ? shifted.getUTCSeconds() : 0,
    hasExplicitTime
  );
}

function extractPeriodStartDateDetails(rawPeriod) {
  const cleaned = String(rawPeriod || '')
    .trim()
    .replace(/^(?:mulai|sejak|start|dari|from)\s+/i, '')
    .trim();
  if (!cleaned) return null;

  // Prioritaskan split rentang (mis. "23-Des-2026 - 23-Jan-2027" atau "Dec 17, 2026 - Jan 16, 2027")
  const parts = cleaned.split(RANGE_SEPARATOR_RE);
  if (parts.length >= 2 && parts[0]) {
    const fromPart = parseStartDateDetails(parts[0].trim());
    if (fromPart) return fromPart;
  }

  // Tangani rentang rapat tanpa spasi di sekitar tanda hubung (mis. "23/12/2026-23/01/2027")
  const compactMatch = cleaned.match(/^(\d{4}[-/.]\d{1,2}[-/.]\d{1,2}|\d{1,2}[-/.]\d{1,2}[-/.](?:\d{2}|\d{4}))\s*[-–—]\s*(?:\d{4}[-/.]|\d{1,2}[-/.])/);
  if (compactMatch && compactMatch[1]) {
    const fromCompact = parseStartDateDetails(compactMatch[1].trim());
    if (fromCompact) return fromCompact;
  }

  // Format tanggal tunggal di kolom Period (mis. "23/12/2026" atau "23-Des-2026")
  return parseStartDateDetails(cleaned);
}

// Tetap kompatibel untuk normalizeStartDateKey / ID sheet_* / data localStorage lama
export function parseStartTimestampSec(item) {
  if (Number.isFinite(item?.createdAt) && item.createdAt > 0) {
    return Math.floor(item.createdAt / 1000);
  }
  return parseStartDateDetails(item?.StartDate)?.timestampSec ?? null;
}

// Waktu awal evaluasi candle & harga live:
// - Gunakan StartDate; jika kosong/tidak valid, fallback ke tanggal awal Period.
// - Untuk saham IDX, tanggal tanpa jam maupun jam eksplisit sebelum 09:00 WIB di-clamp ke jam buka bursa (09:00 WIB).
export function getSignalEvalStartInfo(item, quote = null, config = {}) {
  const isIdx = isIdxStockSymbol(item, quote);
  const openHour = Number.isInteger(config?.IDX_MARKET_OPEN_HOUR_WIB) ? config.IDX_MARKET_OPEN_HOUR_WIB : 9;
  const openMinute = Number.isInteger(config?.IDX_MARKET_OPEN_MINUTE_WIB) ? config.IDX_MARKET_OPEN_MINUTE_WIB : 0;
  const startDetails = parseStartDateDetails(item?.StartDate);
  const periodDetails = !startDetails ? extractPeriodStartDateDetails(item?.Period) : null;
  const details = startDetails || periodDetails;
  const source = startDetails ? 'startDate' : periodDetails ? 'period' : 'none';

  if (details && Number.isFinite(details.timestampSec)) {
    if (isIdx) {
      const openSec = makeWibTimestampSec(details.year, details.month, details.day, openHour, openMinute, 0);
      if (openSec !== null && (!details.hasExplicitTime || details.timestampSec < openSec)) {
        return {
          startSec: openSec,
          dateYmd: details.dateYmd,
          isIdx: true,
          hasExplicitTime: false,
          openHour,
          openMinute,
          isDailyEligible: true,
          source
        };
      }
    }
    if (!isIdx && !details.hasExplicitTime && Number.isFinite(item?.createdAt) && item.createdAt > 0) {
      return {
        startSec: Math.floor(item.createdAt / 1000),
        dateYmd: details.dateYmd,
        isIdx: false,
        hasExplicitTime: true,
        openHour,
        openMinute,
        isDailyEligible: false,
        source
      };
    }
    return {
      startSec: details.timestampSec,
      dateYmd: details.dateYmd,
      isIdx,
      hasExplicitTime: details.hasExplicitTime,
      openHour,
      openMinute,
      isDailyEligible: !details.hasExplicitTime,
      source
    };
  }

  if (Number.isFinite(item?.createdAt) && item.createdAt > 0) {
    const createdSec = Math.floor(item.createdAt / 1000);
    const ymd = getWibDateYmd(item.createdAt);
    if (isIdx) {
      const [y, m, d] = ymd.split('-').map(Number);
      const openSec = makeWibTimestampSec(y, m, d, openHour, openMinute, 0);
      if (openSec !== null && createdSec < openSec) {
        return {
          startSec: openSec,
          dateYmd: ymd,
          isIdx: true,
          hasExplicitTime: false,
          openHour,
          openMinute,
          isDailyEligible: true,
          source: 'createdAt'
        };
      }
    }
    return {
      startSec: createdSec,
      dateYmd: ymd,
      isIdx,
      hasExplicitTime: true,
      openHour,
      openMinute,
      isDailyEligible: false,
      source: 'createdAt'
    };
  }

  return {
    startSec: null,
    dateYmd: '',
    isIdx,
    hasExplicitTime: false,
    openHour,
    openMinute,
    isDailyEligible: false,
    source: 'none'
  };
}

export function isBuyHitAtValidForStart(hitAtMs, evalStartInfo) {
  if (!evalStartInfo || !evalStartInfo.startSec) return true;
  if (!Number.isFinite(hitAtMs) || hitAtMs <= 0) return false;
  const hitSec = Math.floor(hitAtMs / 1000);
  return hitSec >= evalStartInfo.startSec;
}

export function normalizeStartDateKey(raw) {
  const text = String(raw ?? '').trim();
  if (!text) return '';
  const sec = parseStartTimestampSec({ StartDate: text });
  return sec !== null ? String(sec) : text.toLowerCase();
}

export function isArchivedRecordCompatible(archivedRecord, item) {
  if (!archivedRecord || typeof archivedRecord !== 'object') return false;
  const recStatus = String(archivedRecord.status || '');
  const entryNum = parsePrice(item?.Entry);
  const tpNum = parsePrice(item?.TP);
  const tp2Num = parsePrice(item?.TP2);
  const tp3Num = parsePrice(item?.TP3);
  const slNum = parsePrice(item?.SL);
  const startKey = normalizeStartDateKey(item?.StartDate);
  const hasOwn = (k) => Object.prototype.hasOwnProperty.call(archivedRecord, k);

  if (hasOwn('entryLevel') && archivedRecord.entryLevel !== undefined) {
    const curEntry = Number.isFinite(entryNum) ? entryNum : null;
    if ((archivedRecord.entryLevel ?? null) !== curEntry) return false;
  }
  if (hasOwn('tpLevel') && archivedRecord.tpLevel !== undefined) {
    const curTp = Number.isFinite(tpNum) ? tpNum : null;
    if ((archivedRecord.tpLevel ?? null) !== curTp) return false;
  }
  if (hasOwn('tp2Level') && archivedRecord.tp2Level !== undefined) {
    const curTp2 = Number.isFinite(tp2Num) ? tp2Num : null;
    if ((archivedRecord.tp2Level ?? null) !== curTp2) return false;
  }
  if (hasOwn('tp3Level') && archivedRecord.tp3Level !== undefined) {
    const curTp3 = Number.isFinite(tp3Num) ? tp3Num : null;
    if ((archivedRecord.tp3Level ?? null) !== curTp3) return false;
  }
  if (hasOwn('slLevel') && archivedRecord.slLevel !== undefined) {
    const curSl = Number.isFinite(slNum) ? slNum : null;
    if ((archivedRecord.slLevel ?? null) !== curSl) return false;
  }
  const buy2Num = parsePrice(item?.Buy2);
  const buy3Num = parsePrice(item?.Buy3);
  if (hasOwn('buy2Level') && archivedRecord.buy2Level !== undefined) {
    const curBuy2 = Number.isFinite(buy2Num) ? buy2Num : null;
    if ((archivedRecord.buy2Level ?? null) !== curBuy2) return false;
  }
  if (hasOwn('buy3Level') && archivedRecord.buy3Level !== undefined) {
    const curBuy3 = Number.isFinite(buy3Num) ? buy3Num : null;
    if ((archivedRecord.buy3Level ?? null) !== curBuy3) return false;
  }
  if (typeof archivedRecord.startDate === 'string' && archivedRecord.startDate !== startKey) {
    return false;
  }

  // Kompatibilitas catatan lama (legacy) yang hanya menyimpan targetLevel
  const isLegacyRecord = !hasOwn('tp2Level') && !hasOwn('tp3Level');
  if (recStatus === 'Target Archived') {
    if (
      isLegacyRecord &&
      Number.isFinite(archivedRecord.targetLevel) &&
      Number.isFinite(tpNum) &&
      archivedRecord.targetLevel !== tpNum
    ) {
      return false;
    }
    return true;
  }
  if (recStatus === 'Hit Stoploss' || recStatus === 'Stoploss Hit' || recStatus === 'Stop Loss') {
    const recHitReason = String(archivedRecord.hitReason || '').trim().toUpperCase();
    if (recHitReason === 'BEP') {
      if (Number.isFinite(archivedRecord.targetLevel)) {
        const curEntryNum = parsePrice(item?.Entry);
        const candidates = [
          archivedRecord.effectiveAvg,
          archivedRecord.entryLevel,
          curEntryNum
        ].filter((v) => Number.isFinite(v) && v > 0);
        if (
          candidates.length > 0 &&
          !candidates.some((lvl) => Math.abs(archivedRecord.targetLevel - lvl) <= 1e-6)
        ) {
          return false;
        }
      }
      return true;
    }
    if (
      Number.isFinite(archivedRecord.targetLevel) &&
      Number.isFinite(slNum) &&
      archivedRecord.targetLevel !== slNum
    ) {
      return false;
    }
    return true;
  }
  return false;
}

export function isBuyHitsRecordCompatible(buyHitsRecord, item) {
  if (!buyHitsRecord || typeof buyHitsRecord !== 'object') return false;
  const entryNum = parsePrice(item?.Entry);
  const buy2Num = parsePrice(item?.Buy2);
  const buy3Num = parsePrice(item?.Buy3);
  const startKey = normalizeStartDateKey(item?.StartDate);
  const hasOwn = (k) => Object.prototype.hasOwnProperty.call(buyHitsRecord, k);

  if (hasOwn('entryLevel')) {
    const curEntry = Number.isFinite(entryNum) ? entryNum : null;
    if ((buyHitsRecord.entryLevel ?? null) !== curEntry) return false;
  }
  if (hasOwn('buy2Level')) {
    const curBuy2 = Number.isFinite(buy2Num) ? buy2Num : null;
    if ((buyHitsRecord.buy2Level ?? null) !== curBuy2) return false;
  }
  if (hasOwn('buy3Level')) {
    const curBuy3 = Number.isFinite(buy3Num) ? buy3Num : null;
    if ((buyHitsRecord.buy3Level ?? null) !== curBuy3) return false;
  }
  if (typeof buyHitsRecord.startDate === 'string' && buyHitsRecord.startDate !== startKey) {
    return false;
  }
  return true;
}

export function isIntradayInterval(interval) {
  return /^(1m|2m|5m|15m|30m|60m|90m|1h)$/i.test(String(interval || ''));
}

function formatDateInOffset(unixSec, gmtoffsetSec = 0) {
  const shifted = new Date((unixSec + gmtoffsetSec) * 1000);
  const y = shifted.getUTCFullYear();
  const m = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const d = String(shifted.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Mem-parse payload JSON mentah dari Yahoo Finance v8/finance/chart.
 * Mengembalikan { meta, candles, volume, rawCandles, quote } dengan urutan waktu ascending & unik.
 */
export function parseYahooChartResponse(json, interval = '1d', requestedRange = '') {
  const apiError = json?.chart?.error;
  if (apiError) {
    throw new Error(apiError.description || apiError.code || 'Yahoo Finance error');
  }

  const result = json?.chart?.result?.[0];
  if (!result || !result.meta) {
    throw new Error('Data Yahoo Finance tidak ditemukan untuk simbol ini');
  }

  const meta = result.meta;
  const timestamps = Array.isArray(result.timestamp) ? result.timestamp : [];
  const quoteArr = result.indicators?.quote?.[0] || {};
  const opens = Array.isArray(quoteArr.open) ? quoteArr.open : [];
  const highs = Array.isArray(quoteArr.high) ? quoteArr.high : [];
  const lows = Array.isArray(quoteArr.low) ? quoteArr.low : [];
  const closes = Array.isArray(quoteArr.close) ? quoteArr.close : [];
  const volumes = Array.isArray(quoteArr.volume) ? quoteArr.volume : [];

  const intraday = isIntradayInterval(interval);
  const offsetSec = Number.isFinite(meta.gmtoffset) ? meta.gmtoffset : 0;

  // Map agar duplikasi timestamp (misal candle live terakhir) selalu mengambil nilai terbaru
  const candleMap = new Map();
  const rawCandles = [];

  for (let i = 0; i < timestamps.length; i++) {
    const ts = timestamps[i];
    const o = opens[i];
    const h = highs[i];
    const l = lows[i];
    const c = closes[i];
    const v = Number.isFinite(volumes[i]) ? volumes[i] : 0;

    if (
      !Number.isFinite(ts) ||
      !Number.isFinite(o) ||
      !Number.isFinite(h) ||
      !Number.isFinite(l) ||
      !Number.isFinite(c)
    ) {
      continue;
    }

    const key = intraday ? Math.floor(ts) : formatDateInOffset(ts, offsetSec);
    candleMap.set(key, {
      ts: Math.floor(ts),
      time: key,
      open: o,
      high: h,
      low: l,
      close: c,
      volume: v
    });
  }

  const sortedEntries = [...candleMap.values()].sort((a, b) => {
    if (intraday) return a.time - b.time;
    return a.time < b.time ? -1 : a.time > b.time ? 1 : 0;
  });

  const candles = sortedEntries.map((item) => ({
    time: item.time,
    open: item.open,
    high: item.high,
    low: item.low,
    close: item.close
  }));

  const volume = sortedEntries.map((item) => ({
    time: item.time,
    value: item.volume,
    color: item.close >= item.open ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)'
  }));

  for (const item of sortedEntries) {
    rawCandles.push({
      ts: item.ts,
      open: item.open,
      high: item.high,
      low: item.low,
      close: item.close
    });
  }

  const lastCandle = sortedEntries[sortedEntries.length - 1] || null;
  const price = Number.isFinite(meta.regularMarketPrice)
    ? meta.regularMarketPrice
    : lastCandle?.close ?? NaN;

  const normalizedRange = String(requestedRange || '').trim().toLowerCase();
  const marketTimeSec = Number.isFinite(meta.regularMarketTime) ? meta.regularMarketTime : NaN;
  const marketDate = Number.isFinite(marketTimeSec)
    ? formatDateInOffset(marketTimeSec, offsetSec)
    : lastCandle
      ? formatDateInOffset(lastCandle.ts, offsetSec)
      : '';
  const pickPositive = (v) => (Number.isFinite(v) && v > 0 ? v : NaN);

  // Sumber resmi last price & % harian Yahoo Finance:
  // hanya range === '1d' (atau meta.previousClose / meta.regularMarketPreviousClose eksplisit)
  // yang dianggap terverifikasi. Fallback candle tidak boleh menimpa/disimpan sebagai quote harian resmi.
  let previousClose = NaN;
  let dailyPrevCloseSource = 'none';

  if (Number.isFinite(pickPositive(meta.previousClose))) {
    previousClose = meta.previousClose;
    dailyPrevCloseSource = normalizedRange === '1d' ? '1d_chart' : 'meta';
  } else if (Number.isFinite(pickPositive(meta.regularMarketPreviousClose))) {
    previousClose = meta.regularMarketPreviousClose;
    dailyPrevCloseSource = normalizedRange === '1d' ? '1d_chart' : 'meta';
  } else if (normalizedRange === '1d' && Number.isFinite(pickPositive(meta.chartPreviousClose))) {
    previousClose = meta.chartPreviousClose;
    dailyPrevCloseSource = '1d_chart';
  } else if (!intraday && sortedEntries.length > 0) {
    if (marketDate && lastCandle.time < marketDate) {
      previousClose = lastCandle.close;
      dailyPrevCloseSource = 'candles';
    } else if (sortedEntries.length >= 2) {
      previousClose = sortedEntries[sortedEntries.length - 2].close;
      dailyPrevCloseSource = 'candles';
    }
  } else if (intraday && sortedEntries.length > 0 && marketDate) {
    for (let i = sortedEntries.length - 1; i >= 0; i--) {
      if (formatDateInOffset(sortedEntries[i].ts, offsetSec) < marketDate) {
        previousClose = sortedEntries[i].close;
        dailyPrevCloseSource = 'candles';
        break;
      }
    }
  }

  const dailyPrevCloseVerified =
    dailyPrevCloseSource === '1d_chart' || dailyPrevCloseSource === 'meta';
  const hasDailyPrevClose = dailyPrevCloseVerified;

  const dayHigh = Number.isFinite(meta.regularMarketDayHigh)
    ? meta.regularMarketDayHigh
    : lastCandle?.high ?? price;

  const dayLow = Number.isFinite(meta.regularMarketDayLow)
    ? meta.regularMarketDayLow
    : lastCandle?.low ?? price;

  const dayVolume = Number.isFinite(meta.regularMarketVolume)
    ? meta.regularMarketVolume
    : lastCandle?.volume ?? NaN;

  const change = Number.isFinite(price) && Number.isFinite(previousClose) ? price - previousClose : NaN;
  const changePct =
    Number.isFinite(change) && Number.isFinite(previousClose) && previousClose > 0
      ? (change / previousClose) * 100
      : NaN;

  const quote = {
    symbol: meta.symbol || '',
    shortName: meta.shortName || meta.longName || '',
    currency: meta.currency || '',
    price,
    previousClose,
    change,
    changePct,
    dayHigh,
    dayLow,
    volume: dayVolume,
    marketTime: Number.isFinite(meta.regularMarketTime)
      ? meta.regularMarketTime * 1000
      : lastCandle
        ? lastCandle.ts * 1000
        : Date.now(),
    marketTimeVerified: Number.isFinite(meta.regularMarketTime) || Boolean(lastCandle),
    gmtoffset: offsetSec,
    hasDailyPrevClose,
    dailyPrevCloseSource,
    dailyPrevCloseVerified,
    isDemo: false,
    rawCandles,
    rawCandlesInterval: interval,
    rawCandlesIsIntraday: intraday
  };

  return { meta, candles, volume, rawCandles, quote };
}

/**
 * Mengevaluasi apakah harga Yahoo Finance telah menyentuh Target Price (TP) atau Stop Loss (SL).
 * - TP tersentuh -> status otomatis 'Target Archived' & pindah ke tab 'Archived' sesuai config
 * - SL tersentuh -> status otomatis 'Stoploss Hit' & pindah ke tab 'Stoploss' sesuai config
 * Jika terdapat riwayat candle sejak StartDate/createdAt, pengecekan dilakukan secara kronologis
 * agar level pertama yang tersentuh (TP atau SL) tercatat akurat sesuai harga yang ditambahkan.
 */
export function getIdxTickSize(price) {
  if (!Number.isFinite(price) || price <= 0) return 1;
  if (price < 200) return 1;
  if (price < 500) return 2;
  if (price < 2000) return 5;
  if (price < 5000) return 10;
  return 25;
}

export function isPriceBreakingSL(price, slNum, isLong = true, requireBreakOneTick = true, isIdx = true) {
  if (!Number.isFinite(price) || !Number.isFinite(slNum)) return false;
  if (!requireBreakOneTick) {
    return isLong ? price <= slNum : price >= slNum;
  }
  if (isIdx) {
    const tick = getIdxTickSize(slNum);
    return isLong ? price <= slNum - tick : price >= slNum + tick;
  }
  return isLong ? price < slNum : price > slNum;
}

export function isPriceBreakingEntry(price, entryNum, isBelowEntry = true, requireBreakOneTick = true, isIdx = true) {
  if (!Number.isFinite(price) || !Number.isFinite(entryNum)) return false;
  if (!requireBreakOneTick) {
    return isBelowEntry ? price <= entryNum : price >= entryNum;
  }
  if (isIdx) {
    const tick = getIdxTickSize(entryNum);
    return isBelowEntry ? price <= entryNum - tick : price >= entryNum + tick;
  }
  return isBelowEntry ? price < entryNum : price > entryNum;
}

export function isPriceBreakingTP(price, tpNum, isLong = true, requireBreakOneTick = true, isIdx = true) {
  if (!Number.isFinite(price) || !Number.isFinite(tpNum)) return false;
  if (!requireBreakOneTick) {
    return isLong ? price >= tpNum : price <= tpNum;
  }
  if (isIdx) {
    const tick = getIdxTickSize(tpNum);
    return isLong ? price >= tpNum + tick : price <= tpNum - tick;
  }
  return isLong ? price > tpNum : price < tpNum;
}

export function evaluateTargetStatus(item, quote, archivedRecord, config = {}, buyHitsRecord = null) {
  const autoArchiveTP = config.AUTO_ARCHIVE_ON_TP !== false;
  const archiveOnFirstTP = config.ARCHIVE_ON_FIRST_TP === true;
  const autoMoveTP = config.AUTO_MOVE_TO_ARCHIVED_TAB !== false;
  const autoMarkSL = config.AUTO_MARK_SL !== false;
  const autoMoveSLToStoploss =
    config.AUTO_MOVE_SL_TO_STOPLOSS_TAB !== undefined
      ? config.AUTO_MOVE_SL_TO_STOPLOSS_TAB !== false
      : config.AUTO_MOVE_SL_TO_HISTORY_TAB !== false;
  const checkDayHighNoStart = config.CHECK_DAY_HIGH_WHEN_NO_START !== false;
  const requireBreakOneTickEntry = config.ENTRY_REQUIRE_BREAK_ONE_TICK !== false;
  const requireBreakOneTickTP = config.TP_REQUIRE_BREAK_ONE_TICK !== false;
  const requireBreakOneTickSL = config.SL_REQUIRE_BREAK_ONE_TICK !== false;
  const evalStartInfo = getSignalEvalStartInfo(item, quote, config);
  const startSec = evalStartInfo.startSec;
  const isIdxSymbol = evalStartInfo.isIdx;
  const offsetSec = Number.isFinite(quote?.gmtoffset) ? quote.gmtoffset : (isIdxSymbol ? 7 * 3600 : 0);

  const liveTimestamp = Number.isFinite(quote?.marketTime) ? quote.marketTime : Date.now();
  const liveTimestampSec = Number.isFinite(quote?.marketTime) ? Math.floor(quote.marketTime / 1000) : NaN;
  const marketTimeVerified =
    quote?.marketTimeVerified !== false && Number.isFinite(liveTimestampSec) && liveTimestampSec > 0;
  const marketDate = marketTimeVerified ? formatDateInOffset(liveTimestampSec, offsetSec) : '';
  const isLiveAllowed =
    !startSec ||
    (marketTimeVerified
      ? liveTimestampSec >= startSec
      : Math.floor(Date.now() / 1000) >= startSec);

  const rawCandles = Array.isArray(quote?.rawCandles) ? quote.rawCandles : [];
  let rawCandlesIsDaily = false;
  if (typeof quote?.rawCandlesIsIntraday === 'boolean') {
    rawCandlesIsDaily = !quote.rawCandlesIsIntraday;
  } else if (rawCandles.length >= 2) {
    const gaps = [];
    for (let i = 1; i < Math.min(rawCandles.length, 6); i++) {
      const g = rawCandles[i].ts - rawCandles[i - 1].ts;
      if (Number.isFinite(g) && g > 0) gaps.push(g);
    }
    gaps.sort((a, b) => a - b);
    if (gaps.length > 0 && gaps[Math.floor(gaps.length / 2)] >= 20 * 3600) {
      rawCandlesIsDaily = true;
    }
  }

  const candleMatchesStart = (c) => {
    if (!Number.isFinite(c?.ts)) return false;
    if (!startSec) return true;
    if (rawCandlesIsDaily && evalStartInfo.isDailyEligible && evalStartInfo.dateYmd) {
      const cDate = formatDateInOffset(c.ts, offsetSec);
      if (cDate < evalStartInfo.dateYmd) return false;
      if (cDate === evalStartInfo.dateYmd && !isLiveAllowed) return false;
      return true;
    }
    return c.ts >= startSec;
  };

  let canUseLiveDayRange = false;
  if (isLiveAllowed) {
    if (!startSec) {
      canUseLiveDayRange = checkDayHighNoStart;
    } else if (isIdxSymbol && marketTimeVerified && marketDate) {
      const [my, mm, md] = marketDate.split('-').map(Number);
      const sessionOpenSec = makeWibTimestampSec(my, mm, md, evalStartInfo.openHour, evalStartInfo.openMinute, 0);
      if (
        sessionOpenSec !== null &&
        startSec <= sessionOpenSec &&
        (!evalStartInfo.dateYmd || marketDate >= evalStartInfo.dateYmd)
      ) {
        canUseLiveDayRange = true;
      }
    }
  }

  const rawTab = String(item?.Tab || '').trim().toLowerCase();
  const baseTab =
    rawTab === 'archived' || rawTab === 'target archived'
      ? 'Archived'
      : rawTab === 'stoploss' ||
          rawTab === 'stop loss' ||
          rawTab === 'sl' ||
          rawTab === 'cutloss' ||
          rawTab === 'cut loss' ||
          rawTab === 'history' ||
          rawTab === 'history / sl' ||
          rawTab === 'history/sl'
        ? 'Stoploss'
        : 'Active';
  const targetArchivedTab = autoMoveTP ? 'Archived' : baseTab;
  const targetSLTab = autoMoveSLToStoploss ? 'Stoploss' : baseTab;

  const entryNum = parsePrice(item?.Entry);
  const slNum = parsePrice(item?.SL);
  const currentPrice = Number.isFinite(quote?.price) ? quote.price : NaN;
  const targets = getSignalTargets(item);
  const tp1Num = targets[0]?.price ?? parsePrice(item?.TP);

  const isLong = Number.isFinite(entryNum) && Number.isFinite(tp1Num) ? tp1Num >= entryNum : true;
  const finalTarget = archiveOnFirstTP ? targets[0] || null : getHighestTarget(targets, isLong);
  const finalTpNum = finalTarget?.price ?? tp1Num;

  // Buy levels (Entry = Buy 1, plus optional Buy 2 & Buy 3)
  const buys = getSignalBuys(item);
  const buy1 = buys.find((b) => b.key === 'BUY1') || null;
  const extraBuys = buys.filter((b) => b.key !== 'BUY1');
  const hasMultiBuy = extraBuys.length > 0;
  const planAvg = hasMultiBuy ? calcAveragePrice(buys) : (Number.isFinite(entryNum) ? entryNum : NaN);

  const hitBuysMap = new Map();
  const markBuyHit = (b, hitPrice, hitAt) => {
    if (!b || hitBuysMap.has(b.key)) return;
    hitBuysMap.set(b.key, {
      key: b.key,
      label: b.label,
      shortLabel: b.shortLabel,
      price: b.price,
      hitPrice: Number.isFinite(hitPrice) ? hitPrice : b.price,
      hitAt: hitAt || null
    });
  };

  // Seed persisted hitBuys from buyHitsRecord (ongoing persistence)
  if (buyHitsRecord && isBuyHitsRecordCompatible(buyHitsRecord, item) && buyHitsRecord.hits && typeof buyHitsRecord.hits === 'object') {
    for (const b of buys) {
      const saved = buyHitsRecord.hits[b.key];
      if (saved && isBuyHitAtValidForStart(saved.hitAt, evalStartInfo)) {
        markBuyHit(b, saved.hitPrice, saved.hitAt);
      }
    }
  }
  // Seed persisted hitBuys from archivedRecord (closed persistence)
  const compatibleArchived = archivedRecord && isArchivedRecordCompatible(archivedRecord, item);
  if (compatibleArchived && Array.isArray(archivedRecord.hitBuys)) {
    for (const saved of archivedRecord.hitBuys) {
      const b = buys.find((x) => x.key === saved?.key);
      if (b) markBuyHit(b, saved.hitPrice, saved.hitAt);
    }
  }

  const getCandleBuyHitAtMs = (candle) => {
    const rawMs = candle.ts * 1000;
    if (
      rawCandlesIsDaily &&
      evalStartInfo.isDailyEligible &&
      evalStartInfo.dateYmd &&
      evalStartInfo.startSec &&
      formatDateInOffset(candle.ts, offsetSec) === evalStartInfo.dateYmd
    ) {
      return Math.max(rawMs, evalStartInfo.startSec * 1000);
    }
    return rawMs;
  };

  const checkCandleBuys = (candle, onlyBeforePrice = null) => {
    if (!Number.isFinite(entryNum)) return;
    const hitAtMs = getCandleBuyHitAtMs(candle);
    if (buy1 && !hitBuysMap.has('BUY1')) {
      const hitBuy1 = isPriceBreakingEntry(
        isLong ? candle.low : candle.high,
        buy1.price,
        isLong,
        requireBreakOneTickEntry,
        isIdxSymbol
      );
      if (hitBuy1) {
        const allowBuy1 =
          onlyBeforePrice === null ||
          !Number.isFinite(candle.open) ||
          Math.abs(candle.open - buy1.price) <= Math.abs(candle.open - onlyBeforePrice);
        if (allowBuy1) {
          markBuyHit(buy1, isLong ? candle.low : candle.high, hitAtMs);
        }
      }
    }
    if (!hasMultiBuy) return;
    for (const b of extraBuys) {
      if (hitBuysMap.has(b.key)) continue;
      const isBelowEntry = b.price < entryNum;
      const hit = isPriceBreakingEntry(
        isBelowEntry ? candle.low : candle.high,
        b.price,
        isBelowEntry,
        requireBreakOneTickEntry,
        isIdxSymbol
      );
      if (!hit) continue;
      if (onlyBeforePrice !== null && Number.isFinite(candle.open)) {
        const distBuy = Math.abs(candle.open - b.price);
        const distExit = Math.abs(candle.open - onlyBeforePrice);
        if (distBuy > distExit) continue;
      }
      markBuyHit(b, isBelowEntry ? candle.low : candle.high, hitAtMs);
    }
  };

  const hitTargetsMap = new Map();
  const markTargetHit = (t, hitPrice, hitAt) => {
    if (!t || hitTargetsMap.has(t.key)) return;
    hitTargetsMap.set(t.key, {
      key: t.key,
      label: t.label,
      shortLabel: t.shortLabel,
      price: t.price,
      hitPrice,
      hitAt
    });
  };

  if (startSec && rawCandles.length > 0) {
    for (const c of rawCandles) {
      if (!candleMatchesStart(c)) continue;
      for (const t of targets) {
        const hit = isPriceBreakingTP(
          isLong ? c.high : c.low,
          t.price,
          isLong,
          requireBreakOneTickTP,
          isIdxSymbol
        );
        if (hit) markTargetHit(t, isLong ? c.high : c.low, c.ts * 1000);
      }
    }
  } else if (Number.isFinite(currentPrice) && isLiveAllowed) {
    let ch = currentPrice;
    let cl = currentPrice;
    if (canUseLiveDayRange) {
      if (Number.isFinite(quote?.dayHigh) && quote.dayHigh > ch) ch = quote.dayHigh;
      if (Number.isFinite(quote?.dayLow) && quote.dayLow < cl) cl = quote.dayLow;
    }
    for (const t of targets) {
      const hit = isPriceBreakingTP(
        isLong ? ch : cl,
        t.price,
        isLong,
        requireBreakOneTickTP,
        isIdxSymbol
      );
      if (hit) markTargetHit(t, isLong ? Math.max(currentPrice, ch) : Math.min(currentPrice, cl), liveTimestamp);
    }
  }

  const getHitTargetsList = (markAll = false) => {
    if (markAll) {
      return targets.map((t) =>
        hitTargetsMap.get(t.key) || {
          key: t.key,
          label: t.label,
          shortLabel: t.shortLabel,
          price: t.price,
          hitPrice: t.price,
          hitAt: null
        }
      );
    }
    return targets.filter((t) => hitTargetsMap.has(t.key)).map((t) => hitTargetsMap.get(t.key));
  };

  const nextTarget = targets.find((t) => !hitTargetsMap.has(t.key)) || finalTarget || null;
  const refTpForDist = nextTarget?.price ?? finalTpNum;
  const distanceToTpPct =
    Number.isFinite(currentPrice) && Number.isFinite(refTpForDist) && currentPrice > 0
      ? ((refTpForDist - currentPrice) / currentPrice) * 100 * (isLong ? 1 : -1)
      : NaN;

  const distanceToSlPct =
    Number.isFinite(currentPrice) && Number.isFinite(slNum) && currentPrice > 0
      ? ((currentPrice - slNum) / currentPrice) * 100 * (isLong ? 1 : -1)
      : NaN;

  const hasMultiTp = targets.length > 1;
  const autoBepEnabled =
    hasMultiTp && (
      config.AUTO_BEP === true ||
      config.AUTO_BEP_ON_TP1 === true ||
      item?.AutoBEP === true ||
      item?.autoBep === true
    );

  const fmtPctClean = (val, forceSign = true) => {
    if (!Number.isFinite(val)) return '';
    const rounded = Math.abs(val) < 0.05 ? 0 : val;
    const sign = forceSign
      ? (rounded > 0 ? '+' : rounded < 0 ? '-' : '')
      : (rounded < 0 ? '-' : '');
    return `${sign}${Math.abs(rounded).toFixed(1)}%`;
  };

  const buildExtras = (forceFullProgress = false, overrideEffectiveAvg = NaN, extraState = {}) => {
    const buy1Record = hitBuysMap.get('BUY1') || null;
    const buy1Hit = Boolean(buy1Record);
    const hitBuys = extraBuys.filter((b) => hitBuysMap.has(b.key)).map((b) => hitBuysMap.get(b.key));
    const filledBuys = buy1 ? [buy1, ...hitBuys] : [...hitBuys];
    const computedAvg = filledBuys.length > 0 ? calcAveragePrice(filledBuys) : (Number.isFinite(entryNum) ? entryNum : NaN);
    const effectiveAvg = Number.isFinite(overrideEffectiveAvg) && overrideEffectiveAvg > 0
      ? overrideEffectiveAvg
      : computedAvg;

    const tp1Key = targets[0]?.key || 'TP1';
    const tp1IsHit = hitTargetsMap.has(tp1Key) || hitTargetsMap.has('TP1');
    const bepLevel = Number.isFinite(effectiveAvg) && effectiveAvg > 0 ? effectiveAvg : entryNum;
    const forceAutoBep = extraState?.forceAutoBep === true;
    const autoBepActive = Boolean(
      forceAutoBep ||
      (autoBepEnabled && tp1IsHit && Number.isFinite(bepLevel) && bepLevel > 0)
    );
    const effectiveSl =
      forceAutoBep && Number.isFinite(extraState?.bepPrice) && extraState.bepPrice > 0
        ? extraState.bepPrice
        : autoBepActive
          ? bepLevel
          : slNum;
    const isClosedBep =
      extraState?.closedStatus === 'Hit Stoploss' &&
      String(extraState?.hitReason || '').trim().toUpperCase() === 'BEP';

    const targetMarkers = [];
    if (Number.isFinite(effectiveAvg) && Number.isFinite(finalTpNum) && finalTpNum !== effectiveAvg) {
      const span = finalTpNum - effectiveAvg;
      for (const t of targets) {
        if (finalTarget && t.key === finalTarget.key) continue;
        const pct = ((t.price - effectiveAvg) / span) * 100;
        if (pct > 2 && pct < 98) {
          targetMarkers.push({ key: t.key, label: t.shortLabel, pct });
        }
      }
    }

    let progressPct = null;
    if (forceFullProgress) {
      progressPct = 100;
    } else if (Number.isFinite(currentPrice) && Number.isFinite(effectiveAvg) && Number.isFinite(finalTpNum) && finalTpNum !== effectiveAvg) {
      const raw = isLong
        ? ((currentPrice - effectiveAvg) / (finalTpNum - effectiveAvg)) * 100
        : ((effectiveAvg - currentPrice) / (effectiveAvg - finalTpNum)) * 100;
      progressPct = Math.max(0, Math.min(100, raw));
    }

    const pnlPct =
      Number.isFinite(currentPrice) && Number.isFinite(effectiveAvg) && effectiveAvg > 0
        ? ((currentPrice - effectiveAvg) / effectiveAvg) * 100 * (isLong ? 1 : -1)
        : NaN;

    const distanceToEffectiveSlPct =
      Number.isFinite(currentPrice) && Number.isFinite(effectiveSl) && currentPrice > 0
        ? ((currentPrice - effectiveSl) / currentPrice) * 100 * (isLong ? 1 : -1)
        : NaN;

    const distanceToEntryPct =
      Number.isFinite(currentPrice) && Number.isFinite(effectiveAvg) && effectiveAvg > 0
        ? ((currentPrice - effectiveAvg) / effectiveAvg) * 100 * (isLong ? 1 : -1)
        : NaN;

    const closedStatus = extraState?.closedStatus || null;
    const isClosedState = closedStatus === 'Target Archived' || closedStatus === 'Hit Stoploss';
    const ladderPrice = isClosedState && Number.isFinite(extraState?.dotPrice)
      ? extraState.dotPrice
      : currentPrice;

    // Ladder visual SL ── Harga ── Entry ── TP (untuk Short dibalik agar SL tetap di kiri & TP di kanan)
    let ladder = null;
    const pricePoints = [];
    if (Number.isFinite(effectiveSl) && effectiveSl > 0) pricePoints.push(effectiveSl);
    if (autoBepActive && Number.isFinite(slNum) && slNum > 0) pricePoints.push(slNum);
    if (Number.isFinite(effectiveAvg) && effectiveAvg > 0) pricePoints.push(effectiveAvg);
    for (const t of targets) {
      if (Number.isFinite(t.price) && t.price > 0) pricePoints.push(t.price);
    }
    if (Number.isFinite(ladderPrice) && ladderPrice > 0) pricePoints.push(ladderPrice);

    if (pricePoints.length >= 2) {
      const minPrice = Math.min(...pricePoints);
      const maxPrice = Math.max(...pricePoints);
      const span = maxPrice - minPrice;
      if (span > 0) {
        const toPct = (val) => {
          if (!Number.isFinite(val)) return null;
          const rawRatio = isLong
            ? (val - minPrice) / span
            : (maxPrice - val) / span;
          return Math.max(0, Math.min(100, rawRatio * 100));
        };

        const tpMarkersPct = targets
          .filter((t) => Number.isFinite(t.price) && t.price > 0)
          .map((t) => ({
            key: t.key,
            label: t.shortLabel || t.label || t.key,
            price: t.price,
            pct: toPct(t.price),
            isHit: closedStatus === 'Target Archived' || hitTargetsMap.has(t.key),
            isNext: !isClosedState && Boolean(nextTarget && nextTarget.key === t.key),
            isFinal: Boolean(finalTarget && finalTarget.key === t.key)
          }));

        ladder = {
          minPrice,
          maxPrice,
          isLong,
          slPct: toPct(effectiveSl),
          origSlPct: Number.isFinite(slNum) && slNum > 0 ? toPct(slNum) : null,
          bepPct: autoBepActive ? toPct(effectiveSl) : null,
          entryPct: toPct(effectiveAvg),
          pricePct: Number.isFinite(ladderPrice) && ladderPrice > 0 ? toPct(ladderPrice) : null,
          tpMarkersPct,
          finalTpPct: Number.isFinite(finalTpNum) && finalTpNum > 0 ? toPct(finalTpNum) : null,
          effectiveSl,
          origSl: slNum,
          entryPrice: effectiveAvg,
          livePrice: Number.isFinite(ladderPrice) && ladderPrice > 0 ? ladderPrice : null,
          autoBepActive
        };
      }
    }

    // Deteksi uji level menunggu konfirmasi 1 tick (BEI atau strict break)
    const slLabel = autoBepActive ? 'BEP' : 'SL';
    const nextTpLabel = nextTarget?.shortLabel || 'TP';

    const isTestingSl = Boolean(
      !isClosedState &&
      isLiveAllowed &&
      Number.isFinite(currentPrice) &&
      Number.isFinite(effectiveSl) &&
      requireBreakOneTickSL &&
      (isLong ? currentPrice <= effectiveSl : currentPrice >= effectiveSl) &&
      !isPriceBreakingSL(currentPrice, effectiveSl, isLong, requireBreakOneTickSL, isIdxSymbol)
    );

    const isTestingTp = Boolean(
      !isClosedState &&
      isLiveAllowed &&
      Number.isFinite(currentPrice) &&
      Number.isFinite(refTpForDist) &&
      requireBreakOneTickTP &&
      (isLong ? currentPrice >= refTpForDist : currentPrice <= refTpForDist) &&
      !isPriceBreakingTP(currentPrice, refTpForDist, isLong, requireBreakOneTickTP, isIdxSymbol)
    );

    const slMovePct = Number.isFinite(distanceToEffectiveSlPct)
      ? -distanceToEffectiveSlPct
      : NaN;
    const formatSlDistText = () => {
      if (!Number.isFinite(slMovePct)) return '';
      const cleaned = Math.abs(slMovePct) < 0.05 ? 0 : slMovePct;
      const sign = cleaned > 0 ? '+' : cleaned < 0 ? '-' : '';
      return `${sign}${Math.abs(cleaned).toFixed(1)}% ke ${slLabel}`;
    };
    const formatTpDistText = () => {
      if (!Number.isFinite(distanceToTpPct)) return '';
      if (distanceToTpPct < -0.05) return `Di atas ${nextTpLabel}`;
      const cleaned = Math.abs(distanceToTpPct) < 0.05 ? 0 : distanceToTpPct;
      return `${cleaned > 0 ? '+' : ''}${cleaned.toFixed(1)}% ke ${nextTpLabel}`;
    };

    let distanceLabel = '';
    let distanceMeta = {
      mode: 'none',
      tone: 'is-neutral',
      leftText: '',
      rightText: '',
      leftTone: 'muted',
      rightTone: 'muted',
      isTestingSl: false,
      isTestingTp: false
    };

    if (closedStatus === 'Target Archived') {
      const refExit = Number.isFinite(extraState?.targetLevel)
        ? extraState.targetLevel
        : Number.isFinite(finalTpNum)
          ? finalTpNum
          : ladderPrice;
      const realized =
        Number.isFinite(refExit) && Number.isFinite(effectiveAvg) && effectiveAvg > 0
          ? ((refExit - effectiveAvg) / effectiveAvg) * 100 * (isLong ? 1 : -1)
          : NaN;
      distanceLabel = 'Target Tercapai';
      distanceMeta = {
        mode: 'archived',
        tone: 'is-hit',
        leftText: Number.isFinite(realized) ? `Realisasi ${fmtPctClean(realized)}` : '',
        rightText: 'Target Tercapai',
        leftTone: 'success',
        rightTone: 'success',
        isTestingSl: false,
        isTestingTp: false
      };
    } else if (closedStatus === 'Hit Stoploss') {
      const refExit = Number.isFinite(effectiveSl)
        ? effectiveSl
        : Number.isFinite(extraState?.dotPrice)
          ? extraState.dotPrice
          : NaN;
      const realized = isClosedBep
        ? 0
        : Number.isFinite(refExit) && Number.isFinite(effectiveAvg) && effectiveAvg > 0
          ? ((refExit - effectiveAvg) / effectiveAvg) * 100 * (isLong ? 1 : -1)
          : NaN;
      distanceLabel = isClosedBep ? 'BEP Tercapai' : 'SL Tercapai';
      distanceMeta = {
        mode: isClosedBep ? 'bep' : 'stoploss',
        tone: isClosedBep ? 'is-bep' : 'is-sl',
        leftText: distanceLabel,
        rightText: Number.isFinite(realized) ? `Realisasi ${fmtPctClean(realized)}` : '',
        leftTone: isClosedBep ? 'bep' : 'danger',
        rightTone: isClosedBep ? 'bep' : 'danger',
        isTestingSl: false,
        isTestingTp: false
      };
    } else if (Number.isFinite(currentPrice)) {
      if (isTestingSl) {
        const slPctTxt = fmtPctClean(distanceToEffectiveSlPct, false);
        distanceLabel = `Uji ${slLabel} (${slPctTxt})`;
        const rightText = Number.isFinite(distanceToTpPct) ? formatTpDistText() : '';
        distanceMeta = {
          mode: 'testing_sl',
          tone: 'is-testing-sl',
          leftText: distanceLabel,
          rightText,
          leftTone: 'danger',
          rightTone: Number.isFinite(distanceToTpPct) && distanceToTpPct < 1.5 ? 'success' : 'muted',
          isTestingSl: true,
          isTestingTp: false
        };
      } else if (isTestingTp) {
        distanceLabel = `Uji ${nextTpLabel}`;
        const leftText = Number.isFinite(distanceToEffectiveSlPct) ? formatSlDistText() : '';
        const leftTone = Number.isFinite(distanceToEffectiveSlPct)
          ? (distanceToEffectiveSlPct < 1.0 ? 'danger' : distanceToEffectiveSlPct < 1.5 ? 'warning' : (autoBepActive ? 'bep' : 'muted'))
          : 'muted';
        distanceMeta = {
          mode: 'testing_tp',
          tone: 'is-testing-tp',
          leftText,
          rightText: distanceLabel,
          leftTone,
          rightTone: 'success',
          isTestingSl: false,
          isTestingTp: true
        };
      } else if (!buy1Hit && Number.isFinite(distanceToEntryPct) && Math.abs(distanceToEntryPct) >= 0.05) {
        const entryText = `${fmtPctClean(distanceToEntryPct)} ke Entry`;
        const entryNear = Math.abs(distanceToEntryPct) < 1.5;
        const slNearDanger = Number.isFinite(distanceToEffectiveSlPct) && distanceToEffectiveSlPct < 1.0;
        const slNearWarn = Number.isFinite(distanceToEffectiveSlPct) && distanceToEffectiveSlPct >= 1.0 && distanceToEffectiveSlPct < 1.5;
        const tpNear = Number.isFinite(distanceToTpPct) && distanceToTpPct < 1.5;
        const isBelowEntrySide = distanceToEntryPct < 0;

        const leftText = isBelowEntrySide && Number.isFinite(distanceToEffectiveSlPct)
          ? formatSlDistText()
          : entryText;
        const rightText = isBelowEntrySide
          ? entryText
          : (slNearDanger || slNearWarn ? formatSlDistText() : formatTpDistText());

        const leftTone = isBelowEntrySide && Number.isFinite(distanceToEffectiveSlPct)
          ? (slNearDanger ? 'danger' : slNearWarn ? 'warning' : (autoBepActive ? 'bep' : 'muted'))
          : (entryNear ? 'entry' : 'muted');
        const rightTone = isBelowEntrySide
          ? (entryNear ? 'entry' : 'muted')
          : (slNearDanger ? 'danger' : slNearWarn ? 'warning' : (tpNear ? 'success' : 'muted'));

        const tone = slNearDanger
          ? 'is-near-sl'
          : slNearWarn
            ? 'is-warn-sl'
            : entryNear
              ? 'is-near-entry'
              : tpNear
                ? 'is-near-tp'
                : 'is-neutral';

        distanceLabel = entryText;
        distanceMeta = {
          mode: 'waiting_entry',
          tone,
          leftText,
          rightText,
          leftTone,
          rightTone,
          isTestingSl: false,
          isTestingTp: false
        };
      } else {
        const leftText = formatSlDistText();
        const rightText = formatTpDistText();
        const slNearDanger = Number.isFinite(distanceToEffectiveSlPct) && distanceToEffectiveSlPct < 1.0;
        const slNearWarn = Number.isFinite(distanceToEffectiveSlPct) && distanceToEffectiveSlPct >= 1.0 && distanceToEffectiveSlPct < 1.5;
        const tpNear = Number.isFinite(distanceToTpPct) && distanceToTpPct < 1.5;
        const entryNear = Number.isFinite(distanceToEntryPct) && Math.abs(distanceToEntryPct) < 1.5;

        const leftTone = slNearDanger
          ? 'danger'
          : slNearWarn
            ? 'warning'
            : (autoBepActive ? 'bep' : 'muted');
        const rightTone = tpNear ? 'success' : 'muted';
        const tone = slNearDanger
          ? 'is-near-sl'
          : slNearWarn
            ? 'is-warn-sl'
            : tpNear
              ? 'is-near-tp'
              : entryNear
                ? 'is-near-entry'
                : 'is-neutral';

        distanceLabel = [rightText, leftText].filter(Boolean).join(' • ');
        distanceMeta = {
          mode: 'active',
          tone,
          leftText,
          rightText,
          leftTone,
          rightTone,
          isTestingSl: false,
          isTestingTp: false
        };
      }
    }

    return {
      targets,
      finalTarget,
      nextTarget,
      targetMarkers,
      buys,
      hasMultiBuy,
      buy1Hit,
      buy1HitAt: buy1Record?.hitAt || null,
      buy1HitPrice: buy1Record?.hitPrice ?? null,
      hitBuys,
      filledBuys,
      effectiveAvg,
      planAvg,
      isLong,
      progressPct,
      pnlPct,
      distanceToTpPct,
      distanceToSlPct,
      autoBepActive,
      bepActive: autoBepActive,
      bepPrice: autoBepActive ? effectiveSl : NaN,
      isClosedBep,
      effectiveSl,
      distanceToEffectiveSlPct,
      distanceToEntryPct,
      ladder,
      distanceLabel,
      distanceMeta,
      isTestingSl,
      isTestingTp
    };
  };

  if (item?.StatusLocked === true) {
    const lockedStatus = normalizeSignalStatus(item?.Status);
    const lockedTab =
      lockedStatus === 'Target Archived'
        ? targetArchivedTab
        : lockedStatus === 'Hit Stoploss'
          ? targetSLTab
          : 'Active';
    const isLockedBep =
      lockedStatus === 'Hit Stoploss' &&
      String(item?.HitReason || '').trim().toUpperCase() === 'BEP';
    const lockedAvg = parsePrice(item?.EffectiveAvg);
    const lockedDocTarget = parsePrice(item?.TargetLevel);
    const lockedDocHitPrice = parsePrice(item?.HitPrice);
    const lockedDocHitAt = Number.isFinite(Number(item?.HitAt)) && Number(item.HitAt) > 0 ? Number(item.HitAt) : null;
    const lockedTargetLevel =
      lockedStatus === 'Target Archived'
        ? finalTpNum
        : isLockedBep
          ? (Number.isFinite(lockedDocTarget) ? lockedDocTarget : Number.isFinite(lockedAvg) ? lockedAvg : entryNum)
          : lockedStatus === 'Hit Stoploss'
            ? slNum
            : NaN;
    const lockedHitPrice =
      lockedStatus === 'Target Archived' || lockedStatus === 'Hit Stoploss'
        ? (Number.isFinite(lockedDocHitPrice) ? lockedDocHitPrice : (Number.isFinite(currentPrice) ? currentPrice : null))
        : null;
    return {
      status: lockedStatus,
      tab: lockedTab,
      isArchived: lockedStatus === 'Target Archived',
      isStoploss: lockedStatus === 'Hit Stoploss',
      justArchived: false,
      justHitSL: false,
      hitPrice: lockedHitPrice,
      hitAt: isLockedBep ? lockedDocHitAt : null,
      hitReason: isLockedBep ? 'BEP' : 'Manual',
      hitTargetLabel: lockedStatus === 'Target Archived' ? (finalTarget?.label || 'TP') : (isLockedBep ? 'BEP' : null),
      targetLevel: lockedTargetLevel,
      hitTargets: getHitTargetsList(lockedStatus === 'Target Archived'),
      ...buildExtras(
        lockedStatus === 'Target Archived' || lockedStatus === 'Hit Stoploss',
        isLockedBep && Number.isFinite(lockedAvg) ? lockedAvg : NaN,
        lockedStatus === 'Target Archived'
          ? { closedStatus: 'Target Archived', dotPrice: Number.isFinite(lockedHitPrice) ? lockedHitPrice : finalTpNum, targetLevel: finalTpNum }
          : lockedStatus === 'Hit Stoploss'
            ? {
                closedStatus: 'Hit Stoploss',
                hitReason: isLockedBep ? 'BEP' : 'Manual',
                forceAutoBep: isLockedBep,
                bepPrice: lockedTargetLevel,
                dotPrice: Number.isFinite(lockedHitPrice) ? lockedHitPrice : lockedTargetLevel,
                targetLevel: lockedTargetLevel
              }
            : {}
      )
    };
  }

  if (compatibleArchived) {
    const recStatus = normalizeSignalStatus(archivedRecord.status);
    const savedAvg = Number.isFinite(archivedRecord.effectiveAvg) && archivedRecord.effectiveAvg > 0
      ? archivedRecord.effectiveAvg
      : NaN;

    if (recStatus === 'Target Archived') {
      return {
        status: 'Target Archived',
        tab: targetArchivedTab,
        isArchived: true,
        isStoploss: false,
        justArchived: false,
        justHitSL: false,
        hitPrice: archivedRecord.hitPrice,
        hitAt: archivedRecord.hitAt,
        hitReason: archivedRecord.hitReason || 'TP',
        hitTargetLabel: archivedRecord.hitTargetLabel || finalTarget?.label || 'TP',
        targetLevel: Number.isFinite(archivedRecord.targetLevel) ? archivedRecord.targetLevel : finalTpNum,
        hitTargets: getHitTargetsList(true),
        ...buildExtras(true, savedAvg, {
          closedStatus: 'Target Archived',
          dotPrice: Number.isFinite(archivedRecord.hitPrice) ? archivedRecord.hitPrice : finalTpNum,
          targetLevel: Number.isFinite(archivedRecord.targetLevel) ? archivedRecord.targetLevel : finalTpNum
        })
      };
    }

    if (autoMarkSL && recStatus === 'Hit Stoploss') {
      const recReason = String(archivedRecord.hitReason || 'SL').trim().toUpperCase();
      const isRecBep = recReason === 'BEP';
      const recTarget = isRecBep
        ? (Number.isFinite(archivedRecord.targetLevel) && archivedRecord.targetLevel > 0
            ? archivedRecord.targetLevel
            : (Number.isFinite(savedAvg) ? savedAvg : entryNum))
        : slNum;
      return {
        status: 'Hit Stoploss',
        tab: targetSLTab,
        isArchived: false,
        isStoploss: true,
        justArchived: false,
        justHitSL: false,
        hitPrice: archivedRecord.hitPrice,
        hitAt: archivedRecord.hitAt,
        hitReason: isRecBep ? 'BEP' : (archivedRecord.hitReason || 'SL'),
        hitTargetLabel: isRecBep ? 'BEP' : (archivedRecord.hitTargetLabel || 'SL'),
        targetLevel: recTarget,
        hitTargets: getHitTargetsList(false),
        ...buildExtras(true, savedAvg, {
          closedStatus: 'Hit Stoploss',
          hitReason: isRecBep ? 'BEP' : 'SL',
          forceAutoBep: isRecBep,
          bepPrice: recTarget,
          dotPrice: Number.isFinite(archivedRecord.hitPrice) ? archivedRecord.hitPrice : recTarget,
          targetLevel: recTarget
        })
      };
    }
  }

  const manualLower = String(item?.Status || '').toLowerCase();
  const buildManualResult = (fallbackPrice = NaN) => {
    if (manualLower.includes('archived') || manualLower.includes('achieved')) {
      return {
        status: 'Target Archived',
        tab: targetArchivedTab,
        isArchived: true,
        isStoploss: false,
        justArchived: false,
        justHitSL: false,
        hitPrice: Number.isFinite(fallbackPrice) ? fallbackPrice : null,
        hitAt: null,
        hitReason: 'Manual',
        hitTargetLabel: finalTarget?.label || 'TP',
        targetLevel: finalTpNum,
        hitTargets: getHitTargetsList(true),
        ...buildExtras(true, NaN, {
          closedStatus: 'Target Archived',
          dotPrice: Number.isFinite(fallbackPrice) ? fallbackPrice : finalTpNum,
          targetLevel: finalTpNum
        })
      };
    }
    if (
      manualLower.includes('stoploss') ||
      manualLower.includes('stop loss') ||
      manualLower.includes('cutloss') ||
      manualLower.includes('cut loss') ||
      manualLower === 'sl' ||
      manualLower.includes('sl hit') ||
      manualLower.includes('hit sl')
    ) {
      const docReason = String(item?.HitReason || '').trim().toUpperCase();
      const isDocBep = docReason === 'BEP';
      const docAvg = parsePrice(item?.EffectiveAvg);
      const docTarget = parsePrice(item?.TargetLevel);
      const docHitPrice = parsePrice(item?.HitPrice);
      const docHitAt = Number.isFinite(Number(item?.HitAt)) && Number(item.HitAt) > 0 ? Number(item.HitAt) : null;
      const resolvedTarget = isDocBep
        ? (Number.isFinite(docTarget) ? docTarget : Number.isFinite(docAvg) ? docAvg : entryNum)
        : slNum;
      const resolvedHitPrice = Number.isFinite(docHitPrice)
        ? docHitPrice
        : (Number.isFinite(fallbackPrice) ? fallbackPrice : null);
      return {
        status: 'Hit Stoploss',
        tab: targetSLTab,
        isArchived: false,
        isStoploss: true,
        justArchived: false,
        justHitSL: false,
        hitPrice: resolvedHitPrice,
        hitAt: docHitAt,
        hitReason: isDocBep ? 'BEP' : (item?.HitReason || 'Manual'),
        hitTargetLabel: isDocBep ? 'BEP' : (item?.HitTargetLabel || 'SL'),
        targetLevel: resolvedTarget,
        hitTargets: getHitTargetsList(false),
        ...buildExtras(true, Number.isFinite(docAvg) ? docAvg : NaN, {
          closedStatus: 'Hit Stoploss',
          hitReason: isDocBep ? 'BEP' : (item?.HitReason || 'SL'),
          forceAutoBep: isDocBep,
          bepPrice: resolvedTarget,
          dotPrice: Number.isFinite(resolvedHitPrice) ? resolvedHitPrice : resolvedTarget,
          targetLevel: resolvedTarget
        })
      };
    }
    return null;
  };

  if (!Number.isFinite(currentPrice)) {
    const manual = buildManualResult(NaN);
    if (manual) return manual;

    return {
      status: normalizeSignalStatus(item?.Status),
      tab: baseTab,
      isArchived: baseTab === 'Archived',
      isStoploss: baseTab === 'Stoploss',
      justArchived: false,
      justHitSL: false,
      hitPrice: null,
      hitAt: null,
      hitReason: null,
      hitTargetLabel: null,
      targetLevel: NaN,
      hitTargets: getHitTargetsList(false),
      ...buildExtras(false)
    };
  }

  const hitTPResult = (hitPrice, hitAt) => ({
    status: 'Target Archived',
    tab: targetArchivedTab,
    isArchived: true,
    isStoploss: false,
    justArchived: true,
    justHitSL: false,
    hitPrice,
    hitAt,
    hitReason: 'TP',
    hitTargetLabel: finalTarget?.label || 'TP',
    targetLevel: finalTpNum,
    hitTargets: getHitTargetsList(true),
    ...buildExtras(true, NaN, {
      closedStatus: 'Target Archived',
      dotPrice: Number.isFinite(hitPrice) ? hitPrice : finalTpNum,
      targetLevel: finalTpNum
    })
  });

  const hitSLResult = (hitPrice, hitAt, { isBep = false, bepLevel = slNum } = {}) => {
    const targetLevel = isBep && Number.isFinite(bepLevel) && bepLevel > 0 ? bepLevel : slNum;
    return {
      status: 'Hit Stoploss',
      tab: targetSLTab,
      isArchived: false,
      isStoploss: true,
      justArchived: false,
      justHitSL: true,
      hitPrice,
      hitAt,
      hitReason: isBep ? 'BEP' : 'SL',
      hitTargetLabel: isBep ? 'BEP' : 'SL',
      targetLevel,
      hitTargets: getHitTargetsList(false),
      ...buildExtras(true, NaN, {
        closedStatus: 'Hit Stoploss',
        hitReason: isBep ? 'BEP' : 'SL',
        forceAutoBep: Boolean(isBep),
        bepPrice: targetLevel,
        dotPrice: Number.isFinite(hitPrice) ? hitPrice : targetLevel,
        targetLevel
      })
    };
  };

  const getCurrentEffectiveAvg = () => {
    const filledNow = buy1
      ? [buy1, ...extraBuys.filter((b) => hitBuysMap.has(b.key)).map((b) => hitBuysMap.get(b.key))]
      : extraBuys.filter((b) => hitBuysMap.has(b.key)).map((b) => hitBuysMap.get(b.key));
    const avgNow = filledNow.length > 0 ? calcAveragePrice(filledNow) : entryNum;
    return Number.isFinite(avgNow) && avgNow > 0 ? avgNow : entryNum;
  };

  const tp1Target = targets[0] || null;
  let tp1Reached = false;
  let tp1HitDateYmd = '';

  if (startSec && rawCandles.length > 0) {
    for (const c of rawCandles) {
      if (!candleMatchesStart(c)) continue;

      const avgBeforeCandle = getCurrentEffectiveAvg();
      const useBepThisCandle = Boolean(autoBepEnabled && tp1Reached && Number.isFinite(avgBeforeCandle) && avgBeforeCandle > 0);
      const effectiveSlThisCandle = useBepThisCandle ? avgBeforeCandle : slNum;

      const barTP =
        autoArchiveTP &&
        Number.isFinite(finalTpNum) &&
        isPriceBreakingTP(isLong ? c.high : c.low, finalTpNum, isLong, requireBreakOneTickTP, isIdxSymbol);
      const barSL =
        autoMarkSL &&
        Number.isFinite(effectiveSlThisCandle) &&
        isPriceBreakingSL(isLong ? c.low : c.high, effectiveSlThisCandle, isLong, requireBreakOneTickSL, isIdxSymbol);

      if (barTP && barSL) {
        const slCloser =
          Number.isFinite(c.open)
            ? Math.abs(c.open - effectiveSlThisCandle) <= Math.abs(c.open - finalTpNum)
            : true;
        if (slCloser) {
          checkCandleBuys(c);
          return hitSLResult(isLong ? c.low : c.high, c.ts * 1000, { isBep: useBepThisCandle, bepLevel: effectiveSlThisCandle });
        }
        checkCandleBuys(c, finalTpNum);
        return hitTPResult(isLong ? c.high : c.low, c.ts * 1000);
      }

      if (barSL) {
        checkCandleBuys(c);
        return hitSLResult(isLong ? c.low : c.high, c.ts * 1000, { isBep: useBepThisCandle, bepLevel: effectiveSlThisCandle });
      }
      if (barTP) {
        checkCandleBuys(c, finalTpNum);
        return hitTPResult(isLong ? c.high : c.low, c.ts * 1000);
      }

      checkCandleBuys(c);

      // Aktifkan tp1Reached SETELAH pengecekan SL pada candle yang sama
      // agar proteksi BEP berlaku mulai candle berikutnya (bebas look-ahead).
      if (!tp1Reached && tp1Target) {
        const hitTp1 = isPriceBreakingTP(isLong ? c.high : c.low, tp1Target.price, isLong, requireBreakOneTickTP, isIdxSymbol);
        if (hitTp1) {
          tp1Reached = true;
          tp1HitDateYmd = rawCandlesIsDaily ? formatDateInOffset(c.ts, offsetSec) : '';
        }
      }
    }
  }

  if (isLiveAllowed) {
    let candidateHigh = currentPrice;
    let candidateLow = currentPrice;
    if (canUseLiveDayRange) {
      if (Number.isFinite(quote?.dayHigh) && quote.dayHigh > candidateHigh) candidateHigh = quote.dayHigh;
      if (Number.isFinite(quote?.dayLow) && quote.dayLow < candidateLow) candidateLow = quote.dayLow;
    }

    const liveAvg = getCurrentEffectiveAvg();
    const isSameDayDailyTp1 = Boolean(
      rawCandlesIsDaily && tp1HitDateYmd && marketDate && tp1HitDateYmd === marketDate
    );
    const useBepLive = Boolean(
      autoBepEnabled && tp1Reached && !isSameDayDailyTp1 && Number.isFinite(liveAvg) && liveAvg > 0
    );
    const effectiveSlLive = useBepLive ? liveAvg : slNum;

    const tpHit =
      autoArchiveTP &&
      Number.isFinite(finalTpNum) &&
      isPriceBreakingTP(isLong ? candidateHigh : candidateLow, finalTpNum, isLong, requireBreakOneTickTP, isIdxSymbol);
    const slHit =
      autoMarkSL &&
      Number.isFinite(effectiveSlLive) &&
      isPriceBreakingSL(isLong ? candidateLow : candidateHigh, effectiveSlLive, isLong, requireBreakOneTickSL, isIdxSymbol);

    const tpHitPrice = isLong ? Math.max(currentPrice, candidateHigh) : Math.min(currentPrice, candidateLow);
    const slHitPrice = isLong ? Math.min(currentPrice, candidateLow) : Math.max(currentPrice, candidateHigh);

    const checkLiveBuys = (useDayRange = true) => {
      if (!Number.isFinite(entryNum)) return;
      const ch = useDayRange ? candidateHigh : currentPrice;
      const cl = useDayRange ? candidateLow : currentPrice;
      if (buy1 && !hitBuysMap.has('BUY1')) {
        const hitBuy1 = isPriceBreakingEntry(isLong ? cl : ch, buy1.price, isLong, requireBreakOneTickEntry, isIdxSymbol);
        if (hitBuy1) markBuyHit(buy1, isLong ? cl : ch, liveTimestamp);
      }
      if (!hasMultiBuy) return;
      for (const b of extraBuys) {
        if (hitBuysMap.has(b.key)) continue;
        const isBelowEntry = b.price < entryNum;
        const hit = isPriceBreakingEntry(isBelowEntry ? cl : ch, b.price, isBelowEntry, requireBreakOneTickEntry, isIdxSymbol);
        if (hit) markBuyHit(b, isBelowEntry ? cl : ch, liveTimestamp);
      }
    };

    if (tpHit && slHit) {
      const liveHitSL = isPriceBreakingSL(currentPrice, effectiveSlLive, isLong, requireBreakOneTickSL, isIdxSymbol);
      const liveHitTP = isPriceBreakingTP(currentPrice, finalTpNum, isLong, requireBreakOneTickTP, isIdxSymbol);
      if (liveHitSL) {
        checkLiveBuys(true);
        return hitSLResult(slHitPrice, liveTimestamp, { isBep: useBepLive, bepLevel: effectiveSlLive });
      }
      if (liveHitTP) {
        checkLiveBuys(false);
        return hitTPResult(tpHitPrice, liveTimestamp);
      }
      checkLiveBuys(true);
      return hitSLResult(slHitPrice, liveTimestamp, { isBep: useBepLive, bepLevel: effectiveSlLive });
    }

    if (tpHit) {
      // Hindari menandai Buy2/3 dari dayLow yang tidak diketahui urutannya bila sudah langsung hit TP
      checkLiveBuys(false);
      return hitTPResult(tpHitPrice, liveTimestamp);
    }
    if (slHit) {
      checkLiveBuys(true);
      return hitSLResult(slHitPrice, liveTimestamp, { isBep: useBepLive, bepLevel: effectiveSlLive });
    }

    checkLiveBuys(canUseLiveDayRange);
  }

  const manual = buildManualResult(currentPrice);
  if (manual) return manual;

  return {
    status: normalizeSignalStatus(item?.Status),
    tab: baseTab,
    isArchived: baseTab === 'Archived',
    isStoploss: baseTab === 'Stoploss',
    justArchived: false,
    justHitSL: false,
    hitPrice: null,
    hitAt: null,
    hitReason: null,
    hitTargetLabel: null,
    targetLevel: NaN,
    hitTargets: getHitTargetsList(false),
    ...buildExtras(false)
  };
}

// ========================================================
// Pengurutan Cerdas & Filter Bulan (Active / Archived / Stoploss)
// ========================================================
export const ACTIVE_SORT_MODES = [
  'newest',
  'oldest',
  'nearest_entry',
  'nearest_tp',
  'nearest_sl',
  'highest_rr',
  'highest_pnl'
];

const MONTH_NAMES_ID = [
  'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
  'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
];

const MONTH_SHORT_ID = [
  'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
  'Jul', 'Agt', 'Sep', 'Okt', 'Nov', 'Des'
];

const DAY_NAMES_ID = [
  'Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'
];

export const DEFAULT_STALE_SIGNAL_DAYS = 14;

function parseRRNumeric(rrStr) {
  if (typeof rrStr === 'number') return Number.isFinite(rrStr) ? rrStr : null;
  if (typeof rrStr !== 'string' || !rrStr) return null;
  const m = rrStr.match(/1:(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const val = Number(m[1]);
  return Number.isFinite(val) ? val : null;
}

function compareNullableMetric(a, b, dir = 'asc') {
  const aOk = Number.isFinite(a);
  const bOk = Number.isFinite(b);
  if (!aOk && !bOk) return 0;
  if (!aOk) return 1;
  if (!bOk) return -1;
  return dir === 'asc' ? a - b : b - a;
}

function parseTimestampToMonthKeyWIB(rawValue) {
  if (rawValue === null || rawValue === undefined || rawValue === '') return '';

  if (typeof rawValue?.toDate === 'function') {
    const d = rawValue.toDate();
    if (d instanceof Date && Number.isFinite(d.getTime())) {
      const ymd = getWibDateYmd(d.getTime());
      return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.slice(0, 7) : '';
    }
  }

  if (rawValue instanceof Date && Number.isFinite(rawValue.getTime())) {
    const ymd = getWibDateYmd(rawValue.getTime());
    return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.slice(0, 7) : '';
  }

  if (typeof rawValue === 'number' && Number.isFinite(rawValue) && rawValue > 0) {
    const ms = rawValue < 1e12 ? rawValue * 1000 : rawValue;
    const ymd = getWibDateYmd(ms);
    return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.slice(0, 7) : '';
  }

  if (typeof rawValue === 'object' && ('seconds' in rawValue || '_seconds' in rawValue)) {
    const sec = Number(rawValue.seconds ?? rawValue._seconds);
    if (Number.isFinite(sec) && sec > 0) {
      const ymd = getWibDateYmd(sec * 1000);
      return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.slice(0, 7) : '';
    }
  }

  if (typeof rawValue === 'string') {
    const trimmed = rawValue.trim();
    if (!trimmed) return '';
    const details = parseStartDateDetails(trimmed);
    if (details?.dateYmd) return details.dateYmd.slice(0, 7);
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed)) {
      const ymd = getWibDateYmd(parsed);
      return /^\d{4}-\d{2}-\d{2}$/.test(ymd) ? ymd.slice(0, 7) : '';
    }
  }

  return '';
}

/**
 * Ekstrak kunci bulan 'YYYY-MM' (zona waktu WIB +07:00):
 * 1. `hitAt` (untuk sinyal closed)
 * 2. `StartDate`
 * 3. Tanggal awal `Period`
 * Mengembalikan '' bila tidak ada tanggal yang valid.
 */
export function getSignalMonthKeyWIB(entry) {
  const item = entry?.item || entry;
  const evalInfo = entry?.evalInfo;
  const statusStr = String(evalInfo?.status || item?.Status || '');
  const tabStr = String(evalInfo?.tab || item?.Tab || '').trim().toLowerCase();
  const isClosed =
    evalInfo?.isArchived === true ||
    evalInfo?.isStoploss === true ||
    tabStr === 'archived' ||
    tabStr === 'stoploss' ||
    /archived|achieved|stoploss|stop loss|cutloss|cut loss|hit sl|sl hit/i.test(statusStr);

  if (isClosed) {
    const fromHit = parseTimestampToMonthKeyWIB(evalInfo?.hitAt ?? item?.hitAt);
    if (fromHit) return fromHit;
  }

  const startDetails = parseStartDateDetails(item?.StartDate);
  if (startDetails?.dateYmd) return startDetails.dateYmd.slice(0, 7);

  const periodDetails = extractPeriodStartDateDetails(item?.Period);
  if (periodDetails?.dateYmd) return periodDetails.dateYmd.slice(0, 7);

  return '';
}

export function formatMonthKeyLabel(monthKey) {
  const m = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthKey || 'Semua Bulan';
  const idx = Number(m[2]) - 1;
  return `${MONTH_NAMES_ID[idx] || m[2]} ${m[1]}`;
}

export function formatMonthKeyShortLabel(monthKey) {
  const m = String(monthKey || '').match(/^(\d{4})-(\d{2})$/);
  if (!m) return monthKey || '-';
  const idx = Number(m[2]) - 1;
  const yy = m[1].slice(2);
  return `${MONTH_SHORT_ID[idx] || m[2]} '${yy}`;
}

/**
 * Status jam perdagangan reguler Bursa Efek Indonesia (BEI / IDX) dalam WIB (UTC+7).
 * Tidak bergantung pada zona waktu perangkat pengguna.
 * Catatan: hari libur nasional/bursa tidak terdeteksi otomatis.
 */
export function getIdxMarketStatus(nowMs = Date.now()) {
  const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const wib = new Date(ts + 7 * 3600 * 1000);
  const day = wib.getUTCDay();
  const hour = wib.getUTCHours();
  const minute = wib.getUTCMinutes();
  const mins = hour * 60 + minute;
  const dayName = DAY_NAMES_ID[day] || '';
  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  const timeWib = `${hh}:${mm} WIB`;
  const disclaimer = 'Jadwal reguler BEI (WIB) — hari libur nasional/bursa tidak terdeteksi otomatis.';

  if (day === 0 || day === 6) {
    return {
      code: 'weekend',
      shortLabel: 'IDX Tutup',
      label: 'IDX Tutup • Akhir Pekan',
      detail: 'Buka kembali Senin pukul 08:45 WIB (Pre-Opening) / 09:00 WIB (Sesi I).',
      tone: 'closed',
      isOpen: false,
      dayName,
      timeWib,
      disclaimer
    };
  }

  const isFriday = day === 5;
  const s1End = isFriday ? 11 * 60 + 30 : 12 * 60;
  const s2Start = isFriday ? 14 * 60 : 13 * 60 + 30;
  const s1EndLabel = isFriday ? '11:30' : '12:00';
  const s2StartLabel = isFriday ? '14:00' : '13:30';

  if (mins >= 8 * 60 + 45 && mins < 9 * 60) {
    return {
      code: 'pre-open',
      shortLabel: 'IDX Pre-Open',
      label: 'IDX Pre-Opening',
      detail: 'Sesi Pre-Opening (08:45–09:00 WIB).',
      tone: 'warn',
      isOpen: false,
      dayName,
      timeWib,
      disclaimer
    };
  }
  if (mins >= 9 * 60 && mins < s1End) {
    return {
      code: 'session-1',
      shortLabel: 'IDX Sesi 1',
      label: 'IDX Buka • Sesi I',
      detail: `Perdagangan Sesi I (09:00–${s1EndLabel} WIB).`,
      tone: 'open',
      isOpen: true,
      dayName,
      timeWib,
      disclaimer
    };
  }
  if (mins >= s1End && mins < s2Start) {
    return {
      code: 'break',
      shortLabel: 'IDX Istirahat',
      label: 'IDX Istirahat Siang',
      detail: `Istirahat (${s1EndLabel}–${s2StartLabel} WIB). Sesi II buka ${s2StartLabel} WIB.`,
      tone: 'warn',
      isOpen: false,
      dayName,
      timeWib,
      disclaimer
    };
  }
  if (mins >= s2Start && mins < 15 * 60 + 50) {
    return {
      code: 'session-2',
      shortLabel: 'IDX Sesi 2',
      label: 'IDX Buka • Sesi II',
      detail: `Perdagangan Sesi II (${s2StartLabel}–15:49 WIB).`,
      tone: 'open',
      isOpen: true,
      dayName,
      timeWib,
      disclaimer
    };
  }
  if (mins >= 15 * 60 + 50 && mins < 16 * 60) {
    return {
      code: 'pre-close',
      shortLabel: 'IDX Pre-Close',
      label: 'IDX Pre-Closing',
      detail: 'Sesi Pre-Closing (15:50–16:00 WIB).',
      tone: 'warn',
      isOpen: false,
      dayName,
      timeWib,
      disclaimer
    };
  }
  if (mins >= 16 * 60 && mins < 16 * 60 + 15) {
    return {
      code: 'post-close',
      shortLabel: 'IDX Post-Trade',
      label: 'IDX Post-Trading',
      detail: 'Sesi Post-Trading (16:00–16:15 WIB).',
      tone: 'closed',
      isOpen: false,
      dayName,
      timeWib,
      disclaimer
    };
  }

  return {
    code: 'closed',
    shortLabel: 'IDX Tutup',
    label: 'IDX Tutup',
    detail: mins < 8 * 60 + 45
      ? 'Belum buka. Pre-Opening dimulai 08:45 WIB.'
      : 'Perdagangan hari ini sudah berakhir (16:15 WIB).',
    tone: 'closed',
    isOpen: false,
    dayName,
    timeWib,
    disclaimer
  };
}

function formatCountdownId(totalSec) {
  const sec = Math.max(0, Math.floor(totalSec));
  const days = Math.floor(sec / 86400);
  const hours = Math.floor((sec % 86400) / 3600);
  const mins = Math.floor((sec % 3600) / 60);
  const remSec = sec % 60;
  const parts = [];
  if (days > 0) parts.push(`${days}h`);
  if (hours > 0 || days > 0) parts.push(`${hours}j`);
  if (mins > 0 || hours > 0 || days > 0) parts.push(`${mins}m`);
  parts.push(`${remSec}d`);
  return parts.join(' ');
}

/**
 * Mengembalikan info lengkap jam WIB (HH:mm:ss), tanggal, jadwal sesi BEI,
 * dan hitung mundur menuju transisi sesi berikutnya.
 */
export function getIdxSessionScheduleInfo(nowMs = Date.now()) {
  const ts = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const status = getIdxMarketStatus(ts);
  const wib = new Date(ts + 7 * 3600 * 1000);
  const day = wib.getUTCDay();
  const dateNum = wib.getUTCDate();
  const monthIdx = wib.getUTCMonth();
  const year = wib.getUTCFullYear();
  const hour = wib.getUTCHours();
  const minute = wib.getUTCMinutes();
  const second = wib.getUTCSeconds();
  const secsNow = hour * 3600 + minute * 60 + second;

  const hh = String(hour).padStart(2, '0');
  const mm = String(minute).padStart(2, '0');
  const ss = String(second).padStart(2, '0');
  const clockWib = `${hh}:${mm}:${ss}`;
  const dateLabelId = `${DAY_NAMES_ID[day] || ''}, ${dateNum} ${MONTH_NAMES_ID[monthIdx] || ''} ${year}`;

  const isFriday = day === 5;
  const isWeekend = day === 0 || day === 6;
  const scheduleDayTag = isFriday ? 'Jadwal Jumat' : 'Senin–Kamis';
  const s1EndMin = isFriday ? 11 * 60 + 30 : 12 * 60;
  const s2StartMin = isFriday ? 14 * 60 : 13 * 60 + 30;
  const s1EndLabel = isFriday ? '11:30' : '12:00';
  const s2StartLabel = isFriday ? '14:00' : '13:30';

  const scheduleRows = [
    { code: 'pre-open', name: 'Pre-Opening', time: '08:45 – 09:00' },
    { code: 'session-1', name: 'Sesi I', time: `09:00 – ${s1EndLabel}` },
    { code: 'break', name: 'Istirahat Siang', time: `${s1EndLabel} – ${s2StartLabel}` },
    { code: 'session-2', name: 'Sesi II', time: `${s2StartLabel} – 15:49` },
    { code: 'pre-close', name: 'Pre-Closing', time: '15:50 – 16:00' },
    { code: 'post-close', name: 'Post-Trading', time: '16:00 – 16:15' }
  ];

  let nextEvent = null;
  if (!isWeekend && secsNow < 16 * 3600 + 15 * 60) {
    const milestones = [
      { sec: (8 * 60 + 45) * 60, label: 'Pre-Opening', atLabel: '08:45 WIB' },
      { sec: 9 * 3600, label: 'Sesi I buka', atLabel: '09:00 WIB' },
      { sec: s1EndMin * 60, label: 'Istirahat Siang', atLabel: `${s1EndLabel} WIB` },
      { sec: s2StartMin * 60, label: 'Sesi II buka', atLabel: `${s2StartLabel} WIB` },
      { sec: (15 * 60 + 50) * 60, label: 'Pre-Closing', atLabel: '15:50 WIB' },
      { sec: 16 * 3600, label: 'Post-Trading', atLabel: '16:00 WIB' },
      { sec: (16 * 60 + 15) * 60, label: 'Bursa Tutup', atLabel: '16:15 WIB' }
    ];
    const hit = milestones.find((m) => m.sec > secsNow);
    if (hit) {
      const remainingSec = hit.sec - secsNow;
      nextEvent = {
        label: hit.label,
        atLabel: hit.atLabel,
        remainingSec,
        countdownText: formatCountdownId(remainingSec)
      };
    }
  } else {
    let daysAhead = 1;
    let targetLabel = 'Pre-Opening besok';
    if (day === 5) {
      daysAhead = 3;
      targetLabel = 'Pre-Opening Senin';
    } else if (day === 6) {
      daysAhead = 2;
      targetLabel = 'Pre-Opening Senin';
    } else if (day === 0) {
      daysAhead = 1;
      targetLabel = 'Pre-Opening Senin';
    }
    const targetSec = daysAhead * 86400 + (8 * 60 + 45) * 60;
    const remainingSec = Math.max(0, targetSec - secsNow);
    nextEvent = {
      label: targetLabel,
      atLabel: '08:45 WIB',
      remainingSec,
      countdownText: formatCountdownId(remainingSec)
    };
  }

  return {
    status,
    clockWib,
    dateLabelId,
    isFriday,
    isWeekend,
    scheduleDayTag,
    scheduleRows,
    nextEvent
  };
}

/**
 * Menghitung usia tunggu sinyal aktif yang belum menyentuh Buy 1.
 * Mengembalikan null bila sinyal sudah closed, sudah filled, atau tidak punya tanggal mulai valid.
 */
export function getSignalWaitingDaysInfo(item, evalInfo, nowMs = Date.now(), staleDays = DEFAULT_STALE_SIGNAL_DAYS) {
  if (!item || !evalInfo) return null;
  if (
    evalInfo.status === 'Target Archived' ||
    evalInfo.status === 'Hit Stoploss' ||
    evalInfo.status === 'Stoploss Hit'
  ) {
    return null;
  }
  if (evalInfo.buy1Hit === true) return null;

  const threshold = Number.isFinite(Number(staleDays)) && Number(staleDays) >= 1
    ? Math.round(Number(staleDays))
    : DEFAULT_STALE_SIGNAL_DAYS;

  let startMs = null;
  let startDateYmd = '';

  const startDetails = parseStartDateDetails(item?.StartDate);
  if (startDetails && Number.isFinite(startDetails.timestampSec) && startDetails.timestampSec > 0) {
    startMs = startDetails.timestampSec * 1000;
    startDateYmd = startDetails.dateYmd || '';
  } else {
    const startSec = parseStartTimestampSec(item);
    if (Number.isFinite(startSec) && startSec > 0) {
      startMs = startSec * 1000;
      startDateYmd = getWibDateYmd(startMs) || '';
    } else {
      const periodDetails = extractPeriodStartDateDetails(item?.Period);
      if (periodDetails && Number.isFinite(periodDetails.timestampSec) && periodDetails.timestampSec > 0) {
        startMs = periodDetails.timestampSec * 1000;
        startDateYmd = periodDetails.dateYmd || '';
      }
    }
  }

  if (!Number.isFinite(startMs) || startMs <= 0) return null;

  const nowTs = Number.isFinite(Number(nowMs)) ? Number(nowMs) : Date.now();
  const waitingDays = Math.max(0, Math.floor((nowTs - startMs) / 86400000));
  return {
    startMs,
    startDateYmd,
    waitingDays,
    isStale: waitingDays >= threshold,
    staleDays: threshold
  };
}

export function collectUniqueMonthKeys(entries = []) {
  const keys = new Set();
  for (const entry of entries) {
    const key = getSignalMonthKeyWIB(entry);
    if (key) keys.add(key);
  }
  return Array.from(keys).sort((a, b) => b.localeCompare(a));
}

/**
 * Mengambil timestamp (ms) tanggal dibuatnya sinyal:
 * 1. `createdAt` (ms) dari sinyal custom Admin
 * 2. `StartDate` (kolom StartDate / Tanggal / Created_At dari Sheet atau override)
 * 3. Tanggal awal `Period` sebagai fallback bila `StartDate` kosong/tidak valid
 * Mengembalikan `null` jika tidak ada tanggal yang valid.
 */
export function getSignalCreatedTimestampMs(item) {
  if (Number.isFinite(item?.createdAt) && item.createdAt > 0) {
    return item.createdAt;
  }
  const startDetails = parseStartDateDetails(item?.StartDate);
  if (startDetails && Number.isFinite(startDetails.timestampSec)) {
    return startDetails.timestampSec * 1000;
  }
  const periodDetails = extractPeriodStartDateDetails(item?.Period);
  if (periodDetails && Number.isFinite(periodDetails.timestampSec)) {
    return periodDetails.timestampSec * 1000;
  }
  return null;
}

export function getActiveSignalSortMetrics(entry, origIdx = 0) {
  const item = entry?.item;
  const evalInfo = entry?.evalInfo;
  const quote = entry?.quote;

  const createdMs = getSignalCreatedTimestampMs(item);
  const currentPrice = Number.isFinite(quote?.price) ? quote.price : NaN;
  const rawEntry = parsePrice(item?.Entry);
  const effectiveAvg =
    Number.isFinite(evalInfo?.effectiveAvg) && evalInfo.effectiveAvg > 0
      ? evalInfo.effectiveAvg
      : rawEntry;
  const rawTpNum = parsePrice(item?.TP);
  const finalTpNum =
    Number.isFinite(evalInfo?.finalTarget?.price)
      ? evalInfo.finalTarget.price
      : rawTpNum;
  const rawSlNum = parsePrice(item?.SL);

  const isBepStopActive = Boolean(evalInfo?.autoBepActive || evalInfo?.isBepActive);
  const explicitEffectiveSl =
    Number.isFinite(evalInfo?.effectiveSl) && evalInfo.effectiveSl > 0
      ? evalInfo.effectiveSl
      : Number.isFinite(evalInfo?.effectiveSlNum) && evalInfo.effectiveSlNum > 0
        ? evalInfo.effectiveSlNum
        : isBepStopActive && Number.isFinite(effectiveAvg) && effectiveAvg > 0
          ? effectiveAvg
          : NaN;
  const hasEffectiveSlOverride = Number.isFinite(explicitEffectiveSl);
  const effectiveSlNum = hasEffectiveSlOverride ? explicitEffectiveSl : rawSlNum;

  const isLong =
    typeof evalInfo?.isLong === 'boolean'
      ? evalInfo.isLong
      : Number.isFinite(rawEntry) && Number.isFinite(rawTpNum)
        ? rawTpNum >= rawEntry
        : true;
  const dir = isLong ? 1 : -1;

  // 1. Jarak ke Entry (% absolut; sinyal tanpa harga ditaruh di bawah)
  const distToEntryPct = Number.isFinite(evalInfo?.distanceToEntryPct)
    ? Math.abs(evalInfo.distanceToEntryPct)
    : Number.isFinite(currentPrice) && Number.isFinite(effectiveAvg) && effectiveAvg > 0
      ? Math.abs((currentPrice - effectiveAvg) / effectiveAvg) * 100
      : null;

  // 2. Jarak ke TP berikutnya yang belum hit (% absolut, ascending)
  let distToTpPct = null;
  if (Number.isFinite(evalInfo?.distanceToTpPct)) {
    distToTpPct = Math.abs(evalInfo.distanceToTpPct);
  } else {
    const refTp = Number.isFinite(evalInfo?.nextTarget?.price)
      ? evalInfo.nextTarget.price
      : finalTpNum;
    if (Number.isFinite(currentPrice) && currentPrice > 0 && Number.isFinite(refTp)) {
      distToTpPct = Math.abs((refTp - currentPrice) / currentPrice) * 100;
    }
  }

  // 3. Jarak ke SL efektif (% absolut, ascending; gunakan SL efektif bila Auto BEP aktif)
  let distToSlPct = null;
  if (Number.isFinite(evalInfo?.distanceToEffectiveSlPct)) {
    distToSlPct = Math.abs(evalInfo.distanceToEffectiveSlPct);
  } else if (hasEffectiveSlOverride && Number.isFinite(currentPrice) && currentPrice > 0) {
    distToSlPct = Math.abs((currentPrice - effectiveSlNum) / currentPrice) * 100;
  } else if (Number.isFinite(evalInfo?.distanceToSlPct)) {
    distToSlPct = Math.abs(evalInfo.distanceToSlPct);
  }

  // 4. R:R tertinggi (descending; validasi arah via calcRR)
  const rrText =
    Number.isFinite(effectiveAvg) && Number.isFinite(finalTpNum) && Number.isFinite(effectiveSlNum)
      ? calcRR(effectiveAvg, finalTpNum, effectiveSlNum)
      : '';
  const rrParsed = parseRRNumeric(rrText);
  const rrRatio =
    rrParsed !== null && Math.abs(effectiveAvg - effectiveSlNum) > 0
      ? Math.abs(finalTpNum - effectiveAvg) / Math.abs(effectiveAvg - effectiveSlNum)
      : rrParsed;

  // 5. % Floating (Active) / % Realized (Closed) terbesar (descending; BEP = 0%)
  const statusStr = String(evalInfo?.status || '');
  const isArchived = evalInfo?.tab === 'Archived' || statusStr === 'Target Archived';
  const isStoploss =
    evalInfo?.tab === 'Stoploss' ||
    statusStr === 'Hit Stoploss' ||
    statusStr === 'Stoploss Hit';
  const isBepOutcome =
    String(evalInfo?.hitReason || item?.HitReason || '').trim().toUpperCase() === 'BEP' ||
    evalInfo?.isClosedBep === true ||
    evalInfo?.isBep === true ||
    /\bbep\b|break[\s-]?even/i.test(statusStr);

  let pnlPct = null;
  if (isBepOutcome) {
    pnlPct = 0;
  } else if (isArchived) {
    const refPrice = Number.isFinite(evalInfo?.targetLevel)
      ? evalInfo.targetLevel
      : Number.isFinite(rawTpNum)
        ? rawTpNum
        : Number.isFinite(evalInfo?.hitPrice)
          ? evalInfo.hitPrice
          : NaN;
    if (Number.isFinite(effectiveAvg) && effectiveAvg > 0 && Number.isFinite(refPrice)) {
      pnlPct = ((refPrice - effectiveAvg) / effectiveAvg) * 100 * dir;
    }
  } else if (isStoploss) {
    const refPrice = Number.isFinite(effectiveSlNum)
      ? effectiveSlNum
      : Number.isFinite(evalInfo?.hitPrice)
        ? evalInfo.hitPrice
        : NaN;
    if (Number.isFinite(effectiveAvg) && effectiveAvg > 0 && Number.isFinite(refPrice)) {
      pnlPct = ((refPrice - effectiveAvg) / effectiveAvg) * 100 * dir;
    }
  } else if (Number.isFinite(evalInfo?.pnlPct)) {
    pnlPct = evalInfo.pnlPct;
  }

  return {
    createdMs: Number.isFinite(createdMs) ? createdMs : null,
    distToEntryPct,
    distToTpPct,
    distToSlPct,
    rrRatio: Number.isFinite(rrRatio) ? rrRatio : null,
    pnlPct: Number.isFinite(pnlPct) ? pnlPct : null,
    origIdx
  };
}

/**
 * Mengurutkan kartu sinyal (Active, Archived, Stoploss) tanpa memutasi array sumber:
 * - 'newest' (default): terbaru di atas; tanpa tanggal di bawah
 * - 'oldest': terlama di atas; tanpa tanggal di bawah
 * - 'nearest_entry': jarak % absolut ke Entry terkecil di atas
 * - 'nearest_tp': jarak % absolut ke next TP terkecil di atas
 * - 'nearest_sl': jarak % absolut ke SL efektif terkecil di atas
 * - 'highest_rr': rasio R:R tertinggi di atas
 * - 'highest_pnl': % floating / realized return terbesar di atas
 * Tie-breaker stabil mengikuti urutan asli `state.signals` / Google Sheets.
 */
export function sortActiveSignalEntries(entries, mode = 'newest') {
  if (!Array.isArray(entries) || entries.length <= 1) {
    return Array.isArray(entries) ? [...entries] : [];
  }
  const safeMode = ACTIVE_SORT_MODES.includes(mode) ? mode : 'newest';

  return entries
    .map((entry, origIdx) => ({ entry, metrics: getActiveSignalSortMetrics(entry, origIdx) }))
    .sort((a, b) => {
      const ma = a.metrics;
      const mb = b.metrics;
      let cmp = 0;

      switch (safeMode) {
        case 'oldest':
          cmp = compareNullableMetric(ma.createdMs, mb.createdMs, 'asc');
          break;
        case 'nearest_entry':
          cmp = compareNullableMetric(ma.distToEntryPct, mb.distToEntryPct, 'asc');
          break;
        case 'nearest_tp':
          cmp = compareNullableMetric(ma.distToTpPct, mb.distToTpPct, 'asc');
          break;
        case 'nearest_sl':
          cmp = compareNullableMetric(ma.distToSlPct, mb.distToSlPct, 'asc');
          break;
        case 'highest_rr':
          cmp = compareNullableMetric(ma.rrRatio, mb.rrRatio, 'desc');
          break;
        case 'highest_pnl':
          cmp = compareNullableMetric(ma.pnlPct, mb.pnlPct, 'desc');
          break;
        case 'newest':
        default:
          cmp = compareNullableMetric(ma.createdMs, mb.createdMs, 'desc');
          break;
      }

      return cmp !== 0 ? cmp : ma.origIdx - mb.origIdx;
    })
    .map((x) => x.entry);
}

export function calculateWinrateStats(evaluatedEntries = [], options = {}) {
  const heatEquity =
    Number.isFinite(Number(options?.equity)) && Number(options.equity) >= 0
      ? Number(options.equity)
      : 10000000;
  const heatRiskPct =
    Number.isFinite(Number(options?.riskPct)) && Number(options.riskPct) >= 0 && Number(options.riskPct) <= 100
      ? Number(options.riskPct)
      : 2;
  const rawMaxHeat = options?.maxHeatPct;
  const parsedMaxHeat = rawMaxHeat === undefined || rawMaxHeat === null || rawMaxHeat === '' ? NaN : Number(rawMaxHeat);
  const heatMaxPct = Number.isFinite(parsedMaxHeat) && parsedMaxHeat >= 1 && parsedMaxHeat <= 100
    ? Math.round(parsedMaxHeat * 10) / 10
    : 10;
  const rawWarnHeat = options?.warnHeatPct;
  const parsedWarnHeat = rawWarnHeat === undefined || rawWarnHeat === null || rawWarnHeat === '' ? NaN : Number(rawWarnHeat);
  const heatWarnPct = Number.isFinite(parsedWarnHeat) && parsedWarnHeat >= 0.5 && parsedWarnHeat < heatMaxPct
    ? Math.round(parsedWarnHeat * 10) / 10
    : heatMaxPct > 6
      ? 6
      : Math.max(0.5, Math.round(heatMaxPct * 6) / 10);
  const heatNowMs = Number.isFinite(Number(options?.nowMs)) ? Number(options.nowMs) : Date.now();
  const staleDays = Number.isFinite(Number(options?.staleDays)) && Number(options.staleDays) >= 1
    ? Math.round(Number(options.staleDays))
    : DEFAULT_STALE_SIGNAL_DAYS;

  let winCount = 0;
  let bepCount = 0;
  let lossCount = 0;
  let ongoingCount = 0;
  let holdCount = 0;
  let holdLockedNoBuy1Count = 0;

  let activeFilledCount = 0;
  let activeAtRiskCount = 0;
  let activeBepProtectedCount = 0;
  let activeWaitingCount = 0;
  let staleWaitingCount = 0;
  let activeMissingSlCount = 0;
  let filledSlSumPct = 0;
  let filledSlCount = 0;
  let plannedSlSumPct = 0;
  const heatBreakdown = [];

  const winReturns = [];
  const lossReturns = [];
  const closedReturns = [];
  const closedEvents = [];
  const outcomeEvents = [];
  const rValues = [];
  const winRValues = [];
  const lossRValues = [];
  const holdingDaysList = [];

  for (let idx = 0; idx < evaluatedEntries.length; idx++) {
    const entry = evaluatedEntries[idx];
    const item = entry?.item;
    const evalInfo = entry?.evalInfo;
    if (!item || !evalInfo) continue;

    const rawEntry = parsePrice(item.Entry);
    const entryNum =
      Number.isFinite(evalInfo.effectiveAvg) && evalInfo.effectiveAvg > 0
        ? evalInfo.effectiveAvg
        : rawEntry;
    const tpNum = parsePrice(item.TP);
    const slNum = parsePrice(item.SL);
    const isLong =
      typeof evalInfo.isLong === 'boolean'
        ? evalInfo.isLong
        : Number.isFinite(rawEntry) && Number.isFinite(tpNum)
          ? tpNum >= rawEntry
          : true;
    const dir = isLong ? 1 : -1;

    const hitMsRaw = Number(evalInfo.hitAt ?? entry?.archivedRecord?.hitAt ?? item?.HitAt);
    const hasHitMs = Number.isFinite(hitMsRaw) && hitMsRaw > 0;
    const startSec = parseStartTimestampSec(item);
    const sortMs = hasHitMs
      ? hitMsRaw
      : Number.isFinite(startSec) && startSec > 0
        ? startSec * 1000
        : 0;
    const recordHoldingIfValid = () => {
      const buy1MsRaw = Number(evalInfo.buy1HitAt);
      if (
        hasHitMs &&
        Number.isFinite(buy1MsRaw) &&
        buy1MsRaw > 0 &&
        hitMsRaw >= buy1MsRaw
      ) {
        holdingDaysList.push((hitMsRaw - buy1MsRaw) / 86400000);
      }
    };

    // Risiko awal dalam % (hanya valid jika SL berada di sisi rugi dari entry/avg)
    const initialRiskPct =
      Number.isFinite(entryNum) && entryNum > 0 && Number.isFinite(slNum) && slNum > 0
        ? ((entryNum - slNum) / entryNum) * 100 * dir
        : NaN;
    const hasPositiveInitialRisk = Number.isFinite(initialRiskPct) && initialRiskPct > 0;

    if (evalInfo.status === 'Target Archived') {
      winCount++;
      recordHoldingIfValid();
      const monthKey = getSignalMonthKeyWIB(entry);
      let tradeRet = null;
      let tradeR = null;
      const refPrice = Number.isFinite(evalInfo.targetLevel)
        ? evalInfo.targetLevel
        : Number.isFinite(tpNum)
          ? tpNum
          : Number.isFinite(evalInfo.hitPrice)
            ? evalInfo.hitPrice
            : NaN;
      if (Number.isFinite(entryNum) && entryNum > 0 && Number.isFinite(refPrice)) {
        const ret = ((refPrice - entryNum) / entryNum) * 100 * dir;
        if (Number.isFinite(ret)) {
          tradeRet = ret;
          winReturns.push(ret);
          closedReturns.push(ret);
          closedEvents.push({ ret, sortMs, idx });
          if (hasPositiveInitialRisk) {
            tradeR = ret / initialRiskPct;
            if (Number.isFinite(tradeR)) {
              rValues.push(tradeR);
              winRValues.push(tradeR);
            } else {
              tradeR = null;
            }
          }
        }
      }
      outcomeEvents.push({ outcome: 'win', ret: tradeRet, rMult: tradeR, sortMs, monthKey, idx });
    } else if (evalInfo.status === 'Hit Stoploss' || evalInfo.status === 'Stoploss Hit') {
      const isBep =
        evalInfo.isClosedBep === true ||
        String(evalInfo.hitReason || item?.HitReason || '').trim().toUpperCase() === 'BEP';
      recordHoldingIfValid();
      const monthKey = getSignalMonthKeyWIB(entry);
      if (isBep) {
        bepCount++;
        closedReturns.push(0);
        closedEvents.push({ ret: 0, sortMs, idx });
        const tradeR = hasPositiveInitialRisk ? 0 : null;
        if (tradeR !== null) rValues.push(0);
        outcomeEvents.push({ outcome: 'bep', ret: 0, rMult: tradeR, sortMs, monthKey, idx });
      } else {
        lossCount++;
        let tradeRet = null;
        let tradeR = null;
        const refPrice = Number.isFinite(slNum) ? slNum : Number.isFinite(evalInfo.hitPrice) ? evalInfo.hitPrice : NaN;
        if (Number.isFinite(entryNum) && entryNum > 0 && Number.isFinite(refPrice)) {
          const ret = ((refPrice - entryNum) / entryNum) * 100 * dir;
          if (Number.isFinite(ret)) {
            tradeRet = ret;
            lossReturns.push(ret);
            closedReturns.push(ret);
            closedEvents.push({ ret, sortMs, idx });
            if (hasPositiveInitialRisk) {
              tradeR = ret / initialRiskPct;
              if (Number.isFinite(tradeR)) {
                rValues.push(tradeR);
                lossRValues.push(tradeR);
              } else {
                tradeR = null;
              }
            }
          }
        }
        outcomeEvents.push({ outcome: 'loss', ret: tradeRet, rMult: tradeR, sortMs, monthKey, idx });
      }
    } else {
      if (evalInfo.status === 'Hold') {
        holdCount++;
        if (item?.StatusLocked === true && evalInfo.buy1Hit !== true) {
          holdLockedNoBuy1Count++;
        }
      } else {
        ongoingCount++;
      }

      // Portfolio Heat (khusus posisi aktif)
      const isFilled = evalInfo.buy1Hit === true;
      const isBepProtected = evalInfo.bepActive === true || evalInfo.autoBepActive === true;
      const hasValidSl = Number.isFinite(slNum) && slNum > 0;
      let slRiskPct = null;
      if (hasValidSl && Number.isFinite(entryNum) && entryNum > 0) {
        const rawDist = isLong
          ? ((entryNum - slNum) / entryNum) * 100
          : ((slNum - entryNum) / entryNum) * 100;
        if (Number.isFinite(rawDist)) {
          slRiskPct = Math.max(0, rawDist);
        }
      }
      const ticker = String(item?.Ticker || entry?.symbol || '').trim().replace(/\.JK$/i, '') || '-';
      const filledBuysCount = Array.isArray(evalInfo.filledBuys) ? evalInfo.filledBuys.length : (isFilled ? 1 : 0);
      const filledBuysLabels = Array.isArray(evalInfo.filledBuys)
        ? evalInfo.filledBuys
            .map((b) => String(b?.label || b?.shortLabel || b?.key || '').trim())
            .filter(Boolean)
        : [];
      const quotePriceRaw = Number(entry?.quote?.price);
      const currentPrice = Number.isFinite(quotePriceRaw) && quotePriceRaw > 0 ? quotePriceRaw : null;
      const currency = String(
        entry?.quote?.currency || (String(entry?.symbol || '').endsWith('.JK') ? 'IDR' : '')
      ).trim();
      const buy1HitAtMs = Number(evalInfo.buy1HitAt);
      const hasBuy1HitMs = isFilled && Number.isFinite(buy1HitAtMs) && buy1HitAtMs > 0;
      const holdingDays = hasBuy1HitMs ? Math.max(0, (heatNowMs - buy1HitAtMs) / 86400000) : null;
      const waitingInfo = !isFilled
        ? getSignalWaitingDaysInfo(item, evalInfo, heatNowMs, staleDays)
        : null;
      const baseBreakdown = {
        ticker,
        symbol: String(entry?.symbol || item?.Ticker || '').trim(),
        currency,
        direction: isLong ? 'LONG' : 'SHORT',
        isLong,
        status: evalInfo.status,
        startDate: String(item?.StartDate || '').trim(),
        isFilled,
        isBepProtected,
        hasValidSl,
        filledBuysCount,
        filledBuysLabels,
        entryPrice: Number.isFinite(rawEntry) && rawEntry > 0 ? rawEntry : null,
        effectiveAvg: Number.isFinite(entryNum) && entryNum > 0 ? entryNum : null,
        currentPrice,
        slPrice: hasValidSl ? slNum : null,
        effectiveSl:
          Number.isFinite(evalInfo.effectiveSl) && evalInfo.effectiveSl > 0
            ? evalInfo.effectiveSl
            : (hasValidSl ? slNum : null),
        bepPrice:
          isBepProtected && Number.isFinite(evalInfo.bepPrice) && evalInfo.bepPrice > 0
            ? evalInfo.bepPrice
            : null,
        tpPrice: Number.isFinite(tpNum) && tpNum > 0 ? tpNum : null,
        pnlPct: Number.isFinite(evalInfo.pnlPct) ? evalInfo.pnlPct : null,
        distanceToSlPct: Number.isFinite(evalInfo.distanceToEffectiveSlPct)
          ? evalInfo.distanceToEffectiveSlPct
          : null,
        distanceToTpPct: Number.isFinite(evalInfo.distanceToTpPct)
          ? evalInfo.distanceToTpPct
          : null,
        distanceToEntryPct: Number.isFinite(evalInfo.distanceToEntryPct)
          ? evalInfo.distanceToEntryPct
          : null,
        buy1HitAt: hasBuy1HitMs ? buy1HitAtMs : null,
        holdingDays,
        waitingDays: waitingInfo ? waitingInfo.waitingDays : null,
        isStale: waitingInfo ? waitingInfo.isStale : false,
        staleDays
      };

      if (isFilled) {
        activeFilledCount++;
        if (isBepProtected) {
          activeBepProtectedCount++;
          heatBreakdown.push({
            ...baseBreakdown,
            slRiskPct: 0,
            riskPctAlloc: 0,
            riskRpAlloc: 0
          });
        } else {
          activeAtRiskCount++;
          if (Number.isFinite(slRiskPct)) {
            filledSlSumPct += slRiskPct;
            filledSlCount++;
          }
          if (!hasValidSl) {
            activeMissingSlCount++;
          }
          heatBreakdown.push({
            ...baseBreakdown,
            slRiskPct,
            riskPctAlloc: heatRiskPct,
            riskRpAlloc: (heatRiskPct / 100) * heatEquity
          });
        }
      } else {
        activeWaitingCount++;
        if (waitingInfo?.isStale) {
          staleWaitingCount++;
        }
        if (Number.isFinite(slRiskPct)) {
          plannedSlSumPct += slRiskPct;
        }
        heatBreakdown.push({
          ...baseBreakdown,
          slRiskPct,
          riskPctAlloc: 0,
          riskRpAlloc: 0
        });
      }
    }
  }

  const activeCount = ongoingCount + holdCount;
  const totalSignals = winCount + bepCount + lossCount + activeCount;
  const totalClosed = winCount + bepCount + lossCount;
  const decisiveClosed = winCount + lossCount;
  const winRatePct = decisiveClosed > 0 ? (winCount / decisiveClosed) * 100 : null;
  const lossRatePct = decisiveClosed > 0 ? (lossCount / decisiveClosed) * 100 : null;

  const avg = (arr) => (arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : null);
  const avgWinPct = avg(winReturns);
  const avgLossPct = avg(lossReturns);
  const netReturnPct = closedReturns.length > 0 ? closedReturns.reduce((a, b) => a + b, 0) : null;
  const expectancyPct = closedReturns.length > 0 ? avg(closedReturns) : null;

  let grossProfitPct = null;
  let grossLossPct = null;
  let profitFactor = null;
  if (closedReturns.length > 0) {
    let grossProfit = 0;
    let grossLoss = 0;
    for (const r of closedReturns) {
      if (r > 0) grossProfit += r;
      else if (r < 0) grossLoss += Math.abs(r);
    }
    grossProfitPct = grossProfit;
    grossLossPct = grossLoss;
    if (grossLoss > 0) {
      profitFactor = grossProfit / grossLoss;
    } else if (grossProfit > 0) {
      profitFactor = Infinity;
    }
  }

  // Chronological peak-to-trough Max Drawdown (Sum & Compound)
  let maxDrawdownSumPct = null;
  let maxDrawdownCompoundPct = null;
  let netCompoundPct = null;
  if (closedEvents.length > 0) {
    closedEvents.sort((a, b) => (a.sortMs - b.sortMs) || (a.idx - b.idx));
    let runningSum = 0;
    let peakSum = 0;
    maxDrawdownSumPct = 0;

    let runningEq = 1;
    let peakEq = 1;
    maxDrawdownCompoundPct = 0;

    for (const ev of closedEvents) {
      runningSum += ev.ret;
      if (runningSum > peakSum) peakSum = runningSum;
      const ddSum = runningSum - peakSum;
      if (ddSum < maxDrawdownSumPct) maxDrawdownSumPct = ddSum;

      runningEq = Math.max(0.01, runningEq * (1 + ev.ret / 100));
      if (runningEq > peakEq) peakEq = runningEq;
      const ddComp = ((runningEq - peakEq) / peakEq) * 100;
      if (ddComp < maxDrawdownCompoundPct) maxDrawdownCompoundPct = ddComp;
    }
    netCompoundPct = (runningEq - 1) * 100;
  }

  // R-Multiple summary
  const rCount = rValues.length;
  const totalR = rCount > 0 ? rValues.reduce((a, b) => a + b, 0) : null;
  const avgR = rCount > 0 ? avg(rValues) : null;
  const avgWinR = winRValues.length > 0 ? avg(winRValues) : null;
  const avgLossR = lossRValues.length > 0 ? avg(lossRValues) : null;
  const bestR = rCount > 0 ? Math.max(...rValues) : null;
  const worstR = rCount > 0 ? Math.min(...rValues) : null;

  // Win/Loss Streak (BEP netral — tidak memutus maupun memperpanjang streak) & Rekap Bulanan
  let currentStreakType = null;
  let currentStreakCount = 0;
  let maxWinStreak = 0;
  let maxLossStreak = 0;
  let undatedClosedCount = 0;
  const monthlyMap = new Map();

  if (outcomeEvents.length > 0) {
    outcomeEvents.sort((a, b) => (a.sortMs - b.sortMs) || (a.idx - b.idx));
    let runType = null;
    let runCount = 0;

    for (const ev of outcomeEvents) {
      if (ev.outcome === 'win' || ev.outcome === 'loss') {
        if (ev.outcome === runType) {
          runCount++;
        } else {
          runType = ev.outcome;
          runCount = 1;
        }
        if (ev.outcome === 'win' && runCount > maxWinStreak) maxWinStreak = runCount;
        if (ev.outcome === 'loss' && runCount > maxLossStreak) maxLossStreak = runCount;
      }

      if (ev.monthKey) {
        if (!monthlyMap.has(ev.monthKey)) {
          monthlyMap.set(ev.monthKey, {
            monthKey: ev.monthKey,
            label: formatMonthKeyLabel(ev.monthKey),
            shortLabel: formatMonthKeyShortLabel(ev.monthKey),
            winCount: 0,
            bepCount: 0,
            lossCount: 0,
            events: []
          });
        }
        const bucket = monthlyMap.get(ev.monthKey);
        if (ev.outcome === 'win') bucket.winCount++;
        else if (ev.outcome === 'bep') bucket.bepCount++;
        else bucket.lossCount++;
        bucket.events.push(ev);
      } else {
        undatedClosedCount++;
      }
    }
    currentStreakType = runType;
    currentStreakCount = runCount;
  }

  const monthlyBreakdown = Array.from(monthlyMap.values())
    .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
    .map((b) => {
      const mTotal = b.winCount + b.bepCount + b.lossCount;
      const mDecisive = b.winCount + b.lossCount;
      const mWr = mDecisive > 0 ? (b.winCount / mDecisive) * 100 : null;
      let mSum = 0;
      let mEq = 1;
      let hasRet = false;
      let mRCount = 0;
      let mTotalR = 0;
      for (const ev of b.events) {
        if (Number.isFinite(ev.ret)) {
          hasRet = true;
          mSum += ev.ret;
          mEq = Math.max(0.01, mEq * (1 + ev.ret / 100));
        }
        if (Number.isFinite(ev.rMult)) {
          mRCount++;
          mTotalR += ev.rMult;
        }
      }
      return {
        monthKey: b.monthKey,
        label: b.label,
        shortLabel: b.shortLabel,
        winCount: b.winCount,
        bepCount: b.bepCount,
        lossCount: b.lossCount,
        totalClosed: mTotal,
        decisiveClosed: mDecisive,
        winRatePct: mWr,
        netSumPct: hasRet ? mSum : null,
        netCompoundPct: hasRet ? (mEq - 1) * 100 : null,
        totalR: mRCount > 0 ? mTotalR : null,
        avgR: mRCount > 0 ? mTotalR / mRCount : null,
        rCount: mRCount
      };
    });

  const holdingDaysCount = holdingDaysList.length;
  const avgHoldingDays = holdingDaysCount > 0 ? avg(holdingDaysList) : null;

  const portfolioHeatPct = activeAtRiskCount * heatRiskPct;
  const portfolioHeatRp = (portfolioHeatPct / 100) * heatEquity;
  const potentialWaitingHeatPct = activeWaitingCount * heatRiskPct;
  const avgFilledSlPct = filledSlCount > 0 ? filledSlSumPct / filledSlCount : null;
  let heatLevel = 'idle';
  if (activeFilledCount > 0) {
    if (portfolioHeatPct <= heatWarnPct + 1e-9) heatLevel = 'low';
    else if (portfolioHeatPct <= heatMaxPct + 1e-9) heatLevel = 'warn';
    else heatLevel = 'high';
  }
  const heatOverLimit = activeFilledCount > 0 && portfolioHeatPct > heatMaxPct + 1e-9;
  const heatExcessPct = heatOverLimit ? portfolioHeatPct - heatMaxPct : 0;
  const heatRemainingPct = Math.max(0, heatMaxPct - portfolioHeatPct);
  const heatRemainingRp = (heatRemainingPct / 100) * heatEquity;
  const heatScaleMaxPct = Math.max(12, Math.ceil((heatMaxPct * 1.2) / 2) * 2);

  return {
    winCount,
    bepCount,
    lossCount,
    ongoingCount,
    holdCount,
    holdLockedNoBuy1Count,
    activeCount,
    activeFilledCount,
    activeAtRiskCount,
    activeBepProtectedCount,
    activeWaitingCount,
    staleWaitingCount,
    staleDays,
    activeMissingSlCount,
    filledSlSumPct,
    avgFilledSlPct,
    plannedSlSumPct,
    heatEquity,
    heatRiskPct,
    heatWarnPct,
    heatMaxPct,
    heatOverLimit,
    heatExcessPct,
    heatRemainingPct,
    heatRemainingRp,
    heatScaleMaxPct,
    portfolioHeatPct,
    portfolioHeatRp,
    potentialWaitingHeatPct,
    heatLevel,
    heatBreakdown,
    totalSignals,
    totalClosed,
    decisiveClosed,
    winRatePct,
    lossRatePct,
    avgWinPct,
    avgLossPct,
    netReturnPct,
    netCompoundPct,
    expectancyPct,
    grossProfitPct,
    grossLossPct,
    profitFactor,
    maxDrawdownPct: maxDrawdownSumPct,
    maxDrawdownSumPct,
    maxDrawdownCompoundPct,
    rCount,
    totalR,
    avgR,
    avgWinR,
    avgLossR,
    bestR,
    worstR,
    currentStreakType,
    currentStreakCount,
    maxWinStreak,
    maxLossStreak,
    monthlyBreakdown,
    undatedClosedCount,
    avgHoldingDays,
    holdingDaysCount
  };
}

/**
 * Generator OHLCV simulasi deterministik untuk Mode Demo (sebelum Cloudflare Worker dipasang).
 */
export function buildDemoChartData(symbol, entryNum, tpNum, slNum, demoQuote, range = '1mo', interval = '1d') {
  const intraday = isIntradayInterval(interval);
  const countMap = { '1d': 42, '5d': 55, '1mo': 24, '3mo': 65, '6mo': 125, '1y': 245 };
  const count = countMap[range] || 24;

  // Seed deterministik dari nama simbol
  let seed = 0;
  for (let i = 0; i < symbol.length; i++) seed = (seed * 31 + symbol.charCodeAt(i)) >>> 0;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };

  const targetClose = Number.isFinite(demoQuote?.price)
    ? demoQuote.price
    : Number.isFinite(entryNum)
      ? entryNum * 1.01
      : 1000;

  const baseAnchor = Number.isFinite(entryNum) ? entryNum : targetClose * 0.96;
  const stepVol = intraday ? 0.008 : 0.022;

  const series = [];
  let prev = baseAnchor * (0.94 + rand() * 0.06);

  const nowSec = Math.floor(Date.now() / 1000);
  const stepSec =
    interval === '5m' ? 300 : interval === '15m' ? 900 : 86400;

  const points = [];
  for (let i = count - 1; i >= 0; i--) {
    const tSec = nowSec - i * stepSec;
    points.push(tSec);
  }

  // Pastikan tanggal harian unik
  const usedDates = new Set();
  for (let i = 0; i < points.length; i++) {
    const progress = (i + 1) / points.length;
    const noise = (rand() - 0.48) * 2 * stepVol;
    const drift = (targetClose - prev) * (progress * 0.32 + 0.06);
    const open = prev;
    let close = i === points.length - 1 ? targetClose : Math.max(1, prev + drift + prev * noise);
    const wickUp = Math.max(open, close) * (rand() * stepVol * 0.65);
    const wickDown = Math.min(open, close) * (rand() * stepVol * 0.65);
    const high = Math.max(open, close) + wickUp;
    const low = Math.max(1, Math.min(open, close) - wickDown);

    // Pembulatan IDR agar rapi
    const roundVal = (v) =>
      demoQuote?.currency === 'IDR' || targetClose >= 100 ? Math.round(v) : Number(v.toFixed(2));

    let timeVal;
    if (intraday) {
      timeVal = points[i];
    } else {
      const dateStr = formatDateInOffset(points[i], 7 * 3600);
      if (usedDates.has(dateStr)) continue;
      usedDates.add(dateStr);
      timeVal = dateStr;
    }

    const rOpen = roundVal(open);
    const rClose = roundVal(close);
    const rHigh = Math.max(rOpen, rClose, roundVal(high));
    const rLow = Math.min(rOpen, rClose, roundVal(low));
    const vol = Math.round((demoQuote?.volume || 10000000) / Math.max(1, count * 0.5) * (0.4 + rand() * 1.4));

    series.push({
      time: timeVal,
      open: rOpen,
      high: rHigh,
      low: rLow,
      close: rClose,
      volume: vol
    });
    prev = rClose;
  }

  const candles = series.map(({ time, open, high, low, close }) => ({ time, open, high, low, close }));
  const volume = series.map((s) => ({
    time: s.time,
    value: s.volume,
    color: s.close >= s.open ? 'rgba(16, 185, 129, 0.45)' : 'rgba(239, 68, 68, 0.45)'
  }));

  const prevClose = Number.isFinite(demoQuote?.previousClose)
    ? demoQuote.previousClose
    : candles.length >= 2
      ? candles[candles.length - 2].close
      : targetClose;

  const change = targetClose - prevClose;
  const changePct = prevClose > 0 ? (change / prevClose) * 100 : 0;

  return {
    candles,
    volume,
    quote: {
      symbol,
      currency: demoQuote?.currency || 'IDR',
      price: targetClose,
      previousClose: prevClose,
      change,
      changePct,
      dayHigh: demoQuote?.dayHigh ?? Math.max(targetClose, candles[candles.length - 1]?.high || targetClose),
      dayLow: demoQuote?.dayLow ?? Math.min(targetClose, candles[candles.length - 1]?.low || targetClose),
      volume: demoQuote?.volume ?? 0,
      marketTime: Date.now(),
      hasDailyPrevClose: true,
      dailyPrevCloseSource: 'demo',
      dailyPrevCloseVerified: true,
      isDemo: true,
      rawCandles: []
    }
  };
}

export function parseCSV(text) {
  const source = String(text ?? '').replace(/^\uFEFF/, '');
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    const next = source[i + 1];

    if (inQuotes) {
      if (char === '"' && next === '"') {
        field += '"';
        i++;
      } else if (char === '"') {
        inQuotes = false;
      } else {
        field += char;
      }
    } else if (char === '"') {
      inQuotes = true;
    } else if (char === ',') {
      row.push(field.trim());
      field = '';
    } else if (char === '\r' && next === '\n') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (char === '\n' || char === '\r') {
      row.push(field.trim());
      if (row.some((cell) => cell !== '')) rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }
  }

  row.push(field.trim());
  if (row.some((cell) => cell !== '')) rows.push(row);
  return rows;
}

export function normalizeSheetHeader(header) {
  return String(header ?? '')
    .replace(/^\uFEFF/, '')
    .replace(/\u00a0/g, ' ')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const SHEET_HEADER_ALIASES = {
  id: ['id', 'signal_id', 'signal id', 'signalid', 'kode sinyal'],
  tab: ['tab', 'category', 'kategori'],
  ticker: ['ticker', 'emiten', 'kode', 'kode saham', 'stock'],
  yahooSymbol: ['yahoosymbol', 'yahoo_symbol', 'yahoo symbol', 'symbol', 'simbol', 'tvsymbol'],
  market: ['market', 'bursa', 'exchange'],
  entry: ['entry', 'buy', 'buy1', 'buy 1', 'buy_1', 'entry1', 'entry 1', 'entry price', 'entry_price', 'harga beli', 'buy area'],
  buy1Label: ['buy1label', 'buy1_label', 'buy1 label', 'buy 1 label', 'label buy1', 'label buy 1', 'entrylabel', 'entry_label', 'entry label'],
  buy2: ['buy2', 'buy 2', 'buy_2', 'entry2', 'entry 2', 'entry_2', 'avg2', 'avg 2', 'harga beli 2', 'beli 2'],
  buy2Label: ['buy2label', 'buy2_label', 'buy2 label', 'buy 2 label', 'label buy2', 'label buy 2', 'entry2label', 'entry 2 label'],
  buy3: ['buy3', 'buy 3', 'buy_3', 'entry3', 'entry 3', 'entry_3', 'avg3', 'avg 3', 'harga beli 3', 'beli 3'],
  buy3Label: ['buy3label', 'buy3_label', 'buy3 label', 'buy 3 label', 'label buy3', 'label buy 3', 'entry3label', 'entry 3 label'],
  tp: ['tp', 'take profit', 'takeprofit', 'take_profit', 'target', 'target price', 'target_price', 'tp1', 'tp 1', 'target 1'],
  tpLabel: ['tplabel', 'tp_label', 'tp1label', 'tp1_label', 'tp1 label', 'label tp1', 'label tp 1', 'target 1 label', 'target1label'],
  tp2: ['tp2', 'tp 2', 'tp_2', 'target 2', 'target2', 'target_2', 'target price 2', 'take profit 2', 'take_profit_2'],
  tp2Label: ['tp2label', 'tp2_label', 'tp2 label', 'tp 2 label', 'label tp2', 'label tp 2', 'target 2 label', 'target2label'],
  tp3: ['tp3', 'tp 3', 'tp_3', 'target 3', 'target3', 'target_3', 'target price 3', 'take profit 3', 'take_profit_3'],
  tp3Label: ['tp3label', 'tp3_label', 'tp3 label', 'tp 3 label', 'label tp3', 'label tp 3', 'target 3 label', 'target3label'],
  sl: ['sl', 'stop loss', 'stoploss', 'stop_loss', 'cut loss', 'cutloss'],
  startDate: ['startdate', 'start_date', 'start date', 'tanggal', 'tgl', 'date_start', 'created_at', 'created at'],
  period: ['period', 'periode', 'date', 'masa berlaku'],
  status: ['status', 'state'],
  statusLocked: ['statuslocked', 'status_locked', 'lock_status', 'manual_status'],
  autoBep: ['autobep', 'auto_bep', 'auto bep', 'trailing bep', 'bep'],
  logoUrl: ['logourl', 'logo', 'logo_url', 'logo url'],
  analysis: ['analysis', 'analisis', 'note', 'catatan', 'keterangan'],
  actionUrl: ['actionurl', 'action_url', 'action url', 'buyurl', 'buy_url', 'link', 'url'],
  effectiveAvg: ['effectiveavg', 'effective_avg', 'effective avg'],
  targetLevel: ['targetlevel', 'target_level', 'target level'],
  hitTargetLabel: ['hittargetlabel', 'hit_target_label', 'hit target label'],
  hitPrice: ['hitprice', 'hit_price', 'hit price'],
  hitReason: ['hitreason', 'hit_reason', 'hit reason'],
  hitAt: ['hitat', 'hit_at', 'hit at'],
  postTradeNote: ['posttradenote', 'post_trade_note', 'post trade note'],
  createdAtMs: ['createdat'],
  updatedAtMs: ['updatedat']
};

export function hasSignalHeader(headerRow) {
  if (!Array.isArray(headerRow) || headerRow.length === 0) return false;
  const headers = headerRow.map(normalizeSheetHeader);
  const has = (list) => list.some((name) => headers.includes(name));
  const hasIdentifier = has(SHEET_HEADER_ALIASES.ticker) || has(SHEET_HEADER_ALIASES.yahooSymbol);
  const hasPlanCol =
    has(SHEET_HEADER_ALIASES.entry) ||
    has(SHEET_HEADER_ALIASES.tp) ||
    has(SHEET_HEADER_ALIASES.sl) ||
    has(SHEET_HEADER_ALIASES.status);
  return hasIdentifier && hasPlanCol;
}

export function normalizeRows(rows, options = {}) {
  const preserveIds = Boolean(options && options.preserveIds);
  if (!Array.isArray(rows) || rows.length < 2 || !hasSignalHeader(rows[0])) return [];
  const headers = rows[0].map(normalizeSheetHeader);

  const getVal = (arr, names) => {
    for (const name of names) {
      const idx = headers.indexOf(name);
      if (idx !== -1 && arr[idx] !== undefined) return String(arr[idx]).trim();
    }
    return '';
  };

  const usedIds = new Map();
  const normalized = [];

  for (const cols of rows.slice(1)) {
    const rawTicker = getVal(cols, SHEET_HEADER_ALIASES.ticker);
    const rawYahoo = getVal(cols, SHEET_HEADER_ALIASES.yahooSymbol);
    const ticker = rawTicker
      ? rawTicker.toUpperCase()
      : rawYahoo.replace(/\.JK$/i, '').replace(/^IDX:/i, '').toUpperCase();

    if (!ticker && !rawYahoo) continue;

    const entry = getVal(cols, SHEET_HEADER_ALIASES.entry);
    const tp = getVal(cols, SHEET_HEADER_ALIASES.tp);
    const sl = getVal(cols, SHEET_HEADER_ALIASES.sl);
    const startDate = getVal(cols, SHEET_HEADER_ALIASES.startDate);
    const explicitId = getVal(cols, SHEET_HEADER_ALIASES.id);

    const symKey = (rawYahoo || ticker).toUpperCase().replace(/\s+/g, '');
    const baseId = explicitId
      ? (preserveIds ? explicitId : `sheet_id_${explicitId}`)
      : `sheet_${symKey}|${normalizePriceKey(entry)}|${normalizePriceKey(tp)}|${normalizePriceKey(sl)}|${normalizeStartDateKey(startDate)}`;

    const seenCount = (usedIds.get(baseId) || 0) + 1;
    usedIds.set(baseId, seenCount);
    const id = seenCount === 1 ? baseId : `${baseId}#${seenCount}`;

    const market = getVal(cols, SHEET_HEADER_ALIASES.market);
    const rawLogo = getVal(cols, SHEET_HEADER_ALIASES.logoUrl);
    const resolvedLogo = resolveTickerLogo({
      Ticker: ticker,
      YahooSymbol: rawYahoo,
      Market: market,
      LogoURL: rawLogo
    }).src;

    const item = {
      id,
      isFromSheet: true,
      Tab: getVal(cols, SHEET_HEADER_ALIASES.tab) || 'Active',
      Ticker: ticker,
      YahooSymbol: rawYahoo,
      Market: market,
      Entry: entry,
      Buy1Label: getVal(cols, SHEET_HEADER_ALIASES.buy1Label),
      Buy2: getVal(cols, SHEET_HEADER_ALIASES.buy2),
      Buy2Label: getVal(cols, SHEET_HEADER_ALIASES.buy2Label),
      Buy3: getVal(cols, SHEET_HEADER_ALIASES.buy3),
      Buy3Label: getVal(cols, SHEET_HEADER_ALIASES.buy3Label),
      TP: tp,
      TP1Label: getVal(cols, SHEET_HEADER_ALIASES.tpLabel),
      TP2: getVal(cols, SHEET_HEADER_ALIASES.tp2),
      TP2Label: getVal(cols, SHEET_HEADER_ALIASES.tp2Label),
      TP3: getVal(cols, SHEET_HEADER_ALIASES.tp3),
      TP3Label: getVal(cols, SHEET_HEADER_ALIASES.tp3Label),
      SL: sl,
      StartDate: startDate,
      Period: getVal(cols, SHEET_HEADER_ALIASES.period),
      Status: normalizeSignalStatus(getVal(cols, SHEET_HEADER_ALIASES.status)),
      StatusLocked: ['true', '1', 'yes', 'ya', 'lock'].includes(getVal(cols, SHEET_HEADER_ALIASES.statusLocked).toLowerCase()),
      AutoBEP: ['true', '1', 'yes', 'ya', 'on', 'aktif'].includes(getVal(cols, SHEET_HEADER_ALIASES.autoBep).toLowerCase()),
      LogoURL: resolvedLogo,
      Analysis: getVal(cols, SHEET_HEADER_ALIASES.analysis),
      ActionURL: getVal(cols, SHEET_HEADER_ALIASES.actionUrl)
    };

    if (preserveIds) {
      const effAvg = getVal(cols, SHEET_HEADER_ALIASES.effectiveAvg);
      const tgtLvl = getVal(cols, SHEET_HEADER_ALIASES.targetLevel);
      const hitLbl = getVal(cols, SHEET_HEADER_ALIASES.hitTargetLabel);
      const hitPr = getVal(cols, SHEET_HEADER_ALIASES.hitPrice);
      const hitRsn = getVal(cols, SHEET_HEADER_ALIASES.hitReason);
      const hitAtRaw = getVal(cols, SHEET_HEADER_ALIASES.hitAt);
      const postNote = getVal(cols, SHEET_HEADER_ALIASES.postTradeNote);
      const createdRaw = getVal(cols, SHEET_HEADER_ALIASES.createdAtMs);
      const updatedRaw = getVal(cols, SHEET_HEADER_ALIASES.updatedAtMs);
      if (effAvg) item.EffectiveAvg = effAvg;
      if (tgtLvl) item.TargetLevel = tgtLvl;
      if (hitLbl) item.HitTargetLabel = hitLbl;
      if (hitPr) item.HitPrice = hitPr;
      if (hitRsn) item.HitReason = hitRsn;
      if (hitAtRaw) {
        const hitNum = Number(hitAtRaw);
        item.HitAt = Number.isFinite(hitNum) && hitNum > 0 ? hitNum : null;
      }
      if (postNote) item.PostTradeNote = postNote;
      if (createdRaw) {
        const createdNum = Number(createdRaw);
        if (Number.isFinite(createdNum) && createdNum > 0) item.createdAt = createdNum;
      }
      if (updatedRaw) {
        const updatedNum = Number(updatedRaw);
        if (Number.isFinite(updatedNum) && updatedNum > 0) item.updatedAt = updatedNum;
      }
    }

    normalized.push(item);
  }

  return normalized;
}
