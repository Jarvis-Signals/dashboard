# Daily Trading Ideas — Folk Trader (v32 Firebase Edition — ADMIN)

Konfigurasi **Cloud Firestore + Firebase Auth** sudah terhubung ke project **`dti-folk-trader-72ee9`**.

## Ringkasan Konfigurasi
- `DATA_BACKEND`: `'firebase'`
- `FIREBASE_SDK_VERSION`: `'10.14.1'`
- Koleksi: `signals` (publik read-only, tulis khusus Admin) dan `recap` (khusus Admin)
- `YAHOO_PROXY_URL`: `https://dti-yahoo-proxy.jarvisfm-fund-id.workers.dev` (tetap sama, tidak diubah)
- `ADMIN_MODE`: `true`
- `SHEET_WEBAPP_URL`: `dipertahankan sementara untuk migrasi`
- `SHEET_ID`: `dipertahankan sementara untuk migrasi`
- Service Worker cache: `'dti-shell-v43'` (dengan `'./js/firebase-client.js'` di `CORE_ASSETS`)

## Checklist Sebelum Deploy
1. Pastikan **Cloud Firestore** sudah dibuat di lokasi `asia-southeast2` (Jakarta) atau `asia-southeast1` (Singapore).
2. Buka file `firestore.rules` (`ADMIN_UID` sudah terisi `Wj8Pqb0qqlZYWPorQAvVzMRg6p02`), tempel isinya ke tab **Firestore Database → Rules** lalu klik **Publish**.
3. Daftarkan domain hosting dashboard Admin Anda di **Authentication → Settings → Authorized domains** (tanpa `https://` dan tanpa garis miring di akhir).
4. Setelah deploy & membuka dashboard Admin, klik ikon **database** di header → **Login Admin** → klik **Import Google Sheets → Firestore** untuk migrasi satu klik. Simpan Google Sheets lama sebagai cadangan beberapa hari sampai semua data tervalidasi.

## Pengujian Lokal
Jangan buka `index.html` lewat `file://`. Jalankan lewat server HTTP lokal, misalnya VS Code **Live Server** atau `npx serve .` di `http://localhost`.
