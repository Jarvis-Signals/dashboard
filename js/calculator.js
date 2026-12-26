/**
 * Kalkulator Saham — Folk Trader (IDX / BEI Ready)
 * Arsitektur modular: Utils, Storage, Engine (pure), UI Controller.
 * Tanpa framework / bundler — berjalan 100% offline.
 */
(function (global) {
  'use strict';

  const LOT_SIZE = 100;
  const THEME_KEY = 'dti_theme';
  const STORAGE_KEY = 'dti_stock_calc_prefs_v2';
  const MAX_AVG_ROWS = 10;
  const TP_SCENARIOS = [2, 5, 8, 10, 15, 20, 25];

  const DEFAULT_PREFS = Object.freeze({
    feeBuy: 0.15,
    feeSell: 0.25,
    equity: 10000000,
    riskPct: 2,
    dividendTax: 10
  });

  // =========================================================================
  // 1. UTILITIES & FORMATTERS
  // =========================================================================
  const idrFmt = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 0
  });

  const idrDecFmt = new Intl.NumberFormat('id-ID', {
    style: 'currency',
    currency: 'IDR',
    maximumFractionDigits: 2
  });

  const intFmt = new Intl.NumberFormat('id-ID', {
    maximumFractionDigits: 0
  });

  const Utils = {
    toNumber(value, fallback = 0) {
      if (typeof value === 'number') return Number.isFinite(value) ? value : fallback;
      if (typeof value !== 'string') return fallback;
      const trimmed = value.trim();
      if (!trimmed) return fallback;
      // Mendukung format desimal koma Indonesia ("0,15")
      const normalized = trimmed.replace(/\s+/g, '').replace(/,/g, '.');
      const parsed = parseFloat(normalized);
      return Number.isFinite(parsed) ? parsed : fallback;
    },

    toNonNegative(value, fallback = 0) {
      return Math.max(0, Utils.toNumber(value, fallback));
    },

    clamp(value, min, max) {
      return Math.min(Math.max(value, min), max);
    },

    /**
     * Fraksi harga resmi Bursa Efek Indonesia (IDX / BEI)
     * < 200      : Rp1
     * 200 - 499  : Rp2
     * 500 - 1999 : Rp5
     * 2000 - 4999: Rp10
     * >= 5000    : Rp25
     */
    getTickSize(price) {
      const p = Math.abs(Utils.toNumber(price));
      if (p < 200) return 1;
      if (p < 500) return 2;
      if (p < 2000) return 5;
      if (p < 5000) return 10;
      return 25;
    },

    /**
     * Membulatkan harga ke fraksi BEI.
     * mode: 'nearest' | 'ceil' | 'floor'
     */
    roundToTick(price, mode = 'nearest') {
      const p = Utils.toNonNegative(price);
      if (p === 0) return 0;
      const tick = Utils.getTickSize(p);
      if (mode === 'ceil') return Math.ceil((p - 1e-9) / tick) * tick;
      if (mode === 'floor') return Math.floor((p + 1e-9) / tick) * tick;
      return Math.round(p / tick) * tick;
    },

    formatRp(value) {
      const safe = Number.isFinite(value) ? Math.round(value) : 0;
      return idrFmt.format(safe);
    },

    formatRpExact(value) {
      const safe = Number.isFinite(value) ? value : 0;
      return Number.isInteger(Math.round(safe * 100) / 100)
        ? idrFmt.format(safe)
        : idrDecFmt.format(safe);
    },

    formatSignedRp(value) {
      const safe = Number.isFinite(value) ? Math.round(value) : 0;
      const sign = safe > 0 ? '+' : safe < 0 ? '-' : '';
      return `${sign}${idrFmt.format(Math.abs(safe))}`;
    },

    formatInt(value) {
      return intFmt.format(Number.isFinite(value) ? Math.round(value) : 0);
    },

    formatPct(value, decimals = 2, signed = false) {
      const safe = Number.isFinite(value) ? value : 0;
      const sign = signed && safe > 0 ? '+' : '';
      return `${sign}${safe.toFixed(decimals)}%`;
    },

    escapeHtml(str) {
      return String(str ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    }
  };

  // =========================================================================
  // 2. SAFE STORAGE
  // =========================================================================
  const Storage = {
    load() {
      try {
        const raw = global.localStorage?.getItem(STORAGE_KEY);
        if (!raw) return { ...DEFAULT_PREFS };
        const parsed = JSON.parse(raw);
        if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PREFS };
        return { ...DEFAULT_PREFS, ...parsed };
      } catch {
        return { ...DEFAULT_PREFS };
      }
    },

    save(partial) {
      try {
        const next = { ...Storage.load(), ...partial };
        global.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Abaikan jika storage diblokir / penuh
      }
    },

    getSystemTheme() {
      try {
        return global.matchMedia && global.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
      } catch {
        return 'dark';
      }
    },

    getThemeMode() {
      try {
        const saved = global.localStorage?.getItem(THEME_KEY);
        return saved === 'light' || saved === 'dark' || saved === 'system' ? saved : 'system';
      } catch {
        return 'system';
      }
    },

    getTheme() {
      const mode = Storage.getThemeMode();
      return mode === 'system' ? Storage.getSystemTheme() : mode;
    },

    setTheme(theme, { persist = true } = {}) {
      const mode = theme === 'light' || theme === 'dark' || theme === 'system' ? theme : 'system';
      const resolved = mode === 'system' ? Storage.getSystemTheme() : mode;
      if (persist) {
        try {
          global.localStorage?.setItem(THEME_KEY, mode);
        } catch {
          // Abaikan
        }
      }
      document.documentElement.setAttribute('data-theme', resolved);
      document.documentElement.setAttribute('data-theme-mode', mode);
      const meta = document.getElementById('themeColorMeta');
      if (meta) meta.setAttribute('content', resolved === 'light' ? '#ffffff' : '#12151b');
      document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', resolved);
      syncThemeButtonUI(mode, resolved);
      return resolved;
    }
  };

  // =========================================================================
  // 3. PURE CALCULATION ENGINE (Testable tanpa DOM)
  // =========================================================================
  const Engine = {
    profitLoss({ buyPrice, sellPrice, lots, feeBuyPct = 0.15, feeSellPct = 0.25 }) {
      const buy = Utils.toNonNegative(buyPrice);
      const sell = Utils.toNonNegative(sellPrice);
      const lotCount = Utils.toNonNegative(lots);
      const feeBuyRate = Utils.clamp(Utils.toNonNegative(feeBuyPct), 0, 50) / 100;
      const feeSellRate = Utils.clamp(Utils.toNonNegative(feeSellPct), 0, 50) / 100;

      const shares = lotCount * LOT_SIZE;
      const grossBuy = buy * shares;
      const feeBuyAmount = grossBuy * feeBuyRate;
      const totalCost = grossBuy + feeBuyAmount;

      const grossSell = sell * shares;
      const feeSellAmount = grossSell * feeSellRate;
      const totalProceeds = grossSell - feeSellAmount;

      const hasValidTrade = buy > 0 && sell > 0 && lotCount > 0;
      const netProfit = hasValidTrade ? totalProceeds - totalCost : 0;
      const roiPct = hasValidTrade && totalCost > 0 ? (netProfit / totalCost) * 100 : 0;

      const bepExact = buy > 0 ? (buy * (1 + feeBuyRate)) / (1 - feeSellRate) : 0;
      const bepTick = Utils.roundToTick(bepExact, 'ceil');

      return {
        hasValidTrade,
        shares,
        grossBuy,
        feeBuyAmount,
        totalCost,
        grossSell,
        feeSellAmount,
        totalProceeds,
        netProfit,
        roiPct,
        bepExact,
        bepTick,
        tickSize: buy > 0 ? Utils.getTickSize(buy) : 0,
        isProfit: hasValidTrade && netProfit > 0,
        isLoss: hasValidTrade && netProfit < 0
      };
    },

    averagePrice(entries = [], { feeBuyPct = 0.15, feeSellPct = 0.25, includeFee = false, marketPrice = 0 } = {}) {
      const feeBuyRate = Utils.clamp(Utils.toNonNegative(feeBuyPct), 0, 50) / 100;
      const feeSellRate = Utils.clamp(Utils.toNonNegative(feeSellPct), 0, 50) / 100;

      let totalLots = 0;
      let totalGross = 0;
      let firstAvg = 0;
      let validCount = 0;

      for (const entry of entries) {
        const price = Utils.toNonNegative(entry.price);
        const lots = Utils.toNonNegative(entry.lots);
        if (price > 0 && lots > 0) {
          if (validCount === 0) firstAvg = price;
          validCount += 1;
          totalLots += lots;
          totalGross += price * lots * LOT_SIZE;
        }
      }

      const totalShares = totalLots * LOT_SIZE;
      const totalFeeBuy = totalGross * feeBuyRate;
      const totalCost = totalGross + totalFeeBuy;

      const avgRaw = totalShares > 0 ? totalGross / totalShares : 0;
      const avgWithFee = totalShares > 0 ? totalCost / totalShares : 0;
      const effectiveAvg = includeFee ? avgWithFee : avgRaw;

      const deltaPct = firstAvg > 0 && validCount > 1 ? ((avgRaw - firstAvg) / firstAvg) * 100 : 0;
      const bepExact = avgRaw > 0 ? (avgRaw * (1 + feeBuyRate)) / (1 - feeSellRate) : 0;
      const bepTick = Utils.roundToTick(bepExact, 'ceil');

      const mkt = Utils.toNonNegative(marketPrice);
      let floatingProfit = 0;
      let floatingPct = 0;
      let hasMarketSim = false;
      if (mkt > 0 && totalShares > 0) {
        hasMarketSim = true;
        const netExit = mkt * totalShares * (1 - feeSellRate);
        floatingProfit = netExit - totalCost;
        floatingPct = totalCost > 0 ? (floatingProfit / totalCost) * 100 : 0;
      }

      return {
        validCount,
        totalLots,
        totalShares,
        totalGross,
        totalFeeBuy,
        totalCost,
        avgRaw,
        avgWithFee,
        effectiveAvg,
        avgRoundedTick: Utils.roundToTick(effectiveAvg, 'nearest'),
        firstAvg,
        deltaPct,
        bepExact,
        bepTick,
        hasMarketSim,
        floatingProfit,
        floatingPct
      };
    },

    moneyManagement({ equity, riskPct = 2, entryPrice, stopLossPrice, feeBuyPct = 0.15, feeSellPct = 0.25 }) {
      const capital = Utils.toNonNegative(equity);
      const riskRate = Utils.clamp(Utils.toNonNegative(riskPct), 0, 100) / 100;
      const entry = Utils.toNonNegative(entryPrice);
      const sl = Utils.toNonNegative(stopLossPrice);
      const feeBuyRate = Utils.clamp(Utils.toNonNegative(feeBuyPct), 0, 50) / 100;
      const feeSellRate = Utils.clamp(Utils.toNonNegative(feeSellPct), 0, 50) / 100;

      const maxRiskAmount = capital * riskRate;
      const costPerShare = entry * (1 + feeBuyRate);
      const netSlPerShare = sl * (1 - feeSellRate);
      const lossPerShare = costPerShare - netSlPerShare;
      const slDistancePct = entry > 0 && sl > 0 && sl < entry ? ((entry - sl) / entry) * 100 : 0;
      const invalidSL = entry > 0 && sl > 0 && sl >= entry;

      let maxLotsByRisk = 0;
      if (entry > 0 && sl > 0 && sl < entry && lossPerShare > 0) {
        maxLotsByRisk = Math.floor(maxRiskAmount / (lossPerShare * LOT_SIZE));
      }

      const maxLotsByCapital = costPerShare > 0 ? Math.floor(capital / (costPerShare * LOT_SIZE)) : 0;
      const recommendedLots = Math.min(maxLotsByRisk, maxLotsByCapital);
      const positionValue = recommendedLots * LOT_SIZE * costPerShare;
      const allocationPct = capital > 0 ? (positionValue / capital) * 100 : 0;
      const actualRiskAmount = recommendedLots * LOT_SIZE * Math.max(0, lossPerShare);
      const actualRiskPct = capital > 0 ? (actualRiskAmount / capital) * 100 : 0;
      const isCapitalCapped = maxLotsByRisk > maxLotsByCapital && sl > 0 && sl < entry;
      const isZeroByRisk = capital > 0 && entry > 0 && sl > 0 && sl < entry && maxLotsByRisk === 0;

      return {
        maxRiskAmount,
        recommendedLots,
        maxLotsByRisk,
        maxLotsByCapital,
        positionValue,
        allocationPct,
        actualRiskAmount,
        actualRiskPct,
        slDistancePct,
        lossPerShare,
        invalidSL,
        isCapitalCapped,
        isZeroByRisk
      };
    },

    targetPrice({ buyPrice, targetPct, lots = 0, feeBuyPct = 0.15, feeSellPct = 0.25 }) {
      const buy = Utils.toNonNegative(buyPrice);
      const targetRate = Utils.toNumber(targetPct) / 100;
      const lotCount = Utils.toNonNegative(lots);
      const feeBuyRate = Utils.clamp(Utils.toNonNegative(feeBuyPct), 0, 50) / 100;
      const feeSellRate = Utils.clamp(Utils.toNonNegative(feeSellPct), 0, 50) / 100;

      const costFactor = 1 + feeBuyRate;
      const sellFactor = 1 - feeSellRate;

      const bepExact = buy > 0 ? (buy * costFactor) / sellFactor : 0;
      const bepTick = Utils.roundToTick(bepExact, 'ceil');

      const tpExact = buy > 0 ? (buy * costFactor * (1 + targetRate)) / sellFactor : 0;
      const tpTick = Utils.roundToTick(tpExact, 'ceil');
      const actualPctAtTick = buy > 0 ? ((tpTick * sellFactor) / (buy * costFactor) - 1) * 100 : 0;

      const shares = lotCount * LOT_SIZE;
      const netProfitAtTick = buy > 0 && lotCount > 0
        ? shares * (tpTick * sellFactor - buy * costFactor)
        : 0;

      return {
        bepExact,
        bepTick,
        tpExact,
        tpTick,
        actualPctAtTick,
        tickSize: tpTick > 0 ? Utils.getTickSize(tpTick) : 0,
        netProfitAtTick
      };
    },

    riskReward({ entryPrice, targetPrice, stopLossPrice, lots = 0, feeBuyPct = 0.15, feeSellPct = 0.25 }) {
      const entry = Utils.toNonNegative(entryPrice);
      const tp = Utils.toNonNegative(targetPrice);
      const sl = Utils.toNonNegative(stopLossPrice);
      const lotCount = Utils.toNonNegative(lots);
      const feeBuyRate = Utils.clamp(Utils.toNonNegative(feeBuyPct), 0, 50) / 100;
      const feeSellRate = Utils.clamp(Utils.toNonNegative(feeSellPct), 0, 50) / 100;

      const invalidTP = entry > 0 && tp > 0 && tp <= entry;
      const invalidSL = entry > 0 && sl > 0 && sl >= entry;

      const rewardPerShare = Math.max(0, tp - entry);
      const riskPerShare = Math.max(0, entry - sl);
      const rewardPct = entry > 0 ? (rewardPerShare / entry) * 100 : 0;
      const riskPct = entry > 0 ? (riskPerShare / entry) * 100 : 0;

      const hasBoth = entry > 0 && tp > entry && sl > 0 && sl < entry;
      const ratio = hasBoth && riskPerShare > 0 ? rewardPerShare / riskPerShare : 0;
      const minWinRatePct = ratio > 0 ? (1 / (1 + ratio)) * 100 : 0;

      const shares = lotCount * LOT_SIZE;
      const netRewardRp = hasBoth && lotCount > 0
        ? shares * (tp * (1 - feeSellRate) - entry * (1 + feeBuyRate))
        : 0;
      const netRiskRp = hasBoth && lotCount > 0
        ? shares * (sl * (1 - feeSellRate) - entry * (1 + feeBuyRate))
        : 0;

      const totalSpan = rewardPerShare + riskPerShare;
      const riskBarPct = hasBoth && totalSpan > 0 ? (riskPerShare / totalSpan) * 100 : 50;
      const rewardBarPct = hasBoth && totalSpan > 0 ? (rewardPerShare / totalSpan) * 100 : 50;

      let rating = '—';
      let tone = 'neutral';
      if (hasBoth) {
        if (ratio >= 3) {
          rating = 'Sangat Baik';
          tone = 'profit';
        } else if (ratio >= 2) {
          rating = 'Ideal';
          tone = 'profit';
        } else if (ratio >= 1.5) {
          rating = 'Cukup Baik';
          tone = 'warning';
        } else {
          rating = 'Kurang Ideal';
          tone = 'loss';
        }
      }

      return {
        hasBoth,
        invalidTP,
        invalidSL,
        rewardPerShare,
        riskPerShare,
        rewardPct,
        riskPct,
        ratio,
        minWinRatePct,
        netRewardRp,
        netRiskRp,
        riskBarPct,
        rewardBarPct,
        rating,
        tone
      };
    },

    dividend({ buyPrice, lots, dividendPerShare, taxPct = 10 }) {
      const price = Utils.toNonNegative(buyPrice);
      const lotCount = Utils.toNonNegative(lots);
      const dps = Utils.toNonNegative(dividendPerShare);
      const taxRate = Utils.clamp(Utils.toNonNegative(taxPct), 0, 100) / 100;

      const shares = lotCount * LOT_SIZE;
      const modal = price * shares;
      const grossDividend = dps * shares;
      const taxAmount = grossDividend * taxRate;
      const netDividend = grossDividend - taxAmount;
      const grossYieldPct = price > 0 ? (dps / price) * 100 : 0;
      const netYieldPct = grossYieldPct * (1 - taxRate);

      return {
        shares,
        modal,
        grossDividend,
        taxAmount,
        netDividend,
        grossYieldPct,
        netYieldPct
      };
    }
  };

  // =========================================================================
  // 4. DOM CONTROLLER & STATE
  // =========================================================================
  const $ = (id) => document.getElementById(id);
  const val = (id) => $(id)?.value ?? '';
  const setText = (id, text) => {
    const el = $(id);
    if (el) el.textContent = text;
  };
  const setHidden = (id, hide) => {
    const el = $(id);
    if (el) el.hidden = Boolean(hide);
  };

  let avgEntries = [
    { price: '', lots: '', label: '' },
    { price: '', lots: '', label: '' }
  ];
  let prefilledTab = '';
  const THEME_ICONS = {
    system: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="3" width="20" height="14" rx="2"></rect><path d="M8 21h8M12 17v4"></path></svg>',
    light: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="4"></circle><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path></svg>',
    dark: '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"></path></svg>'
  };

  const THEME_MODES = ['system', 'light', 'dark'];
  let themeListenersBound = false;

  function syncThemeButtonUI(mode, resolved) {
    const btn = $('themeBtn');
    if (!btn) return;
    btn.setAttribute('data-theme-mode', mode);
    btn.innerHTML = THEME_ICONS[mode] || THEME_ICONS.system;
    const resolvedLabel = resolved === 'light' ? 'Terang' : 'Gelap';
    const meta = {
      system: {
        title: `Tema: Ikuti Perangkat (${resolvedLabel}) — klik untuk Terang`,
        aria: `Tema: Ikuti Perangkat (${resolvedLabel}), klik untuk ganti ke Terang`
      },
      light: {
        title: 'Tema: Terang — klik untuk Gelap',
        aria: 'Tema: Terang, klik untuk ganti ke Gelap'
      },
      dark: {
        title: 'Tema: Gelap — klik untuk Ikuti Perangkat',
        aria: 'Tema: Gelap, klik untuk ganti ke Ikuti Perangkat'
      }
    }[mode];
    btn.setAttribute('title', meta.title);
    btn.setAttribute('aria-label', meta.aria);
  }

  function bindThemeListeners() {
    if (themeListenersBound) return;
    themeListenersBound = true;
    try {
      if (global.matchMedia) {
        const mq = global.matchMedia('(prefers-color-scheme: light)');
        const onSystemChange = () => {
          if (Storage.getThemeMode() === 'system') {
            Storage.setTheme('system', { persist: false });
          }
        };
        if (typeof mq.addEventListener === 'function') {
          mq.addEventListener('change', onSystemChange);
        } else if (typeof mq.addListener === 'function') {
          mq.addListener(onSystemChange);
        }
      }
    } catch {
      // Abaikan
    }
    global.addEventListener('storage', (e) => {
      if (e.key === THEME_KEY || e.key === null) {
        Storage.setTheme(Storage.getThemeMode(), { persist: false });
      }
    });
  }

  let toastTimer = null;
  const lastSummary = {};

  function showToast(message, duration = 2200) {
    const el = $('toast');
    if (!el) return;
    el.textContent = message;
    el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), duration);
  }

  async function copyText(text, successMsg = 'Ringkasan disalin ke clipboard') {
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      showToast(successMsg);
    } catch {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        document.execCommand('copy');
        showToast(successMsg);
      } catch {
        showToast('Gagal menyalin teks');
      }
      ta.remove();
    }
  }

  function setHeroTone(boxId, tone) {
    const box = $(boxId);
    if (!box) return;
    box.classList.remove('is-loss', 'is-neutral', 'is-primary', 'is-warning');
    if (tone === 'loss') box.classList.add('is-loss');
    else if (tone === 'neutral') box.classList.add('is-neutral');
    else if (tone === 'primary') box.classList.add('is-primary');
    else if (tone === 'warning') box.classList.add('is-warning');
  }

  function syncFeeInputs(buyPct, sellPct, sourceTab) {
    if (sourceTab !== 'pl') {
      if ($('fee-buy')) $('fee-buy').value = buyPct;
      if ($('fee-sell')) $('fee-sell').value = sellPct;
    }
    if (sourceTab !== 'tp') {
      if ($('tp-fee-buy')) $('tp-fee-buy').value = buyPct;
      if ($('tp-fee-sell')) $('tp-fee-sell').value = sellPct;
    }
  }

  // ---- Tab Switching (with Arrow Key Navigation) ----
  function switchTab(tabId) {
    const buttons = Array.from(document.querySelectorAll('.calc-tab-btn[data-tab]'));
    const panels = Array.from(document.querySelectorAll('.calc-panel'));
    buttons.forEach((btn) => {
      const active = btn.dataset.tab === tabId;
      btn.setAttribute('aria-selected', String(active));
      btn.tabIndex = active ? 0 : -1;
      if (active) {
        btn.scrollIntoView({ behavior: 'smooth', inline: 'nearest', block: 'nearest' });
      }
    });
    panels.forEach((panel) => {
      panel.hidden = panel.id !== `panel-${tabId}`;
    });
    try {
      global.history?.replaceState(null, '', `#${tabId}`);
    } catch {
      // Abaikan
    }
  }

  function initTabs() {
    const buttons = Array.from(document.querySelectorAll('.calc-tab-btn[data-tab]'));
    if (!buttons.length) return;

    buttons.forEach((btn, idx) => {
      btn.addEventListener('click', () => switchTab(btn.dataset.tab));
      btn.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
          e.preventDefault();
          const dir = e.key === 'ArrowRight' ? 1 : -1;
          const next = buttons[(idx + dir + buttons.length) % buttons.length];
          switchTab(next.dataset.tab);
          next.focus();
        }
      });
    });

    if (prefilledTab && buttons.some((b) => b.dataset.tab === prefilledTab)) {
      switchTab(prefilledTab);
      return;
    }
    const hashTab = (global.location.hash || '').replace('#', '');
    if (hashTab && buttons.some((b) => b.dataset.tab === hashTab)) {
      switchTab(hashTab);
    }
  }

  // ---- 1. Profit & Loss ----
  function updateProfitLoss(persistFee = false) {
    const feeBuyPct = Utils.clamp(Utils.toNonNegative(val('fee-buy')), 0, 50);
    const feeSellPct = Utils.clamp(Utils.toNonNegative(val('fee-sell')), 0, 50);
    if (persistFee) {
      Storage.save({ feeBuy: feeBuyPct, feeSell: feeSellPct });
      syncFeeInputs(feeBuyPct, feeSellPct, 'pl');
    }

    const res = Engine.profitLoss({
      buyPrice: val('buy-price'),
      sellPrice: val('sell-price'),
      lots: val('lots'),
      feeBuyPct,
      feeSellPct
    });

    setText('pl-cost', Utils.formatRp(res.totalCost));
    setText('pl-fee-buy-val', `Termasuk Fee Beli: ${Utils.formatRp(res.feeBuyAmount)}`);
    setText('pl-proceeds', Utils.formatRp(res.totalProceeds));
    setText('pl-fee-sell-val', `Dipotong Fee Jual: ${Utils.formatRp(res.feeSellAmount)}`);
    setText('pl-net', Utils.formatSignedRp(res.netProfit));
    setText('pl-pct', Utils.formatPct(res.roiPct, 2, true));
    setText('pl-bep', res.bepTick > 0 ? Utils.formatRp(res.bepTick) : 'Rp 0');
    setText(
      'pl-bep-sub',
      res.bepExact > 0
        ? `Eksak ${Utils.formatRpExact(res.bepExact)} • Tick Rp${res.tickSize}`
        : 'Minimal harga jual impas'
    );
    setText('pl-shares-info', `${Utils.formatInt(res.shares)} lembar`);

    const tone = !res.hasValidTrade ? 'neutral' : res.isLoss ? 'loss' : 'profit';
    setHeroTone('pl-result-box', tone);
    const glow = $('pl-glow');
    if (glow) glow.classList.toggle('is-loss', res.isLoss);

    lastSummary['profit-loss'] = res.hasValidTrade
      ? `Profit & Loss Saham | Beli ${Utils.formatRp(Utils.toNumber(val('buy-price')))} → Jual ${Utils.formatRp(Utils.toNumber(val('sell-price')))} (${Utils.formatInt(Utils.toNumber(val('lots')))} lot) | Modal: ${Utils.formatRp(res.totalCost)} | Net: ${Utils.formatSignedRp(res.netProfit)} (${Utils.formatPct(res.roiPct, 2, true)}) | BEP: ${Utils.formatRp(res.bepTick)}`
      : '';
  }

  // ---- 2. Average Down / Up ----
  function getPresetTargetIndices() {
    const priced = [];
    avgEntries.forEach((row, idx) => {
      if (Utils.toNonNegative(row.price) > 0) priced.push(idx);
    });
    if (priced.length >= 2) return priced;
    return avgEntries.map((_, idx) => idx);
  }

  function syncAvgPresetHighlight() {
    const buttons = document.querySelectorAll('.avg-preset-btn[data-avg-preset]');
    const targetIdxs = getPresetTargetIndices();
    const lotsArr = targetIdxs.map((i) => Utils.toNonNegative(avgEntries[i]?.lots));
    const allPositive = lotsArr.length >= 2 && lotsArr.every((v) => v > 0);

    buttons.forEach((btn) => {
      if (!allPositive) {
        btn.classList.remove('active');
        return;
      }
      const weights = String(btn.dataset.avgPreset || '')
        .split(',')
        .map((n) => Number(n.trim()))
        .filter((n) => Number.isFinite(n) && n > 0);
      if (!weights.length) {
        btn.classList.remove('active');
        return;
      }
      const expected = lotsArr.map((_, k) => weights[Math.min(k, weights.length - 1)]);
      const factor = lotsArr[0] / expected[0];
      const matches = factor > 0 && lotsArr.every((v, k) => Math.abs(v - expected[k] * factor) < 1e-6);
      btn.classList.toggle('active', matches);
    });
  }

  function applyAvgPreset(rawPreset) {
    const weights = String(rawPreset || '')
      .split(',')
      .map((n) => Number(n.trim()))
      .filter((n) => Number.isFinite(n) && n > 0);
    if (!weights.length) return;
    const targetIdxs = getPresetTargetIndices();
    targetIdxs.forEach((rowIdx, k) => {
      avgEntries[rowIdx].lots = String(weights[Math.min(k, weights.length - 1)]);
    });
    renderAvgRows();
    updateAverageDown();
    showToast(`Bobot lot diatur ke ${targetIdxs.map((_, k) => weights[Math.min(k, weights.length - 1)]).join(':')}`);
  }

  function renderAvgRows() {
    const container = $('avg-rows-container');
    if (!container) return;
    container.innerHTML = avgEntries
      .map(
        (row, idx) => `
      <div class="avg-row ${row.label ? 'avg-row--labeled' : ''}" data-avg-idx="${idx}">
        ${row.label ? `<span class="avg-row-tag">${Utils.escapeHtml(row.label)}</span>` : ''}
        <span class="avg-row-num">${idx + 1}</span>
        <input type="number" class="calc-input" data-field="price" value="${Utils.escapeHtml(row.price)}" placeholder="${idx === 0 ? '1200' : '1000'}" min="0" step="any" inputmode="decimal" aria-label="Harga beli tahap ${idx + 1}" />
        <input type="number" class="calc-input" data-field="lots" value="${Utils.escapeHtml(row.lots)}" placeholder="10" min="0" step="any" inputmode="decimal" aria-label="Jumlah lot tahap ${idx + 1}" />
        <button type="button" class="avg-row-del" data-action="remove-avg" ${avgEntries.length <= 2 ? 'disabled' : ''} title="Hapus baris" aria-label="Hapus tahap ${idx + 1}">✕</button>
      </div>`
      )
      .join('');

    const addBtn = $('avg-add-row-btn');
    if (addBtn) {
      addBtn.disabled = avgEntries.length >= MAX_AVG_ROWS;
      addBtn.textContent = avgEntries.length >= MAX_AVG_ROWS ? `Maksimal ${MAX_AVG_ROWS} tahap` : '+ Tambah Tahap Pembelian';
    }
    syncAvgPresetHighlight();
  }

  function updateAverageDown() {
    const prefs = Storage.load();
    const includeFee = Boolean($('avg-include-fee')?.checked);
    const res = Engine.averagePrice(avgEntries, {
      feeBuyPct: prefs.feeBuy,
      feeSellPct: prefs.feeSell,
      includeFee,
      marketPrice: val('avg-market-price')
    });

    setText('avg-new-price', Utils.formatRpExact(res.effectiveAvg));
    setText(
      'avg-tick-note',
      res.effectiveAvg > 0
        ? `Fraksi BEI terdekat: ${Utils.formatRp(res.avgRoundedTick)}${includeFee ? ` (termasuk fee beli ${prefs.feeBuy}%)` : ' (belum termasuk fee)'}`
        : 'Masukkan minimal 1 posisi beli'
    );
    const deltaLabel =
      res.validCount > 1
        ? `${res.deltaPct <= 0 ? 'Turun' : 'Naik'} ${Math.abs(res.deltaPct).toFixed(2)}% dari tahap 1 (${Utils.formatRp(res.firstAvg)})`
        : 'Tambahkan tahap 2 untuk membandingkan';
    setText('avg-delta', deltaLabel);

    setText('avg-total-lot', `${Utils.formatInt(res.totalLots)} Lot`);
    setText('avg-total-shares', `${Utils.formatInt(res.totalShares)} lembar`);
    setText('avg-total-val', Utils.formatRp(includeFee ? res.totalCost : res.totalGross));
    setText('avg-fee-sub', `Fee beli (${prefs.feeBuy}%): ${Utils.formatRp(res.totalFeeBuy)}`);
    setText('avg-bep', res.bepTick > 0 ? Utils.formatRp(res.bepTick) : 'Rp 0');
    setText(
      'avg-bep-sub',
      res.bepExact > 0 ? `Eksak ${Utils.formatRpExact(res.bepExact)}` : 'Termasuk fee beli & jual'
    );

    const floatBox = $('avg-floating-box');
    if (floatBox) {
      floatBox.hidden = !res.hasMarketSim;
      if (res.hasMarketSim) {
        const tone = res.floatingProfit < 0 ? 'loss' : res.floatingProfit > 0 ? 'profit' : 'neutral';
        setHeroTone('avg-floating-box', tone);
        setText('avg-floating-val', Utils.formatSignedRp(res.floatingProfit));
        setText('avg-floating-pct', Utils.formatPct(res.floatingPct, 2, true));
      }
    }

    setHeroTone('avg-result-box', res.totalLots > 0 ? 'primary' : 'neutral');
    syncAvgPresetHighlight();

    lastSummary['average-down'] = res.totalLots > 0
      ? `Average Saham | Rata-rata baru: ${Utils.formatRpExact(res.effectiveAvg)} (${Utils.formatInt(res.totalLots)} lot) | Total Modal: ${Utils.formatRp(res.totalCost)} | BEP: ${Utils.formatRp(res.bepTick)}`
      : '';
  }

  // ---- 3. Money Management ----
  function updateMoneyManagement(persistPrefs = false) {
    const equity = Utils.toNonNegative(val('mm-equity'));
    const riskPct = Utils.clamp(Utils.toNonNegative(val('mm-risk')), 0, 100);
    if (persistPrefs) Storage.save({ equity, riskPct });

    document.querySelectorAll('.calc-chip[data-mm-risk]').forEach((chip) => {
      chip.classList.toggle('active', Math.abs(Utils.toNumber(chip.dataset.mmRisk) - riskPct) < 1e-6);
    });

    const prefs = Storage.load();
    const res = Engine.moneyManagement({
      equity,
      riskPct,
      entryPrice: val('mm-entry'),
      stopLossPrice: val('mm-sl'),
      feeBuyPct: prefs.feeBuy,
      feeSellPct: prefs.feeSell
    });

    setText('mm-max-lot', `${Utils.formatInt(res.recommendedLots)} Lot`);
    setText(
      'mm-lot-note',
      res.recommendedLots > 0
        ? `${Utils.formatInt(res.recommendedLots * LOT_SIZE)} lembar • jarak SL ${res.slDistancePct.toFixed(2)}%`
        : res.invalidSL
          ? 'Stop Loss harus lebih kecil dari Harga Entry'
          : 'Masukkan modal, entry & stop loss'
    );
    setText('mm-risk-rp', Utils.formatRp(res.maxRiskAmount));
    setText(
      'mm-risk-actual',
      res.recommendedLots > 0
        ? `Risiko aktual: ${Utils.formatRp(res.actualRiskAmount)} (${res.actualRiskPct.toFixed(2)}%)`
        : `Fee beli ${prefs.feeBuy}% / jual ${prefs.feeSell}%`
    );
    setText('mm-pos-val', Utils.formatRp(res.positionValue));
    setText('mm-alloc-pct', `Alokasi: ${res.allocationPct.toFixed(1)}% dari modal`);
    setText('mm-sl-dist', res.slDistancePct > 0 ? `-${res.slDistancePct.toFixed(2)}%` : '0.00%');
    setText(
      'mm-loss-share',
      res.lossPerShare > 0 && !res.invalidSL ? `Rugi ${Utils.formatRpExact(res.lossPerShare)}/lbr` : 'Termasuk fee'
    );

    const warnEl = $('mm-warning');
    if (warnEl) {
      if (res.invalidSL) {
        warnEl.hidden = false;
        warnEl.className = 'calc-callout calc-callout--danger';
        warnEl.textContent = 'Harga Stop Loss harus di bawah Harga Entry untuk skenario beli (long).';
      } else if (res.isCapitalCapped) {
        warnEl.hidden = false;
        warnEl.className = 'calc-callout calc-callout--warn';
        warnEl.textContent = `Lot dibatasi modal (buying power maks. ${Utils.formatInt(res.maxLotsByCapital)} lot), lebih kecil dari batas risiko (${Utils.formatInt(res.maxLotsByRisk)} lot).`;
      } else if (res.isZeroByRisk) {
        warnEl.hidden = false;
        warnEl.className = 'calc-callout calc-callout--warn';
        warnEl.textContent = 'Batas risiko terlalu kecil untuk membeli 1 lot pada jarak Stop Loss ini. Kurangi jarak SL atau naikkan % risiko.';
      } else {
        warnEl.hidden = true;
      }
    }

    setHeroTone('mm-result-box', res.invalidSL ? 'loss' : res.recommendedLots > 0 ? 'primary' : 'neutral');

    lastSummary['money-management'] = res.recommendedLots > 0
      ? `Position Sizing | Modal ${Utils.formatRp(equity)} | Risiko ${riskPct}% (${Utils.formatRp(res.actualRiskAmount)}) | Entry ${Utils.formatRp(Utils.toNumber(val('mm-entry')))} / SL ${Utils.formatRp(Utils.toNumber(val('mm-sl')))} | Rekomendasi: ${Utils.formatInt(res.recommendedLots)} lot (${Utils.formatRp(res.positionValue)}, ${res.allocationPct.toFixed(1)}%)`
      : '';
  }

  // ---- 4. Target & TP ----
  function updateTargetPrice(persistFee = false) {
    const feeBuyPct = Utils.clamp(Utils.toNonNegative(val('tp-fee-buy')), 0, 50);
    const feeSellPct = Utils.clamp(Utils.toNonNegative(val('tp-fee-sell')), 0, 50);
    if (persistFee) {
      Storage.save({ feeBuy: feeBuyPct, feeSell: feeSellPct });
      syncFeeInputs(feeBuyPct, feeSellPct, 'tp');
    }

    const buy = Utils.toNonNegative(val('tp-buy'));
    const targetPct = Utils.toNumber(val('tp-pct'));
    const lots = Utils.toNonNegative(val('tp-lots'));

    document.querySelectorAll('.calc-chip[data-tp-pct]').forEach((chip) => {
      chip.classList.toggle('active', Math.abs(Utils.toNumber(chip.dataset.tpPct) - targetPct) < 1e-6);
    });

    const res = Engine.targetPrice({ buyPrice: buy, targetPct, lots, feeBuyPct, feeSellPct });

    setText('tp-price', res.tpTick > 0 ? Utils.formatRp(res.tpTick) : 'Rp 0');
    setText(
      'tp-meta',
      res.tpTick > 0
        ? `Bersih aktual: ${Utils.formatPct(res.actualPctAtTick, 2, true)} (tick Rp${res.tickSize})`
        : 'Otomatis dibulatkan ke fraksi BEI'
    );
    setText(
      'tp-note',
      res.tpExact > 0 ? `Harga eksak: ${Utils.formatRpExact(res.tpExact)} → dibulatkan ke atas agar target tercapai` : ''
    );
    setText('tp-bep', res.bepTick > 0 ? Utils.formatRp(res.bepTick) : 'Rp 0');
    setText('tp-bep-sub', res.bepExact > 0 ? `Eksak ${Utils.formatRpExact(res.bepExact)}` : 'Titik impas bersih');
    setText('tp-est-rp', lots > 0 && res.tpTick > 0 ? Utils.formatSignedRp(res.netProfitAtTick) : '—');
    setText('tp-est-sub', lots > 0 ? `${Utils.formatInt(lots)} lot (${Utils.formatInt(lots * LOT_SIZE)} lbr)` : 'Isi lot untuk estimasi Rp');

    setHeroTone('tp-result-box', res.tpTick > 0 ? 'profit' : 'neutral');

    // Scenario table
    const tbody = $('tp-scenario-body');
    if (tbody) {
      tbody.innerHTML = TP_SCENARIOS.map((pct) => {
        const s = Engine.targetPrice({ buyPrice: buy, targetPct: pct, lots, feeBuyPct, feeSellPct });
        const active = Math.abs(pct - targetPct) < 1e-6;
        return `
          <tr data-scenario-pct="${pct}" class="${active ? 'is-active' : ''}">
            <td><strong>+${pct}%</strong></td>
            <td>${buy > 0 ? Utils.formatRp(s.tpTick) : '—'}</td>
            <td class="c-success">${buy > 0 ? Utils.formatPct(s.actualPctAtTick, 2, true) : '—'}</td>
            <td>${buy > 0 && lots > 0 ? Utils.formatSignedRp(s.netProfitAtTick) : '—'}</td>
          </tr>`;
      }).join('');
    }

    lastSummary['target-price'] = res.tpTick > 0
      ? `Target & TP | Beli ${Utils.formatRp(buy)} | Target +${targetPct}% → TP ${Utils.formatRp(res.tpTick)} (bersih ${Utils.formatPct(res.actualPctAtTick, 2, true)}) | BEP: ${Utils.formatRp(res.bepTick)}`
      : '';
  }

  // ---- 5. Risk Reward ----
  function updateRiskReward() {
    const prefs = Storage.load();
    const res = Engine.riskReward({
      entryPrice: val('rr-entry'),
      targetPrice: val('rr-tp'),
      stopLossPrice: val('rr-sl'),
      lots: val('rr-lots'),
      feeBuyPct: prefs.feeBuy,
      feeSellPct: prefs.feeSell
    });

    setText('rr-ratio', res.hasBoth ? `1 : ${res.ratio.toFixed(2)}` : '1 : 0.00');
    setText('rr-rating', res.hasBoth ? `Kualitas: ${res.rating}` : 'Masukkan Entry, TP & SL');
    setText('rr-min-wr', res.hasBoth ? `Min. Win Rate BEP: ${res.minWinRatePct.toFixed(1)}%` : '');
    setText('rr-reward', res.rewardPct > 0 ? Utils.formatPct(res.rewardPct, 2, true) : '+0.00%');
    setText(
      'rr-reward-rp',
      res.hasBoth && Utils.toNonNegative(val('rr-lots')) > 0
        ? `Net ${Utils.formatSignedRp(res.netRewardRp)}`
        : `+${Utils.formatRp(res.rewardPerShare)}/lbr`
    );
    setText('rr-risk', res.riskPct > 0 ? `-${res.riskPct.toFixed(2)}%` : '-0.00%');
    setText(
      'rr-risk-rp',
      res.hasBoth && Utils.toNonNegative(val('rr-lots')) > 0
        ? `Net ${Utils.formatSignedRp(res.netRiskRp)}`
        : `-${Utils.formatRp(res.riskPerShare)}/lbr`
    );

    const riskBar = $('rr-bar-risk');
    const rewardBar = $('rr-bar-reward');
    if (riskBar && rewardBar) {
      riskBar.style.width = `${res.riskBarPct.toFixed(1)}%`;
      rewardBar.style.width = `${res.rewardBarPct.toFixed(1)}%`;
    }
    setText('rr-legend-risk', res.hasBoth ? `Risk ${res.riskBarPct.toFixed(0)}%` : 'Risk —');
    setText('rr-legend-reward', res.hasBoth ? `Reward ${res.rewardBarPct.toFixed(0)}%` : 'Reward —');

    const warnEl = $('rr-warning');
    if (warnEl) {
      if (res.invalidTP && res.invalidSL) {
        warnEl.hidden = false;
        warnEl.textContent = 'TP harus di atas Entry dan SL harus di bawah Entry.';
      } else if (res.invalidTP) {
        warnEl.hidden = false;
        warnEl.textContent = 'Take Profit (TP) harus lebih tinggi dari Harga Entry.';
      } else if (res.invalidSL) {
        warnEl.hidden = false;
        warnEl.textContent = 'Stop Loss (SL) harus lebih rendah dari Harga Entry.';
      } else {
        warnEl.hidden = true;
      }
    }

    setHeroTone('rr-result-box', res.tone);

    lastSummary['risk-reward'] = res.hasBoth
      ? `Risk/Reward | Entry ${Utils.formatRp(Utils.toNumber(val('rr-entry')))} | TP ${Utils.formatRp(Utils.toNumber(val('rr-tp')))} (+${res.rewardPct.toFixed(2)}%) | SL ${Utils.formatRp(Utils.toNumber(val('rr-sl')))} (-${res.riskPct.toFixed(2)}%) | Rasio 1:${res.ratio.toFixed(2)} (${res.rating}, Min WR ${res.minWinRatePct.toFixed(1)}%)`
      : '';
  }

  // ---- 6. Dividen ----
  function updateDividend(persistTax = false) {
    const taxPct = Utils.clamp(Utils.toNonNegative(val('div-tax')), 0, 100);
    if (persistTax) Storage.save({ dividendTax: taxPct });

    document.querySelectorAll('.calc-chip[data-div-tax]').forEach((chip) => {
      chip.classList.toggle('active', Math.abs(Utils.toNumber(chip.dataset.divTax) - taxPct) < 1e-6);
    });

    const res = Engine.dividend({
      buyPrice: val('div-price'),
      lots: val('div-lots'),
      dividendPerShare: val('div-dps'),
      taxPct
    });

    setText('div-net', Utils.formatRp(res.netDividend));
    setText('div-net-meta', `Gross ${Utils.formatRp(res.grossDividend)} − Pajak ${Utils.formatRp(res.taxAmount)}`);
    setText('div-yield-gross', Utils.formatPct(res.grossYieldPct, 2));
    setText('div-yield-net', Utils.formatPct(res.netYieldPct, 2));
    setText('div-modal', Utils.formatRp(res.modal));
    setText('div-shares', `${Utils.formatInt(res.shares)} lembar`);
    setHeroTone('div-result-box', res.netDividend > 0 ? 'profit' : 'neutral');

    lastSummary.dividend = res.netDividend > 0
      ? `Estimasi Dividen | Modal ${Utils.formatRp(res.modal)} (${Utils.formatInt(Utils.toNumber(val('div-lots')))} lot) | DPS ${Utils.formatRp(Utils.toNumber(val('div-dps')))} | Pajak ${taxPct}% | Dividen Bersih: ${Utils.formatRp(res.netDividend)} | Net Yield: ${res.netYieldPct.toFixed(2)}%`
      : '';
  }

  // ---- Query Params Prefill (dari kartu sinyal index.html) ----
  function applyQueryPrefill() {
    const params = new URLSearchParams(global.location.search);
    const ticker = (params.get('ticker') || '').trim().toUpperCase().slice(0, 20);
    const entry = Utils.toNonNegative(params.get('entry'));
    const avg = Utils.toNonNegative(params.get('avg'));
    const bepRaw = (params.get('bep') || '').trim().toLowerCase();
    const bepActive = bepRaw === '1' || bepRaw === 'true';
    const bepPrice = Utils.toNonNegative(params.get('bepp'));
    const buy2 = Utils.toNonNegative(params.get('buy2'));
    const buy2l = (params.get('buy2l') || 'Buy 2').trim().slice(0, 24);
    const buy3 = Utils.toNonNegative(params.get('buy3'));
    const buy3l = (params.get('buy3l') || 'Buy 3').trim().slice(0, 24);
    const tp = Utils.toNonNegative(params.get('tp'));
    const tp2 = Utils.toNonNegative(params.get('tp2'));
    const tp2l = (params.get('tp2l') || 'TP 2').trim().slice(0, 24);
    const tp3 = Utils.toNonNegative(params.get('tp3'));
    const tp3l = (params.get('tp3l') || 'TP 3').trim().slice(0, 24);
    const sl = Utils.toNonNegative(params.get('sl'));
    const livePrice = Utils.toNonNegative(params.get('price'));
    const requestedTab = (params.get('tab') || '').trim().toLowerCase();

    if (!entry && !avg && !buy2 && !buy3 && !tp && !tp2 && !tp3 && !sl) return;

    const hasMultiBuy = buy2 > 0 || buy3 > 0;
    if (entry > 0) {
      if ($('buy-price')) $('buy-price').value = entry;
      if ($('tp-buy')) $('tp-buy').value = entry;
      if ($('rr-entry')) $('rr-entry').value = entry;
      if ($('div-price')) $('div-price').value = entry;
    }
    const mmEntryVal = avg > 0 ? avg : entry;
    if (mmEntryVal > 0 && $('mm-entry')) {
      $('mm-entry').value = mmEntryVal;
    }
    if (hasMultiBuy) {
      const staged = [];
      if (entry > 0) staged.push({ price: String(entry), lots: '1', label: 'Buy 1' });
      if (buy2 > 0) staged.push({ price: String(buy2), lots: '1', label: buy2l });
      if (buy3 > 0) staged.push({ price: String(buy3), lots: '1', label: buy3l });
      while (staged.length < 2) {
        staged.push({ price: '', lots: '', label: '' });
      }
      avgEntries = staged;
      prefilledTab = requestedTab || 'average-down';
    } else {
      if (entry > 0) avgEntries[0].price = String(entry);
      if (requestedTab) prefilledTab = requestedTab;
    }
    if (livePrice > 0 && $('avg-market-price')) {
      $('avg-market-price').value = livePrice;
    }

    if (tp > 0) {
      if ($('sell-price')) $('sell-price').value = tp;
      if ($('rr-tp')) $('rr-tp').value = tp;
      if (entry > 0 && tp > entry && $('tp-pct')) {
        $('tp-pct').value = (((tp - entry) / entry) * 100).toFixed(2);
      }
    }
    if (sl > 0) {
      if ($('mm-sl')) $('mm-sl').value = sl;
      if ($('rr-sl')) $('rr-sl').value = sl;
    }

    const banner = $('prefillBanner');
    const textEl = $('prefillText');
    if (banner && textEl) {
      const parts = [];
      if (entry > 0) parts.push(`${hasMultiBuy ? 'Buy 1' : 'Entry'} ${Utils.formatRp(entry)}`);
      if (buy2 > 0) parts.push(`${buy2l} ${Utils.formatRp(buy2)}`);
      if (buy3 > 0) parts.push(`${buy3l} ${Utils.formatRp(buy3)}`);
      if (avg > 0) parts.push(`Avg Aktif ${Utils.formatRp(avg)}`);
      if (tp > 0) parts.push(`TP 1 ${Utils.formatRp(tp)}`);
      if (tp2 > 0) parts.push(`${tp2l} ${Utils.formatRp(tp2)}`);
      if (tp3 > 0) parts.push(`${tp3l} ${Utils.formatRp(tp3)}`);
      if (sl > 0) parts.push(`SL ${Utils.formatRp(sl)}`);
      const chips = [];
      if (tp > 0) chips.push({ label: 'TP 1', val: tp });
      if (tp2 > 0) chips.push({ label: tp2l, val: tp2 });
      if (tp3 > 0) chips.push({ label: tp3l, val: tp3 });
      const chipsHtml = chips.length > 1
        ? ` <span class="prefill-tp-chips">${chips.map((c) => `<button type="button" class="prefill-tp-chip" data-tp-val="${c.val}">${Utils.escapeHtml(c.label)}</button>`).join('')}</span>`
        : '';
      const bepNoteHtml = bepActive
        ? ` <span class="prefill-bep-note">🛡️ Proteksi BEP aktif${bepPrice > 0 ? ` @ ${Utils.escapeHtml(Utils.formatRp(bepPrice))}` : ''} — SL awal tetap dipakai di Position Sizing</span>`
        : '';
      textEl.innerHTML = `Data sinyal <strong>${Utils.escapeHtml(ticker || 'Terpilih')}</strong> dimuat: ${Utils.escapeHtml(parts.join(' · '))}${chipsHtml}${bepNoteHtml}`;
      textEl.querySelectorAll('.prefill-tp-chip').forEach((chip) => {
        chip.addEventListener('click', () => {
          const val = Utils.toNonNegative(chip.dataset.tpVal);
          if (val <= 0) return;
          if ($('sell-price')) $('sell-price').value = val;
          if ($('rr-tp')) $('rr-tp').value = val;
          if (entry > 0 && val > entry && $('tp-pct')) {
            $('tp-pct').value = (((val - entry) / entry) * 100).toFixed(2);
          }
          $('sell-price')?.dispatchEvent(new Event('input', { bubbles: true }));
          $('rr-tp')?.dispatchEvent(new Event('input', { bubbles: true }));
          $('tp-pct')?.dispatchEvent(new Event('input', { bubbles: true }));
        });
      });
      banner.hidden = false;
    }
  }

  function applySavedPrefs() {
    const prefs = Storage.load();
    if ($('fee-buy')) $('fee-buy').value = prefs.feeBuy;
    if ($('fee-sell')) $('fee-sell').value = prefs.feeSell;
    if ($('tp-fee-buy')) $('tp-fee-buy').value = prefs.feeBuy;
    if ($('tp-fee-sell')) $('tp-fee-sell').value = prefs.feeSell;
    if ($('mm-equity')) $('mm-equity').value = prefs.equity;
    if ($('mm-risk')) $('mm-risk').value = prefs.riskPct;
    if ($('div-tax')) $('div-tax').value = prefs.dividendTax;
  }

  function bindInputs(ids, handler) {
    ids.forEach((id) => {
      const el = $(id);
      if (el) el.addEventListener('input', handler);
    });
  }

  function bindEvents() {
    // Theme toggle (sinkron dengan index.html via localStorage 'dti_theme': Ikuti Perangkat -> Terang -> Gelap)
    $('themeBtn')?.addEventListener('click', () => {
      const cur = Storage.getThemeMode();
      const next = THEME_MODES[(THEME_MODES.indexOf(cur) + 1) % THEME_MODES.length];
      const resolved = Storage.setTheme(next, { persist: true });
      const label = next === 'system'
        ? `Tema: Ikuti perangkat (${resolved === 'light' ? 'Terang' : 'Gelap'})`
        : `Tema: ${next === 'light' ? 'Terang' : 'Gelap'}`;
      showToast(label, 1800);
    });

    $('prefillCloseBtn')?.addEventListener('click', () => setHidden('prefillBanner', true));

    // Profit & Loss
    bindInputs(['buy-price', 'sell-price', 'lots'], () => updateProfitLoss(false));
    bindInputs(['fee-buy', 'fee-sell'], () => {
      updateProfitLoss(true);
      updateAverageDown();
      updateMoneyManagement(false);
      updateTargetPrice(false);
      updateRiskReward();
    });
    $('pl-reset-btn')?.addEventListener('click', () => {
      if ($('buy-price')) $('buy-price').value = '';
      if ($('sell-price')) $('sell-price').value = '';
      if ($('lots')) $('lots').value = '1';
      updateProfitLoss(false);
      showToast('Profit & Loss direset');
    });
    $('pl-to-tp-btn')?.addEventListener('click', () => {
      const buy = val('buy-price');
      if (buy && $('tp-buy')) $('tp-buy').value = buy;
      if (val('lots') && $('tp-lots')) $('tp-lots').value = val('lots');
      updateTargetPrice(false);
      switchTab('target-price');
    });

    // Average Down dynamic rows
    $('avg-rows-container')?.addEventListener('input', (e) => {
      const rowEl = e.target.closest('.avg-row');
      if (!rowEl) return;
      const idx = Number(rowEl.dataset.avgIdx);
      const field = e.target.dataset.field;
      if (Number.isInteger(idx) && avgEntries[idx] && (field === 'price' || field === 'lots')) {
        avgEntries[idx][field] = e.target.value;
        updateAverageDown();
      }
    });
    $('avg-rows-container')?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-action="remove-avg"]');
      if (!btn || avgEntries.length <= 2) return;
      const idx = Number(btn.closest('.avg-row')?.dataset.avgIdx);
      if (Number.isInteger(idx)) {
        avgEntries.splice(idx, 1);
        renderAvgRows();
        updateAverageDown();
      }
    });
    document.querySelectorAll('.avg-preset-btn[data-avg-preset]').forEach((btn) => {
      btn.addEventListener('click', () => applyAvgPreset(btn.dataset.avgPreset));
    });
    $('avg-add-row-btn')?.addEventListener('click', () => {
      if (avgEntries.length >= MAX_AVG_ROWS) return;
      avgEntries.push({ price: '', lots: '', label: '' });
      renderAvgRows();
      updateAverageDown();
    });
    $('avg-include-fee')?.addEventListener('change', updateAverageDown);
    $('avg-market-price')?.addEventListener('input', updateAverageDown);
    $('avg-reset-btn')?.addEventListener('click', () => {
      avgEntries = [
        { price: '', lots: '', label: '' },
        { price: '', lots: '', label: '' }
      ];
      if ($('avg-market-price')) $('avg-market-price').value = '';
      renderAvgRows();
      updateAverageDown();
      showToast('Average Down direset');
    });
    $('avg-to-rr-btn')?.addEventListener('click', () => {
      const prefs = Storage.load();
      const res = Engine.averagePrice(avgEntries, {
        feeBuyPct: prefs.feeBuy,
        feeSellPct: prefs.feeSell,
        includeFee: Boolean($('avg-include-fee')?.checked),
        marketPrice: val('avg-market-price')
      });
      if (res.effectiveAvg <= 0) {
        showToast('Masukkan minimal 1 harga & lot terlebih dahulu');
        return;
      }
      const rounded = res.avgRoundedTick > 0 ? res.avgRoundedTick : Math.round(res.effectiveAvg * 100) / 100;
      if ($('rr-entry')) $('rr-entry').value = rounded;
      if ($('buy-price')) $('buy-price').value = rounded;
      if ($('rr-lots') && res.totalLots > 0) $('rr-lots').value = res.totalLots;
      if ($('lots') && res.totalLots > 0) $('lots').value = res.totalLots;
      updateRiskReward();
      updateProfitLoss(false);
      switchTab('risk-reward');
      showToast(`Avg ${Utils.formatRp(rounded)} dikirim ke Risk Reward & P/L`);
    });

    // Money Management
    bindInputs(['mm-equity', 'mm-risk'], () => updateMoneyManagement(true));
    bindInputs(['mm-entry', 'mm-sl'], () => updateMoneyManagement(false));
    document.querySelectorAll('.calc-chip[data-mm-risk]').forEach((chip) => {
      chip.addEventListener('click', () => {
        if ($('mm-risk')) $('mm-risk').value = chip.dataset.mmRisk;
        updateMoneyManagement(true);
      });
    });

    // Target & TP
    bindInputs(['tp-buy', 'tp-pct', 'tp-lots'], () => updateTargetPrice(false));
    bindInputs(['tp-fee-buy', 'tp-fee-sell'], () => {
      updateTargetPrice(true);
      updateProfitLoss(false);
      updateAverageDown();
      updateMoneyManagement(false);
      updateRiskReward();
    });
    document.querySelectorAll('.calc-chip[data-tp-pct]').forEach((chip) => {
      chip.addEventListener('click', () => {
        if ($('tp-pct')) $('tp-pct').value = chip.dataset.tpPct;
        updateTargetPrice(false);
      });
    });
    $('tp-scenario-body')?.addEventListener('click', (e) => {
      const tr = e.target.closest('tr[data-scenario-pct]');
      if (!tr || !$('tp-pct')) return;
      $('tp-pct').value = tr.dataset.scenarioPct;
      updateTargetPrice(false);
    });

    // Risk Reward
    bindInputs(['rr-entry', 'rr-tp', 'rr-sl', 'rr-lots'], updateRiskReward);
    $('rr-to-mm-btn')?.addEventListener('click', () => {
      if (val('rr-entry') && $('mm-entry')) $('mm-entry').value = val('rr-entry');
      if (val('rr-sl') && $('mm-sl')) $('mm-sl').value = val('rr-sl');
      updateMoneyManagement(false);
      switchTab('money-management');
    });

    // Dividen
    bindInputs(['div-price', 'div-lots', 'div-dps'], () => updateDividend(false));
    bindInputs(['div-tax'], () => updateDividend(true));
    document.querySelectorAll('.calc-chip[data-div-tax]').forEach((chip) => {
      chip.addEventListener('click', () => {
        if ($('div-tax')) $('div-tax').value = chip.dataset.divTax;
        updateDividend(true);
      });
    });

    // Copy buttons
    document.querySelectorAll('button[data-copy-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = btn.dataset.copyTab;
        const summary = lastSummary[key];
        if (!summary) {
          showToast('Isi angka terlebih dahulu untuk menyalin hasil');
          return;
        }
        copyText(summary);
      });
    });
  }

  function registerServiceWorker() {
    import('./pwa.js')
      .then((mod) => {
        if (mod && typeof mod.initPWA === 'function') {
          mod.initPWA({
            showToast,
            onModalChange: syncDisclaimerBodyLock
          });
        }
      })
      .catch(() => {});
  }

  function syncAppVersion() {
    import('./config.js')
      .then((mod) => {
        const ver = mod && mod.CONFIG && mod.CONFIG.APP_VERSION;
        if (!ver) return;
        const label = `v${String(ver).replace(/^v/i, '')}`;
        document.querySelectorAll('[data-app-version]').forEach((el) => {
          el.textContent = label;
        });
      })
      .catch(() => {});
  }

  function syncDisclaimerBodyLock() {
    const hasOpenModal = Boolean(document.querySelector('.modal-backdrop.open'));
    document.body.classList.toggle('modal-open', hasOpenModal);
  }

  function initDisclaimerPopup() {
    import('./disclaimer.js')
      .then((mod) => {
        if (mod && typeof mod.initDisclaimer === 'function') {
          mod.initDisclaimer({ onModalChange: syncDisclaimerBodyLock, bindEscape: true });
        }
      })
      .catch(() => {});
  }

  function initTourGuide() {
    import('./tour.js')
      .then((mod) => {
        if (mod && typeof mod.initTour === 'function') {
          mod.initTour({
            mode: 'user',
            page: 'kalkulator',
            auto: false,
            bindEscape: true,
            onModalChange: syncDisclaimerBodyLock
          });
        }
      })
      .catch(() => {});
  }

  function init() {
    Storage.setTheme(Storage.getThemeMode(), { persist: false });
    bindThemeListeners();
    syncAppVersion();
    applySavedPrefs();
    applyQueryPrefill();
    renderAvgRows();
    initTabs();
    bindEvents();

    updateProfitLoss(false);
    updateAverageDown();
    updateMoneyManagement(false);
    updateTargetPrice(false);
    updateRiskReward();
    updateDividend(false);

    initDisclaimerPopup();
    initTourGuide();
    registerServiceWorker();
  }

  global.StockCalculator = {
    LOT_SIZE,
    Utils,
    Storage,
    Engine,
    init
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);
