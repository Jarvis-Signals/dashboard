import { CONFIG, LIGHTWEIGHT_CHARTS_CDN_URL } from './config.js';
import {
  parseCSV,
  normalizeRows,
  hasSignalHeader,
  parseYahooChartResponse
} from './utils.js';

let lwcPromise = null;
let lastSheetMeta = null;

export function getLastSheetMeta() {
  return lastSheetMeta;
}

export class ProxyNotConfiguredError extends Error {
  constructor() {
    super('YAHOO_PROXY_URL belum diisi di js/config.js');
    this.name = 'ProxyNotConfiguredError';
  }
}

export function isYahooProxyConfigured() {
  const url = String(CONFIG.YAHOO_PROXY_URL || '').trim();
  return /^https?:\/\/.+/i.test(url);
}

export function extractSheetId(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  const urlMatch = text.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  return urlMatch ? urlMatch[1] : text;
}

export function isSheetWebAppConfigured() {
  const url = String(CONFIG.SHEET_WEBAPP_URL || '').trim();
  return /^https?:\/\/.+/i.test(url);
}

export function isSheetConfigured() {
  const id = extractSheetId(CONFIG.SHEET_ID);
  return (Boolean(id) && !id.includes('GANTI_DENGAN')) || isSheetWebAppConfigured();
}

export function buildSheetExportCsvUrl() {
  const sheetId = extractSheetId(CONFIG.SHEET_ID);
  const gidRaw = String(CONFIG.SHEET_GID || '').trim();
  if (!sheetId || !/^\d+$/.test(gidRaw)) return '';
  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/export?format=csv&gid=${encodeURIComponent(gidRaw)}&_=${Date.now()}`;
}

export function buildSheetCsvUrl() {
  const sheetId = extractSheetId(CONFIG.SHEET_ID);
  const gidRaw = String(CONFIG.SHEET_GID || '').trim();
  const sheetName = String(CONFIG.SHEET_NAME || '').trim();

  const query = ['tqx=out:csv', 'headers=1'];
  if (/^\d+$/.test(gidRaw)) {
    query.push(`gid=${encodeURIComponent(gidRaw)}`);
  } else if (sheetName) {
    query.push(`sheet=${encodeURIComponent(sheetName)}`);
  }
  query.push(`_=${Date.now()}`);

  return `https://docs.google.com/spreadsheets/d/${encodeURIComponent(sheetId)}/gviz/tq?${query.join('&')}`;
}

function getCleanProxyBase() {
  return String(CONFIG.YAHOO_PROXY_URL || '').trim().replace(/\/+$/, '');
}

/**
 * URL proxy CORS untuk logo emiten Stockbit (dibutuhkan agar Canvas 2D
 * saat Copy Signal Card tidak gagal karena CORS / tainted canvas).
 */
export function buildStockbitLogoProxyUrl(code) {
  if (!isYahooProxyConfigured()) return '';
  const clean = String(code || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{1,10}$/.test(clean)) return '';
  return `${getCleanProxyBase()}/?logo=${encodeURIComponent(clean)}`;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Mengambil data OHLCV + metadata quote dari Yahoo Finance via Cloudflare Worker CORS proxy.
 */
export async function fetchYahooChart(symbol, { range = '1mo', interval = '1d', period1 = null, period2 = null } = {}) {
  if (!isYahooProxyConfigured()) {
    throw new ProxyNotConfiguredError();
  }

  const params = new URLSearchParams({ symbol, interval });
  if (Number.isFinite(period1) && Number.isFinite(period2)) {
    params.set('period1', String(Math.floor(period1)));
    params.set('period2', String(Math.floor(period2)));
  } else {
    params.set('range', range);
  }

  const url = `${getCleanProxyBase()}/?${params.toString()}`;
  const response = await fetchWithTimeout(url, { cache: 'no-store' }, 12000);

  if (!response.ok) {
    throw new Error(`Yahoo proxy HTTP ${response.status}`);
  }

  const json = await response.json();
  return parseYahooChartResponse(json, interval, Number.isFinite(period1) && Number.isFinite(period2) ? '' : range);
}

/**
 * Mengambil harga terbaru Yahoo Finance (+ candle sejak startTimestampSec bila ada)
 * agar evaluasi otomatis Target Archived akurat dan tidak false-trigger ke masa lalu.
 */
export async function fetchYahooQuote(symbol, startTimestampSec = null) {
  const nowSec = Math.floor(Date.now() / 1000);

  if (Number.isFinite(startTimestampSec) && startTimestampSec > 0 && startTimestampSec < nowSec) {
    const ageDays = (nowSec - startTimestampSec) / 86400;
    const interval = ageDays <= 7 ? '15m' : '1d';
    const data = await fetchYahooChart(symbol, {
      interval,
      period1: Math.max(0, startTimestampSec - 3600),
      period2: nowSec + 300
    });
    if (data.quote?.dailyPrevCloseSource !== '1d_chart') {
      try {
        const daily = await fetchYahooChart(symbol, { range: '1d', interval: '5m' });
        if (daily.quote && Number.isFinite(daily.quote.price)) {
          const usePrimaryCandles = Array.isArray(data.quote?.rawCandles) && data.quote.rawCandles.length > 0;
          return {
            ...daily.quote,
            rawCandles: usePrimaryCandles ? data.quote.rawCandles : daily.quote.rawCandles,
            rawCandlesInterval: usePrimaryCandles ? data.quote.rawCandlesInterval : daily.quote.rawCandlesInterval,
            rawCandlesIsIntraday: usePrimaryCandles ? data.quote.rawCandlesIsIntraday : daily.quote.rawCandlesIsIntraday
          };
        }
      } catch {
        // Gunakan data awal bila fallback harian gagal
      }
    }
    return data.quote;
  }

  const data = await fetchYahooChart(symbol, { range: '1d', interval: '5m' });
  return data.quote;
}

/**
 * Opsional: mengambil daftar sinyal dari Google Sheets (jika SHEET_ID diisi).
 */
async function fetchSheetCsvFromUrl(csvUrl) {
  const response = await fetchWithTimeout(csvUrl, { cache: 'no-store', redirect: 'follow' }, 12000);

  if (response.redirected && /accounts\.google\.com/i.test(response.url)) {
    throw new Error('Google Sheet belum publik (set "Anyone with the link - Viewer")');
  }
  if (!response.ok) {
    throw new Error(`Sheet HTTP ${response.status} — cek SHEET_ID, nama tab, & akses publik`);
  }

  const contentType = String(response.headers.get('content-type') || '').toLowerCase();
  const rawText = await response.text();
  const csvText = rawText.replace(/^\uFEFF/, '');
  const head = csvText.trimStart().slice(0, 120).toLowerCase();

  if (
    contentType.includes('text/html') ||
    head.startsWith('<!doctype html') ||
    head.startsWith('<html') ||
    head.startsWith('/*o_o*/') ||
    head.includes('google.visualization.query.setresponse')
  ) {
    throw new Error('Respons Google Sheet bukan CSV (pastikan Sheet publik & SHEET_ID benar)');
  }

  const rows = parseCSV(csvText);
  if (rows.length === 0) {
    throw new Error('Google Sheet kosong atau format CSV tidak valid');
  }
  if (!hasSignalHeader(rows[0])) {
    throw new Error('Header Sheet tidak cocok (wajib ada Ticker/Symbol & Entry/TP/SL)');
  }

  return normalizeRows(rows);
}

async function fetchSheetRowsFromWebApp() {
  const baseUrl = String(CONFIG.SHEET_WEBAPP_URL || '').trim();
  if (!baseUrl) return null;

  const sep = baseUrl.includes('?') ? '&' : '?';
  const url = `${baseUrl}${sep}action=list&_=${Date.now()}`;
  const response = await fetchWithTimeout(url, { cache: 'no-store', redirect: 'follow' }, 12000);
  if (!response.ok) return null;

  const json = await response.json();
  if (!json || !json.ok || !Array.isArray(json.rows) || json.rows.length === 0) {
    return null;
  }

  const rows = json.rows
    .map((r) => (Array.isArray(r) ? r.map((cell) => String(cell ?? '').trim()) : []))
    .filter((r, idx) => idx === 0 || r.some((cell) => cell !== ''));

  if (rows.length === 0 || !hasSignalHeader(rows[0])) {
    return null;
  }

  lastSheetMeta = {
    source: 'webapp',
    version: String(json.version || '').trim(),
    sheet: String(json.sheet || '').trim(),
    recapSheet: String(json.recapSheet || CONFIG.RECAP_SHEET_NAME || 'Recap').trim(),
    recapExists: typeof json.recapExists === 'boolean' ? json.recapExists : null,
    recapCount: Number.isFinite(json.recapCount) ? json.recapCount : null
  };

  return normalizeRows(rows);
}

export async function fetchSheetSignals() {
  if (!isSheetConfigured()) return [];

  // Prioritas 1: Baca langsung dari Apps Script getDisplayValues() agar kolom tanggal/teks
  // campuran tidak pernah dikosongkan oleh inferensi tipe gviz/tq dan selalu bebas cache lama.
  if (isSheetWebAppConfigured()) {
    try {
      const webAppRows = await fetchSheetRowsFromWebApp();
      if (Array.isArray(webAppRows)) {
        return webAppRows;
      }
    } catch (err) {
      console.warn('Gagal membaca via SHEET_WEBAPP_URL, fallback ke CSV Sheet:', err);
    }
  }

  const sheetId = extractSheetId(CONFIG.SHEET_ID);
  if (!sheetId || sheetId.includes('GANTI_DENGAN')) {
    throw new Error('Gagal memuat sinyal dari SHEET_WEBAPP_URL (cek Deploy New version & akses Anyone)');
  }

  // Prioritas 2: /export?format=csv (tidak membuang tipe campuran, butuh SHEET_GID angka)
  const exportUrl = buildSheetExportCsvUrl();
  if (exportUrl) {
    try {
      const csvRows = await fetchSheetCsvFromUrl(exportUrl);
      lastSheetMeta = { source: 'export_csv', version: '', sheet: '', recapSheet: CONFIG.RECAP_SHEET_NAME || 'Recap', recapExists: null, recapCount: null };
      return csvRows;
    } catch (err) {
      console.warn('Gagal membaca via /export?format=csv, fallback ke gviz:', err);
    }
  }

  // Prioritas 3: gviz/tq?tqx=out:csv
  const gvizRows = await fetchSheetCsvFromUrl(buildSheetCsvUrl());
  lastSheetMeta = { source: 'gviz_csv', version: '', sheet: '', recapSheet: CONFIG.RECAP_SHEET_NAME || 'Recap', recapExists: null, recapCount: null };
  return gvizRows;
}

/**
 * Mengirim aksi POST ke Google Apps Script Web App (add, update, delete, reopen, sync_hit, sync_hits_batch, sync_recap).
 */
export async function postSheetAction(payload, { timeoutMs = 15000, allowNoCorsFallback = false } = {}) {
  const baseUrl = String(CONFIG.SHEET_WEBAPP_URL || '').trim();
  if (!baseUrl) {
    return { ok: false, error: 'SHEET_WEBAPP_URL belum diisi' };
  }

  const body = JSON.stringify({
    recapSheet: CONFIG.RECAP_SHEET_NAME || 'Recap',
    ...payload
  });

  try {
    const resp = await fetchWithTimeout(
      baseUrl,
      {
        method: 'POST',
        redirect: 'follow',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body
      },
      timeoutMs
    );
    const text = await resp.text();
    let result = null;
    try {
      result = JSON.parse(text);
    } catch {
      result = null;
    }
    if (resp.ok && result && result.ok) {
      return { ok: true, data: result };
    }
    if (result && result.ok === false) {
      return { ok: false, data: result, error: result.error || 'Aksi ditolak Apps Script' };
    }
    return {
      ok: false,
      invalidResponse: true,
      error: 'Respons Apps Script tidak valid — cek Deploy New version & akses Anyone'
    };
  } catch (err) {
    if (allowNoCorsFallback) {
      try {
        await fetchWithTimeout(
          baseUrl,
          {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'text/plain;charset=utf-8' },
            body
          },
          timeoutMs
        );
        return { ok: false, sentNoCors: true, error: err?.message || 'Fallback no-cors dikirim' };
      } catch (err2) {
        return { ok: false, networkError: true, error: err2?.message || 'Gagal terhubung ke Apps Script' };
      }
    }
    return { ok: false, networkError: true, error: err?.message || 'Gagal terhubung ke Apps Script' };
  }
}

/**
 * Lazy-load library TradingView Lightweight Charts v5.4.0 (Apache-2.0) untuk merender OHLCV Yahoo Finance.
 */
export function ensureLightweightCharts() {
  if (window.LightweightCharts && typeof window.LightweightCharts.createChart === 'function') {
    return Promise.resolve(window.LightweightCharts);
  }

  if (!lwcPromise) {
    lwcPromise = new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${LIGHTWEIGHT_CHARTS_CDN_URL}"]`);
      if (existing) {
        existing.addEventListener('load', () => resolve(window.LightweightCharts), { once: true });
        existing.addEventListener('error', () => reject(new Error('Gagal memuat library chart')), { once: true });
        return;
      }

      const script = document.createElement('script');
      script.src = LIGHTWEIGHT_CHARTS_CDN_URL;
      script.async = true;
      script.crossOrigin = 'anonymous';
      script.onload = () => {
        if (window.LightweightCharts) {
          resolve(window.LightweightCharts);
        } else {
          lwcPromise = null;
          reject(new Error('LightweightCharts tidak tersedia setelah skrip dimuat'));
        }
      };
      script.onerror = () => {
        lwcPromise = null;
        script.remove();
        reject(new Error('Gagal memuat skrip Lightweight Charts dari CDN'));
      };
      document.head.appendChild(script);
    });
  }

  return lwcPromise;
}
