import { STORAGE_KEYS } from './config.js';

let allRows = [];
let sortState = { key: 'no', dir: 1 };

const fmtNum = (val, digits = 3) => {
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

function normalizeItem(raw, idx) {
  return {
    no: raw.no ?? idx + 1,
    kode_indeks: raw.kode_indeks ?? raw.IndexCode ?? raw.KodeIndeks ?? '-',
    sebelumnya: raw.sebelumnya ?? raw.Previous ?? null,
    tertinggi: raw.tertinggi ?? raw.High ?? null,
    terendah: raw.terendah ?? raw.Low ?? null,
    terakhir: raw.terakhir ?? raw.Close ?? raw.Last ?? null,
    selisih: raw.selisih ?? raw.Change ?? null,
    persen_selisih: raw.persen_selisih ?? raw.Percent ?? raw.PctChange ?? null
  };
}

function renderTable() {
  const query = (document.getElementById('idxSearch')?.value || '').trim().toLowerCase();
  const filtered = allRows.filter((r) => String(r.kode_indeks).toLowerCase().includes(query));

  filtered.sort((a, b) => {
    const va = a[sortState.key];
    const vb = b[sortState.key];
    if (typeof va === 'number' && typeof vb === 'number') return (va - vb) * sortState.dir;
    return String(va ?? '').localeCompare(String(vb ?? '')) * sortState.dir;
  });

  const tbody = document.getElementById('idxTbody');
  const countInfo = document.getElementById('idxCountInfo');
  if (countInfo) countInfo.textContent = `${filtered.length} dari ${allRows.length} indeks`;

  if (!tbody) return;
  if (!filtered.length) {
    tbody.innerHTML = '<tr><td colspan="8" style="text-align:center; padding:24px;">Tidak ada data yang cocok.</td></tr>';
    return;
  }

  tbody.innerHTML = filtered.map((r) => {
    const pct = Number(r.persen_selisih);
    const cls = Number.isFinite(pct) ? (pct > 0 ? 'idx-pos' : pct < 0 ? 'idx-neg' : '') : '';
    return `
      <tr>
        <td>${r.no}</td>
        <td><strong>${r.kode_indeks}</strong></td>
        <td>${fmtNum(r.sebelumnya, 3)}</td>
        <td>${fmtNum(r.tertinggi, 3)}</td>
        <td>${fmtNum(r.terendah, 3)}</td>
        <td><strong>${fmtNum(r.terakhir, 3)}</strong></td>
        <td class="${cls}">${fmtSigned(r.selisih, 2)}</td>
        <td class="${cls}">${fmtSigned(r.persen_selisih, 2, '%')}</td>
      </tr>
    `;
  }).join('');
}

async function loadDefaultData() {
  const updatedEl = document.getElementById('idxUpdatedAt');
  try {
    const res = await fetch(`./data/idx-indices.json?_=${Date.now()}`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const payload = await res.json();
    const list = Array.isArray(payload) ? payload : (payload.items || []);
    allRows = list.map(normalizeItem);
    if (updatedEl) {
      updatedEl.textContent = payload.updatedAt ? `Terakhir diperbarui: ${payload.updatedAt}` : 'Data lokal dimuat';
    }
    renderTable();
  } catch (err) {
    if (updatedEl) updatedEl.textContent = `Gagal memuat data/idx-indices.json (${err.message})`;
  }
}

function exportCsv() {
  if (!allRows.length) return;
  const headers = ['no', 'kode_indeks', 'sebelumnya', 'tertinggi', 'terendah', 'terakhir', 'selisih', 'persen_selisih'];
  const lines = [headers.join(',')];
  for (const r of allRows) {
    lines.push(headers.map((h) => r[h] ?? '').join(','));
  }
  const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'idx_ringkasan_indeks.csv';
  a.click();
  URL.revokeObjectURL(a.href);
}

document.addEventListener('DOMContentLoaded', () => {
  initTheme();
  loadDefaultData();

  document.getElementById('idxSearch')?.addEventListener('input', renderTable);
  document.getElementById('idxReloadBtn')?.addEventListener('click', loadDefaultData);
  document.getElementById('idxExportCsvBtn')?.addEventListener('click', exportCsv);

  document.querySelectorAll('#idxTable th[data-key]').forEach((th) => {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-key');
      if (sortState.key === key) sortState.dir *= -1;
      else sortState = { key, dir: key === 'no' || key === 'kode_indeks' ? 1 : -1 };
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
        const list = Array.isArray(parsed) ? parsed : (parsed.items || []);
        allRows = list.map(normalizeItem);
        document.getElementById('idxUpdatedAt').textContent = `Diimpor dari ${file.name} (${allRows.length} baris)`;
        renderTable();
      } else {
        const lines = text.trim().split(/\r?\n/).filter(Boolean);
        const headers = lines[0].split(',').map((h) => h.trim().replace(/^"|"$/g, ''));
        allRows = lines.slice(1).map((line, i) => {
          const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
          const obj = {};
          headers.forEach((h, idx) => { obj[h] = cols[idx]; });
          return normalizeItem(obj, i);
        });
        document.getElementById('idxUpdatedAt').textContent = `Diimpor dari ${file.name} (${allRows.length} baris)`;
        renderTable();
      }
    } catch (err) {
      alert('Format file tidak valid: ' + err.message);
    }
  });
});
