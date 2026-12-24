import { CONFIG } from './config.js';
import { escapeHtml } from './utils.js';
import {
  isGlobalFirebaseConfigured,
  initGlobalIdeasAuth,
  signInGlobalIdeasAdmin,
  signOutGlobalIdeasAdmin,
  getGlobalIdeasUser,
  subscribeGlobalIdeas,
  createGlobalIdea,
  updateGlobalIdea,
  deleteGlobalIdea
} from './mapping-idea-firebase.js';

const THEME_KEY = 'dti_theme';
const isAdminMode = Boolean(CONFIG.ADMIN_MODE);
const MAX_WIDTH = 1200;
const MAX_BASE64_BYTES = 720 * 1024; // Aman di bawah batas 1 MiB dokumen Firestore

const state = {
  ideas: [],
  category: new URLSearchParams(window.location.search).get('cat') || 'All',
  bias: 'All',
  search: '',
  editingId: null,
  imageDataUrl: '',
  imageMeta: null,
  user: null,
  highlightId: new URLSearchParams(window.location.search).get('idea') || ''
};

const dom = {
  themeBtn: document.getElementById('themeBtn'),
  themeColorMeta: document.getElementById('themeColorMeta'),
  statusStrip: document.getElementById('statusStrip'),
  statusText: document.getElementById('statusText'),
  adminAuthBtn: document.getElementById('miAdminAuthBtn'),
  openComposerBtn: document.getElementById('miOpenComposerBtn'),
  chips: Array.from(document.querySelectorAll('.mi-chip[data-cat]')),
  biasSelect: document.getElementById('miBiasSelect'),
  searchInput: document.getElementById('miSearchInput'),
  feed: document.getElementById('miFeed'),
  toast: document.getElementById('toast'),
  // Composer
  composerModal: document.getElementById('miComposerModal'),
  composerTitle: document.getElementById('miComposerTitle'),
  closeComposerBtn: document.getElementById('miCloseComposerBtn'),
  cancelComposerBtn: document.getElementById('miCancelComposerBtn'),
  composerForm: document.getElementById('miComposerForm'),
  titleInput: document.getElementById('miTitleInput'),
  categoryInput: document.getElementById('miCategoryInput'),
  tickerInput: document.getElementById('miTickerInput'),
  biasInput: document.getElementById('miBiasInput'),
  entryInput: document.getElementById('miEntryInput'),
  tpInput: document.getElementById('miTpInput'),
  slInput: document.getElementById('miSlInput'),
  descInput: document.getElementById('miDescInput'),
  toolbar: document.getElementById('miEditorToolbar'),
  dropzone: document.getElementById('miDropzone'),
  fileInput: document.getElementById('miImageInput'),
  previewWrap: document.getElementById('miPreviewWrap'),
  previewImg: document.getElementById('miPreviewImg'),
  previewMeta: document.getElementById('miPreviewMeta'),
  removeImgBtn: document.getElementById('miRemoveImgBtn'),
  publishBtn: document.getElementById('miPublishBtn'),
  // Lightbox
  lightboxModal: document.getElementById('miLightboxModal'),
  lightboxImg: document.getElementById('miLightboxImg'),
  lightboxCap: document.getElementById('miLightboxCap'),
  // Auth modal
  authModal: document.getElementById('miAuthModal'),
  closeAuthBtn: document.getElementById('miCloseAuthBtn'),
  authForm: document.getElementById('miAuthForm'),
  authEmail: document.getElementById('miAuthEmail'),
  authPassword: document.getElementById('miAuthPassword'),
  authStateText: document.getElementById('miAuthStateText'),
  authLogoutBtn: document.getElementById('miAuthLogoutBtn')
};

let toastTimer = null;
function showToast(msg, duration = 2600) {
  if (!dom.toast) return;
  dom.toast.textContent = msg;
  dom.toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => dom.toast.classList.remove('show'), duration);
}

function initTheme() {
  const saved = localStorage.getItem(THEME_KEY) || 'dark';
  applyTheme(saved);
  dom.themeBtn?.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme') || 'dark';
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });
}

function applyTheme(theme) {
  const t = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', t);
  localStorage.setItem(THEME_KEY, t);
  if (dom.themeColorMeta) {
    dom.themeColorMeta.setAttribute('content', t === 'light' ? '#ffffff' : '#111827');
  }
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatWibDateTime(ms) {
  if (!Number.isFinite(Number(ms))) return '-';
  const d = new Date(Number(ms) + 7 * 3600 * 1000);
  const dd = String(d.getUTCDate()).padStart(2, '0');
  const mm = String(d.getUTCMonth() + 1).padStart(2, '0');
  const yyyy = d.getUTCFullYear();
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const min = String(d.getUTCMinutes()).padStart(2, '0');
  return `${dd}/${mm}/${yyyy} ${hh}:${min} WIB`;
}

function safeHref(url) {
  const s = String(url || '').trim();
  if (/^https?:\/\//i.test(s)) return s;
  return '';
}

function renderSimpleMarkdown(raw) {
  const escaped = escapeHtml(String(raw || ''));
  const formatInline = (line) => {
    let out = line;
    out = out.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_m, text, url) => {
      const safe = safeHref(url);
      return safe ? `<a href="${safe}" target="_blank" rel="noopener noreferrer">${text}</a>` : text;
    });
    out = out.replace(/`([^`]+)`/g, '<code>$1</code>');
    out = out.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
    out = out.replace(/~~([^~]+)~~/g, '<del>$1</del>');
    out = out.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, '$1<em>$2</em>');
    return out;
  };

  const lines = escaped.split(/\r?\n/);
  let html = '';
  let listMode = null;

  const closeList = () => {
    if (listMode) {
      html += listMode === 'ul' ? '</ul>' : '</ol>';
      listMode = null;
    }
  };

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      closeList();
      continue;
    }
    if (trimmed.startsWith('&gt; ')) {
      closeList();
      html += `<blockquote>${formatInline(trimmed.slice(5))}</blockquote>`;
    } else if (/^[-*]\s+/.test(trimmed)) {
      if (listMode !== 'ul') {
        closeList();
        html += '<ul>';
        listMode = 'ul';
      }
      html += `<li>${formatInline(trimmed.replace(/^[-*]\s+/, ''))}</li>`;
    } else if (/^\d+\.\s+/.test(trimmed)) {
      if (listMode !== 'ol') {
        closeList();
        html += '<ol>';
        listMode = 'ol';
      }
      html += `<li>${formatInline(trimmed.replace(/^\d+\.\s+/, ''))}</li>`;
    } else {
      closeList();
      html += `<p>${formatInline(trimmed)}</p>`;
    }
  }
  closeList();
  return html;
}

async function compressImageToDataUrl(file) {
  if (!file || !file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (PNG, JPG, WebP).');
  }
  const origSize = file.size;
  const img = await new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => {
      URL.revokeObjectURL(url);
      resolve(el);
    };
    el.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gagal membaca gambar.'));
    };
    el.src = url;
  });

  const scale = img.width > MAX_WIDTH ? MAX_WIDTH / img.width : 1;
  let w = Math.max(1, Math.round(img.width * scale));
  let h = Math.max(1, Math.round(img.height * scale));

  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let quality = 0.72;
  let dataUrl = '';

  const supportsWebp = canvas.toDataURL('image/webp').startsWith('data:image/webp');
  const mime = supportsWebp ? 'image/webp' : 'image/jpeg';

  for (let attempt = 0; attempt < 5; attempt++) {
    canvas.width = w;
    canvas.height = h;
    ctx.clearRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    dataUrl = canvas.toDataURL(mime, quality);
    if (dataUrl.length <= MAX_BASE64_BYTES) break;
    quality = Math.max(0.42, quality - 0.1);
    if (attempt >= 2) {
      w = Math.max(480, Math.round(w * 0.8));
      h = Math.max(270, Math.round(h * 0.8));
    }
  }

  if (dataUrl.length > 900 * 1024) {
    throw new Error('Ukuran gambar masih terlalu besar untuk Firestore (maks ~900 KB).');
  }

  return {
    dataUrl,
    meta: {
      origBytes: origSize,
      compressedBytes: Math.round((dataUrl.length * 3) / 4),
      width: w,
      height: h,
      format: mime === 'image/webp' ? 'WebP' : 'JPEG'
    }
  };
}

function setComposerImage(dataUrl, meta = null) {
  state.imageDataUrl = dataUrl || '';
  state.imageMeta = meta;
  if (state.imageDataUrl) {
    dom.previewImg.src = state.imageDataUrl;
    dom.previewWrap.hidden = false;
    dom.dropzone.hidden = true;
    dom.previewMeta.textContent = meta
      ? `${formatBytes(meta.origBytes)} → ${formatBytes(meta.compressedBytes)} (${meta.format}, ${meta.width}×${meta.height})`
      : 'Gambar terlampir';
  } else {
    dom.previewImg.removeAttribute('src');
    dom.previewWrap.hidden = true;
    dom.dropzone.hidden = false;
    dom.previewMeta.textContent = '';
  }
}

async function handleImageFile(file) {
  try {
    dom.publishBtn.disabled = true;
    showToast('Mengompres gambar...');
    const result = await compressImageToDataUrl(file);
    setComposerImage(result.dataUrl, result.meta);
    showToast(`Gambar siap (${formatBytes(result.meta.compressedBytes)} ${result.meta.format})`);
  } catch (err) {
    showToast(err.message || 'Gagal memproses gambar', 3400);
  } finally {
    dom.publishBtn.disabled = false;
  }
}

function insertToolbarSyntax(action) {
  const ta = dom.descInput;
  if (!ta) return;
  if (action === 'image') {
    dom.fileInput?.click();
    return;
  }
  const start = ta.selectionStart ?? ta.value.length;
  const end = ta.selectionEnd ?? ta.value.length;
  const sel = ta.value.slice(start, end);

  const map = {
    bold: [`**${sel || 'teks tebal'}**`, 2, (sel || 'teks tebal').length + 2],
    italic: [`*${sel || 'teks miring'}*`, 1, (sel || 'teks miring').length + 1],
    strike: [`~~${sel || 'coret'}~~`, 2, (sel || 'coret').length + 2],
    code: [`\`${sel || 'kode'}\``, 1, (sel || 'kode').length + 1],
    ol: [`\n1. ${sel || 'poin pertama'}`, 4, (sel || 'poin pertama').length + 4],
    ul: [`\n- ${sel || 'poin'}`, 3, (sel || 'poin').length + 3],
    quote: [`\n> ${sel || 'catatan penting'}`, 3, (sel || 'catatan penting').length + 3],
    link: [`[${sel || 'judul'}](https://)`, 1, (sel || 'judul').length + 1],
    symbol: [`$${sel || (dom.tickerInput?.value.trim().toUpperCase() || 'BTCUSD')}`, 1, (sel || dom.tickerInput?.value.trim().toUpperCase() || 'BTCUSD').length + 1]
  };
  const entry = map[action];
  if (!entry) return;
  const [replacement, selStartOff, selEndOff] = entry;
  ta.focus();
  ta.setRangeText(replacement, start, end, 'end');
  ta.setSelectionRange(start + selStartOff, start + selEndOff);
}

function applyAdminMode() {
  if (isAdminMode) {
    document.body.classList.add('role-admin');
    dom.adminAuthBtn?.removeAttribute('hidden');
    dom.openComposerBtn?.removeAttribute('hidden');
    return;
  }

  document.body.classList.remove('role-admin');
  document.querySelectorAll('.admin-only').forEach((el) => el.remove());
  dom.composerModal?.remove();
  dom.adminAuthBtn = null;
  dom.openComposerBtn = null;
  dom.composerModal = null;
  dom.authModal = null;
}

function syncAdminUI() {
  if (!isAdminMode) return;
  const isAuthed = Boolean(state.user || getGlobalIdeasUser());
  if (dom.adminAuthBtn) {
    dom.adminAuthBtn.removeAttribute('hidden');
    dom.adminAuthBtn.hidden = false;
    dom.adminAuthBtn.classList.toggle('is-authed', isAuthed);
    dom.adminAuthBtn.title = isAuthed
      ? `Admin Login: ${state.user?.email || ''}`
      : 'Login Admin Firebase';
  }
  if (dom.openComposerBtn) {
    dom.openComposerBtn.removeAttribute('hidden');
    dom.openComposerBtn.hidden = false;
  }
  if (dom.authStateText) {
    dom.authStateText.textContent = isAuthed
      ? `Login sebagai ${state.user?.email || 'Admin'}`
      : 'Belum login. Masuk untuk mempublikasikan / mengedit Mapping Idea.';
  }
  if (dom.authForm) dom.authForm.hidden = isAuthed;
  if (dom.authLogoutBtn) dom.authLogoutBtn.hidden = !isAuthed;
}

function openComposer(item = null) {
  if (!isAdminMode) return;
  if (!state.user && !getGlobalIdeasUser()) {
    openAuthModal();
    showToast('Silakan login Admin terlebih dahulu.');
    return;
  }
  state.editingId = item?.id || null;
  dom.composerTitle.textContent = item ? 'Edit Ide' : 'Publikasikan Ide';
  dom.publishBtn.textContent = item ? 'Simpan Perubahan' : 'Publikasikan';
  dom.titleInput.value = item?.title || '';
  dom.categoryInput.value = item?.category || 'Crypto';
  dom.tickerInput.value = item?.ticker || '';
  dom.biasInput.value = item?.bias || 'Bullish';
  dom.entryInput.value = item?.entry || '';
  dom.tpInput.value = item?.tp || '';
  dom.slInput.value = item?.sl || '';
  dom.descInput.value = item?.description || '';
  const levelsDetails = dom.composerModal.querySelector('.mi-levels-details');
  if (levelsDetails) {
    levelsDetails.open = Boolean(item?.entry || item?.tp || item?.sl);
  }
  setComposerImage(item?.imageDataUrl || '', item?.imageMeta || null);
  dom.composerModal.hidden = false;
  dom.composerModal.classList.add('open');
  document.body.classList.add('modal-open');
  dom.titleInput.focus();
}

function closeComposer() {
  dom.composerModal.classList.remove('open');
  dom.composerModal.hidden = true;
  if (!dom.lightboxModal.classList.contains('open') && !dom.authModal?.classList.contains('open')) {
    document.body.classList.remove('modal-open');
  }
}

function openLightbox(src, caption = '') {
  dom.lightboxImg.src = src;
  dom.lightboxCap.textContent = caption;
  dom.lightboxModal.hidden = false;
  dom.lightboxModal.classList.add('open');
  document.body.classList.add('modal-open');
}

function closeLightbox() {
  dom.lightboxModal.classList.remove('open');
  dom.lightboxModal.hidden = true;
  dom.lightboxImg.removeAttribute('src');
  if (!dom.composerModal.classList.contains('open') && !dom.authModal?.classList.contains('open')) {
    document.body.classList.remove('modal-open');
  }
}

function openAuthModal() {
  if (!dom.authModal) return;
  syncAdminUI();
  dom.authModal.hidden = false;
  dom.authModal.classList.add('open');
  document.body.classList.add('modal-open');
}

function closeAuthModal() {
  if (!dom.authModal) return;
  dom.authModal.classList.remove('open');
  dom.authModal.hidden = true;
  if (!dom.composerModal.classList.contains('open') && !dom.lightboxModal.classList.contains('open')) {
    document.body.classList.remove('modal-open');
  }
}

function getFilteredIdeas() {
  const q = state.search.trim().toLowerCase();
  return state.ideas.filter((item) => {
    if (state.category !== 'All' && item.category !== state.category) return false;
    if (state.bias !== 'All' && item.bias !== state.bias) return false;
    if (q) {
      const hay = `${item.title} ${item.ticker} ${item.category} ${item.description}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderIdeas() {
  if (!dom.feed) return;
  const rows = getFilteredIdeas();
  const countEl = document.getElementById('miCountText');
  if (countEl) countEl.textContent = `${rows.length} Ide`;
  const canEdit = isAdminMode && Boolean(state.user || getGlobalIdeasUser());

  if (rows.length === 0) {
    dom.feed.innerHTML = `<div class="mi-empty">
      <strong>Belum ada ide ${state.category === 'All' ? 'Mapping' : escapeHtml(state.category)}</strong>
      ${isAdminMode ? 'Klik tombol <b>+</b> di header untuk mempublikasikan ide pertama Anda.' : 'Pantau kembali nanti untuk update analisa IDX, Crypto, Forex, dan Komoditas.'}
    </div>`;
    return;
  }

  dom.feed.innerHTML = rows.map((item) => {
    const biasClass = item.bias === 'Bullish'
      ? 'mi-badge--bullish'
      : item.bias === 'Bearish'
        ? 'mi-badge--bearish'
        : 'mi-badge--neutral';
    const hasLevels = Boolean(item.entry || item.tp || item.sl);
    const levelsHtml = hasLevels ? `
      <div class="mi-levels">
        ${item.entry ? `<div class="mi-level"><span class="mi-level-label">Entry</span><span class="mi-level-val">${escapeHtml(item.entry)}</span></div>` : ''}
        ${item.tp ? `<div class="mi-level mi-level--tp"><span class="mi-level-label">TP</span><span class="mi-level-val">${escapeHtml(item.tp)}</span></div>` : ''}
        ${item.sl ? `<div class="mi-level mi-level--sl"><span class="mi-level-label">SL</span><span class="mi-level-val">${escapeHtml(item.sl)}</span></div>` : ''}
      </div>` : '';
    const mediaHtml = item.imageDataUrl ? `
      <div class="mi-card-media" data-zoom-id="${escapeHtml(item.id)}">
        <img src="${escapeHtml(item.imageDataUrl)}" alt="${escapeHtml(item.title)}" loading="lazy" />
        <span class="mi-card-zoom-hint">Zoom</span>
      </div>` : '';
    const hlClass = state.highlightId && state.highlightId === item.id ? ' is-highlighted' : '';

    return `
      <article class="mi-card${hlClass}" data-idea-id="${escapeHtml(item.id)}">
        ${mediaHtml}
        <div class="mi-card-body">
          <div class="mi-card-badges">
            <span class="mi-badge ${item.category === 'IDX' ? 'mi-badge--idx' : 'mi-badge--cat'}">${escapeHtml(item.category)}</span>
            ${item.ticker ? `<span class="mi-badge mi-badge--ticker">${escapeHtml(item.ticker)}</span>` : ''}
            <span class="mi-badge ${biasClass}">${escapeHtml(item.bias)}</span>
          </div>
          <h2 class="mi-card-title">${escapeHtml(item.title)}</h2>
          <div class="mi-card-desc">${renderSimpleMarkdown(item.description)}</div>
          ${levelsHtml}
          <div class="mi-card-foot">
            <span>${formatWibDateTime(item.createdAtMs)}</span>
            <span class="mi-card-actions">
              <button type="button" class="mi-action-btn" data-copy-id="${escapeHtml(item.id)}">Salin</button>
              ${canEdit ? `<button type="button" class="mi-action-btn" data-edit-id="${escapeHtml(item.id)}">Edit</button>` : ''}
              ${canEdit ? `<button type="button" class="mi-action-btn mi-action-btn--danger" data-del-id="${escapeHtml(item.id)}">Hapus</button>` : ''}
            </span>
          </div>
        </div>
      </article>
    `;
  }).join('');
}

function bindEvents() {
  dom.chips.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.category = btn.dataset.cat || 'All';
      dom.chips.forEach((c) => c.classList.toggle('is-active', c === btn));
      renderIdeas();
    });
  });

  dom.biasSelect?.addEventListener('change', () => {
    state.bias = dom.biasSelect.value;
    renderIdeas();
  });

  dom.searchInput?.addEventListener('input', () => {
    state.search = dom.searchInput.value;
    renderIdeas();
  });

  dom.openComposerBtn?.addEventListener('click', () => openComposer(null));
  dom.closeComposerBtn?.addEventListener('click', closeComposer);
  dom.cancelComposerBtn?.addEventListener('click', closeComposer);
  dom.composerModal?.addEventListener('click', (e) => {
    if (e.target === dom.composerModal) closeComposer();
  });

  dom.toolbar?.addEventListener('click', (e) => {
    const btn = e.target.closest('button[data-fmt]');
    if (!btn) return;
    insertToolbarSyntax(btn.dataset.fmt);
  });

  // Upload foto: click, drag & drop, paste
  dom.dropzone?.addEventListener('click', () => dom.fileInput?.click());
  dom.dropzone?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      dom.fileInput?.click();
    }
  });
  dom.fileInput?.addEventListener('change', () => {
    const file = dom.fileInput.files?.[0];
    if (file) void handleImageFile(file);
    dom.fileInput.value = '';
  });
  dom.removeImgBtn?.addEventListener('click', () => setComposerImage('', null));

  ['dragenter', 'dragover'].forEach((evt) => {
    dom.dropzone?.addEventListener(evt, (e) => {
      e.preventDefault();
      dom.dropzone.classList.add('is-dragover');
    });
  });
  ['dragleave', 'drop'].forEach((evt) => {
    dom.dropzone?.addEventListener(evt, (e) => {
      e.preventDefault();
      dom.dropzone.classList.remove('is-dragover');
    });
  });
  dom.dropzone?.addEventListener('drop', (e) => {
    const file = e.dataTransfer?.files?.[0];
    if (file) void handleImageFile(file);
  });

  document.addEventListener('paste', (e) => {
    if (!dom.composerModal?.classList.contains('open')) return;
    const item = Array.from(e.clipboardData?.items || []).find((i) => i.type.startsWith('image/'));
    if (item) {
      const file = item.getAsFile();
      if (file) void handleImageFile(file);
    }
  });

  // Submit composer
  dom.composerForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    const title = dom.titleInput.value.trim();
    const description = dom.descInput.value.trim();
    if (!title || !description) {
      showToast('Judul dan deskripsi wajib diisi.');
      return;
    }
    const payload = {
      title,
      description,
      category: dom.categoryInput.value,
      ticker: dom.tickerInput.value.trim().toUpperCase(),
      bias: dom.biasInput.value,
      entry: dom.entryInput.value.trim(),
      tp: dom.tpInput.value.trim(),
      sl: dom.slInput.value.trim(),
      imageDataUrl: state.imageDataUrl,
      imageMeta: state.imageMeta
    };
    dom.publishBtn.disabled = true;
    try {
      if (state.editingId) {
        await updateGlobalIdea(state.editingId, payload);
        showToast('Ide berhasil diperbarui.');
      } else {
        await createGlobalIdea(payload);
        showToast('Ide berhasil dipublikasikan.');
      }
      closeComposer();
    } catch (err) {
      console.error(err);
      showToast(err.message || 'Gagal menyimpan ke Firestore. Pastikan Rules global_ideas sudah di-publish.', 4200);
    } finally {
      dom.publishBtn.disabled = false;
    }
  });

  // Feed delegation (zoom, copy, edit, delete)
  dom.feed?.addEventListener('click', async (e) => {
    const zoom = e.target.closest('[data-zoom-id]');
    if (zoom) {
      const item = state.ideas.find((x) => x.id === zoom.dataset.zoomId);
      if (item?.imageDataUrl) openLightbox(item.imageDataUrl, item.title);
      return;
    }
    const copyBtn = e.target.closest('[data-copy-id]');
    if (copyBtn) {
      const url = `${window.location.origin}${window.location.pathname}?idea=${encodeURIComponent(copyBtn.dataset.copyId)}`;
      try {
        await navigator.clipboard.writeText(url);
        showToast('Tautan ide disalin!');
      } catch {
        showToast(url, 3200);
      }
      return;
    }
    const editBtn = e.target.closest('[data-edit-id]');
    if (editBtn) {
      const item = state.ideas.find((x) => x.id === editBtn.dataset.editId);
      if (item) openComposer(item);
      return;
    }
    const delBtn = e.target.closest('[data-del-id]');
    if (delBtn) {
      const item = state.ideas.find((x) => x.id === delBtn.dataset.delId);
      if (!item) return;
      if (!window.confirm(`Hapus ide "${item.title}"?`)) return;
      try {
        await deleteGlobalIdea(item.id);
        showToast('Ide dihapus.');
      } catch (err) {
        showToast(err.message || 'Gagal menghapus ide.', 3600);
      }
    }
  });

  // Lightbox close
  dom.lightboxModal?.addEventListener('click', (e) => {
    if (e.target === dom.lightboxModal) closeLightbox();
  });

  // Auth modal
  dom.adminAuthBtn?.addEventListener('click', openAuthModal);
  dom.closeAuthBtn?.addEventListener('click', closeAuthModal);
  dom.authModal?.addEventListener('click', (e) => {
    if (e.target === dom.authModal) closeAuthModal();
  });
  dom.authForm?.addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      const user = await signInGlobalIdeasAdmin(dom.authEmail.value.trim(), dom.authPassword.value);
      state.user = user;
      dom.authPassword.value = '';
      syncAdminUI();
      renderIdeas();
      closeAuthModal();
      showToast('Login Admin berhasil.');
    } catch (err) {
      showToast(err.message || 'Login gagal.', 3600);
    }
  });
  dom.authLogoutBtn?.addEventListener('click', async () => {
    await signOutGlobalIdeasAdmin();
    state.user = null;
    syncAdminUI();
    renderIdeas();
    showToast('Logout Admin berhasil.');
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (dom.lightboxModal?.classList.contains('open')) closeLightbox();
      else if (dom.composerModal?.classList.contains('open')) closeComposer();
      else if (dom.authModal?.classList.contains('open')) closeAuthModal();
    }
  });
}

async function init() {
  initTheme();
  applyAdminMode();
  bindEvents();
  if (state.category && state.category !== 'All') {
    dom.chips.forEach((c) => c.classList.toggle('is-active', c.dataset.cat === state.category));
  }
  syncAdminUI();
  renderIdeas();

  if (!isGlobalFirebaseConfigured()) {
    dom.statusStrip.classList.add('demo');
    dom.statusText.textContent = 'Firebase belum dikonfigurasi di js/config.js';
    return;
  }

  if (isAdminMode) {
    try {
      await initGlobalIdeasAuth((user) => {
        state.user = user;
        syncAdminUI();
        renderIdeas();
      });
    } catch (err) {
      console.warn('Auth init gagal:', err);
    }
  }

  try {
    dom.statusText.textContent = 'Menghubungkan ke Firestore...';
    await subscribeGlobalIdeas(
      (rows) => {
        state.ideas = rows;
        dom.statusStrip.classList.remove('offline', 'demo', 'sheet-warn');
        dom.statusText.textContent = `Live • ${rows.length} Mapping Idea`;
        renderIdeas();
      },
      (err) => {
        console.warn('Snapshot global_ideas error:', err);
        dom.statusStrip.classList.add('sheet-warn');
        dom.statusText.textContent = 'Gagal memuat global_ideas — periksa Firestore Rules';
      }
    );
  } catch (err) {
    console.error(err);
    dom.statusStrip.classList.add('offline');
    dom.statusText.textContent = 'Tidak dapat terhubung ke Firestore';
  }
}

init();
