const CACHE_NAME = 'dti-shell-v1.4.0-patch8';

const CORE_ASSETS = [
  './',
  './kalkulator',
  './mappingidea',
  './screener',
  './manifest.webmanifest',
  './css/styles.css',
  './css/calculator.css',
  './css/mapping-idea.css',
  './css/screener.css',
  './css/tour.css',
  './js/config.js',
  './js/utils.js',
  './js/api.js',
  './js/firebase-client.js',
  './js/pwa.js',
  './js/disclaimer.js',
  './js/tour.js',
  './js/perf-chart.js',
  './js/app.js',
  './js/calculator.js',
  './js/mapping-idea-firebase.js',
  './js/mapping-idea.js',
  './js/idx-universe.js',
  './js/technicals.js',
  './js/screener-firebase.js',
  './js/screener.js'
];

const OPTIONAL_ASSETS = [
  './assets/logo.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

function fetchFresh(requestOrUrl, redirect = 'follow') {
  const targetUrl = typeof requestOrUrl === 'string' ? requestOrUrl : requestOrUrl.url;
  return fetch(
    new Request(targetUrl, {
      cache: 'no-cache',
      credentials: 'same-origin',
      redirect
    })
  );
}

async function stripRedirect(response) {
  if (!response || !response.redirected) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-encoding');
  headers.delete('content-length');
  headers.delete('transfer-encoding');
  const isNullBody = [101, 204, 205, 304].includes(response.status);
  const body = isNullBody ? null : await response.blob();
  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        CORE_ASSETS.map(async (asset) => {
          const rawResponse = await fetchFresh(asset, 'follow');
          if (!rawResponse || !rawResponse.ok) {
            throw new Error(`Gagal cache aset inti: ${asset}`);
          }
          const cleanResponse = await stripRedirect(rawResponse);
          await cache.put(asset, cleanResponse);
        })
      );
      await Promise.allSettled(
        OPTIONAL_ASSETS.map(async (asset) => {
          const rawResponse = await fetchFresh(asset, 'follow');
          if (rawResponse && rawResponse.ok) {
            const cleanResponse = await stripRedirect(rawResponse);
            await cache.put(asset, cleanResponse);
          }
        })
      );
    })
    // Jangan panggil self.skipWaiting() otomatis agar PWA tidak restart/reload sendiri.
    // Aktivasi menunggu user/admin menekan "Muat Ulang" (pesan SKIP_WAITING)
    // atau saat semua tab aplikasi ditutup lalu dibuka kembali.
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((key) => key.startsWith('dti-shell-') && key !== CACHE_NAME)
            .map((key) => caches.delete(key))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function networkFirst(request, fallbackKey) {
  const cache = await caches.open(CACHE_NAME);
  const isNavigate = request.mode === 'navigate';

  try {
    // Gunakan redirect: 'manual' pada navigasi agar redirect clean-URL (mis. /kalkulator.html -> /kalkulator
    // di Cloudflare Workers/Pages) diteruskan sebagai opaqueredirect dan tidak memicu ERR_FAILED.
    const rawResponse = await fetchFresh(request, isNavigate ? 'manual' : 'follow');

    if (isNavigate && rawResponse && rawResponse.type === 'opaqueredirect') {
      return rawResponse;
    }

    if (rawResponse && rawResponse.ok && rawResponse.type === 'basic') {
      // Bersihkan flag redirected sebelum masuk cache agar fallback offline navigasi selalu valid.
      const cleanResponse = await stripRedirect(rawResponse);
      // Cache selalu di bawah URL request asli agar navigasi antar halaman
      // (./ vs ./kalkulator vs ./mappingidea vs ./screener) tidak saling menimpa.
      await cache.put(request, cleanResponse.clone());
      return cleanResponse;
    }

    return rawResponse && rawResponse.redirected ? await stripRedirect(rawResponse) : rawResponse;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: isNavigate });
    if (cached) {
      return isNavigate && cached.redirected ? await stripRedirect(cached) : cached;
    }

    if (fallbackKey) {
      const fallback = await cache.match(fallbackKey);
      if (fallback) {
        return isNavigate && fallback.redirected ? await stripRedirect(fallback) : fallback;
      }
    }

    return new Response('Offline — buka kembali saat terhubung ke internet.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  // Abaikan domain eksternal (Yahoo Finance proxy, jsDelivr, Google Sheets, Fonts, logo emiten)
  // Cache sinyal & harga offline ditangani di localStorage oleh js/app.js
  if (url.origin !== self.location.origin) return;

  // Jangan pernah cache sw.js agar pengecekan update selalu segar
  if (url.pathname.endsWith('/sw.js')) return;

  if (request.mode === 'navigate') {
    const normalizedPath = url.pathname.replace(/\/+$/, '');
    const isCalcPage =
      normalizedPath.endsWith('/kalkulator') ||
      normalizedPath.endsWith('/kalkulator.html');
    const isMappingPage =
      normalizedPath.endsWith('/mappingidea') ||
      normalizedPath.endsWith('/mappingidea.html');
    const isScreenerPage =
      normalizedPath.endsWith('/screener') ||
      normalizedPath.endsWith('/screener.html');
    const fallback = isCalcPage
      ? './kalkulator'
      : isMappingPage
        ? './mappingidea'
        : isScreenerPage
          ? './screener'
          : './';
    event.respondWith(networkFirst(request, fallback));
    return;
  }

  event.respondWith(networkFirst(request));
});
