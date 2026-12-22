/**
 * Modul PWA: registrasi Service Worker, prompt install (Chromium),
 * panduan Add to Home Screen (iOS/iPadOS), dan banner pembaruan.
 */

let deferredPrompt = null;
let waitingWorker = null;
let isReloading = false;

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

export function initPWA({ showToast, onModalChange } = {}) {
  const installBtn = document.getElementById('installBtn');
  const updateBanner = document.getElementById('updateBanner');
  const reloadAppBtn = document.getElementById('reloadAppBtn');
  const dismissUpdateBtn = document.getElementById('dismissUpdateBtn');
  const iosInstallModal = document.getElementById('iosInstallModal');
  const closeIosInstallBtn = document.getElementById('closeIosInstallBtn');

  const notify = (msg) => {
    if (typeof showToast === 'function') showToast(msg);
  };

  const syncLock = () => {
    if (typeof onModalChange === 'function') onModalChange();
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

  const showUpdateBanner = (worker) => {
    waitingWorker = worker;
    if (updateBanner) updateBanner.hidden = false;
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
    if (waitingWorker) {
      waitingWorker.postMessage({ type: 'SKIP_WAITING' });
    } else {
      window.location.reload();
    }
  });

  dismissUpdateBtn?.addEventListener('click', () => {
    if (updateBanner) updateBanner.hidden = true;
  });

  if (!canRegisterServiceWorker()) return;

  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (isReloading) return;
    isReloading = true;
    window.location.reload();
  });

  const register = async () => {
    try {
      const registration = await navigator.serviceWorker.register('./sw.js', {
        scope: './'
      });

      if (registration.waiting && navigator.serviceWorker.controller) {
        showUpdateBanner(registration.waiting);
      }

      registration.addEventListener('updatefound', () => {
        const newWorker = registration.installing;
        if (!newWorker) return;

        newWorker.addEventListener('statechange', () => {
          if (newWorker.state === 'installed' && navigator.serviceWorker.controller) {
            showUpdateBanner(newWorker);
          }
        });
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
