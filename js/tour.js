/**
 * Modul Onboarding: Welcome Modal + Interactive Spotlight Tour
 * (Single Source of Truth untuk User & Admin, semua halaman)
 * - Halaman utama (`index`): muncul otomatis 1x setelah modal Disclaimer tertutup
 *   (dan admin gate terbuka). Menyimpan preferensi di localStorage (dti_tour_done_v1)
 *   + sessionStorage untuk skip sesi.
 * - Sub-halaman (`mappingidea`, `screener`, `kalkulator`): mode manual saja
 *   (tanpa auto-popup & tidak menulis status auto-tour halaman utama).
 * - Dapat dibuka kapan saja melalui tombol footer "Panduan" ([data-open-tour]).
 */
import { CONFIG, STORAGE_KEYS } from './config.js';
import { isDisclaimerOpen } from './disclaimer.js';

const FALLBACK_KEY = 'dti_tour_done_v1';
const SESSION_SKIP_KEY = 'dti_tour_session_skip';

const ICONS = {
  shield: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path><path d="m9 12 2 2 4-4"></path></svg>',
  layers: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 2 7 12 12 22 7 12 2"></polygon><polyline points="2 17 12 22 22 17"></polyline><polyline points="2 12 12 17 22 12"></polyline></svg>',
  trending: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="22 7 13.5 15.5 8.5 10.5 2 17"></polyline><polyline points="16 7 22 7 22 13"></polyline></svg>',
  globe: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><path d="M2 12h20"></path><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"></path></svg>',
  chart: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 3v18h18"></path><path d="m7 14 4-4 3 3 5-6"></path></svg>',
  search: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="8"></circle><path d="m21 21-4.3-4.3"></path></svg>',
  sliders: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="4" y1="21" x2="4" y2="14"></line><line x1="4" y1="10" x2="4" y2="3"></line><line x1="12" y1="21" x2="12" y2="12"></line><line x1="12" y1="8" x2="12" y2="3"></line><line x1="20" y1="21" x2="20" y2="16"></line><line x1="20" y1="12" x2="20" y2="3"></line><line x1="1" y1="14" x2="7" y2="14"></line><line x1="9" y1="8" x2="15" y2="8"></line><line x1="17" y1="16" x2="23" y2="16"></line></svg>',
  bookmark: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m19 21-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"></path></svg>',
  calc: '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="4" y="2" width="16" height="20" rx="2"></rect><line x1="8" y1="6" x2="16" y2="6"></line><line x1="8" y1="11" x2="10" y2="11"></line><line x1="14" y1="11" x2="16" y2="11"></line><line x1="8" y1="15" x2="10" y2="15"></line><line x1="14" y1="15" x2="16" y2="15"></line><line x1="8" y1="19" x2="16" y2="19"></line></svg>',
  compass: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"></circle><polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76"></polygon></svg>'
};

const VALID_PAGES = new Set(['index', 'mappingidea', 'screener', 'kalkulator']);

const state = {
  mode: 'user',
  page: 'index',
  autoEnabled: true,
  active: false,
  phase: 'idle', // 'idle' | 'welcome' | 'spotlight'
  openedAuto: false,
  steps: [],
  idx: 0,
  onModalChange: null
};

let welcomeEl = null;
let spotLayerEl = null;
let highlightEl = null;
let popoverEl = null;
let lastTriggerEl = null;
let autoObserver = null;
let settleTimer = null;
let rafId = null;
let scrollFollowTimer = null;
let initialized = false;
let escapeBound = false;

function getStorageKey() {
  return (STORAGE_KEYS && STORAGE_KEYS.tourDone) || FALLBACK_KEY;
}

function getAppVersionLabel() {
  const raw = String((CONFIG && CONFIG.APP_VERSION) || '1.4.0').trim().replace(/^v/i, '');
  return `v${raw || '1.4.0'}`;
}

function safeLocalGet(key) {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeLocalSet(key, val) {
  try {
    window.localStorage.setItem(key, val);
  } catch {
    // Abaikan jika penyimpanan dibatasi
  }
}

function safeLocalRemove(key) {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Abaikan
  }
}

function safeSessionGet(key) {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSessionSet(key, val) {
  try {
    window.sessionStorage.setItem(key, val);
  } catch {
    // Abaikan
  }
}

export function isTourPermanentlyDone() {
  return safeLocalGet(getStorageKey()) === '1';
}

function isTourSessionSkipped() {
  return safeSessionGet(SESSION_SKIP_KEY) === '1';
}

function notifyChange() {
  if (typeof state.onModalChange === 'function') {
    state.onModalChange();
  } else {
    const hasOpen = Boolean(document.querySelector('.modal-backdrop.open'));
    document.body.classList.toggle('modal-open', hasOpen);
  }
}

function isAdminLocked() {
  const html = document.documentElement;
  return html.classList.contains('admin-gate-checking') || html.classList.contains('admin-gate-locked');
}

function getAllSteps(page, mode) {
  const isAdmin = mode === 'admin';

  if (page === 'mappingidea') {
    const steps = [
      {
        selector: '.mi-hero-stats',
        title: 'Ringkasan Hasil & Bias',
        desc: 'Pantau jumlah total ide, rekap status TP/SL, serta distribusi bias Bullish, Bearish, dan Neutral secara ringkas.'
      },
      {
        selector: '.mi-chips',
        title: 'Kategori Pasar & Tersimpan',
        desc: 'Saring publikasi berdasarkan IDX, Crypto, Forex, Komoditas, atau buka kembali ide yang sudah Anda bookmark.'
      },
      {
        selector: '.mi-controls-right',
        title: 'Pencarian, Filter & Urutkan',
        desc: 'Cari ticker atau judul, filter status hasil dan bias pasar, lalu urutkan feed sesuai kebutuhan Anda.'
      },
      {
        selector: '#miFeed',
        title: 'Daftar Kartu Mapping Idea',
        desc: 'Klik salah satu kartu untuk membaca analisa lengkap, melihat level Entry/TP/SL, dan memperbesar gambar chart.'
      },
      {
        selector: '#miBackToFeedBtn',
        title: 'Kembali ke Daftar Ide',
        desc: 'Tutup tampilan detail dan kembali ke feed utama Mapping Idea (atau tekan tombol Escape di keyboard).'
      },
      {
        selector: '.mi-detail-topbar-actions',
        title: 'Simpan & Salin Tautan',
        desc: 'Bookmark publikasi ini ke daftar Tersimpan atau salin tautan langsung untuk dibagikan.'
      },
      {
        selector: '#miDetailContent',
        title: 'Detail Analisa & Chart',
        desc: 'Baca narasi teknikal dan rencana level trading; klik gambar chart di dalamnya untuk membuka lightbox zoom 2×.'
      },
      {
        selector: '#screenerLinkBtn',
        title: 'Stock Screener Teknikal',
        desc: 'Beralih cepat ke pemindai saham IDX dengan chart multi-pane dan ringkasan indikator teknikal.'
      },
      {
        selector: '#calcLinkBtn',
        title: 'Kalkulator Saham',
        desc: 'Lanjutkan simulasi profit/loss, average down, lot/risiko, target harga, R:R, atau dividen.'
      }
    ];
    if (isAdmin) {
      steps.unshift(
        {
          selector: '#miAdminAuthBtn',
          title: 'Panel Login Admin',
          desc: 'Kelola sesi Firebase Admin untuk mempublikasikan, mengedit, mengevaluasi, dan menghapus Mapping Idea.'
        },
        {
          selector: '#miOpenComposerBtn',
          title: 'Publikasikan Ide Baru',
          desc: 'Buka composer untuk menulis analisa lengkap dengan unggah foto chart, level Entry/TP/SL, dan opsi Auto-Cek TP/SL.'
        },
        {
          selector: '#miAutoPanel',
          title: 'Kontrol Auto-Cek TP/SL',
          desc: 'Atur saklar global pengecekan harga Yahoo Finance dan konfirmasi alert target yang tersentuh.'
        }
      );
    }
    return steps;
  }

  if (page === 'screener') {
    const steps = [
      {
        selector: '.sc-topbar',
        title: 'Indeks Saham & Timeframe Snapshot',
        desc: 'Pilih universe saham (LQ45, IDX80, Custom) serta timeframe snapshot (15m, 1H, 1D, 1W) untuk memuat hasil pemindaian.'
      },
      {
        selector: '.sc-kpis',
        title: 'Ringkasan KPI Screener',
        desc: 'Lihat jumlah emiten, distribusi Bullish, Neutral, Bearish, Volume Spike, Breakout, dan rata-rata RSI.'
      },
      {
        selector: '.sc-chart-toolbar',
        title: 'Timeframe, Overlay, Oscillator & Cek Kode',
        desc: 'Atur timeframe chart, overlay (EMA 20, SMA 50, SMA 200, Pivot), pilih panel oscillator (Stoch default, RSI, Fisher, MACD), atau cek cepat kode saham IDX.'
      },
      {
        selector: '#scChartMount',
        title: 'Chart Multi-Pane Interaktif',
        desc: 'Candlestick, volume, dan panel oscillator yang tersinkronisasi untuk membaca momentum dan struktur harga.'
      },
      {
        selector: '.sc-gauges-wrap',
        title: 'Gauge Sinyal Teknikal',
        desc: 'Pantau skor ringkasan Beli, Netral, dan Jual dari gabungan indikator Moving Averages dan Oscillators.'
      },
      {
        selector: '.sc-detail-toggle-row',
        title: 'Rincian Indikator & Pivot',
        desc: 'Tampilkan atau sembunyikan tabel lengkap Moving Average, Oscillator, serta level Support/Resistance Pivot.'
      },
      {
        selector: '.sc-filters',
        title: 'Filter, Urutkan & Ekspor CSV',
        desc: 'Cari ticker/nama/sektor, saring sinyal khusus (Volume Spike, Breakout, RSI, Golden Cross), ganti tampilan Tabel/Kartu, atau unduh hasil filter ke CSV.'
      },
      {
        selector: '#scRatingChips',
        title: 'Chip Filter Rating',
        desc: 'Saring daftar saham secara cepat berdasarkan rating Strong Buy, Buy, Neutral, Sell, atau Strong Sell.'
      },
      {
        selector: '#mappingIdeaLinkBtn',
        title: 'Mapping Idea',
        desc: 'Beralih ke halaman Mapping Idea untuk meninjau skenario harga lintas pasar.'
      },
      {
        selector: '#calcLinkBtn',
        title: 'Kalkulator Saham',
        desc: 'Hitung lot ideal, risiko transaksi, BEP, dan target harga langsung di Kalkulator Saham.'
      }
    ];
    if (isAdmin) {
      steps.unshift(
        {
          selector: '#scAdminAuthBtn',
          title: 'Panel Login Admin',
          desc: 'Kelola sesi login Firebase Admin untuk menjalankan pemindaian ulang dan mengatur daftar emiten.'
        },
        {
          selector: '#scManageUniverseBtn',
          title: 'Kelola Daftar Emiten',
          desc: 'Atur kode saham untuk universe LQ45, IDX80, atau Custom (maks. 120 emiten per daftar).'
        },
        {
          selector: '#scRunScanBtn',
          title: 'Scan & Publish Snapshot',
          desc: 'Pindai ulang seluruh emiten pada indeks & timeframe aktif lalu simpan snapshot terbaru ke Firestore.'
        }
      );
    }
    return steps;
  }

  if (page === 'kalkulator') {
    return [
      {
        selector: '.calc-hero',
        title: 'Kalkulator Saham (Fraksi BEI)',
        desc: 'Alat bantu hitung transaksi saham IDX dengan pembulatan otomatis sesuai fraksi harga BEI dan siap dipakai offline.'
      },
      {
        selector: '.calc-tablist-wrap',
        title: '6 Mode Kalkulator',
        desc: 'Pindah antar tab: Profit/Loss, Average Down, Money Management, Target Price, Risk/Reward, dan Dividen.'
      },
      {
        selector: '.calc-panel:not([hidden]) .calc-card:first-child',
        title: 'Form Input & Tombol Reset',
        desc: 'Isi harga, lot, fee, modal, atau persen risiko pada tab yang sedang aktif. Gunakan tombol Reset untuk mengulang input.'
      },
      {
        selector: '.calc-panel:not([hidden]) .calc-card--result',
        title: 'Hasil Real-Time & Salin',
        desc: 'Lihat kalkulasi profit/loss, BEP, ukuran lot ideal, atau rasio R:R secara langsung beserta tombol salin ringkasan.'
      },
      {
        selector: '#screenerLinkBtn',
        title: 'Stock Screener Teknikal',
        desc: 'Buka pemindai saham IDX untuk memantau setup teknikal sebelum menghitung rencana transaksi.'
      },
      {
        selector: '#disclaimerBtn',
        title: 'Disclaimer Penggunaan',
        desc: 'Baca batasan dan ketentuan penggunaan kalkulator serta informasi trading dari Folk Trader.'
      },
      {
        selector: '#themeBtn',
        title: 'Tema Perangkat / Terang / Gelap',
        desc: 'Ganti mode antara Ikuti Perangkat (default), Terang, atau Gelap — otomatis tersinkron di semua halaman.'
      },
      {
        selector: '.calc-header-back',
        title: 'Kembali ke Beranda',
        desc: 'Klik tombol ini untuk kembali ke daftar utama Daily Trading Ideas.'
      }
    ];
  }

  // Default: halaman utama (`index`)
  const steps = [
    {
      selector: '.tabs-bar',
      title: 'Tab Kategori Sinyal',
      desc: 'Pindah cepat antara sinyal Active, Archived (Target Hit), Stoploss, serta filter Watchlist berbintang.'
    },
    {
      selector: '#activeSubfilter',
      title: 'Filter, Cari Ticker & Urutkan',
      desc: 'Saring status Ongoing/Hold, cari ticker atau simbol favorit, filter bulan closed, lalu urutkan berdasarkan terbaru, R:R, atau PnL.'
    },
    {
      selector: '#winratePanel',
      title: 'Winrate & Portfolio Heat',
      desc: 'Pantau ringkasan winrate historis, R-multiple, rekap bulanan, dan batas risiko portofolio secara langsung.'
    },
    {
      selector: '#perfChartPanel',
      title: 'Grafik Performa vs IHSG',
      desc: 'Bandingkan pertumbuhan performa kumulatif sinyal (mode Sum / Compound) terhadap pergerakan IHSG.'
    },
    {
      selector: '#mappingIdeaLinkBtn',
      title: 'Mapping Idea',
      desc: 'Eksplorasi skenario harga lintas pasar untuk IDX, Crypto, Forex, dan Komoditas lengkap dengan bias & status ide.'
    },
    {
      selector: '#screenerLinkBtn',
      title: 'Stock Screener Teknikal',
      desc: 'Analisis saham IDX dengan chart multi-pane (Stochastic default, RSI, Fisher Transform, MACD) serta overlay EMA/SMA dan Pivot.'
    },
    {
      selector: '#calcLinkBtn',
      title: 'Kalkulator Saham',
      desc: 'Hitung profit/loss, average down, manajemen risiko/lot, target harga, R:R, dan dividen sebelum entry.'
    }
  ];

  if (isAdmin) {
    steps.unshift(
      {
        selector: '#firebaseAdminBtn',
        title: 'Panel Admin Firebase',
        desc: 'Kelola sesi login Admin, status backend Firestore, migrasi data, dan ekspor cadangan CSV.'
      },
      {
        selector: '#addSignalBtn',
        title: 'Buat Target Sinyal Baru',
        desc: 'Tambahkan trading idea baru lengkap dengan area beli, target TP, stoploss, dan label posisi.'
      }
    );
  }
  return steps;
}

function getWelcomeContent(page, mode) {
  const isAdmin = mode === 'admin';

  if (page === 'mappingidea') {
    return {
      eyebrow: isAdmin ? 'Panduan Mapping Idea (Admin)' : 'Panduan Mapping Idea',
      title: 'Jelajahi Fitur Mapping Idea',
      subtitle: isAdmin
        ? 'Publikasi Analisa & Kontrol Auto-Cek — Folk Trader'
        : 'Pemetaan Chart Lintas Pasar — Folk Trader',
      lead: 'Ikuti tur singkat untuk mengenal navigasi kategori, filter, tampilan detail analisa, serta pintasan ke halaman terkait.',
      metaName: 'Mapping Idea',
      features: [
        ...(isAdmin
          ? [{ icon: ICONS.shield, title: 'Kontrol Admin & Auto-Cek TP/SL', desc: 'Login Firebase, publikasikan ide baru, dan kelola konfirmasi alert harga.' }]
          : []),
        { icon: ICONS.globe, title: 'Kategori Lintas Pasar & Tersimpan', desc: 'Saring ide IDX, Crypto, Forex, Komoditas, dan bookmark favorit.' },
        { icon: ICONS.search, title: 'Pencarian, Status & Bias', desc: 'Cari ticker/judul, filter status hasil TP/SL, dan urutkan daftar ide.' },
        { icon: ICONS.bookmark, title: 'Detail Analisa & Zoom Chart', desc: 'Buka kartu untuk level Entry/TP/SL, lightbox zoom 2×, dan salin tautan.' }
      ]
    };
  }

  if (page === 'screener') {
    return {
      eyebrow: isAdmin ? 'Panduan Stock Screener (Admin)' : 'Panduan Stock Screener',
      title: 'Jelajahi Fitur Stock Screener',
      subtitle: isAdmin
        ? 'Pemindaian Indeks & Chart Multi-Pane — Folk Trader'
        : 'Analisa Teknikal Saham IDX — Folk Trader',
      lead: 'Ikuti tur singkat untuk melihat cara memilih indeks, membaca chart multi-pane, memeriksa gauge sinyal, dan memfilter hasil.',
      metaName: 'Stock Screener IDX',
      features: [
        ...(isAdmin
          ? [{ icon: ICONS.shield, title: 'Kelola Emiten & Scan Snapshot', desc: 'Edit daftar LQ45/IDX80/Custom lalu jalankan Scan & Publish ke Firestore.' }]
          : []),
        { icon: ICONS.sliders, title: 'Universe & Timeframe Snapshot', desc: 'Pindah cepat antar LQ45, IDX80, Custom serta timeframe 15m hingga 1W.' },
        { icon: ICONS.chart, title: 'Chart Multi-Pane & Indikator', desc: 'Overlay EMA/SMA/Pivot serta panel Stoch (default), RSI, Fisher, atau MACD.' },
        { icon: ICONS.search, title: 'Filter Sinyal, Rating & CSV', desc: 'Saring Volume Spike, Breakout, Golden Cross, atau ekspor hasil ke CSV.' }
      ]
    };
  }

  if (page === 'kalkulator') {
    return {
      eyebrow: 'Panduan Kalkulator Saham',
      title: 'Jelajahi Fitur Kalkulator Saham',
      subtitle: 'Fraksi BEI & Siap Offline — Folk Trader',
      lead: 'Ikuti tur singkat untuk mengenal 6 tab kalkulator transaksi, cara membaca hasil real-time, serta tombol navigasi cepat.',
      metaName: 'Kalkulator Saham',
      features: [
        { icon: ICONS.calc, title: '6 Mode Kalkulator Saham', desc: 'Profit/Loss, Average Down, Money Management, Target Price, R:R, dan Dividen.' },
        { icon: ICONS.sliders, title: 'Input Fleksibel & Reset Cepat', desc: 'Pembulatan otomatis sesuai fraksi BEI dengan tombol reset di tiap tab.' },
        { icon: ICONS.trending, title: 'Hasil Real-Time & Salin', desc: 'Hitung estimasi laba/rugi, BEP, dan ukuran lot ideal lalu salin ringkasannya.' },
        { icon: ICONS.chart, title: 'Pintasan Screener & Beranda', desc: 'Berpindah cepat antara Kalkulator, Stock Screener, dan Daily Trading Ideas.' }
      ]
    };
  }

  return {
    eyebrow: isAdmin ? 'Panduan Dashboard Admin' : 'Selamat Datang',
    title: 'Kenalan dengan Fitur Utama',
    subtitle: isAdmin
      ? 'Kontrol Admin & Navigasi Utama — Folk Trader'
      : 'Daily Trading Ideas — Folk Trader',
    lead: 'Ikuti tur singkat untuk melihat letak tab sinyal, statistik performa, dan halaman analisis utama di layar Anda.',
    metaName: 'Daily Trading Ideas',
    features: [
      ...(isAdmin
        ? [{ icon: ICONS.shield, title: 'Kontrol Admin & Sinyal Baru', desc: 'Akses panel Firebase serta tombol + untuk input target sinyal baru.' }]
        : []),
      { icon: ICONS.layers, title: 'Tab Active / Archived / Stoploss', desc: 'Pantau sinyal berjalan, target hit, SL, Watchlist, serta pencarian ticker.' },
      { icon: ICONS.trending, title: 'Performance & Winrate', desc: 'Cek statistik winrate, Portfolio Heat, dan kurva performa sinyal vs IHSG.' },
      { icon: ICONS.globe, title: 'Mapping Idea', desc: 'Skenario harga dan area Entry/SL/TP lintas IDX, Crypto, Forex, dan Komoditas.' },
      { icon: ICONS.chart, title: 'Screener & Kalkulator', desc: 'Chart multi-pane (Stoch, RSI, Fisher, MACD) dan kalkulator lot/risiko.' }
    ]
  };
}

function isElementVisible(el) {
  if (!el || el.hidden || el.closest('[hidden]')) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) return false;
  const r = el.getBoundingClientRect();
  return r.width > 4 && r.height > 4;
}

function isInsideStickyOrFixed(el) {
  let node = el;
  while (node && node !== document.body) {
    const pos = window.getComputedStyle(node).position;
    if (pos === 'sticky' || pos === 'fixed') return true;
    node = node.parentElement;
  }
  return false;
}

function getVisibleSteps() {
  return getAllSteps(state.page, state.mode).filter((s) => isElementVisible(document.querySelector(s.selector)));
}

function buildWelcomeMarkup() {
  const cfg = getWelcomeContent(state.page, state.mode);
  const verLabel = getAppVersionLabel();
  const checkedAttr = state.openedAuto ? ' checked' : (isTourPermanentlyDone() ? ' checked' : '');
  const autoCheckboxHtml = state.autoEnabled
    ? `
        <label class="dti-tour-check" for="dtiTourDontShow">
          <input id="dtiTourDontShow" type="checkbox"${checkedAttr} />
          <span>Jangan tampilkan otomatis lagi di perangkat ini</span>
        </label>`
    : '';
  const metaNoteText = state.autoEnabled
    ? `${cfg.metaName} · ${verLabel} · Bisa dibuka ulang dari menu Panduan di footer`
    : `${cfg.metaName} · ${verLabel} · Mode manual — klik Panduan di footer kapan saja`;

  return `
  <div id="dtiTourWelcome" class="dti-tour-backdrop modal-backdrop open" role="dialog" aria-modal="true" aria-labelledby="dtiTourWelcomeTitle">
    <div class="dti-tour-welcome" tabindex="-1">
      <div class="dti-tour-accent" aria-hidden="true"></div>
      <div class="dti-tour-head">
        <div class="dti-tour-icon-badge" aria-hidden="true">${ICONS.compass}</div>
        <div class="dti-tour-heading">
          <span class="dti-tour-eyebrow">${cfg.eyebrow}</span>
          <h3 id="dtiTourWelcomeTitle">${cfg.title}</h3>
          <p class="dti-tour-subtitle">${cfg.subtitle}</p>
        </div>
        <button id="dtiTourCloseIconBtn" type="button" class="icon-btn dti-tour-close-icon" aria-label="Tutup panduan">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12"></path>
          </svg>
        </button>
      </div>

      <div class="dti-tour-body">
        <p class="dti-tour-lead">${cfg.lead}</p>
        <ul class="dti-tour-features">
          ${cfg.features.map((f) => `
          <li class="dti-tour-feature-item">
            <span class="dti-tour-feature-icon" aria-hidden="true">${f.icon}</span>
            <div class="dti-tour-feature-text">
              <strong>${f.title}</strong>
              <span>${f.desc}</span>
            </div>
          </li>`).join('')}
        </ul>
      </div>

      <div class="dti-tour-footer">${autoCheckboxHtml}
        <div class="dti-tour-actions">
          <button id="dtiTourSkipWelcome" type="button" class="dti-tour-btn">Nanti Saja</button>
          <button id="dtiTourStartBtn" type="button" class="dti-tour-btn dti-tour-btn--primary">Mulai Tur</button>
        </div>
        <p class="dti-tour-meta-note">${metaNoteText}</p>
      </div>
    </div>
  </div>`;
}

function disconnectAutoWatcher() {
  if (autoObserver) {
    autoObserver.disconnect();
    autoObserver = null;
  }
  if (settleTimer) {
    clearTimeout(settleTimer);
    settleTimer = null;
  }
}

function canAutoStartNow() {
  if (!state.autoEnabled || state.active) return false;
  if (isTourPermanentlyDone() || isTourSessionSkipped()) return false;
  if (isAdminLocked()) return false;
  if (isDisclaimerOpen()) return false;
  if (document.querySelector('.modal-backdrop.open')) return false;
  return true;
}

function queueAutoOpenAttempt() {
  if (settleTimer) clearTimeout(settleTimer);
  settleTimer = setTimeout(() => {
    settleTimer = null;
    if (!canAutoStartNow()) return;
    disconnectAutoWatcher();
    openTourWelcome({ auto: true });
  }, 450);
}

function scheduleAutoStart() {
  if (!state.autoEnabled) return;
  disconnectAutoWatcher();
  if (canAutoStartNow()) {
    queueAutoOpenAttempt();
    return;
  }
  if (typeof MutationObserver !== 'function') return;
  autoObserver = new MutationObserver((mutations) => {
    if (!state.autoEnabled || state.active || isTourPermanentlyDone() || isTourSessionSkipped()) {
      disconnectAutoWatcher();
      return;
    }
    const relevant = mutations.some((m) => {
      const t = m.target;
      if (!t || !(t instanceof Element)) return false;
      if (t === document.documentElement) return true;
      if (t.id === 'disclaimerModal') return true;
      return t.classList && t.classList.contains('modal-backdrop');
    });
    if (relevant && canAutoStartNow()) {
      queueAutoOpenAttempt();
    }
  });
  autoObserver.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] });
  autoObserver.observe(document.body, { subtree: true, attributes: true, attributeFilter: ['class', 'hidden'] });
}

function positionSpotlight() {
  if (state.phase !== 'spotlight' || !highlightEl || !popoverEl) return;
  const step = state.steps[state.idx];
  const target = step ? document.querySelector(step.selector) : null;
  if (!target) return;

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const r = target.getBoundingClientRect();
  const pad = 6;
  const rawTop = r.top - pad;
  const rawBottom = r.bottom + pad;
  const clampedTop = Math.max(4, Math.min(vh - 16, rawTop));
  const clampedBottom = Math.max(clampedTop + 12, Math.min(vh - 4, rawBottom));
  const left = Math.max(4, r.left - pad);
  const width = Math.max(20, Math.min(vw - left - 4, r.width + pad * 2));
  const height = clampedBottom - clampedTop;

  highlightEl.style.top = `${clampedTop}px`;
  highlightEl.style.left = `${left}px`;
  highlightEl.style.width = `${width}px`;
  highlightEl.style.height = `${height}px`;

  const popRect = popoverEl.getBoundingClientRect();
  const margin = 12;
  const spaceBelow = vh - clampedBottom - margin;
  const spaceAbove = clampedTop - margin;

  let pTop;
  if (spaceBelow >= popRect.height + margin) {
    pTop = clampedBottom + margin;
  } else if (spaceAbove >= popRect.height + margin) {
    pTop = clampedTop - popRect.height - margin;
  } else {
    pTop = Math.max(margin, vh - popRect.height - margin);
  }
  pTop = Math.min(Math.max(margin, pTop), Math.max(margin, vh - popRect.height - margin));

  const preferredLeft = left + Math.max(0, (width - popRect.width) / 2);
  const pLeft = Math.min(
    Math.max(margin, preferredLeft),
    Math.max(margin, vw - popRect.width - margin)
  );

  popoverEl.style.top = `${pTop}px`;
  popoverEl.style.left = `${pLeft}px`;
}

function schedulePositionUpdate() {
  if (rafId !== null) return;
  rafId = requestAnimationFrame(() => {
    rafId = null;
    positionSpotlight();
  });
}

function persistCheckboxChoice(el) {
  if (!state.autoEnabled) return;
  const cb = el ? el.querySelector('#dtiTourDontShow') : null;
  if (!cb) return;
  if (cb.checked) {
    safeLocalSet(getStorageKey(), '1');
  } else {
    safeLocalRemove(getStorageKey());
  }
}

function renderSpotlightStep() {
  const step = state.steps[state.idx];
  if (!step) {
    closeTour({ markDone: state.openedAuto });
    return;
  }

  const target = document.querySelector(step.selector);
  if (!target || !isElementVisible(target)) {
    state.steps.splice(state.idx, 1);
    if (!state.steps.length) {
      closeTour({ markDone: state.openedAuto });
      return;
    }
    if (state.idx >= state.steps.length) state.idx = state.steps.length - 1;
    renderSpotlightStep();
    return;
  }

  if (!isInsideStickyOrFixed(target)) {
    const r = target.getBoundingClientRect();
    const headerEl = document.querySelector('.widget-top');
    const safeTop = headerEl ? headerEl.getBoundingClientRect().bottom + 12 : 16;
    const isComfortablyVisible = r.top >= safeTop && r.bottom <= window.innerHeight - 24;
    if (!isComfortablyVisible) {
      if (r.height > window.innerHeight * 0.65) {
        const destY = Math.max(0, window.scrollY + r.top - safeTop);
        window.scrollTo({ top: destY, behavior: 'smooth' });
      } else {
        target.scrollIntoView({ behavior: 'smooth', block: 'center', inline: 'nearest' });
      }
    }
  }

  const total = state.steps.length;
  const isFirst = state.idx === 0;
  const isLast = state.idx === total - 1;
  const dotsHtml = state.steps.map((_, i) => {
    const cls = i === state.idx ? 'dti-tour-dot is-active' : i < state.idx ? 'dti-tour-dot is-done' : 'dti-tour-dot';
    return `<span class="${cls}" aria-hidden="true"></span>`;
  }).join('');

  popoverEl.innerHTML = `
    <div class="dti-tour-step-meta">
      <span class="dti-tour-step-badge">Langkah ${state.idx + 1} / ${total}</span>
      <button type="button" class="dti-tour-btn dti-tour-btn--ghost" data-tour-action="skip">Lewati</button>
    </div>
    <h4 id="dtiTourStepTitle">${step.title}</h4>
    <p>${step.desc}</p>
    <div class="dti-tour-dots" aria-hidden="true">${dotsHtml}</div>
    <div class="dti-tour-pop-actions">
      <button type="button" class="dti-tour-btn" data-tour-action="prev"${isFirst ? ' disabled' : ''}>Kembali</button>
      <div class="dti-tour-pop-nav">
        <button type="button" class="dti-tour-btn dti-tour-btn--primary" data-tour-action="next">${isLast ? 'Selesai' : 'Lanjut'}</button>
      </div>
    </div>`;

  popoverEl.setAttribute('aria-labelledby', 'dtiTourStepTitle');

  popoverEl.querySelector('[data-tour-action="skip"]')?.addEventListener('click', () => {
    closeTour({ markDone: state.openedAuto });
  });
  popoverEl.querySelector('[data-tour-action="prev"]')?.addEventListener('click', () => {
    goPrevStep();
  });
  popoverEl.querySelector('[data-tour-action="next"]')?.addEventListener('click', () => {
    goNextStep();
  });

  positionSpotlight();
  clearTimeout(scrollFollowTimer);
  scrollFollowTimer = setTimeout(positionSpotlight, 240);
  popoverEl.focus({ preventScroll: true });
}

function goPrevStep() {
  if (state.phase !== 'spotlight' || state.idx <= 0) return;
  state.idx -= 1;
  renderSpotlightStep();
}

function goNextStep() {
  if (state.phase !== 'spotlight') return;
  if (state.idx < state.steps.length - 1) {
    state.idx += 1;
    renderSpotlightStep();
  } else {
    closeTour({ markDone: state.openedAuto });
  }
}

function handleSpotlightKeydown(event) {
  if (state.phase !== 'spotlight') return;
  if (event.key === 'ArrowRight') {
    event.preventDefault();
    goNextStep();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    goPrevStep();
  }
}

function startSpotlight() {
  if (welcomeEl) {
    welcomeEl.remove();
    welcomeEl = null;
  }
  // Lepaskan modal-open agar halaman bisa scroll ke panel target saat tur berlangsung
  notifyChange();

  state.steps = getVisibleSteps();
  if (!state.steps.length) {
    closeTour({ markDone: false });
    return;
  }

  state.phase = 'spotlight';
  state.idx = 0;

  spotLayerEl = document.createElement('div');
  spotLayerEl.className = 'dti-tour-spot-layer';
  spotLayerEl.addEventListener('click', (event) => {
    if (event.target === spotLayerEl) {
      closeTour({ markDone: false });
    }
  });

  highlightEl = document.createElement('div');
  highlightEl.className = 'dti-tour-highlight';

  popoverEl = document.createElement('div');
  popoverEl.className = 'dti-tour-popover';
  popoverEl.setAttribute('role', 'dialog');
  popoverEl.setAttribute('aria-modal', 'true');
  popoverEl.setAttribute('tabindex', '-1');

  document.body.append(spotLayerEl, highlightEl, popoverEl);
  window.addEventListener('resize', schedulePositionUpdate, { passive: true });
  window.addEventListener('scroll', schedulePositionUpdate, { passive: true, capture: true });
  document.addEventListener('keydown', handleSpotlightKeydown);
  renderSpotlightStep();
}

export function isTourOpen() {
  return state.active;
}

export function closeTour({ markDone = false, restoreFocus = true } = {}) {
  if (state.autoEnabled || markDone) {
    safeSessionSet(SESSION_SKIP_KEY, '1');
  }
  if (markDone) {
    safeLocalSet(getStorageKey(), '1');
  }
  disconnectAutoWatcher();
  clearTimeout(scrollFollowTimer);
  scrollFollowTimer = null;
  if (rafId !== null) {
    cancelAnimationFrame(rafId);
    rafId = null;
  }

  welcomeEl?.remove();
  welcomeEl = null;
  spotLayerEl?.remove();
  spotLayerEl = null;
  highlightEl?.remove();
  highlightEl = null;
  popoverEl?.remove();
  popoverEl = null;

  window.removeEventListener('resize', schedulePositionUpdate);
  window.removeEventListener('scroll', schedulePositionUpdate, { capture: true });
  document.removeEventListener('keydown', handleSpotlightKeydown);

  const shouldRestore = restoreFocus && !state.openedAuto && lastTriggerEl && typeof lastTriggerEl.focus === 'function';
  const focusTarget = shouldRestore ? lastTriggerEl : null;
  lastTriggerEl = null;

  state.active = false;
  state.phase = 'idle';
  state.openedAuto = false;
  notifyChange();

  if (focusTarget) {
    focusTarget.focus();
  }
}

export function openTourWelcome({ auto = false, triggerEl = null } = {}) {
  if (state.active || isAdminLocked()) return;
  if (auto && !canAutoStartNow()) return;

  disconnectAutoWatcher();
  state.active = true;
  state.phase = 'welcome';
  state.openedAuto = Boolean(auto);
  lastTriggerEl = auto ? null : (triggerEl || document.activeElement);

  const tpl = document.createElement('div');
  tpl.innerHTML = buildWelcomeMarkup().trim();
  welcomeEl = tpl.firstElementChild;
  document.body.appendChild(welcomeEl);
  notifyChange();

  const dismissWelcome = () => {
    persistCheckboxChoice(welcomeEl);
    closeTour({ markDone: false });
  };

  welcomeEl.querySelector('#dtiTourCloseIconBtn')?.addEventListener('click', dismissWelcome);
  welcomeEl.querySelector('#dtiTourSkipWelcome')?.addEventListener('click', dismissWelcome);
  welcomeEl.querySelector('#dtiTourStartBtn')?.addEventListener('click', () => {
    persistCheckboxChoice(welcomeEl);
    if (state.autoEnabled) {
      safeSessionSet(SESSION_SKIP_KEY, '1');
    }
    startSpotlight();
  });
  welcomeEl.addEventListener('click', (event) => {
    if (event.target === welcomeEl) dismissWelcome();
  });

  const card = welcomeEl.querySelector('.dti-tour-welcome');
  if (card && typeof card.focus === 'function') {
    requestAnimationFrame(() => card.focus({ preventScroll: true }));
  }
}

export function initTour({ mode = 'user', page = 'index', auto, bindEscape = false, onModalChange } = {}) {
  state.mode = mode === 'admin' || document.body.classList.contains('role-admin') ? 'admin' : 'user';
  state.page = VALID_PAGES.has(page) ? page : 'index';
  state.autoEnabled = typeof auto === 'boolean' ? auto : (state.page === 'index');
  state.onModalChange = typeof onModalChange === 'function' ? onModalChange : null;

  if (!initialized) {
    initialized = true;
    document.querySelectorAll('[data-open-tour]').forEach((btn) => {
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        openTourWelcome({ auto: false, triggerEl: btn });
      });
    });
  }

  if (bindEscape && !escapeBound) {
    escapeBound = true;
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && state.active && !isDisclaimerOpen()) {
        closeTour({ markDone: false });
      }
    });
  }

  if (state.autoEnabled && !isTourPermanentlyDone() && !isTourSessionSkipped()) {
    scheduleAutoStart();
  }
}
