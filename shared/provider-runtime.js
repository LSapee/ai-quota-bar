window.AIQuotaProviderRuntime = (() => {
  'use strict';

  const UI = window.AIQuotaUI;
  const API = globalThis.AIQuotaProviderAPI;
  const LOAD_SYNC_DELAY_MS = 1500;
  const LOAD_SYNC_STALE_MS = 60000;
  const MUTATION_DEBOUNCE_MS = 400;
  const RENDER_INTERVAL_MS = 30000;

  function isExtensionAlive() {
    return !!(chrome.runtime && chrome.runtime.id);
  }

  function start(config) {
    const { provider, usageUrl, findProfileTarget, findSidebar, onPageChange } = config;
    let currentSettings = null;
    let currentQuota = null;
    let widget = null;
    let observer = null;
    let renderTimer = null;

    const isEnabled = () => !!(currentSettings && currentSettings.enabled && currentSettings.enabled[provider]);

    async function requestSync() {
      try {
        return await chrome.runtime.sendMessage({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider });
      } catch (err) {
        return { ok: false, error: API.errorText(err) };
      }
    }

    async function saveQuota(quota, source) {
      const saved = await chrome.runtime.sendMessage({
        type: 'SAVE_PROVIDER_QUOTA',
        provider,
        data: { ...quota, source, error: null }
      });
      if (!saved || !saved.ok) throw new Error((saved && saved.error) || 'quota_save_failed');
      currentQuota = saved.data;
      render();
      return saved.data;
    }

    async function fetchAndSave() {
      try {
        const quota = await API.fetchUsage(provider, { pathname: location.pathname });
        return { ok: true, data: await saveQuota(quota, 'tab_api') };
      } catch (err) {
        return { ok: false, error: API.errorText(err) };
      }
    }

    function render() {
      if (!currentSettings) return;
      if (!isEnabled()) {
        if (widget && widget.root.parentElement) widget.root.remove();
        return;
      }
      if (!widget) {
        widget = UI.createWidget({ provider, usageUrl, onManualRefresh: requestSync });
      }
      const sidebar = typeof findSidebar === 'function' ? findSidebar() : null;
      const target = typeof findProfileTarget === 'function' ? findProfileTarget(sidebar) : null;
      UI.mountWidget(widget.root, target, { sidebar });
      widget.render(currentQuota, currentSettings);
    }

    function stop() {
      if (observer) observer.disconnect();
      if (renderTimer) clearInterval(renderTimer);
      observer = null;
      renderTimer = null;
    }

    function handlePageChange() {
      if (!isExtensionAlive()) {
        stop();
        return;
      }
      if (typeof onPageChange === 'function') onPageChange();
      render();
    }

    async function init() {
      try {
        const state = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
        if (!state || !state.ok) return;
        currentSettings = state.settings;
        currentQuota = (state.data && state.data[provider]) || null;
      } catch {
        return;
      }

      handlePageChange();

      const updatedAt = currentQuota && currentQuota.updatedAt;
      if (isEnabled() && (!updatedAt || Date.now() - updatedAt > LOAD_SYNC_STALE_MS)) {
        setTimeout(requestSync, LOAD_SYNC_DELAY_MS);
      }

      let debounce = null;
      observer = new MutationObserver(() => {
        if (debounce) return;
        debounce = setTimeout(() => {
          debounce = null;
          handlePageChange();
        }, MUTATION_DEBOUNCE_MS);
      });
      observer.observe(document.body, { childList: true, subtree: true });

      renderTimer = setInterval(() => {
        if (!isExtensionAlive()) stop();
        else if (widget && currentSettings) widget.render(currentQuota, currentSettings);
      }, RENDER_INTERVAL_MS);
    }

    chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
      if (!msg) return false;
      if (msg.type === 'QUOTA_UPDATED' && msg.provider === provider) {
        currentQuota = msg.data;
        render();
      } else if (msg.type === 'SETTINGS_UPDATED') {
        currentSettings = msg.settings;
        render();
      } else if (msg.type === 'FORCE_SYNC_PROVIDER') {
        fetchAndSave().then(sendResponse);
        return true;
      }
      return false;
    });

    init();

    return { requestSync, fetchAndSave, saveQuota, getQuota: () => currentQuota };
  }

  return { start };
})();
