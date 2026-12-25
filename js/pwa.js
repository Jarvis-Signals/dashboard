/**
 * Modul PWA: registrasi Service Worker, prompt install (Chromium),
 * panduan Add to Home Screen (iOS/iPadOS), dan pembaruan manual (tanpa auto-reload).
 */

const AUTO_CHECK_COOLDOWN_MS = 30 * 60 * 1000;

let pwaInitialized = false;
let deferredPrompt = null;
let waitingWorker = null;
let swRegistration = null;
let isReloading = false;
let userRequestedUpdate = false;
let isCheckingUpdate = false;
let lastCheckAt = 0;
let applyFallbackTimer = null;
const trackedWorkers = new WeakSet();

function isStandaloneMode() {
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    window.navigator.standalone === true
  );
}

function isEmbeddedInIframe() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function isIOSDevice() {
  const ua = window.navigator.userAgent || '';
  return (
    /iphone|ipad|ipod/i.test(ua) ||
    (window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1)
  );
}

function canRegisterServiceWorker() {
  if (!('serviceWorker' in navigator)) return false;
  const host = window.location.hostname;
  return (
    window.isSecureContext ||
    host === 'localhost' ||
    host === '127.0.0.1'
  );
}

export function initPWA({ showToast, onModalChange, onBannerChange } = {}) {
  if (pwaInitialized) return;
  pwaInitialized = true;

  const installBtn = document.getElementById('installBtn');
  const updateBanner = document.getElementById('updateBanner');
  const updateBannerText =
    document.getElementById('updateBannerText') ||
    updateBanner?.querySelector('span') ||
    null;
  const reloadAppBtn = document.getElementById('reloadAppBtn');
  const dismissUpdateBtn = document.getElementById('dismissUpdateBtn');
  const checkUpdateBtns = Array.from(document.querySelectorAll('[data-check-update]'));
  const iosInstallModal = document.getElementById('iosInstallModal');
  const closeIosInstallBtn = document.getElementById('closeIosInstallBtn');

  const notify = (msg) => {
    if (typeof showToast === 'function') showToast(msg);
  };

  const syncLock = () => {
    if (typeof onModalChange === 'function') onModalChange();
  };

  const syncBanner = () => {
    if (typeof onBannerChange === 'function') onBannerChange();
  };

  const openIosModal = () => {
    if (!iosInstallModal) return;
    iosInstallModal.classList.add('open');
    syncLock();
  };

  const closeIosModal = () => {
    if (!iosInstallModal) return;
    iosInstallModal.classList.remove('open');
    syncLock();
  };

  const showUpdateBanner = (worker, message = 'Versi baru aplikasi tersedia.') => {
    waitingWorker = worker;
    if (updateBannerText) updateBannerText.textContent = message;
    if (reloadAppBtn) {
      reloadAppBtn.disabled = false;
      reloadAppBtn.textContent = 'Muat Ulang';
    }
    if (updateBanner) {
      updateBanner.hidden = false;
      syncBanner();
    }
  };

  const hideUpdateBanner = () => {
    if (updateBanner) {
      updateBanner.hidden = true;
      syncBanner();
    }
  };

  const setCheckButtonsState = (busy) => {
    checkUpdateBtns.forEach((btn) => {
      if (!btn.dataset.defaultLabel) btn.dataset.defaultLabel = btn.textContent.trim();
      btn.disabled = busy;
      btn.textContent = busy ? 'Mengecek...' : btn.dataset.defaultLabel;
    });
  };

  const standalone = isStandaloneMode();
  const inIframe = isEmbeddedInIframe();
  const ios = isIOSDevice();

  if (installBtn && !standalone && !inIframe) {
    if (ios) {
      installBtn.hidden = false;
      installBtn.title = 'Pasang di Layar Utama iPhone / iPad';
    }

    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredPrompt = event;
      installBtn.hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      installBtn.hidden = true;
      notify('Aplikasi berhasil dipasang!');
    });

    installBtn.addEventListener('click', async () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        const choice = await deferredPrompt.userChoice;
        deferredPrompt = null;
        if (choice.outcome === 'accepted') {
          installBtn.hidden = true;
        }
        return;
      }

      if (ios) {
        openIosModal();
      }
    });
  }

  closeIosInstallBtn?.addEventListener('click', closeIosModal);
  iosInstallModal?.addEventListener('click', (event) => {
    if (event.target === iosInstallModal) closeIosModal();
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && iosInstallModal?.classList.contains('open')) {
      closeIosModal();
    }
  });

  reloadAppBtn?.addEventListener('click', () => {
    if (isReloading) return;
    userRequestedUpdate = true;

    if (reloadAppBtn) {
      reloadAppBtn.disabled = true;
      reloadAppBtn.textContent = 'Memuat ulang...';
    }

    const targetWorker = waitingWorker || swRegistration?.waiting || null;
    if (targetWorker && targetWorker.state !== 'redundant') {
      if (targetWorker.state === 'activated') {
        isReloading = true;
        window.location.reload();
        return;
      }

      targetWorker.postMessage({ type: 'SKIP_WAITING' });

      // Fallback hanya setelah user/admin sendiri menekan "Muat Ulang"
      clearTimeout(applyFallbackTimer);
      applyFallbackTimer = setTimeout(() => {
        if (!isReloading) {
          isReloading = true;
          window.location.reload();
        }
      }, 4000);
    } else {
      isReloading = true;
      window.location.reload();
    }
  });

  dismissUpdateBtn?.addEventListener('click', hideUpdateBanner);

  if (!canRegisterServiceWorker()) return;

  checkUpdateBtns.forEach((btn) => {
    btn.hidden = false;
  });

  const trackInstallingWorker = (worker) => {
    if (!worker || trackedWorkers.has(worker)) return;
    trackedWorkers.add(worker);

    worker.addEventListener('statechange', () => {
      if (worker.state === 'installed' && navigator.serviceWorker.controller) {
        showUpdateBanner(worker);
      }
    });
  };

  let hasController = Boolean(navigator.serviceWorker.controller);

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    const isInitialClaim = !hasController;
    hasController = true;

    // Instalasi pertama kali tidak perlu reload atau banner
    if (isInitialClaim) return;

    // Reload hanya pada tab tempat user/admin menekan tombol "Muat Ulang"
    if (userRequestedUpdate && !isReloading) {
      clearTimeout(applyFallbackTimer);
      isReloading = true;
      window.location.reload();
      return;
    }

    // Jika tab lain yang memicu update, jangan paksa tab ini reload
    waitingWorker = null;
    showUpdateBanner(null, 'Pembaruan telah aktif. Muat ulang manual saat Anda siap.');
  });

  const waitForInstallingOutcome = (worker, timeoutMs = 8000) =>
    new Promise((resolve) => {
      let settled = false;
      const done = (result) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      };
      const timer = setTimeout(() => done('timeout'), timeoutMs);

      if (worker.state === 'installed') return done('installed');
      if (worker.state === 'redundant') return done('redundant');

      worker.addEventListener('statechange', () => {
        if (worker.state === 'installed') done('installed');
        if (worker.state === 'redundant') done('redundant');
      });
    });

  const checkForUpdatesManually = async () => {
    if (isCheckingUpdate) return;
    if (navigator.onLine === false) {
      notify('Tidak dapat mengecek pembaruan saat offline.');
      return;
    }
    if (!swRegistration) {
      notify('Layanan pembaruan belum siap. Coba lagi sebentar.');
      return;
    }

    isCheckingUpdate = true;
    setCheckButtonsState(true);
    try {
      await swRegistration.update();
      lastCheckAt = Date.now();

      if (swRegistration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(swRegistration.waiting);
        notify('Versi baru tersedia. Klik "Muat Ulang" untuk memperbarui.');
        return;
      }

      if (swRegistration.installing) {
        const installingRef = swRegistration.installing;
        trackInstallingWorker(installingRef);
        const outcome = await waitForInstallingOutcome(installingRef);
        if (outcome === 'installed' && navigator.serviceWorker.controller) {
          showUpdateBanner(swRegistration.waiting || installingRef);
          notify('Versi baru tersedia. Klik "Muat Ulang" untuk memperbarui.');
        } else if (outcome === 'redundant') {
          notify('Gagal mengunduh pembaruan. Coba lagi nanti.');
        } else {
          notify('Pembaruan sedang disiapkan di latar belakang.');
        }
        return;
      }

      notify('Aplikasi sudah menggunakan versi terbaru.');
    } catch {
      notify('Gagal mengecek pembaruan. Periksa koneksi Anda.');
    } finally {
      isCheckingUpdate = false;
      setCheckButtonsState(false);
    }
  };

  checkUpdateBtns.forEach((btn) => {
    btn.addEventListener('click', checkForUpdatesManually);
  });

  document.addEventListener('visibilitychange', () => {
    if (
      document.visibilityState === 'visible' &&
      swRegistration &&
      navigator.onLine !== false &&
      Date.now() - lastCheckAt >= AUTO_CHECK_COOLDOWN_MS
    ) {
      lastCheckAt = Date.now();
      swRegistration.update().catch(() => {});
    }
  });

  const register = async () => {
    try {
      swRegistration = await navigator.serviceWorker.register('./sw.js', {
        scope: './',
        updateViaCache: 'none'
      });
      lastCheckAt = Date.now();

      if (swRegistration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(swRegistration.waiting);
      }

      if (swRegistration.installing) {
        trackInstallingWorker(swRegistration.installing);
      }

      swRegistration.addEventListener('updatefound', () => {
        trackInstallingWorker(swRegistration.installing);
      });
    } catch (err) {
      console.error('Gagal mendaftarkan Service Worker:', err);
    }
  };

  if (document.readyState === 'complete') {
    register();
  } else {
    window.addEventListener('load', register, { once: true });
  }
}
