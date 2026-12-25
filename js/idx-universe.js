/**
 * Daftar baseline indeks saham IDX (LQ45, IDX80, Custom) & helper normalisasi ticker.
 * Catatan: Keanggotaan LQ45/IDX80 dievaluasi BEI secara berkala (rebalancing Feb & Agu).
 * Admin dapat menyesuaikan daftar kapan saja lewat menu "Kelola Emiten" di Dashboard FTA
 * (tersimpan di Firestore screener_snapshot/universe_config).
 */

export const DEFAULT_LQ45 = [
  { ticker: 'BBCA', name: 'Bank Central Asia', sector: 'Keuangan' },
  { ticker: 'BBRI', name: 'Bank Rakyat Indonesia', sector: 'Keuangan' },
  { ticker: 'BMRI', name: 'Bank Mandiri', sector: 'Keuangan' },
  { ticker: 'BBNI', name: 'Bank Negara Indonesia', sector: 'Keuangan' },
  { ticker: 'BRIS', name: 'Bank Syariah Indonesia', sector: 'Keuangan' },
  { ticker: 'BBTN', name: 'Bank Tabungan Negara', sector: 'Keuangan' },
  { ticker: 'TLKM', name: 'Telkom Indonesia', sector: 'Infrastruktur' },
  { ticker: 'ISAT', name: 'Indosat Ooredoo Hutchison', sector: 'Infrastruktur' },
  { ticker: 'EXCL', name: 'XL Axiata', sector: 'Infrastruktur' },
  { ticker: 'ASII', name: 'Astra International', sector: 'Industri' },
  { ticker: 'UNTR', name: 'United Tractors', sector: 'Industri' },
  { ticker: 'ADRO', name: 'Alamtri Resources Indonesia', sector: 'Energi' },
  { ticker: 'PTBA', name: 'Bukit Asam', sector: 'Energi' },
  { ticker: 'ITMG', name: 'Indo Tambangraya Megah', sector: 'Energi' },
  { ticker: 'HRUM', name: 'Harum Energy', sector: 'Energi' },
  { ticker: 'INDY', name: 'Indika Energy', sector: 'Energi' },
  { ticker: 'MEDC', name: 'Medco Energi Internasional', sector: 'Energi' },
  { ticker: 'PGAS', name: 'Perusahaan Gas Negara', sector: 'Energi' },
  { ticker: 'AKRA', name: 'AKR Corporindo', sector: 'Energi' },
  { ticker: 'ANTM', name: 'Aneka Tambang', sector: 'Barang Baku' },
  { ticker: 'INCO', name: 'Vale Indonesia', sector: 'Barang Baku' },
  { ticker: 'MDKA', name: 'Merdeka Copper Gold', sector: 'Barang Baku' },
  { ticker: 'MBMA', name: 'Merdeka Battery Materials', sector: 'Barang Baku' },
  { ticker: 'NCKL', name: 'Trimegah Bangun Persada', sector: 'Barang Baku' },
  { ticker: 'AMMN', name: 'Amman Mineral Internasional', sector: 'Barang Baku' },
  { ticker: 'BRPT', name: 'Barito Pacific', sector: 'Barang Baku' },
  { ticker: 'TPIA', name: 'Chandra Asri Pacific', sector: 'Barang Baku' },
  { ticker: 'INKP', name: 'Indah Kiat Pulp & Paper', sector: 'Barang Baku' },
  { ticker: 'TKIM', name: 'Pabrik Kertas Tjiwi Kimia', sector: 'Barang Baku' },
  { ticker: 'CPIN', name: 'Charoen Pokphand Indonesia', sector: 'Consumer' },
  { ticker: 'JPFA', name: 'Japfa Comfeed Indonesia', sector: 'Consumer' },
  { ticker: 'ICBP', name: 'Indofood CBP Sukses Makmur', sector: 'Consumer' },
  { ticker: 'INDF', name: 'Indofood Sukses Makmur', sector: 'Consumer' },
  { ticker: 'UNVR', name: 'Unilever Indonesia', sector: 'Consumer' },
  { ticker: 'KLBF', name: 'Kalbe Farma', sector: 'Kesehatan' },
  { ticker: 'SIDO', name: 'Industri Jamu Sido Muncul', sector: 'Kesehatan' },
  { ticker: 'MIKA', name: 'Mitra Keluarga Karyasehat', sector: 'Kesehatan' },
  { ticker: 'HEAL', name: 'Medikaloka Hermina', sector: 'Kesehatan' },
  { ticker: 'ACES', name: 'Aspirasi Hidup Indonesia', sector: 'Consumer' },
  { ticker: 'MAPI', name: 'Mitra Adiperkasa', sector: 'Consumer' },
  { ticker: 'AMRT', name: 'Sumber Alfaria Trijaya', sector: 'Consumer' },
  { ticker: 'JSMR', name: 'Jasa Marga', sector: 'Infrastruktur' },
  { ticker: 'SMGR', name: 'Semen Indonesia', sector: 'Barang Baku' },
  { ticker: 'INTP', name: 'Indocement Tunggal Prakarsa', sector: 'Barang Baku' },
  { ticker: 'GOTO', name: 'GoTo Gojek Tokopedia', sector: 'Teknologi' }
];

export const DEFAULT_IDX80_EXTRA = [
  { ticker: 'BREN', name: 'Barito Renewables Energy', sector: 'Infrastruktur' },
  { ticker: 'TINS', name: 'Timah', sector: 'Barang Baku' },
  { ticker: 'ENRG', name: 'Energi Mega Persada', sector: 'Energi' },
  { ticker: 'PGEO', name: 'Pertamina Geothermal Energy', sector: 'Infrastruktur' },
  { ticker: 'ADMR', name: 'Adaro Minerals Indonesia', sector: 'Energi' },
  { ticker: 'ESSA', name: 'ESSA Industries Indonesia', sector: 'Barang Baku' },
  { ticker: 'ARTO', name: 'Bank Jago', sector: 'Keuangan' },
  { ticker: 'BFIN', name: 'BFI Finance Indonesia', sector: 'Keuangan' },
  { ticker: 'NISP', name: 'Bank OCBC NISP', sector: 'Keuangan' },
  { ticker: 'BNGA', name: 'Bank CIMB Niaga', sector: 'Keuangan' },
  { ticker: 'PNBN', name: 'Bank Pan Indonesia', sector: 'Keuangan' },
  { ticker: 'PWON', name: 'Pakuwon Jati', sector: 'Properti' },
  { ticker: 'BSDE', name: 'Bumi Serpong Damai', sector: 'Properti' },
  { ticker: 'CTRA', name: 'Ciputra Development', sector: 'Properti' },
  { ticker: 'SMRA', name: 'Summarecon Agung', sector: 'Properti' },
  { ticker: 'PANI', name: 'Pantai Indah Kapuk Dua', sector: 'Properti' },
  { ticker: 'PTPP', name: 'PP (Persero)', sector: 'Infrastruktur' },
  { ticker: 'WIKA', name: 'Wijaya Karya', sector: 'Infrastruktur' },
  { ticker: 'ADHI', name: 'Adhi Karya', sector: 'Infrastruktur' },
  { ticker: 'SCMA', name: 'Surya Citra Media', sector: 'Consumer' },
  { ticker: 'MNCN', name: 'Media Nusantara Citra', sector: 'Consumer' },
  { ticker: 'EMTK', name: 'Elang Mahkota Teknologi', sector: 'Teknologi' },
  { ticker: 'ERAA', name: 'Erajaya Swasembada', sector: 'Consumer' },
  { ticker: 'LPPF', name: 'Matahari Department Store', sector: 'Consumer' },
  { ticker: 'MYOR', name: 'Mayora Indah', sector: 'Consumer' },
  { ticker: 'CMRY', name: 'Cisarua Mountain Dairy', sector: 'Consumer' },
  { ticker: 'HMSP', name: 'H.M. Sampoerna', sector: 'Consumer' },
  { ticker: 'GGRM', name: 'Gudang Garam', sector: 'Consumer' },
  { ticker: 'AALI', name: 'Astra Agro Lestari', sector: 'Consumer' },
  { ticker: 'LSIP', name: 'PP London Sumatra', sector: 'Consumer' },
  { ticker: 'DSNG', name: 'Dharma Satya Nusantara', sector: 'Consumer' },
  { ticker: 'TAPG', name: 'Triputra Agro Persada', sector: 'Consumer' },
  { ticker: 'AVIA', name: 'Avia Avian', sector: 'Barang Baku' },
  { ticker: 'ARCI', name: 'Archi Indonesia', sector: 'Barang Baku' },
  { ticker: 'FILM', name: 'MD Entertainment', sector: 'Consumer' }
];

export const DEFAULT_IDX80 = [...DEFAULT_LQ45, ...DEFAULT_IDX80_EXTRA];

export const DEFAULT_CUSTOM_TICKERS = [
  'BBCA', 'BBRI', 'BMRI', 'TLKM', 'ASII',
  'ADRO', 'ANTM', 'BREN', 'PANI', 'ARCI'
];

export const MAX_UNIVERSE_TICKERS = 120;

export const UNIVERSE_LABELS = {
  lq45: 'LQ45',
  idx80: 'IDX80',
  custom: 'Custom'
};

export const IDX_STOCK_META_MAP = new Map(
  DEFAULT_IDX80.map((item) => [item.ticker, { name: item.name, sector: item.sector }])
);

export function normalizeTickerCode(raw) {
  const cleaned = String(raw || '')
    .trim()
    .toUpperCase()
    .replace(/\.JK$/i, '')
    .replace(/^IDX:/i, '')
    .replace(/[^A-Z0-9]/g, '');
  if (!/^[A-Z0-9]{1,8}$/.test(cleaned)) return '';
  return cleaned;
}

export function toYahooIdxSymbol(ticker) {
  const code = normalizeTickerCode(ticker);
  return code ? `${code}.JK` : '';
}

export function parseCustomTickerList(rawInput, maxCount = MAX_UNIVERSE_TICKERS) {
  const tokens = Array.isArray(rawInput)
    ? rawInput
    : String(rawInput || '').split(/[\s,;|/]+/);
  const seen = new Set();
  const out = [];
  for (const tok of tokens) {
    const code = normalizeTickerCode(tok);
    if (!code || seen.has(code)) continue;
    seen.add(code);
    out.push(code);
    if (out.length >= maxCount) break;
  }
  return out;
}

export function getStockMeta(ticker) {
  const code = normalizeTickerCode(ticker);
  const found = IDX_STOCK_META_MAP.get(code);
  return {
    ticker: code,
    name: found?.name || code,
    sector: found?.sector || 'Lainnya'
  };
}

export function resolveUniverseEntries(universeKey, universeConfig = null) {
  const key = ['lq45', 'idx80', 'custom'].includes(universeKey) ? universeKey : 'lq45';
  const cfgList = universeConfig && Array.isArray(universeConfig[key]) && universeConfig[key].length
    ? parseCustomTickerList(universeConfig[key])
    : null;

  let codes;
  if (cfgList && cfgList.length) {
    codes = cfgList;
  } else if (key === 'lq45') {
    codes = DEFAULT_LQ45.map((x) => x.ticker);
  } else if (key === 'idx80') {
    codes = DEFAULT_IDX80.map((x) => x.ticker);
  } else {
    codes = DEFAULT_CUSTOM_TICKERS.slice();
  }

  return codes.map((code) => getStockMeta(code));
}

export function buildInvestingSearchUrl(ticker) {
  const code = normalizeTickerCode(ticker);
  if (!code) return 'https://id.investing.com/stock-screener';
  return `https://id.investing.com/search/?q=${encodeURIComponent(code)}`;
}
