/**
 * Modul Disclaimer Popup (Single Source of Truth untuk User & Admin)
 * - Muncul otomatis saat pengguna membuka app/web jika belum memilih "Jangan tampilkan lagi"
 *   (dan belum ditutup pada sesi tab saat ini).
 * - Menyimpan preferensi "Jangan tampilkan lagi" di localStorage dengan versi disclaimer terpisah
 *   agar perubahan wording hukum di masa depan dapat ditampilkan ulang bila diperlukan.
 */
import { CONFIG, STORAGE_KEYS } from './config.js';

const FALLBACK_ACK_KEY = 'dti_disclaimer_ack_version';
const SESSION_ACK_KEY = 'dti_disclaimer_session_ack';

let activeModal = null;
let lastTriggerEl = null;
let modalMode = 'manual'; // 'auto' | 'manual'
let onModalChangeCb = null;
let initialized = false;
let nudgeTimer = null;

function getAckKey() {
  return (STORAGE_KEYS && STORAGE_KEYS.disclaimerAck) || FALLBACK_ACK_KEY;
}

function getDisclaimerVersion() {
  return String((CONFIG && CONFIG.DISCLAIMER_VERSION) || '1.0').trim() || '1.0';
}

function getAppVersionLabel() {
  const raw = String((CONFIG && CONFIG.APP_VERSION) || '1.3.0').trim().replace(/^v/i, '');
  return `v${raw || '1.3.0'}`;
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
    // Abaikan jika penyimpanan dibatasi (mode privat / iframe sandbox)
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

export function isDisclaimerPermanentlyAcked() {
  return safeLocalGet(getAckKey()) === getDisclaimerVersion();
}

function isDisclaimerSessionAcked() {
  return safeSessionGet(SESSION_ACK_KEY) === getDisclaimerVersion();
}

function buildDisclaimerMarkup(versionLabel) {
  return `
  <div id="disclaimerModal" class="modal-backdrop modal-backdrop--disclaimer" role="dialog" aria-modal="true" aria-labelledby="disclaimerTitle" hidden>
    <div class="modal disclaimer-modal" tabindex="-1">
      <div class="disclaimer-accent" aria-hidden="true"></div>
      <div class="disclaimer-header">
        <div class="disclaimer-icon-badge" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
            <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"></path>
            <path d="M12 8v4"></path>
            <path d="M12 16h.01"></path>
          </svg>
        </div>
        <div class="disclaimer-heading">
          <span class="disclaimer-eyebrow">Penting · Risiko Investasi</span>
          <h3 id="disclaimerTitle" class="disclaimer-title">Disclaimer</h3>
          <p class="disclaimer-subtitle">Daily Trading Ideas — Folk Trader</p>
        </div>
        <button id="disclaimerCloseIconBtn" type="button" class="icon-btn disclaimer-close-icon" aria-label="Tutup disclaimer" hidden>
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <path d="M18 6 6 18M6 6l12 12"></path>
          </svg>
        </button>
      </div>

      <div class="disclaimer-body">
        <p class="disclaimer-lead">
          Harap baca dan pahami pernyataan berikut sebelum menggunakan fitur sinyal saham, <em>mapping idea</em>, dan kalkulator trading di aplikasi ini:
        </p>

        <ul class="disclaimer-list">
          <li class="disclaimer-item">
            <span class="disclaimer-item-dot" aria-hidden="true">1</span>
            <div class="disclaimer-item-content">
              <strong>Bukan Nasihat Keuangan</strong>
              <span>Seluruh informasi, sinyal, dan simulasi disajikan semata-mata untuk tujuan edukasi dan referensi pribadi—bukan saran investasi ataupun ajakan membeli/menjual efek tertentu.</span>
            </div>
          </li>
          <li class="disclaimer-item">
            <span class="disclaimer-item-dot" aria-hidden="true">2</span>
            <div class="disclaimer-item-content">
              <strong>Risiko Pasar &amp; Kerugian Modal</strong>
              <span>Perdagangan saham, kripto, forex, dan komoditas berisiko tinggi, termasuk potensi kehilangan sebagian atau seluruh modal. Kinerja historis dan <em>winrate</em> tidak menjamin hasil masa depan.</span>
            </div>
          </li>
          <li class="disclaimer-item">
            <span class="disclaimer-item-dot" aria-hidden="true">3</span>
            <div class="disclaimer-item-content">
              <strong>Indikasi &amp; Keterlambatan Data</strong>
              <span>Harga, grafik, dan data dari pihak ketiga (termasuk Yahoo Finance) bersifat indikatif/<em>delayed</em> dan dapat berbeda dari harga aktual di bursa atau broker Anda.</span>
            </div>
          </li>
          <li class="disclaimer-item">
            <span class="disclaimer-item-dot" aria-hidden="true">4</span>
            <div class="disclaimer-item-content">
              <strong>Tanggung Jawab Mandiri (DYOR)</strong>
              <span>Setiap keputusan transaksi, manajemen risiko, dan ukuran posisi sepenuhnya menjadi tanggung jawab pengguna. Sesuaikan dengan profil risiko Anda atau konsultasikan dengan penasihat berizin.</span>
            </div>
          </li>
        </ul>
      </div>

      <div class="disclaimer-footer">
        <label class="disclaimer-check" for="disclaimerDontShowAgain">
          <input id="disclaimerDontShowAgain" type="checkbox" class="disclaimer-check-input" />
          <span class="disclaimer-check-box" aria-hidden="true">
            <svg viewBox="0 0 12 10" width="11" height="9" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="1.5 5.2 4.5 8.2 10.5 1.8"></polyline>
            </svg>
          </span>
          <span class="disclaimer-check-label">Jangan tampilkan lagi di perangkat ini</span>
        </label>

        <button id="closeDisclaimerBtn" type="button" class="disclaimer-ack-btn">
          Saya Mengerti &amp; Lanjutkan
        </button>

        <p class="disclaimer-meta-note">
          Daily Trading Ideas · <span data-app-version>${versionLabel}</span> · Dapat dibuka kembali melalui menu Disclaimer
        </p>
      </div>
    </div>
  </div>`;
}

function ensureModalElement() {
  let modal = document.getElementById('disclaimerModal');
  if (!modal) {
    const template = document.createElement('div');
    template.innerHTML = buildDisclaimerMarkup(getAppVersionLabel()).trim();
    modal = template.firstElementChild;
    const toast = document.getElementById('toast');
    if (toast && toast.parentNode) {
      toast.parentNode.insertBefore(modal, toast);
    } else {
      document.body.appendChild(modal);
    }
  } else {
    const verLabel = getAppVersionLabel();
    modal.querySelectorAll('[data-app-version]').forEach((el) => {
      el.textContent = verLabel;
    });
  }
  return modal;
}

function notifyModalChange() {
  if (typeof onModalChangeCb === 'function') {
    onModalChangeCb();
  } else {
    const hasOpen = Boolean(document.querySelector('.modal-backdrop.open'));
    document.body.classList.toggle('modal-open', hasOpen);
  }
}

function nudgeCard() {
  if (!activeModal) return;
  const card = activeModal.querySelector('.disclaimer-modal');
  if (!card) return;
  card.classList.remove('is-nudge');
  void card.offsetWidth;
  card.classList.add('is-nudge');
  clearTimeout(nudgeTimer);
  nudgeTimer = setTimeout(() => card.classList.remove('is-nudge'), 360);
}

export function isDisclaimerOpen() {
  const modal = activeModal || document.getElementById('disclaimerModal');
  return Boolean(modal && modal.classList.contains('open') && !modal.hidden);
}

export function openDisclaimerModal({ auto = false, triggerEl = null } = {}) {
  const modal = activeModal || ensureModalElement();
  activeModal = modal;
  modalMode = auto ? 'auto' : 'manual';
  modal.dataset.mode = modalMode;

  if (!auto) {
    lastTriggerEl = triggerEl || document.activeElement;
  }

  const checkbox = modal.querySelector('#disclaimerDontShowAgain');
  const closeIconBtn = modal.querySelector('#disclaimerCloseIconBtn');
  const bodyEl = modal.querySelector('.disclaimer-body');
  if (checkbox) {
    checkbox.checked = auto ? false : isDisclaimerPermanentlyAcked();
  }
  if (closeIconBtn) {
    closeIconBtn.hidden = auto;
  }
  if (bodyEl) {
    bodyEl.scrollTop = 0;
  }

  modal.hidden = false;
  modal.classList.add('open');
  notifyModalChange();

  const focusTarget = modal.querySelector('.disclaimer-modal') || modal.querySelector('#closeDisclaimerBtn');
  if (focusTarget && typeof focusTarget.focus === 'function') {
    requestAnimationFrame(() => focusTarget.focus({ preventScroll: true }));
  }
}

export function closeDisclaimerModal({ persistChoice = false, acknowledgeSession = true } = {}) {
  const modal = activeModal || document.getElementById('disclaimerModal');
  if (!modal) return;

  const ver = getDisclaimerVersion();
  if (acknowledgeSession) {
    safeSessionSet(SESSION_ACK_KEY, ver);
  }
  if (persistChoice) {
    const checkbox = modal.querySelector('#disclaimerDontShowAgain');
    if (checkbox && checkbox.checked) {
      safeLocalSet(getAckKey(), ver);
    } else {
      safeLocalRemove(getAckKey());
    }
  }

  modal.classList.remove('open');
  modal.hidden = true;
  clearTimeout(nudgeTimer);
  modal.querySelector('.disclaimer-modal')?.classList.remove('is-nudge');
  notifyModalChange();

  const shouldRestoreFocus = modalMode === 'manual' && lastTriggerEl && typeof lastTriggerEl.focus === 'function';
  if (shouldRestoreFocus) {
    const target = lastTriggerEl;
    lastTriggerEl = null;
    target.focus();
  } else {
    lastTriggerEl = null;
  }
}

export function initDisclaimer({ onModalChange, bindEscape = false } = {}) {
  onModalChangeCb = typeof onModalChange === 'function' ? onModalChange : null;
  const modal = ensureModalElement();
  activeModal = modal;

  if (!initialized) {
    initialized = true;

    const ackBtn = modal.querySelector('#closeDisclaimerBtn');
    const closeIconBtn = modal.querySelector('#disclaimerCloseIconBtn');

    ackBtn?.addEventListener('click', () => {
      closeDisclaimerModal({ persistChoice: true, acknowledgeSession: true });
    });

    closeIconBtn?.addEventListener('click', () => {
      closeDisclaimerModal({ persistChoice: false, acknowledgeSession: true });
    });

    modal.addEventListener('click', (event) => {
      if (event.target !== modal) return;
      if (modalMode === 'auto') {
        nudgeCard();
      } else {
        closeDisclaimerModal({ persistChoice: false, acknowledgeSession: false });
      }
    });

    // Tombol pembuka manual (header #disclaimerBtn & tautan footer [data-open-disclaimer])
    const triggers = new Set();
    const headerBtn = document.getElementById('disclaimerBtn');
    if (headerBtn) triggers.add(headerBtn);
    document.querySelectorAll('[data-open-disclaimer]').forEach((el) => triggers.add(el));

    triggers.forEach((btn) => {
      btn.addEventListener('click', (event) => {
        event.preventDefault();
        openDisclaimerModal({ auto: false, triggerEl: btn });
      });
    });

    if (bindEscape) {
      document.addEventListener('keydown', (event) => {
        if (event.key === 'Escape' && isDisclaimerOpen()) {
          closeDisclaimerModal({ persistChoice: false, acknowledgeSession: modalMode === 'auto' });
        }
      });
    }
  }

  // Tampilkan otomatis saat pertama kali membuka app/web pada sesi ini
  if (!isDisclaimerPermanentlyAcked() && !isDisclaimerSessionAcked()) {
    openDisclaimerModal({ auto: true });
  }
}
