// Background Service Worker (Manifest V3)
// Handles periodic sync alarms, direct provider usage sync, and state storage.
importScripts('shared/i18n.js', 'shared/gemini-api.js');

const STORAGE_KEY_DATA = 'ai_quota_data_v1';
const STORAGE_KEY_SETTINGS = 'ai_quota_settings_v1';

const DEFAULT_SETTINGS = {
  enabled: {
    gemini: true,
    claude: true,
    chatgpt: true
  },
  providerOrder: ['gemini', 'claude', 'chatgpt'],
  language: globalThis.AIQuotaI18n.DEFAULT_LANGUAGE,
  displayMode: 'remaining', // 'remaining' (남은 양 %) | 'used' (사용량 %)
  syncIntervalMinutes: 10
};

let quotaSaveQueue = Promise.resolve();
const PROVIDERS = ['gemini', 'claude', 'chatgpt'];
const TAB_PATTERNS = {
  gemini: 'https://gemini.google.com/*',
  claude: 'https://claude.ai/*',
  chatgpt: 'https://chatgpt.com/*'
};
const NATIVE_HOST_NAME = 'com.aiquotabar.host';
const NATIVE_RECONNECT_MS = 60000;
const NATIVE_SETTLE_MS = 500;
const LIVE_REFRESH_TTL_MS = 5000;
const PROVIDER_SYNC_TIMEOUT_MS = 20000;
const NATIVE_COMMANDS = ['get', 'refresh'];
let nativePort = null;
let nativePortOpenedAt = 0;
let nativeReconnectTimer = null;
let cachedClaudeOrgId = null;
const providerSyncInFlight = {};
const lastLiveRefreshAt = {};

async function getSettings() {
  const res = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  return {
    ...DEFAULT_SETTINGS,
    ...(res[STORAGE_KEY_SETTINGS] || {}),
    enabled: {
      ...DEFAULT_SETTINGS.enabled,
      ...((res[STORAGE_KEY_SETTINGS] && res[STORAGE_KEY_SETTINGS].enabled) || {})
    }
  };
}

async function getAllQuotaData() {
  const res = await chrome.storage.local.get(STORAGE_KEY_DATA);
  return res[STORAGE_KEY_DATA] || {};
}

function saveProviderQuota(provider, payload) {
  // All providers share one storage object: serialize read-modify-write operations.
  const operation = quotaSaveQueue.then(async () => {
    if (!PROVIDERS.includes(provider)) throw new Error('invalid_provider');
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      throw new Error('invalid_quota_data');
    }
    const current = await getAllQuotaData();
    const next = {
      ...current,
      [provider]: {
        ...(current[provider] || {}),
        ...payload,
        updatedAt: Date.now()
      }
    };
    await chrome.storage.local.set({ [STORAGE_KEY_DATA]: next });
    await broadcastQuotaUpdate(provider, next[provider]);
    return next[provider];
  });
  // A failed write must not prevent subsequent updates.
  quotaSaveQueue = operation.catch(() => {});
  return operation;
}

async function broadcastQuotaUpdate(provider, data) {
  const patterns = {
    gemini: 'https://gemini.google.com/*',
    claude: 'https://claude.ai/*',
    chatgpt: 'https://chatgpt.com/*'
  };
  const url = patterns[provider];
  if (!url) return;
  try {
    const tabs = await chrome.tabs.query({ url });
    for (const tab of tabs) {
      if (tab.id != null) {
        chrome.tabs.sendMessage(tab.id, {
          type: 'QUOTA_UPDATED',
          provider,
          data
        }).catch(() => {});
      }
    }
  } catch {
    // Ignore tab query errors
  }
}

function clampPct(value) {
  if (value == null || Number.isNaN(Number(value))) return null;
  return Math.max(0, Math.min(100, Math.round(Number(value))));
}

function errorText(err) {
  return String(err && err.message ? err.message : err);
}

async function fetchJson(url, headers = {}) {
  const res = await fetch(url, {
    credentials: 'include',
    cache: 'no-store',
    headers: { Accept: 'application/json', ...headers }
  });
  if (!res.ok) throw new Error(`http_${res.status}`);
  return res.json();
}

function parseClaudeWindow(w) {
  if (!w || w.utilization == null) return null;
  const resetAt = w.resets_at ? Date.parse(w.resets_at) : null;
  return {
    remainingPct: clampPct(100 - Number(w.utilization)),
    resetAt: Number.isNaN(resetAt) ? null : resetAt
  };
}

async function fetchClaudeUsage() {
  if (!cachedClaudeOrgId) {
    const list = await fetchJson('https://claude.ai/api/organizations');
    if (!Array.isArray(list) || list.length === 0) throw new Error('no_org_found');
    const chatOrg = list.find((o) => Array.isArray(o.capabilities) && o.capabilities.includes('chat')) || list[0];
    cachedClaudeOrgId = chatOrg.uuid || chatOrg.id;
  }
  let json;
  try {
    json = await fetchJson(`https://claude.ai/api/organizations/${encodeURIComponent(cachedClaudeOrgId)}/usage`);
  } catch (err) {
    cachedClaudeOrgId = null;
    throw err;
  }
  return {
    fiveHour: parseClaudeWindow(json.five_hour),
    weekly: parseClaudeWindow(json.seven_day)
  };
}

function parseChatGPTWindow(w) {
  if (!w) return null;
  let remainingPct = null;
  if (w.used_percent != null) {
    remainingPct = clampPct(100 - Number(w.used_percent));
  } else if (w.remaining_percent != null) {
    remainingPct = clampPct(Number(w.remaining_percent));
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

async function fetchChatGPTUsage() {
  const session = await fetchJson('https://chatgpt.com/api/auth/session');
  if (!session || !session.accessToken) throw new Error('no_access_token');
  const json = await fetchJson('https://chatgpt.com/backend-api/wham/usage', {
    Authorization: `Bearer ${session.accessToken}`
  });
  const rl = json.rate_limit || json;
  return {
    fiveHour: parseChatGPTWindow(rl.primary_window || rl.five_hour),
    weekly: parseChatGPTWindow(rl.secondary_window || rl.weekly || rl.seven_day)
  };
}

const PROVIDER_FETCHERS = {
  gemini: () => globalThis.AIQuotaGeminiAPI.fetchUsage(''),
  claude: fetchClaudeUsage,
  chatgpt: fetchChatGPTUsage
};

async function syncProviderViaTab(provider) {
  const tabs = await chrome.tabs.query({ url: TAB_PATTERNS[provider] }).catch(() => []);
  const tab = tabs.filter((t) => t.id != null)
    .sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed || 0) - (a.lastAccessed || 0))[0];
  if (!tab) return { ok: false, error: 'no_open_tab' };
  try {
    const res = await chrome.tabs.sendMessage(tab.id, { type: 'FORCE_SYNC_PROVIDER' });
    return res || { ok: false, error: 'empty_sync_response' };
  } catch (err) {
    return { ok: false, error: errorText(err) };
  }
}

function syncProviderNow(provider) {
  if (!PROVIDERS.includes(provider)) return Promise.resolve({ ok: false, error: 'invalid_provider' });
  if (providerSyncInFlight[provider]) return providerSyncInFlight[provider];

  providerSyncInFlight[provider] = (async () => {
    const tabRes = await syncProviderViaTab(provider);
    if (tabRes && tabRes.ok) return { ...tabRes, via: 'tab' };
    if (provider === 'gemini' && tabRes.error !== 'no_open_tab') return tabRes;
    const fetcher = PROVIDER_FETCHERS[provider];
    let directError;
    try {
      const parsed = await fetcher();
      if (!parsed.fiveHour && !parsed.weekly) throw new Error('no_quota_data');
      const data = await saveProviderQuota(provider, { ...parsed, source: 'background_api', error: null });
      return { ok: true, data, via: 'background' };
    } catch (err) {
      directError = errorText(err);
    }
    return {
      ok: false,
      via: 'none',
      error: `background:${directError}; tab:${(tabRes && tabRes.error) || 'unknown'}`
    };
  })().finally(() => {
    providerSyncInFlight[provider] = null;
  });

  return providerSyncInFlight[provider];
}

function withTimeout(promise, ms, error) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve({ ok: false, error }), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function buildQuotaSnapshot(data, settings) {
  const providers = {};
  for (const provider of settings.providerOrder || PROVIDERS) {
    if (!PROVIDERS.includes(provider) || !settings.enabled[provider]) continue;
    const entry = data[provider] || {};
    providers[provider] = {
      fiveHour: entry.fiveHour || null,
      weekly: entry.weekly || null,
      updatedAt: entry.updatedAt || null,
      source: entry.source || null,
      error: entry.error || null
    };
  }
  return {
    generatedAt: Date.now(),
    displayMode: settings.displayMode === 'used' ? 'used' : 'remaining',
    language: globalThis.AIQuotaI18n.normalize(settings.language),
    providers
  };
}

async function refreshEnabledProviders() {
  const settings = await getSettings();
  const targets = PROVIDERS.filter((p) => settings.enabled[p]);
  const results = {};
  await Promise.all(targets.map(async (provider) => {
    const last = lastLiveRefreshAt[provider] || 0;
    const waitMs = LIVE_REFRESH_TTL_MS - (Date.now() - last);
    if (waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
    const res = await withTimeout(syncProviderNow(provider), PROVIDER_SYNC_TIMEOUT_MS, 'timeout');
    if (res.ok) lastLiveRefreshAt[provider] = Date.now();
    results[provider] = { ok: !!res.ok, via: res.via || null, error: res.ok ? null : (res.error || 'unknown') };
  }));
  const data = await getAllQuotaData();
  return { snapshot: buildQuotaSnapshot(data, settings), results };
}

async function handleNativeMessage(port, msg) {
  if (!msg || typeof msg.id !== 'string') return;
  const reply = (body) => {
    try {
      port.postMessage({ id: msg.id, ...body });
    } catch {
      // Port closed before the reply was ready
    }
  };
  if (!NATIVE_COMMANDS.includes(msg.cmd)) {
    reply({ ok: false, error: 'unknown_command' });
    return;
  }
  try {
    if (msg.cmd === 'get') {
      const [settings, data] = await Promise.all([getSettings(), getAllQuotaData()]);
      reply({ ok: true, live: false, snapshot: buildQuotaSnapshot(data, settings), results: {} });
      return;
    }
    const { snapshot, results } = await refreshEnabledProviders();
    reply({ ok: true, live: true, snapshot, results });
  } catch (err) {
    reply({ ok: false, error: errorText(err) });
  }
}

function scheduleNativeReconnect() {
  if (nativeReconnectTimer) return;
  nativeReconnectTimer = setTimeout(() => {
    nativeReconnectTimer = null;
    connectNativeHost();
  }, NATIVE_RECONNECT_MS);
}

function connectNativeHost() {
  if (nativePort || !chrome.runtime || typeof chrome.runtime.connectNative !== 'function') return;
  let port;
  try {
    port = chrome.runtime.connectNative(NATIVE_HOST_NAME);
  } catch {
    scheduleNativeReconnect();
    return;
  }
  nativePort = port;
  nativePortOpenedAt = Date.now();
  port.onMessage.addListener((msg) => {
    handleNativeMessage(port, msg);
  });
  port.onDisconnect.addListener(() => {
    void chrome.runtime.lastError;
    if (nativePort === port) nativePort = null;
    scheduleNativeReconnect();
  });
}

async function getNativeStatus() {
  connectNativeHost();
  const waitMs = NATIVE_SETTLE_MS - (Date.now() - nativePortOpenedAt);
  if (nativePort && waitMs > 0) await new Promise((resolve) => setTimeout(resolve, waitMs));
  return { ok: true, connected: nativePort != null };
}

async function setupAlarms() {
  const settings = await getSettings();
  const periodInMinutes = Math.max(5, Number(settings.syncIntervalMinutes) || 10);
  await chrome.alarms.clear('ai_quota_periodic_sync');
  chrome.alarms.create('ai_quota_periodic_sync', { periodInMinutes });
}

chrome.runtime.onInstalled.addListener(async () => {
  const existing = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  if (!existing[STORAGE_KEY_SETTINGS]) {
    const language = globalThis.AIQuotaI18n.detect(chrome.i18n.getUILanguage());
    await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: { ...DEFAULT_SETTINGS, language } });
  }
  await setupAlarms();
});

chrome.runtime.onStartup.addListener(async () => {
  await setupAlarms();
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== 'ai_quota_periodic_sync') return;
  connectNativeHost();
  const settings = await getSettings();
  if (settings.enabled.gemini) {
    const geminiTabs = await chrome.tabs.query({ url: 'https://gemini.google.com/*' }).catch(() => []);
    if (geminiTabs.length > 0) {
      await syncProviderNow('gemini');
    }
  }
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || !msg.type) return false;

  if (msg.type === 'GET_STATE') {
    (async () => {
      const [settings, data] = await Promise.all([getSettings(), getAllQuotaData()]);
      sendResponse({ ok: true, settings, data });
    })();
    return true;
  }

  if (msg.type === 'SAVE_SETTINGS') {
    (async () => {
      const current = await getSettings();
      const merged = {
        ...current,
        ...(msg.settings || {}),
        enabled: {
          ...current.enabled,
          ...((msg.settings && msg.settings.enabled) || {})
        }
      };
      await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: merged });
      await setupAlarms();
      // Notify all supported tabs
      for (const url of ['https://gemini.google.com/*', 'https://claude.ai/*', 'https://chatgpt.com/*']) {
        const tabs = await chrome.tabs.query({ url }).catch(() => []);
        for (const tab of tabs) {
          if (tab.id != null) {
            chrome.tabs.sendMessage(tab.id, { type: 'SETTINGS_UPDATED', settings: merged }).catch(() => {});
          }
        }
      }
      sendResponse({ ok: true, settings: merged });
    })();
    return true;
  }

  if (msg.type === 'SAVE_PROVIDER_QUOTA') {
    (async () => {
      try {
        const saved = await saveProviderQuota(msg.provider, msg.data || {});
        sendResponse({ ok: true, data: saved });
      } catch (err) {
        sendResponse({ ok: false, error: String(err.message || err) });
      }
    })();
    return true;
  }

  if (msg.type === 'GEMINI_USAGE_PARSED') {
    if (!msg.data || (!msg.data.fiveHour && !msg.data.weekly)) {
      sendResponse({ ok: false, error: 'no_quota_data' });
      return false;
    }
    (async () => {
      const saved = await saveProviderQuota('gemini', {
        ...(msg.data || {}),
        source: 'usage_page',
        error: null
      });
      sendResponse({ ok: true, data: saved });
    })().catch((err) => sendResponse({ ok: false, error: String(err.message || err) }));
    return true;
  }

  if (msg.type === 'GET_NATIVE_STATUS') {
    getNativeStatus().then(sendResponse);
    return true;
  }

  if (msg.type === 'SYNC_ACTIVE_TAB_PROVIDER') {
    (async () => {
      const provider = msg.provider;
      if (!PROVIDERS.includes(provider)) {
        sendResponse({ ok: false, error: 'invalid_provider' });
        return;
      }
      sendResponse(await syncProviderNow(provider));
    })();
    return true;
  }

  return false;
});

connectNativeHost();
