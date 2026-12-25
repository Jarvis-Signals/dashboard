# Daily Trading Ideas — Folk Trader v1.4.0 (Firebase Edition — ADMIN)

Konfigurasi **Cloud Firestore + Firebase Auth** sudah terhubung ke project **`dti-folk-trader-72ee9`**.

## Ringkasan Konfigurasi
- `DATA_BACKEND`: `'firebase'`
- `FIREBASE_SDK_VERSION`: `'10.14.1'`
- Koleksi: `signals` (publik read-only, tulis khusus Admin) dan `recap` (khusus Admin)
- `YAHOO_PROXY_URL`: `https://dti-yahoo-proxy.jarvisfm-fund-id.workers.dev` (tetap sama, tidak diubah)
- `ADMIN_MODE`: `true`
- `SHEET_WEBAPP_URL`: `dipertahankan sementara untuk migrasi`
- `SHEET_ID`: `dipertahankan sementara untuk migrasi`
- Versi aplikasi: `CONFIG.APP_VERSION = '1.4.0'`
- Service Worker cache: `'dti-shell-v1.4.0'` (dengan `'./js/firebase-client.js'` di `CORE_ASSETS`)


## Pembaruan v1.3.0 (Mapping Idea TP/SL + Auto-Cek Per Ide)
- Penambahan status hasil (`Active`, `Target Hit`, `Stoploss Hit`, `BE`, `Invalid`), filter status, ringkasan Winrate TP/SL, dan node riwayat hasil di halaman detail Mapping Idea.
- Khusus Admin: update status manual (modal cepat & composer), toggle `Auto-Cek TP/SL` per ide (default `OFF`), saklar global jeda auto-cek, dan banner konfirmasi saat Admin membuka halaman via `YAHOO_PROXY_URL`.
- Tidak memerlukan perubahan `firestore.rules` maupun `worker/yahoo-proxy.js`.

## Checklist Sebelum Deploy
1. Pastikan **Cloud Firestore** sudah dibuat di lokasi `asia-southeast2` (Jakarta) atau `asia-southeast1` (Singapore).
2. Buka file `firestore.rules` (`ADMIN_UID` sudah terisi `Wj8Pqb0qqlZYWPorQAvVzMRg6p02`), tempel isinya ke tab **Firestore Database → Rules** lalu klik **Publish**.
3. Daftarkan domain hosting dashboard Admin Anda di **Authentication → Settings → Authorized domains** (tanpa `https://` dan tanpa garis miring di akhir).
4. Setelah deploy & membuka dashboard Admin, klik ikon **database** di header → **Login Admin** → klik **Import Google Sheets → Firestore** untuk migrasi satu klik. Simpan Google Sheets lama sebagai cadangan beberapa hari sampai semua data tervalidasi.

## Pengujian Lokal
Jangan buka `index.html` lewat `file://`. Jalankan lewat server HTTP lokal, misalnya VS Code **Live Server** atau `npx serve .` di `http://localhost`.

## Perbaikan v32.1 (Hotfix Multi-TP Loop & Kedip Kartu)
- **`js/utils.js`**: Membatasi validasi *legacy* `targetLevel !== tpNum` di `isArchivedRecordCompatible()` hanya untuk catatan lama tanpa `tp2Level`/`tp3Level`, sehingga sinyal multi-TP (`TP 2`/`TP 3`) tidak lagi terus dianggap tidak cocok dan memicu infinite loop dengan listener `onSnapshot`.
- **`js/firebase-client.js`**: Melewati penulisan ulang `{ Tab, Status, updatedAt }` ke koleksi `signals` pada `sync_hits_batch` / `sync_hit` bila status dan tab mentah di Firestore sudah sama.
- **`js/app.js`**:
  - Toast TP menampilkan label dan harga target akhir yang benar (mis. `TP 3 4,000`, bukan `TP 2000`) dan menggunakan format harga konsisten.
  - Tidak memunculkan ulang toast `hit TP`/`hit SL` atau auto-sync bila status/tab di backend sudah tertutup (`Archived`/`Stoploss`).
  - Wording toast recap menyesuaikan backend (`koleksi recap` untuk Firestore, `tab Recap` untuk Google Sheets) dan memakai nama ticker yang benar-benar tersinkron.
  - Menghapus `loading="lazy"` + mengubah `decoding="sync"` pada logo kartu serta memoize `lastCardsMarkup` di `renderIdeas()` agar kartu/logo tidak berkedip saat snapshot tidak berubah.
- **`css/styles.css`**: Menyembunyikan teks `alt` terpotong saat gambar logo masih dimuat (`color: transparent; font-size: 0;`).
- **`sw.js`**: Menaikkan `CACHE_NAME` ke `dti-shell-v44` (diperbarui ke `dti-shell-v45` pada v32.2).

## Pembaruan v32.2
- **`sw.js`**: Menaikkan `CACHE_NAME` ke `dti-shell-v45` agar sinkron dengan paket User v32.2. Seluruh perbaikan v32.1 (`utils.js`, `firebase-client.js`, `app.js`, `styles.css`) tetap utuh.


## Pembaruan v32.4
- **`index.html`**: Menambahkan input pencarian ticker (`#tickerSearchInput` + `#clearTickerSearchBtn`), filter bulan dinamis (`#monthFilterSelect` khusus tab `Archived`/`Stoploss`), dan 5 opsi baru pada `#activeSortSelect` (`nearest_entry`, `nearest_tp`, `nearest_sl`, `highest_rr`, `highest_pnl`).
- **`js/utils.js`**: Memperluas `ACTIVE_SORT_MODES` (7 mode), memperbarui `getActiveSignalSortMetrics` & `sortActiveSignalEntries`, serta menambahkan helper `getSignalMonthKeyWIB`, `formatMonthKeyLabel`, dan `collectUniqueMonthKeys` (zona waktu WIB +07:00).
- **`js/app.js`**: Menambahkan `searchQuery` & `monthFilter` pada state, pipeline filter berurutan (tab → watchlist → status Active → bulan Archived/Stoploss → substring `Ticker`/`YahooSymbol`), debounce 150ms, tampilan kosong kontekstual, dan tombol `Reset Filter`.
- **`css/styles.css`**: Styling responsif dark/light theme untuk search bar, filter bulan, dan empty state.
- **`sw.js`**: Menaikkan `CACHE_NAME` ke `dti-shell-v46`.

## Pembaruan v32.4
- **`js/utils.js`**: Menambahkan `autoBepActive`, `effectiveSl`, `distanceToEffectiveSlPct`, `distanceToEntryPct`, objek `ladder` (`minPrice`, `maxPrice`, `slPct`, `origSlPct`, `bepPct`, `entryPct`, `pricePct`, `tpMarkersPct`, `finalTpPct`, mendukung pembalikan sumbu untuk setup Short), serta `distanceLabel` & `distanceMeta` (termasuk status menunggu konfirmasi 1 tick BEI seperti `Uji SL (0.0%)` dan `Uji TP 1`). Sorting cerdas (`getActiveSignalSortMetrics`) kini langsung memakai nilai tersebut.
- **`js/app.js` & `css/styles.css`**: Merender visual ladder horizontal `SL ── Harga ── Entry ── TP` lengkap dengan penanda vertikal, dot harga live, baris dua label % jarak berdampingan, dan kelas warna kondisional (merah/amber dekat SL `< 1.5%`, hijau dekat TP, biru dekat Entry, animasi pulse halus saat uji 1 tick).
- **`sw.js`**: Menaikkan `CACHE_NAME` ke `dti-shell-v47`.


## Pembaruan v32.5 (AutoBEP / Trailing Breakeven Multi-TP)
- **`index.html` & `js/app.js`**: Checkbox `#inputAutoBEP` pada `#addSignalForm` (aktif otomatis saat `TP 2` atau `TP 3` diisi), banner `🛡️ Proteksi BEP @ ...` saat TP 1 tercapai, badge `Closed BEP` (amber) terpisah dari `Hit Stoploss`, dukungan `Closed BEP` & `Proteksi BEP` di chart modal, Share Card PNG, Share Chart PNG, serta pemisahan `TP • BEP • Full SL` pada Winrate Panel.
- **`js/utils.js`**: Evaluasi candle kronologis bebas look-ahead (`tp1Reached` aktif mulai candle berikutnya setelah TP 1 hit, dan mendukung `EffectiveAvg` multi-buy), proteksi `isArchivedRecordCompatible()`, `StatusLocked`, & `buildManualResult()` untuk `hitReason === 'BEP'`, serta pemisahan `bepCount` & `decisiveClosed` di `calculateWinrateStats()`.
- **`js/perf-chart.js`**: Sinyal `Closed BEP` dicatat `0%` pada kurva performa kumulatif.
- **`js/firebase-client.js`**: Menyimpan & menyinkronkan `AutoBEP` beserta metadata closed (`HitReason`, `HitTargetLabel`, `TargetLevel`, `HitPrice`, `EffectiveAvg`, `HitAt`) ke dokumen `signals` & `recap` (termasuk kolom ekspor CSV dan pembersihan saat `reopen`).
- **`css/styles.css`**: Style `.idea-card--bep`, `.bep-banner`, `.winrate-bar-bep`, `.legend-dot.is-bep`, `.ladder-dot.is-bep`, `.ladder-marker--bep` (`height: 15px`), `.auto-bep-check.is-disabled`, `.form-hint`.
- **`sw.js`**: Menaikkan `CACHE_NAME` ke `dti-shell-v48`.

## Pembaruan v1.3.1
- Nama PWA saat instalasi diubah menjadi **`Dashboard FTA`** (`manifest.webmanifest`, `apple-mobile-web-app-title`, `application-name`).
- Pembaruan PWA kini sepenuhnya **manual** (menghapus auto `skipWaiting()` di `sw.js`, reload hanya setelah tombol **Muat Ulang** ditekan, serta integrasi banner update + tombol **Cek Update** di `index`, `kalkulator`, dan `mappingidea`).
- `CONFIG.APP_VERSION`: `'1.3.1'`, `CACHE_NAME`: `'dti-shell-v1.4.0'`, `CONFIG.DISCLAIMER_VERSION`: tetap `'1.0'`.

## Pembaruan v1.4.0 (Screener Teknikal Saham IDX — MVP Kurasi)
- Halaman baru `./screener` (`screener.html`, `css/screener.css`, `js/screener-engine.js`, `js/screener.js`).
- Daftar kurasi 80 emiten likuid di `data/idx-universe.json` (Core 40 / Likuid 40) + fitur **Cek 1 Ticker Bebas** (on-demand via `YAHOO_PROXY_URL`).
- Snapshot `data/screener-idx.json` awalnya `pending` (tanpa harga palsu); dapat diisi via `node scripts/update-screener.mjs`, GitHub Actions `.github/workflows/update-screener.yml`, atau tombol **Scan Kurasi** di browser (+ **Export JSON** khusus Admin).
- Tidak mengubah `admin/firestore.rules` maupun `worker/yahoo-proxy.js`.
