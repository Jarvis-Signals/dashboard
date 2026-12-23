const CACHE_NAME = 'dti-shell-v40';

const CORE_ASSETS = [
  './',
  './index.html',
  './kalkulator.html',
  './manifest.webmanifest',
  './css/styles.css',
  './css/calculator.css',
  './js/config.js',
  './js/utils.js',
  './js/api.js',
  './js/pwa.js',
  './js/perf-chart.js',
  './js/app.js',
  './js/calculator.js'
];

const OPTIONAL_ASSETS = [
  './assets/logo.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/apple-touch-icon.png'
];

function fetchFresh(requestOrUrl) {
  const targetUrl = typeof requestOrUrl === 'string' ? requestOrUrl : requestOrUrl.url;
  return fetch(
    new Request(targetUrl, {
      cache: 'no-cache',
      credentials: 'same-origin'
    })
  );
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      await Promise.all(
        CORE_ASSETS.map(async (asset) => {
          const response = await fetchFresh(asset);
          if (!response || !response.ok) {
            throw new Error(`Gagal cache aset inti: ${asset}`);
          }
          await cache.put(asset, response);
        })
      );
      await Promise.allSettled(
        OPTIONAL_ASSETS.map(async (asset) => {
          const response = await fetchFresh(asset);
          if (response && response.ok) {
            await cache.put(asset, response);
          }
        })
      );
    }).then(() => self.skipWaiting())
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

  try {
    const response = await fetchFresh(request);
    if (response && response.ok && response.type === 'basic') {
      // Cache selalu di bawah URL request asli agar navigasi antar halaman
      // (index.html vs kalkulator.html) tidak saling menimpa.
      await cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
    if (cached) return cached;

    if (fallbackKey) {
      const fallback = await cache.match(fallbackKey);
      if (fallback) return fallback;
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
    const fallback = url.pathname.endsWith('/kalkulator.html')
      ? './kalkulator.html'
      : './index.html';
    event.respondWith(networkFirst(request, fallback));
    return;
  }

  event.respondWith(networkFirst(request));
});
