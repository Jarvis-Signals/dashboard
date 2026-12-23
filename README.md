# Daily Trading Ideas — Folk Trader (Yahoo Finance Edition)

Aplikasi web & **PWA (Progressive Web App)** responsif yang mengambil data harga & grafik OHLCV dari **Yahoo Finance (`v8/finance/chart`)**, dirender dengan **Lightweight Charts v5** (candlestick + volume + garis Entry/TP/SL), memisahkan otomatis sinyal **`Target Archived`** ke tab **Archived** dan **`Stoploss Hit`** ke tab **Stoploss**, serta menampilkan **statistik Winrate Hit Archived vs Stoploss**.

## Fitur Utama
- **Pemisahan Tab Otomatis (`Active` / `Archived` / `Stoploss`)**:
  - **`Active`**: hanya menampilkan sinyal yang masih berjalan (`Ongoing`).
  - **`Archived`**: khusus sinyal yang telah menyentuh Take Profit (**`Target Archived`**).
  - **`Stoploss`**: khusus sinyal yang telah menyentuh Stop Loss (**`Stoploss Hit`**).
- **Statistik Winrate Hit Archived & Stoploss**:
  - Panel **Winrate Performance** otomatis menghitung **`Winrate = Hit Archived ÷ (Hit Archived + Stoploss)`**, lengkap dengan bar rasio hijau/merah.
  - Menampilkan jumlah & persentase **Hit Archived (TP)**, **Stoploss (SL)**, **Ongoing**, rata-rata target **Avg TP / Avg SL**, akumulasi **Net %**, dan **Profit Factor (PF)** berdasarkan level rencana `Entry → TP/SL`.
  - Kartu statistik **Hit Archived**, **Stoploss**, dan **Ongoing** bisa diklik langsung untuk berpindah tab, serta otomatis mengikuti filter **★ Watchlist**.
- **Data Harga Live Yahoo Finance**: otomatis mengubah ticker IDX seperti `ADRO` → `ADRO.JK`, serta mendukung saham US `AAPL`, indeks `^JKSE`, komoditas `GC=F`, dan kripto `BTC-USD`.
- **Chart Candlestick Yahoo Finance Interaktif**: timeframe `1D`, `5D`, `1M`, `3M`, `6M`, `1Y`, bar volume, readout OHLC crosshair, garis horizontal `Entry` / `TP` / `SL`, plus tautan langsung ke Yahoo Finance.
- **Share Chart Dialog (v29)**: ikon **Share chart** di header modal grafik membuka dialog pratinjau canvas (`2×` Retina) dengan toggle **`Indicators`** (tersimpan di `localStorage` `dti_share_chart_indicators` — menampilkan/menyembunyikan level trading plan, volume, dan garis `Entry/Buy/Avg/TP/SL` via render *offscreen* Lightweight Charts v5 tanpa mengubah chart utama) serta 3 aksi **`Save PNG`**, **`Copy image`** (clipboard PNG + fallback unduh), dan **`Share…`** (Web Share API file + fallback otomatis).
- **Sinkronisasi Otomatis Tab `Signals` & `Recap` (`Code.gs` v19)**: tab **`Signals`** tetap menjadi sumber data utama (baris tidak pernah dihapus saat TP/SL hit), dan tab **`Recap`** otomatis dibuat & diisi (deduplikasi, lengkap `EffectiveAvg`, `TargetLevel`, `HitPrice`, `ReturnPct`, `HitAt`, `HitReason`) setiap kali sinyal menjadi **`Target Archived`** atau **`Hit Stoploss`**. Dilengkapi menu Google Sheets **Folk Trader → Sinkronkan Semua TP/SL ke Recap** dan dukungan reset ke `Ongoing`.
- **Tombol `+` Buat Target Sinyal (Khusus Dashboard Admin)**: pada paket admin ini `ADMIN_MODE: true` di `js/config.js` mengaktifkan tombol `+`, modal input (termasuk pemilih rentang tanggal **Periode** format `dd/mm/yyyy - dd/mm/yyyy` dengan tombol **Reset**), dan tombol hapus sinyal custom. Ubah ke `ADMIN_MODE: false` untuk tampilan user biasa agar fitur admin disembunyikan dan dihapus dari DOM.
- **Opsional Google Sheets (+ Buy 2 & Buy 3 / Averaging Down)**: isi `SHEET_ID` di `js/config.js` jika ingin menyinkronkan daftar sinyal dari Google Sheet (serta opsional `SHEET_WEBAPP_URL` untuk menulis sinyal baru dari tombol `+` Admin ke Google Sheets) (nilai `Tab` lama seperti `History` atau `History / SL` tetap otomatis dipetakan ke tab **`Stoploss`**). Cukup tambahkan kolom opsional **`Buy2`**, **`Buy3`** (plus opsional `Buy2Label`, `Buy3Label`) tanpa perlu kolom lot: kartu sinyal & Winrate otomatis memakai **Avg Terisi** (hanya tahap Buy yang tersentuh harga), chart menampilkan garis `Buy 1–3` & `Avg`, dan tombol kalkulator langsung membuka tab **Average Down** terisi bobot default **`1:1:1`** + harga live + tombol preset **`1:1:1` / `1:2:2` / `2:3:5`**.
- **Kalkulator Saham (`kalkulator.html`)**: 6 tab interaktif — **Profit & Loss**, **Average Down** (baris dinamis + simulasi floating P/L), **Money Management** (position sizing berbasis risiko % & buying power), **Target & TP** (pembulatan otomatis ke **fraksi harga BEI** + tabel skenario), **Risk Reward** (bar rasio + minimal winrate), dan **Dividen** (0% / 10%). Terintegrasi tema gelap/terang, tombol pintas di header & setiap kartu sinyal (auto-prefill Entry/TP/SL), penyimpanan preferensi `localStorage`, serta 100% offline-ready tanpa CDN eksternal.
- **Validasi Jam Buka Bursa IDX (09:00 WIB) untuk Hit Entry / TP / SL (v24 Strict)**: sinyal saham IDX mengevaluasi hit **Entry (Buy 1)**, **Buy 2/3**, **TP**, dan **SL** tepat sejak **09:00 WIB** (`IDX_MARKET_OPEN_HOUR_WIB` / `IDX_MARKET_OPEN_MINUTE_WIB` di `js/config.js`). Mendukung fallback tanggal awal dari kolom **`Period`** saat `StartDate` kosong, format **`DD/MM/YY`** & **`DD-Des-YYYY`** (termasuk `Mulai`/`Sejak`), clamp jam eksplisit `< 09:00 WIB` ke `09:00 WIB`, serta validasi ketat `dti_buy_hits_yf` yang menolak `hitAt` kosong/sebelum `09:00 WIB`.
- **Logo Emiten Otomatis (Stockbit)**: otomatis membaca `https://assets.stockbit.com/logos/companies/<TICKER>.png` sesuai ticker IDX / `IHSG` (misal update ticker ke `BBCA` otomatis memuat `BBCA.png`) tanpa wajib mengisi kolom `LogoURL`, termasuk fallback ke inisial jika gambar tidak tersedia.
- **Grafik Cumulative Signal vs IHSG (`js/perf-chart.js`)**: membandingkan kurva kumulatif **Signal** vs **IHSG (`^JKSE`)** lengkap dengan nilai **Alpha**, rentang waktu `1W`, `1M`, `3M`, `YTD`, `1Y`, `All`, metode hitung **`Sum %`** vs **`Compound`**, opsi **`+ Floating`** (menyertakan sinyal aktif), toggle seri pada legenda, serta tombol **Minimize/Tampilkan** yang tersimpan di `localStorage`.
- **Urutan Kartu Sinyal Berdasarkan Tanggal Dibuat (v28)**: kontrol **Urut** tampil di semua tab (**`Active`**, **`Archived`**, dan **`Stoploss`**; chip status `Semua / Ongoing / Hold` tetap khusus tab `Active`) dan mengurutkan kartu murni berdasarkan tanggal dibuat (`createdAt` sinyal custom → `StartDate` / `Tanggal` / `Created_At` → fallback tanggal awal `Period`; sinyal tanpa tanggal ditaruh paling bawah, tie-breaker urutan asli Sheet), dengan pilihan **`Terbaru`** (default) dan **`Terlama`** (tersimpan di `localStorage` `dti_active_sort_yf`).
- **Tanda `✓ Hit` Area Buy**: menandai otomatis tahap **`Buy 1 / Entry`**, **`Buy 2`**, dan **`Buy 3`** saat tersentuh harga, lengkap dengan highlight kartu dan penyimpanan di `localStorage`.
- **Validasi Hit Entry, TP & SL 1 Tick (v30)**: di `js/config.js` aktif `ENTRY_REQUIRE_BREAK_ONE_TICK: true`, `TP_REQUIRE_BREAK_ONE_TICK: true`, dan `SL_REQUIRE_BREAK_ONE_TICK: true`. Untuk saham IDX sesuai fraksi harga BEI: **Entry (`Buy 1/2/3`)** baru `✓ Hit` jika harga **menembus 1 tick di bawah area Entry** (`low <= Entry - 1 tick`), **TP (`TP 1/2/3`)** baru hit jika harga **menembus 1 tick di atas area TP** (`high >= TP + 1 tick`), dan **SL** baru **`Hit Stoploss`** jika harga **menembus 1 tick di bawah area SL** (`low <= SL - 1 tick`); untuk saham non-IDX wajib `<` / `>` ketat.
- **Copy Plan (Teks & Signal Card PNG)**: tombol **`Copy Plan ▾`** (atau ikon **`Copy`** di footer khusus kartu ber-`ActionURL`) membuka menu 2 pilihan — **Copy Text** (ringkasan teks plan) dan **Copy Signal Card** (render kartu PNG tajam via Canvas 2D lokal mengikuti tema gelap/terang lengkap dengan logo emiten Stockbit via proxy CORS Cloudflare Worker, tanpa sub-teks `XXXX.JK`, logo **Folk Trader**, & timestamp salin WIB; otomatis fallback unduh PNG jika browser membatasi clipboard gambar).
- **Siap PWA & Offline**: Service Worker (`dti-shell-v41`, `skipWaiting` + `cache: 'no-cache'`), cache harga offline di `localStorage`, tombol Install, panduan iOS Safari, dan branding **Folk Trader (`Powered Folk Trader 2026`)**.

## Struktur Folder
```text
├── index.html
├── kalkulator.html
├── manifest.webmanifest
├── sw.js
├── .nojekyll
├── .gitignore
├── assets/logo.png
├── icons/
│   ├── apple-touch-icon.png
│   ├── icon-192.png
│   ├── icon-512.png
│   └── icon-maskable-512.png
├── css/
│   ├── styles.css
│   └── calculator.css
├── js/
│   ├── config.js
│   ├── utils.js
│   ├── api.js
│   ├── pwa.js
│   ├── perf-chart.js
│   ├── app.js
│   └── calculator.js
├── worker/yahoo-proxy.js     # Proxy CORS Yahoo Finance & Logo Stockbit (Cloudflare Worker)
└── tools/generate-icons.html
```

## Cara Mengaktifkan Live Yahoo Finance (2 Menit, Gratis)
Endpoint `query1.finance.yahoo.com/v8/finance/chart` tidak mengizinkan CORS langsung dari browser, jadi gunakan **Cloudflare Worker** gratis yang sudah disediakan:

1. Login ke [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create → Create Worker**.
2. Beri nama worker (misal `dti-yahoo-proxy`) → klik **Deploy** → klik **Edit code**.
3. Hapus kode bawaan, tempel seluruh isi **`worker/yahoo-proxy.js`**, lalu klik **Save and Deploy**.
4. Salin URL Worker Anda (`https://dti-yahoo-proxy.USERNAME.workers.dev`).
5. Buka **`js/config.js`** lalu tempel ke `YAHOO_PROXY_URL`.
6. *(Opsional)* Naikkan `CACHE_NAME` di `sw.js` saat merilis update berikutnya, lalu push ke GitHub Pages.

> **Catatan:** Selama `YAHOO_PROXY_URL` belum diisi, aplikasi berjalan dalam **Mode Demo** menggunakan data simulasi (`ADRO` → **Archived**, `ARCI` → **Stoploss**, `MBMA` & `AALI` → **Active**, **Winrate 50.0%**) agar seluruh alur langsung bisa dicoba.

---
Powered **Folk Trader** 2026
