// Background Service Worker (Manifest V3)
// Handles periodic sync alarms, direct provider usage sync, and state storage.
importScripts(
  'shared/i18n.js',
  'shared/provider-api.js',
  'shared/gemini-api.js',
  'shared/claude-api.js',
  'shared/chatgpt-api.js'
);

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
  displayMode: 'remaining' // 'remaining' (남은 양 %) | 'used' (사용량 %)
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
const DISPLAY_MODES = ['remaining', 'used'];
const QUOTA_TEXT_MAX = 200;
const PERIODIC_ALARM = 'ai_quota_periodic_sync';
const PERIODIC_SYNC_PROVIDERS = ['claude', 'chatgpt'];
const PERIODIC_SYNC_MINUTES = 10;
const API = globalThis.AIQuotaProviderAPI;
let nativePort = null;
let nativePortOpenedAt = 0;
let nativeReconnectTimer = null;
const providerSyncInFlight = {};
const lastLiveRefreshAt = {};

function isPlainObject(value) {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function sanitizeProviderOrder(order) {
  const valid = Array.isArray(order) ? order.filter((p, i) => PROVIDERS.includes(p) && order.indexOf(p) === i) : [];
  return [...valid, ...PROVIDERS.filter((p) => !valid.includes(p))];
}

function sanitizeSettings(input, base = DEFAULT_SETTINGS) {
  const src = isPlainObject(input) ? input : {};
  const enabledSrc = isPlainObject(src.enabled) ? src.enabled : {};
  const enabled = {};
  for (const provider of PROVIDERS) {
    enabled[provider] = typeof enabledSrc[provider] === 'boolean' ? enabledSrc[provider] : base.enabled[provider];
  }
  return {
    enabled,
    providerOrder: sanitizeProviderOrder('providerOrder' in src ? src.providerOrder : base.providerOrder),
    language: globalThis.AIQuotaI18n.normalize('language' in src ? src.language : base.language),
    displayMode: DISPLAY_MODES.includes(src.displayMode) ? src.displayMode : base.displayMode
  };
}

function sanitizeWindow(value) {
  if (!isPlainObject(value)) return null;
  const remainingPct = API.clampPct(value.remainingPct);
  const resetAt = Number(value.resetAt);
  const out = {
    remainingPct,
    resetAt: value.resetAt != null && Number.isFinite(resetAt) && resetAt > 0 ? resetAt : null
  };
  return out.remainingPct == null && out.resetAt == null ? null : out;
}

function sanitizeText(value) {
  return typeof value === 'string' && value ? value.slice(0, QUOTA_TEXT_MAX) : null;
}

function sanitizeQuota(payload) {
  if (!isPlainObject(payload)) throw new Error('invalid_quota_data');
  const out = {};
  if ('fiveHour' in payload) out.fiveHour = sanitizeWindow(payload.fiveHour);
  if ('weekly' in payload) out.weekly = sanitizeWindow(payload.weekly);
  if ('source' in payload) out.source = sanitizeText(payload.source);
  if ('error' in payload) out.error = sanitizeText(payload.error);
  if (Number.isInteger(payload.parserVersion)) out.parserVersion = payload.parserVersion;
  return out;
}

async function getSettings() {
  const res = await chrome.storage.local.get(STORAGE_KEY_SETTINGS);
  return sanitizeSettings(res[STORAGE_KEY_SETTINGS]);
}

async function getAllQuotaData() {
  const res = await chrome.storage.local.get(STORAGE_KEY_DATA);
  return res[STORAGE_KEY_DATA] || {};
}

function saveProviderQuota(provider, payload) {
  // All providers share one storage object: serialize read-modify-write operations.
  const operation = quotaSaveQueue.then(async () => {
    if (!PROVIDERS.includes(provider)) throw new Error('invalid_provider');
    const clean = sanitizeQuota(payload);
    const current = await getAllQuotaData();
    const next = {
      ...current,
      [provider]: {
        ...(current[provider] || {}),
        ...clean,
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

async function sendToProviderTabs(provider, message) {
  const tabs = await chrome.tabs.query({ url: TAB_PATTERNS[provider] }).catch(() => []);
  for (const tab of tabs) {
    if (tab.id != null) chrome.tabs.sendMessage(tab.id, message).catch(() => {});
  }
}

async function broadcastQuotaUpdate(provider, data) {
  await sendToProviderTabs(provider, { type: 'QUOTA_UPDATED', provider, data });
}

const errorText = API.errorText;

function providerForUrl(url) {
  if (typeof url !== 'string') return null;
  for (const provider of PROVIDERS) {
    if (url.startsWith(TAB_PATTERNS[provider].slice(0, -1))) return provider;
  }
  return null;
}

function tabPathname(tab) {
  try {
    return tab && tab.url ? new URL(tab.url).pathname : '';
  } catch {
    return '';
  }
}

async function findProviderTab(provider) {
  const tabs = await chrome.tabs.query({ url: TAB_PATTERNS[provider] }).catch(() => []);
  return tabs.filter((t) => t.id != null)
    .sort((a, b) => Number(b.active) - Number(a.active) || (b.lastAccessed || 0) - (a.lastAccessed || 0))[0] || null;
}

async function syncProviderViaTab(provider, tab) {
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
    const tab = await findProviderTab(provider);
    const tabRes = await syncProviderViaTab(provider, tab);
    if (tabRes && tabRes.ok) return { ...tabRes, via: 'tab' };
    if (tab && !tab.url) return { ...tabRes, via: 'none' };
    let directError;
    try {
      const parsed = await API.fetchUsage(provider, { pathname: tabPathname(tab) });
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
  await chrome.alarms.clear(PERIODIC_ALARM);
  chrome.alarms.create(PERIODIC_ALARM, { periodInMinutes: PERIODIC_SYNC_MINUTES });
}

async function syncOpenProviders() {
  const settings = await getSettings();
  await Promise.all(PERIODIC_SYNC_PROVIDERS.filter((p) => settings.enabled[p]).map(async (provider) => {
    if (await findProviderTab(provider)) await syncProviderNow(provider);
  }));
}

async function saveSettings(partial) {
  const current = await getSettings();
  const src = isPlainObject(partial) ? partial : {};
  const merged = sanitizeSettings({
    ...current,
    ...src,
    enabled: { ...current.enabled, ...(isPlainObject(src.enabled) ? src.enabled : {}) }
  }, current);
  await chrome.storage.local.set({ [STORAGE_KEY_SETTINGS]: merged });
  await Promise.all(PROVIDERS.map((p) => sendToProviderTabs(p, { type: 'SETTINGS_UPDATED', settings: merged })));
  return merged;
}

function senderMayWrite(sender, provider) {
  const tabProvider = sender && sender.tab ? providerForUrl(sender.tab.url) : null;
  return !sender || !sender.tab || tabProvider === provider;
}

const MESSAGE_HANDLERS = {
  async GET_STATE() {
    const [settings, data] = await Promise.all([getSettings(), getAllQuotaData()]);
    return { ok: true, settings, data };
  },
  async SAVE_SETTINGS(msg) {
    return { ok: true, settings: await saveSettings(msg.settings) };
  },
  async SAVE_PROVIDER_QUOTA(msg, sender) {
    if (!PROVIDERS.includes(msg.provider)) return { ok: false, error: 'invalid_provider' };
    if (!senderMayWrite(sender, msg.provider)) return { ok: false, error: 'provider_mismatch' };
    const clean = sanitizeQuota(msg.data);
    if (!clean.fiveHour && !clean.weekly) return { ok: false, error: 'no_quota_data' };
    return { ok: true, data: await saveProviderQuota(msg.provider, clean) };
  },
  async GET_NATIVE_STATUS() {
    return getNativeStatus();
  },
  async SYNC_ACTIVE_TAB_PROVIDER(msg) {
    if (!PROVIDERS.includes(msg.provider)) return { ok: false, error: 'invalid_provider' };
    return syncProviderNow(msg.provider);
  }
};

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
  if (alarm.name !== PERIODIC_ALARM) return;
  connectNativeHost();
  await syncOpenProviders();
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  const handler = msg && Object.prototype.hasOwnProperty.call(MESSAGE_HANDLERS, msg.type) ? MESSAGE_HANDLERS[msg.type] : null;
  if (!handler) return false;
  Promise.resolve()
    .then(() => handler(msg, sender))
    .then(sendResponse, (err) => sendResponse({ ok: false, error: errorText(err) }));
  return true;
});

connectNativeHost();
