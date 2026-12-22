import { CONFIG, STORAGE_KEYS } from './config.js';

let allRows = [];
let sortState = { key: 'changePercent', dir: -1 };

const fmtNum = (val, digits = 0) => {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '-';
  return Number(val).toLocaleString('id-ID', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  });
};

const fmtSigned = (val, digits = 2, suffix = '') => {
  if (val === null || val === undefined || Number.isNaN(Number(val))) return '-';
  const num = Number(val);
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toLocaleString('id-ID', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits
  })}${suffix}`;
};

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  const meta = document.getElementById('themeColorMeta');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#111827' : '#f8fafc');
  localStorage.setItem(STORAGE_KEYS.theme, theme);
}

function initTheme() {
  const saved = localStorage.getItem(STORAGE_KEYS.theme) || 'dark';
  applyTheme(saved);
  document.getElementById('themeBtn')?.addEventListener('click', () => {
    const next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
    applyTheme(next);
  });
}

function normalizeGainer(raw, idx) {
  const symbol = raw.symbol ?? raw.kode_indeks ?? raw.Kode ?? '-';
  return {
    no: raw.no ?? idx + 1,
    symbol,
    name: raw.name ?? raw.shortName ?? raw.longName ?? symbol,
    price: raw.price ?? raw.regularMarketPrice ?? raw.terakhir ?? null,
    change: raw.change ?? raw.regularMarketChange ?? raw.selisih ?? null,
    changePercent: raw.changePercent ?? raw.regularMarketChangePercent ?? raw.persen_selisih ?? null,
    volume: raw.volume ?? raw.regularMarketVolume ?? null
  };
}

function getProxyBase() {
  return String(CONFIG.YAHOO_PROXY_URL || '').trim().replace(/\/+$/, '');
}

async function loadJkse() {
  const priceEl = document.getElementById('jksePrice');
  const changeEl = document.getElementById('jkseChange');
  const rangeEl = document.getElementById('jkseRange');
  const updatedEl = document.getElementById('jkseUpdated');
  const base = getProxyBase();
  if (!priceEl || !base) return;

  try {
    const res = await fetch(`${base}/?symbol=%5EJKSE&range=1d&interval=5m&_=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const meta = data?.chart?.result?.[0]?.meta;
    if (!meta) throw new Error('Meta ^JKSE kosong');

    const price = meta.regularMarketPrice ?? 0;
    const prev = meta.chartPreviousClose ?? meta.previousClose ?? price;
    const change = price - prev;
    const pct = prev ? (change / prev) * 100 : 0;

    priceEl.textContent = fmtNum(price, 2);
    changeEl.textContent = `${fmtSigned(change, 2)} (${fmtSigned(pct, 2, '%')})`;
    changeEl.className = change >= 0 ? 'idx-pos' : 'idx-neg';
    if (rangeEl) {
      rangeEl.textContent = `Low ${fmtNum(meta.regularMarketDayLow, 2)} / High ${fmtNum(meta.regularMarketDayHigh, 2)}`;
    }
    if (updatedEl) {
      updatedEl.textContent = meta.regularMarketTime
        ? `Update: ${new Date(meta.regularMarketTime * 1000).toLocaleString('id-ID')}`
        : 'Data ^JKSE dimuat';
    }
  } catch (err) {
    if (updatedEl) updatedEl.textContent = `^JKSE offline (${err.message})`;
  }
}

function renderTable() {
  const query = (document.getElementById('idxSearch')?.value || '').trim().toLowerCase();
  const filtered = allRows.filter((r) =>
    String(r.symbol).toLowerCase().includes(query) ||
    String(r.name).toLowerCase().includes(query)
  );

  filtered.sort((a, b) => {
    const va = a[sortState.key];
    const vb = b[sortState.key];
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sortState.dir;
    return String(va ?? '').localeCompare(String(vb ?? '')) * sortState.dir;
  });

  const tbody = document.getElementById('idxTbody');
  const countInfo = document.getElementById('idxCountInfo');
  if (countInfo) countInfo.textContent = `${filtered.length} dari ${allRows.length} saham`;
  if (!tbody) return;

  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="7" style="text-align:center; padding:24px;">Tidak ada data Top Gainer yang cocok.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map((r, i) => {
    const pct = Number(r.changePercent);
    const cls = Number.isFinite(pct) ? (pct > 0 ? 'idx-pos' : pct < 0 ? 'idx-neg' : '') : '';
    const href = `https://finance.yahoo.com/quote/${encodeURIComponent(r.symbol)}/`;
    return `
      <tr>
        <td>${i + 1}</td>
        <td><a class="idx-link" href="${href}" target="_blank" rel="noopener noreferrer">${r.symbol}</a></td>
        <td>${r.name}</td>
        <td><strong>${fmtNum(r.price, 0)}</strong></td>
        <td class="${cls}">${fmtSigned(r.change, 0)}</td>
        <td class="${cls}">${fmtSigned(r.changePercent, 2, '%')}</td>
        <td>${fmtNum(r.volume, 0)}</td>
      </tr>
    `;
  }).join('');
}

async function loadTopGainers() {
  const updatedEl = document.getElementById('idxUpdatedAt');
  const base = getProxyBase();

  try {
    if (base) {
      const res = await fetch(`${base}/api/idx-gainers?_=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const payload = await res.json();
        const list = Array.isArray(payload?.gainers) ? payload.gainers : [];
        if (list.length) {
          allRows = list.map(normalizeGainer);
          if (updatedEl) {
            updatedEl.textContent = `Yahoo Finance Live • ${new Date(payload.updatedAt || Date.now()).toLocaleString('id-ID')}`;
          }
          renderTable();
          return;
        }
      }
    }
    throw new Error('Proxy screener belum tersedia');
  } catch {
    try {
      const res = await fetch(`./data/idx-top-gainers.json?_=${Date.now()}`, { cache: 'no-store' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      const list = Array.isArray(payload) ? payload : (payload.gainers || payload.items || []);
      allRows = list.map(normalizeGainer);
      if (updatedEl) {
        updatedEl.textContent = payload.updatedAt ? `Fallback lokal: ${payload.updatedAt}` : 'Data fallback lokal dimuat';
      }
      renderTable();
    } catch (err) {
      if (updatedEl) updatedEl.textContent = `Gagal memuat Top Gainer IDX (${err.message})`;
      renderTable();
    }
  }
}

function exportCsv() {
  if (!allRows.length) return;
  const headers = ['no', 'symbol', 'name', 'price', 'change', 'changePercent', 'volume'];
  const lines = [headers.join(',')];
  allRows.forEach((r, i) => {
    lines.push([i + 1, r.symbol, `"${String(r.name).replace(/"/g, '""')}"`, r.price ?? '', r.change ?? '', r.changePercent ?? '', r.volume ?? ''].join(','));
  });
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'idx_top_gainers.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  loadJkse();
  loadTopGainers();

  document.getElementById('idxSearch')?.addEventListener('input', renderTable);
  document.getElementById('idxReloadBtn')?.addEventListener('click', () => {
    loadJkse();
    loadTopGainers();
  });
  document.getElementById('idxExportCsvBtn')?.addEventListener('click', exportCsv);

  document.querySelectorAll('#idxTable th[data-key]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-key');
      if (sortState.key === key) sortState.dir *= -1;
      else sortState = { key, dir: key === 'no' || key === 'symbol' || key === 'name' ? 1 : -1 };
      renderTable();
    });
  });

  document.getElementById('idxFileInput')?.addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    try {
      if (file.name.endsWith('.json')) {
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : (parsed.gainers || parsed.items || []);
        allRows = list.map(normalizeGainer);
      } else {
        const lines = text.trim().split(/\r?\n/).filter(Boolean);
        const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
        allRows = lines.slice(1).map((line, i) => {
          const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
          const obj = {};
          headers.forEach((h, idx) => { obj[h] = cols[idx]; });
          return normalizeGainer(obj, i);
        });
      }
      document.getElementById('idxUpdatedAt').textContent = `Diimpor dari ${file.name} (${allRows.length} baris)`;
      renderTable();
    } catch (err) {
      alert('Format file tidak valid: ' + err.message);
    }
  });
});
