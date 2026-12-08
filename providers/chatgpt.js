// ChatGPT Provider (chatgpt.com)
// Fetches 5-hour & 7-day subscription usage via same-origin /backend-api/wham/usage
// and mounts the 2-row inline quota widget next to the bottom-left profile bar.
(() => {
  'use strict';

  const PROVIDER = 'chatgpt';
  const USAGE_URL = 'https://chatgpt.com/#settings/Usage';
  const F = window.AIQuotaFormat;
  const UI = window.AIQuotaUI;

  let currentSettings = null;
  let currentQuota = null;
  let widget = null;

  async function getAccessToken() {
    const res = await fetch('https://chatgpt.com/api/auth/session', {
      credentials: 'include',
      cache: 'no-store',
      headers: { Accept: 'application/json' }
    });
    if (!res.ok) throw new Error(`session_http_${res.status}`);
    const data = await res.json();
    if (!data || !data.accessToken) throw new Error('no_access_token');
    return data.accessToken;
  }

  function parseWindow(w) {
    if (!w) return null;
    let remainingPct = null;
    if (w.used_percent != null) {
      remainingPct = F.clampPct(100 - Number(w.used_percent));
    } else if (w.remaining_percent != null) {
      remainingPct = F.clampPct(Number(w.remaining_percent));
    }

    let resetAt = null;
    if (w.reset_at != null) {
      const n = Number(w.reset_at);
      if (!Number.isNaN(n)) {
        resetAt = n < 1e12 ? n * 1000 : n;
      } else {
        const ts = Date.parse(w.reset_at);
        if (!Number.isNaN(ts)) resetAt = ts;
      }
    } else if (w.reset_after_seconds != null) {
      resetAt = Date.now() + Number(w.reset_after_seconds) * 1000;
    }

    if (remainingPct == null && resetAt == null) return null;
    return { remainingPct, resetAt };
  }

  async function syncChatGPTQuota() {
    try {
      return await chrome.runtime.sendMessage({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: PROVIDER });
    } catch (err) {
      return { ok: false, error: String(err && err.message ? err.message : err) };
    }
  }

  async function fetchAndSaveChatGPTQuota() {
    try {
      const token = await getAccessToken();
      const res = await fetch('https://chatgpt.com/backend-api/wham/usage', {
        credentials: 'include',
        cache: 'no-store',
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`
        }
      });
      if (!res.ok) throw new Error(`wham_http_${res.status}`);
      const json = await res.json();

      const rl = json.rate_limit || json;
      const fiveHour = parseWindow(rl.primary_window || rl.five_hour);
      const weekly = parseWindow(rl.secondary_window || rl.weekly || rl.seven_day);

      const parsed = {
        fiveHour,
        weekly,
        source: 'chatgpt_wham_api',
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

  function findChatGPTProfileAnchor() {
    const sidebar = document.querySelector('nav[aria-label], nav, aside');
    if (!sidebar) return { collapsed: false, anchor: null };
    const sRect = sidebar.getBoundingClientRect();
    if (sRect.width < 160) return { collapsed: true, anchor: null };

    const profileBtn =
      sidebar.querySelector('[data-testid="accounts-profile-button"]') ||
      sidebar.querySelector('[data-testid="profile-button"]');

    if (profileBtn) {
      const cs = getComputedStyle(profileBtn);
      if (cs.display === 'flex' || cs.display === 'inline-flex') {
        return {
          collapsed: false,
          anchor: { container: profileBtn, insertBefore: null }
        };
      }
    }

    const bottomThreshold = window.innerHeight - 140;
    const buttons = Array.from(sidebar.querySelectorAll('button, [role="button"]')).filter((btn) => {
      const r = btn.getBoundingClientRect();
      return r.width >= 150 && r.height >= 36 && r.height <= 88 && r.top >= bottomThreshold;
    });

    if (buttons.length > 0) {
      const lastBtn = buttons[buttons.length - 1];
      const cs = getComputedStyle(lastBtn);
      if (cs.display === 'flex' || cs.display === 'inline-flex') {
        return {
          collapsed: false,
          anchor: { container: lastBtn, insertBefore: null }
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
        onManualRefresh: () => syncChatGPTQuota()
      });
    }

    const { anchor } = findChatGPTProfileAnchor();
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
      setTimeout(() => syncChatGPTQuota(), 1500);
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
        syncChatGPTQuota();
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
      fetchAndSaveChatGPTQuota().then(sendResponse);
      return true;
    }
    return false;
  });

  init();
})();
