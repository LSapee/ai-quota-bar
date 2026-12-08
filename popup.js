(() => {
  'use strict';

  const F = window.AIQuotaFormat;
  const I18N = globalThis.AIQuotaI18n;
  const PROVIDERS = ['gemini', 'claude', 'chatgpt'];
  const INSTALL_BASE_URL = 'https://raw.githubusercontent.com/LSapee/ai-quota-bar/main/scripts';

  let state = { settings: null, data: {} };

  let settingsSaveQueue = Promise.resolve();
  let storageRevision = 0;
  let aiq = { os: null, connected: false };

  function providerOrder() {
    const saved = Array.isArray(state.settings.providerOrder) ? state.settings.providerOrder : [];
    const order = [...new Set([...saved, ...PROVIDERS])].filter((p) => PROVIDERS.includes(p));
    return [
      ...order.filter((p) => state.settings.enabled[p]),
      ...order.filter((p) => !state.settings.enabled[p])
    ];
  }

  function setupReordering() {
    const cards = document.querySelector('.cards');
    let draggedProvider = null;
    const clearIndicators = () => {
      cards.querySelectorAll('.card').forEach((card) => card.classList.remove('drop-before', 'drop-after'));
    };
    const move = (provider, target, after) => {
      const order = providerOrder().filter((p) => p !== provider);
      order.splice(order.indexOf(target) + (after ? 1 : 0), 0, provider);
      saveSettings({ providerOrder: order });
    };
    cards.addEventListener('dragstart', (event) => {
      if (!event.target.closest('.drag-handle')) { event.preventDefault(); return; }
      const card = event.target.closest('.card');
      draggedProvider = card.dataset.provider;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData('text/plain', draggedProvider);
      event.dataTransfer.setDragImage(card, 20, 20);
      card.classList.add('is-dragging');
    });
    const dropTarget = (event) => {
      const card = event.target.closest('.card');
      if (!draggedProvider || !card || card.dataset.provider === draggedProvider) return null;
      // Keep disabled cards below enabled ones, including after manual reordering.
      if (Boolean(state.settings.enabled[card.dataset.provider]) !== Boolean(state.settings.enabled[draggedProvider])) return null;
      return card;
    };
    cards.addEventListener('dragover', (event) => {
      clearIndicators();
      const card = dropTarget(event);
      if (!card) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
      const rect = card.getBoundingClientRect();
      card.classList.add(event.clientY > rect.top + rect.height / 2 ? 'drop-after' : 'drop-before');
    });
    cards.addEventListener('drop', (event) => {
      const card = dropTarget(event);
      if (!card) return;
      event.preventDefault();
      const rect = card.getBoundingClientRect();
      move(draggedProvider, card.dataset.provider, event.clientY > rect.top + rect.height / 2);
      clearIndicators();
    });
    cards.addEventListener('dragend', () => {
      draggedProvider = null;
      clearIndicators();
      cards.querySelectorAll('.card').forEach((card) => card.classList.remove('is-dragging'));
    });
    cards.addEventListener('keydown', (event) => {
      if (!event.target.closest('.drag-handle') || !['ArrowUp', 'ArrowDown'].includes(event.key)) return;
      event.preventDefault();
      const provider = event.target.closest('.card').dataset.provider;
      const order = providerOrder().filter((p) => Boolean(state.settings.enabled[p]) === Boolean(state.settings.enabled[provider]));
      const down = event.key === 'ArrowDown';
      const target = order[order.indexOf(provider) + (down ? 1 : -1)];
      if (target) move(provider, target, down);
      cards.querySelector(`[data-provider="${provider}"] .drag-handle`).focus();
    });
  }

  function currentLanguage() {
    return I18N.normalize(state.settings && state.settings.language);
  }

  function tr(key, params) {
    return I18N.t(currentLanguage(), key, params);
  }

  function applyLanguage() {
    const language = currentLanguage();
    if (document.documentElement.lang !== language) setStatus('');
    document.documentElement.lang = language;
    document.querySelectorAll('[data-i18n]').forEach((el) => { el.textContent = tr(el.dataset.i18n); });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => { el.title = tr(el.dataset.i18nTitle); });
    document.querySelectorAll('.drag-handle').forEach((el) => {
      el.setAttribute('aria-label', tr('reorder', { name: el.dataset.name }));
    });
    const languageSel = document.getElementById('select-language');
    if (languageSel) languageSel.value = language;
    renderAiq();
  }

  function buildInstallCommand(os, extensionId) {
    if (os === 'mac') return `curl -fsSL ${INSTALL_BASE_URL}/install-native-host.sh | sh -s -- ${extensionId}`;
    if (os === 'win') return `& ([scriptblock]::Create((irm ${INSTALL_BASE_URL}/install-native-host.ps1))) -ExtensionId ${extensionId}`;
    return null;
  }

  function renderAiq() {
    const section = document.getElementById('aiq-section');
    section.hidden = !buildInstallCommand(aiq.os, chrome.runtime.id);
    const status = document.getElementById('aiq-status');
    status.textContent = tr(aiq.connected ? 'aiqConnected' : 'aiqNotConnected');
    status.classList.toggle('is-connected', aiq.connected);
    document.getElementById('btn-copy-aiq').textContent = tr(aiq.connected ? 'aiqCopyUpdate' : 'aiqCopyInstall');
  }

  async function loadAiqStatus() {
    const [platform, native] = await Promise.all([
      chrome.runtime.getPlatformInfo(),
      chrome.runtime.sendMessage({ type: 'GET_NATIVE_STATUS' }).catch(() => null)
    ]);
    aiq = { os: platform.os, connected: Boolean(native && native.connected) };
    renderAiq();
  }

  async function copyInstallCommand() {
    try {
      await navigator.clipboard.writeText(buildInstallCommand(aiq.os, chrome.runtime.id));
      setStatus(tr('aiqCopied', { terminal: aiq.os === 'win' ? 'PowerShell' : tr('terminal') }));
    } catch {
      setStatus(tr('aiqCopyFailed'));
    }
  }

  function setStatus(text) {
    const el = document.getElementById('status-msg');
    if (el) el.textContent = text || '';
  }

  function renderProvider(provider) {
    const box = document.getElementById(`metrics-${provider}`);
    if (!box) return;

    const displayMode = (state.settings && state.settings.displayMode) || 'remaining';
    const data = (state.data && state.data[provider]) || null;

    const update = (prefix, win) => {
      const pct = F.getDisplayPct(win, displayMode);
      const rem = F.getDisplayPct(win, 'remaining');
      const tier = F.getBarTier(rem);

      const barEl = box.querySelector(`[data-field="${prefix}-bar"]`);
      const pctEl = box.querySelector(`[data-field="${prefix}-pct"]`);
      const timeEl = box.querySelector(`[data-field="${prefix}-time"]`);

      if (barEl) {
        barEl.style.width = pct != null ? `${pct}%` : '0%';
        barEl.className = `fill tier-${tier}`;
      }
      if (pctEl) pctEl.textContent = pct != null ? `${pct}%` : '--%';
      if (timeEl) timeEl.textContent = win && win.resetAt ? F.formatResetCountdown(win.resetAt, currentLanguage()) : '--:--';
    };

    update('5h', data && data.fiveHour);
    update('1w', data && data.weekly);
  }

  function renderAll() {
    if (!state.settings) return;
    applyLanguage();
    const cards = document.querySelector('.cards');
    for (const p of providerOrder()) {
      const card = cards.querySelector(`.card[data-provider="${p}"]`);
      const enabled = Boolean(state.settings.enabled[p]);
      card.classList.toggle('is-disabled', !enabled);
      document.getElementById(`metrics-${p}`).hidden = !enabled;
      cards.appendChild(card);
      const cb = document.getElementById(`toggle-${p}`);
      if (cb) cb.checked = Boolean(state.settings.enabled && state.settings.enabled[p]);
      renderProvider(p);
    }
    const modeSel = document.getElementById('select-display-mode');
    if (modeSel) modeSel.value = state.settings.displayMode || 'remaining';
  }

  async function loadState() {
    await settingsSaveQueue;
    const revision = storageRevision;
    const res = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
    if (revision !== storageRevision) return loadState();
    if (res && res.ok) {
      state = { settings: res.settings, data: res.data || {} };
      renderAll();
    }
  }

  function saveSettings(partial) {
    state.settings = {
      ...state.settings,
      ...partial,
      enabled: { ...state.settings.enabled, ...(partial.enabled || {}) }
    };
    state.settings.providerOrder = providerOrder();
    renderAll();
    const settings = structuredClone(state.settings);
    // Preserve rapid checkbox/drag changes in order without stale responses reverting the UI.
    settingsSaveQueue = settingsSaveQueue.then(async () => {
      const res = await chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings });
      if (!res || !res.ok) throw new Error('settings_save_failed');
    }).catch(() => setStatus(tr('saveFailed')));
    return settingsSaveQueue;
  }

  async function syncProvider(provider) {
    const name = provider.toUpperCase();
    setStatus(tr('syncing', { name }));
    const res = await chrome.runtime.sendMessage({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider });
    await loadState();
    if (res && res.ok) {
      setStatus(tr('syncDone', { name }));
    } else {
      const detail = res && res.error ? ` (${res.error})` : '';
      setStatus(tr('syncFailed', { name, detail }));
    }
  }

  function handleStorageChange(changes, areaName) {
    if (areaName !== 'local') return;
    const dataChange = changes.ai_quota_data_v1;
    const settingsChange = changes.ai_quota_settings_v1;
    if (!dataChange && !settingsChange) return;
    storageRevision++;
    if (dataChange) state.data = dataChange.newValue || {};
    if (settingsChange) state.settings = settingsChange.newValue || null;
    renderAll();
  }

  chrome.storage.onChanged.addListener(handleStorageChange);

  document.addEventListener('DOMContentLoaded', async () => {
    try {
      await loadState();
    } finally {
      document.body.classList.remove('is-loading');
    }
    setupReordering();
    loadAiqStatus();
    document.getElementById('btn-copy-aiq').addEventListener('click', copyInstallCommand);

    for (const p of PROVIDERS) {
      const cb = document.getElementById(`toggle-${p}`);
      if (cb) {
        cb.addEventListener('change', () => {
          const order = providerOrder().filter((provider) => provider !== p);
          order.push(p);
          saveSettings({ enabled: { [p]: cb.checked }, providerOrder: order });
        });
      }
    }

    document.querySelectorAll('.btn-sync').forEach((btn) => {
      btn.addEventListener('click', () => syncProvider(btn.dataset.provider));
    });

    const syncAllBtn = document.getElementById('btn-sync-all');
    if (syncAllBtn) {
      syncAllBtn.addEventListener('click', async () => {
        setStatus(tr('syncingAll'));
        await Promise.all(PROVIDERS.filter((p) => state.settings.enabled[p]).map((p) => chrome.runtime.sendMessage({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: p }).catch(() => null)));
        await loadState();
        setStatus(tr('syncAllDone'));
      });
    }

    const modeSel = document.getElementById('select-display-mode');
    if (modeSel) {
      modeSel.addEventListener('change', () => saveSettings({ displayMode: modeSel.value }));
    }

    const languageSel = document.getElementById('select-language');
    if (languageSel) {
      languageSel.addEventListener('change', () => saveSettings({ language: languageSel.value }));
    }
  });
})();
