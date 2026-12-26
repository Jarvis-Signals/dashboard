/**
 * Konfigurasi utama aplikasi Daily Trading Ideas — Folk Trader (Yahoo Finance Edition).
 *
 * LANGKAH WAJIB UNTUK HARGA LIVE YAHOO FINANCE:
 * 1. Deploy file worker/yahoo-proxy.js ke Cloudflare Workers (gratis).
 * 2. Tempel URL worker Anda ke YAHOO_PROXY_URL di bawah ini.
 *    Contoh: 'https://dti-yahoo-proxy.username.workers.dev'
 *
 * Selama YAHOO_PROXY_URL masih kosong, aplikasi berjalan dalam Mode Demo Simulasi
 * agar seluruh fitur (auto Target Archived, auto Stoploss Hit, Winrate & chart) langsung bisa dicoba.
 */
export const CONFIG = {
  // Versi aplikasi (sumber tunggal untuk UI User & Admin)
  APP_VERSION: '1.4.0',
  // Versi teks disclaimer (ubah jika isi disclaimer direvisi agar muncul ulang ke semua pengguna)
  DISCLAIMER_VERSION: '1.0',

  // URL Cloudflare Worker CORS proxy Anda (tanpa garis miring di akhir)
  YAHOO_PROXY_URL: 'https://dti-yahoo-proxy.jarvisfm-fund-id.workers.dev',

  // =========================================================================
  // Backend Database: 'firebase' (Cloud Firestore real-time) | 'sheet' (legacy)
  // =========================================================================
  DATA_BACKEND: 'firebase',
  FIREBASE_SDK_VERSION: '10.14.1',
  FIREBASE_SIGNALS_COLLECTION: 'signals',
  FIREBASE_RECAP_COLLECTION: 'recap',
  FIREBASE_GLOBAL_IDEAS_COLLECTION: 'global_ideas',
  FIREBASE_SCREENER_COLLECTION: 'screener_snapshot',
  FIREBASE_CONFIG: {
    apiKey: 'AIzaSyBm_K0E5H9IDV5kH1OURvQR76gKnZWuU6k',
    authDomain: 'dti-folk-trader-72ee9.firebaseapp.com',
    projectId: 'dti-folk-trader-72ee9',
    storageBucket: 'dti-folk-trader-72ee9.firebasestorage.app',
    messagingSenderId: '924855890349',
    appId: '1:924855890349:web:7bee9a8edda940650cb124'
  },

  // Opsional: Google Sheet sebagai sumber daftar sinyal tambahan (kosongkan jika tidak dipakai)
  // SHEET_ID juga menerima URL penuh Google Sheets. Pastikan Sheet publik (Anyone with the link - Viewer).
  SHEET_ID: '17GwNApzG2RyEulR_fkNMtplpe-yYWEPcnV7AT0y5SRM',
  // Nama tab wajib persis sama dengan tab di Spreadsheet.
  SHEET_NAME: 'Signals',
  // Opsional: isi gid angka tab jika ingin referensi berdasarkan ID tab (mengalahkan SHEET_NAME).
  SHEET_GID: '',
  // Nama tab rekap otomatis untuk sinyal yang sudah Target Archived / Hit Stoploss (dibuat otomatis oleh Code.gs v19)
  RECAP_SHEET_NAME: 'Recap',
  // Otomatis sinkronkan status TP/SL ke tab Signals + Recap saat harga menyentuh target (khusus ADMIN_MODE: true)
  AUTO_SYNC_RECAP_ON_HIT: true,
  // URL Web App Google Apps Script (untuk menulis sinyal baru dari tombol + Admin ke Google Sheets)
  SHEET_WEBAPP_URL: 'https://script.google.com/macros/s/AKfycbzx5SkwBlSlTwQyvJoAqtU_2qIxbnHoUb-pulKldnhaNf_J6wc-rUp2Ix8xv30d-uAqtw/exec',

  // Akhiran default bursa saham Indonesia di Yahoo Finance (ADRO -> ADRO.JK)
  DEFAULT_SUFFIX: '.JK',

  // Interval cek harga otomatis (detik). Berjalan hanya saat tab aktif & online. 0 = nonaktif.
  AUTO_REFRESH_SECONDS: 60,

  // Logika otomatis Target Price -> Target Archived (tab Archived)
  AUTO_ARCHIVE_ON_TP: true,           // Ubah status ke "Target Archived" saat TP tersentuh
  ARCHIVE_ON_FIRST_TP: false,         // false = archive saat target tertinggi (TP2/TP3) hit; true = langsung di TP1
  AUTO_MOVE_TO_ARCHIVED_TAB: true,    // Pindahkan otomatis sinyal Target Archived ke tab "Archived"
  CHECK_DAY_HIGH_WHEN_NO_START: true, // Untuk sinyal tanpa StartDate, ikut cek High/Low hari ini
  IDX_MARKET_OPEN_HOUR_WIB: 9,        // Jam buka bursa IDX (WIB) untuk batas awal pembacaan hit entry/TP/SL
  IDX_MARKET_OPEN_MINUTE_WIB: 0,      // Menit buka bursa IDX (WIB)
  ENTRY_REQUIRE_BREAK_ONE_TICK: true, // Validasi Entry (Buy 1/2/3): wajib tembus 1 tick di bawah area Entry (fraksi BEI untuk IDX)
  TP_REQUIRE_BREAK_ONE_TICK: true,    // Validasi TP (TP 1/2/3): wajib tembus 1 tick di atas area TP (fraksi BEI untuk IDX)

  // Logika otomatis Stop Loss -> Stoploss Hit (tab Stoploss)
  AUTO_MARK_SL: true,                 // Ubah otomatis ke "Hit Stoploss" & simpan permanen saat SL tersentuh
  AUTO_MOVE_SL_TO_STOPLOSS_TAB: true, // Pindahkan otomatis sinyal Hit Stoploss ke tab khusus "Stoploss"
  SL_REQUIRE_BREAK_ONE_TICK: true,    // Validasi SL: wajib tembus 1 price/tick di bawah area SL (fraksi BEI untuk IDX)

  // Kontrol akses UI: false = tampilan user (sembunyikan & hapus fitur Buat Target Sinyal)
  // Ubah ke true hanya pada deploy dashboard admin
  ADMIN_MODE: true,
  // UID Firebase Auth yang diizinkan mengakses panel Admin (selaras dengan firestore.rules)
  ADMIN_UID: 'Wj8Pqb0qqlZYWPorQAvVzMRg6p02',
  // Alias username -> email Firebase Auth (opsional, untuk login admin tanpa mengetik email penuh).
  // Catatan keamanan: karena aplikasi ini web statis, nilai di sini terlihat di source code klien.
  // Format key: huruf kecil tanpa spasi (case-insensitive saat dicocokkan).
  ADMIN_USERNAME_ALIASES: {
    'admin': 'jarvisfm.fund.id@gmail.com'
  },
  // Khusus build user (ADMIN_MODE: false): izinkan tambah/edit/hapus sinyal pribadi di localStorage
  ALLOW_USER_LOCAL_CUSTOM_SIGNALS: false
};

/**
 * Mengonversi input login Admin (email atau alias username) menjadi email Firebase Auth.
 * - Input yang mengandung '@' langsung diperlakukan sebagai email biasa.
 * - Input tanpa '@' dicari pada CONFIG.ADMIN_USERNAME_ALIASES (case-insensitive).
 */
export const ADMIN_UNAUTHORIZED_CODE = 'auth/unauthorized-admin-uid';

export function isAuthorizedAdminUser(user) {
  if (!user || !user.uid) return false;
  const expectedUid = String(CONFIG.ADMIN_UID || '').trim();
  return Boolean(expectedUid) && String(user.uid).trim() === expectedUid;
}

export function getAdminUnauthorizedMessage() {
  return 'Akses ditolak: akun ini tidak terdaftar sebagai Admin (UID tidak sesuai).';
}

export function resolveAdminLoginEmail(identifier) {
  const raw = String(identifier || '').trim();
  if (!raw) {
    return {
      ok: false,
      email: '',
      isAlias: false,
      error: 'Masukkan email atau username Admin terlebih dahulu.'
    };
  }
  if (raw.includes('@')) {
    return { ok: true, email: raw, isAlias: false };
  }
  const key = raw.toLowerCase();
  const aliases = CONFIG.ADMIN_USERNAME_ALIASES && typeof CONFIG.ADMIN_USERNAME_ALIASES === 'object'
    ? CONFIG.ADMIN_USERNAME_ALIASES
    : {};
  let matchedEmail = '';
  for (const [aliasKey, mappedValue] of Object.entries(aliases)) {
    if (String(aliasKey || '').trim().toLowerCase() === key) {
      matchedEmail = String(mappedValue || '').trim();
      break;
    }
  }
  if (!matchedEmail || !matchedEmail.includes('@')) {
    return {
      ok: false,
      email: '',
      isAlias: true,
      error: `Username "${raw}" belum terdaftar di ADMIN_USERNAME_ALIASES (js/config.js), atau gunakan alamat email Admin lengkap.`
    };
  }
  return { ok: true, email: matchedEmail, isAlias: true };
}

export const STORAGE_KEYS = {
  theme: 'dti_theme',
  watchlist: 'dti_watchlist',
  customSignals: 'dti_custom_signals_yf',
  archivedState: 'dti_archived_signals_yf',
  buyHitsState: 'dti_buy_hits_yf',
  signalOverrides: 'dti_signal_overrides_yf',
  quotesCache: 'dti_yahoo_quotes_cache',
  sheetCache: 'dti_sheet_signals_cache',
  recapSyncState: 'dti_recap_sync_state_yf',
  activeSort: 'dti_active_sort_yf',
  shareChartIndicators: 'dti_share_chart_indicators',
  disclaimerAck: 'dti_disclaimer_ack_version',
  tourDone: 'dti_tour_done_v1'
};

// Chart candlestick interaktif open-source (Apache-2.0) untuk merender OHLCV Yahoo Finance
export const LIGHTWEIGHT_CHARTS_CDN_URL =
  'https://cdn.jsdelivr.net/npm/lightweight-charts@5.4.0/dist/lightweight-charts.standalone.production.js';

/**
 * Daftar sinyal bawaan (bisa diubah langsung di sini, lewat Google Sheet, atau tombol + saat ADMIN_MODE: true).
 * Gunakan StartDate format 'YYYY-MM-DD' agar pengecekan High/Low hanya dihitung sejak tanggal sinyal dibuat.
 */
export const DEFAULT_SIGNALS = [
  {
    id: 'default_adro',
    Tab: 'Active',
    Ticker: 'ADRO',
    YahooSymbol: 'ADRO.JK',
    Entry: '2300',
    TP: '2390',
    SL: '2270',
    StartDate: '',
    Period: 'Dec 17, 2026 - Jan 16, 2027',
    Status: 'Ongoing',
    LogoURL: 'https://assets.stockbit.com/logos/companies/ADRO.png',
    Analysis: 'Setup contoh: Rebound dari area support 2,270 dengan target TP 2,390. Begitu harga Yahoo Finance menyentuh >= 2,390, status otomatis berubah ke Target Archived dan pindah ke tab Archived.',
    ActionURL: ''
  },
  {
    id: 'default_mbma',
    Tab: 'Active',
    Ticker: 'MBMA',
    YahooSymbol: 'MBMA.JK',
    Entry: '374',
    TP: '398',
    TP1Label: 'TP 1',
    TP2: '414',
    TP2Label: 'TP 2 (Resist)',
    TP3: '430',
    TP3Label: 'TP 3 (Swing)',
    SL: '364',
    StartDate: '',
    Period: 'Dec 17, 2026 - Jan 16, 2027',
    Status: 'Ongoing',
    LogoURL: 'https://assets.stockbit.com/logos/companies/MBMA.png',
    Analysis: 'Setup contoh: Breakout resistance jangka pendek diikuti peningkatan volume transaksi.',
    ActionURL: ''
  },
  {
    id: 'default_aali',
    Tab: 'Active',
    Ticker: 'AALI',
    YahooSymbol: 'AALI.JK',
    Entry: '9400',
    Buy2: '9350',
    Buy2Label: 'Buy 2 (Area)',
    Buy3: '9250',
    Buy3Label: 'Buy 3 (Support)',
    TP: '9800',
    TP1Label: 'TP 1',
    TP2: '10200',
    TP2Label: 'TP 2 (Swing)',
    SL: '9175',
    StartDate: '',
    Period: 'Dec 17, 2026 - Jan 16, 2027',
    Status: 'Hold',
    LogoURL: 'https://assets.stockbit.com/logos/companies/AALI.png',
    Analysis: 'Setup contoh: Akumulasi bertahap di area 9,350-9,450. Disiplin stop loss jika turun di bawah 9,175.',
    ActionURL: ''
  },
  {
    id: 'default_arci',
    Tab: 'Active',
    Ticker: 'ARCI',
    YahooSymbol: 'ARCI.JK',
    Entry: '830',
    TP: '880',
    SL: '805',
    StartDate: '',
    Period: 'Dec 16, 2026 - Jan 15, 2027',
    Status: 'Ongoing',
    LogoURL: 'https://assets.stockbit.com/logos/companies/ARCI.png',
    Analysis: 'Setup contoh: Support/Stop Loss di 805 dengan target 880. Begitu harga Yahoo Finance menyentuh <= 805, status otomatis berubah menjadi Hit Stoploss dan pindah ke tab Stoploss.',
    ActionURL: ''
  }
];

/**
 * Harga simulasi untuk Mode Demo (saat YAHOO_PROXY_URL belum diisi).
 * ADRO.JK menyentuh 2,410 (>= TP 2,390) -> demo auto Target Archived (tab Archived).
 * ARCI.JK menyentuh 800 (<= SL 805) -> demo auto Stoploss Hit (tab Stoploss).
 * Hasil demo Winrate: 1 Hit Archived vs 1 Stoploss = 50.0% (2 Closed, 2 Active).
 */
export const DEMO_QUOTES = {
  'ADRO.JK': { price: 2410, previousClose: 2320, dayHigh: 2420, dayLow: 2310, volume: 48210500, currency: 'IDR' },
  'MBMA.JK': { price: 386, previousClose: 378, dayHigh: 390, dayLow: 374, volume: 31540200, currency: 'IDR' },
  'AALI.JK': { price: 9525, previousClose: 9450, dayHigh: 9575, dayLow: 9400, volume: 1842300, currency: 'IDR' },
  'ARCI.JK': { price: 800, previousClose: 835, dayHigh: 835, dayLow: 795, volume: 12910000, currency: 'IDR' }
};
