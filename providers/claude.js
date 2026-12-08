// Claude Provider (claude.ai)
// Fetches live 5-hour & 7-day usage via same-origin /api/organizations/{id}/usage
// and mounts the 2-row inline quota widget next to the bottom-left profile bar.
(() => {
  'use strict';

  const PROVIDER = 'claude';
  const USAGE_URL = 'https://claude.ai/settings/usage';
  const F = window.AIQuotaFormat;
  const UI = window.AIQuotaUI;

  let currentSettings = null;
  let currentQuota = null;
  let widget = null;
  let cachedOrgId = null;

  async function fetchClaudeOrgId() {
    if (cachedOrgId) return cachedOrgId;
    const res = await fetch('https://claude.ai/api/organizations', {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`org_http_${res.status}`);
    const list = await res.json();
    if (Array.isArray(list) && list.length > 0) {
      // Prefer chat-capable org
      const chatOrg = list.find((o) => Array.isArray(o.capabilities) && o.capabilities.includes('chat')) || list[0];
      cachedOrgId = chatOrg.uuid || chatOrg.id;
      return cachedOrgId;
    }
    throw new Error('no_org_found');
  }

  async function syncClaudeQuota() {
    try {
      return await chrome.runtime.sendMessage({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: PROVIDER });
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  }

  async function fetchAndSaveClaudeQuota() {
    try {
      const orgId = await fetchClaudeOrgId();
      const res = await fetch(`https://claude.ai/api/organizations/${encodeURIComponent(orgId)}/usage`, {
        credentials: 'include',
        cache: 'no-store',
        headers: { Accept: 'application/json' }
      });
      if (!res.ok) throw new Error(`usage_http_${res.status}`);
      const json = await res.json();

      const parseWindow = (w) => {
        if (!w || w.utilization == null) return null;
        // Claude's utilization is 0-100 (used %)
        const used = Number(w.utilization);
        const remainingPct = F.clampPct(100 - used);
        const resetAt = w.resets_at ? Date.parse(w.resets_at) : null;
        return {
          remainingPct,
          resetAt: Number.isNaN(resetAt) ? null : resetAt
        };
      };

      const parsed = {
        fiveHour: parseWindow(json.five_hour),
        weekly: parseWindow(json.seven_day),
        source: 'claude_api',
        error: null
      };

      const saved = await chrome.runtime.sendMessage({
        type: 'SAVE_PROVIDER_QUOTA',
        provider: PROVIDER,
        data: parsed
      });
      if (!saved || !saved.ok) throw new Error((saved && saved.error) || 'quota_save_failed');
      currentQuota = saved.data;
      renderIfReady();
      return { ok: true, data: saved.data };
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  }

  function findClaudeProfileAnchor() {
    const sidebar = document.querySelector('nav, aside');
    if (!sidebar) return { collapsed: false, anchor: null };
    const sRect = sidebar.getBoundingClientRect();
    if (sRect.width < 160) return { collapsed: true, anchor: null };

    const bottomThreshold = window.innerHeight - 140;
    const buttons = Array.from(sidebar.querySelectorAll('button, [role="button"]')).filter((btn) => {
      const r = btn.getBoundingClientRect();
      return r.width >= 150 && r.height >= 36 && r.height <= 88 && r.top >= bottomThreshold;
    });

    // Bottom-most profile button in Claude sidebar
    if (buttons.length > 0) {
      const profileBtn = buttons[buttons.length - 1];
      const cs = getComputedStyle(profileBtn);
      if (cs.display === 'flex' || cs.display === 'inline-flex') {
        const trailingIcon = profileBtn.querySelector(':scope > svg:last-child, :scope > div:last-child svg')?.closest(':scope > *');
        return {
          collapsed: false,
          anchor: { container: profileBtn, insertBefore: trailingIcon || null }
        };
      }
    }
    return { collapsed: false, anchor: null };
  }

  function renderIfReady() {
    if (!currentSettings) return;
    const enabled = currentSettings.enabled && currentSettings.enabled[PROVIDER];
    if (!enabled) {
      if (widget && widget.root.parentElement) widget.root.remove();
      return;
    }

    if (!widget) {
      widget = UI.createWidget({
        provider: PROVIDER,
        usageUrl: USAGE_URL,
        onManualRefresh: () => syncClaudeQuota()
      });
    }

    const { anchor } = findClaudeProfileAnchor();
    UI.mountWidget(widget.root, anchor);
    widget.render(currentQuota, currentSettings);
  }

  async function init() {
    try {
      const state = await chrome.runtime.sendMessage({ type: 'GET_STATE' });
      if (state && state.ok) {
        currentSettings = state.settings;
        currentQuota = (state.data && state.data[PROVIDER]) || null;
      }
    } catch {
      return;
    }

    renderIfReady();

    if (currentSettings && currentSettings.enabled && currentSettings.enabled[PROVIDER]) {
      setTimeout(() => syncClaudeQuota(), 1500);
    }

    let mountDebounce = null;
    const observer = new MutationObserver(() => {
      if (mountDebounce) return;
      mountDebounce = setTimeout(() => {
        mountDebounce = null;
        renderIfReady();
      }, 500);
    });
    observer.observe(document.body, { childList: true, subtree: true });

    setInterval(() => {
      if (widget && currentSettings) widget.render(currentQuota, currentSettings);
    }, 30000);

    setInterval(() => {
      if (currentSettings && currentSettings.enabled && currentSettings.enabled[PROVIDER]) {
        syncClaudeQuota();
      }
    }, 5 * 60000);
  }

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg) return false;
    if (msg.type === 'QUOTA_UPDATED' && msg.provider === PROVIDER) {
      currentQuota = msg.data;
      renderIfReady();
    } else if (msg.type === 'SETTINGS_UPDATED') {
      currentSettings = msg.settings;
      renderIfReady();
    } else if (msg.type === 'FORCE_SYNC_PROVIDER') {
      fetchAndSaveClaudeQuota().then(sendResponse);
      return true;
    }
    return false;
  });

  init();
})();
