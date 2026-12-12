const { test } = require('node:test');
const assert = require('node:assert/strict');
const vm = require('node:vm');
const fs = require('node:fs');
const { randomUUID } = require('node:crypto');

function setup() {
  const stored = {};
  const listeners = new Set();
  const timers = new Map();
  let writes = 0;
  let failWrite = false;
  let requestedUrl;
  let fetchImpl = async () => { throw new Error('no_network'); };
  const event = () => ({ addListener() {} });
  const chrome = {
    storage: { local: {
      async get(key) { return { [key]: structuredClone(stored[key]) }; },
      async set(data) {
        if (failWrite) { failWrite = false; throw new Error('write_failed'); }
        writes++;
        Object.assign(stored, structuredClone(data));
      }
    } },
    tabs: { async query() { return []; }, async sendMessage() {} },
    alarms: { onAlarm: event(), async clear() {}, create() {} },
    runtime: {
      getURL: (p) => `chrome-extension://test/${p}`,
      async getContexts() { return [{}]; },
      onInstalled: event(), onStartup: event(),
      onMessage: {
        addListener: (fn) => listeners.add(fn),
        removeListener: (fn) => listeners.delete(fn)
      },
      async sendMessage(msg) { requestedUrl = msg.url; return { ok: true }; }
    }
  };
  const context = vm.createContext({ chrome, URL, URLSearchParams, crypto: { randomUUID },
    fetch: (...args) => fetchImpl(...args),
    importScripts: (...paths) => {
      for (const p of paths) vm.runInContext(fs.readFileSync(require.resolve(`../${p}`), 'utf8'), context);
    },
    setTimeout(fn) { const id = Symbol(); timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('../background.js'), 'utf8'), context);
  const dispatch = (msg, sender = {}) => {
    const responses = [];
    for (const listener of [...listeners]) listener(msg, sender, (r) => responses.push(r));
    return responses;
  };
  return { stored, listeners, timers, dispatch, connectNative(fn) { chrome.runtime.connectNative = fn; },
    run: (code) => vm.runInContext(code, context),
    get writes() { return writes; }, get url() { return requestedUrl; },
    setFetch(fn) { fetchImpl = fn; }, failNextWrite() { failWrite = true; }
  };
}
const flush = () => new Promise((resolve) => setImmediate(resolve));
const quota = { fiveHour: { remainingPct: 42, resetAt: 1900000000000 }, weekly: null };

test('concurrent provider writes retain all data and latest update', async () => {
  const h = setup();
  await h.run(`Promise.all([
    saveProviderQuota('gemini', {fiveHour: {remainingPct: 10}}),
    saveProviderQuota('claude', {fiveHour: {remainingPct: 20}}),
    saveProviderQuota('chatgpt', {fiveHour: {remainingPct: 30}}),
    saveProviderQuota('gemini', {fiveHour: {remainingPct: 40}})
  ])`);
  const data = h.stored.ai_quota_data_v1;
  assert.equal(data.gemini.fiveHour.remainingPct, 40);
  assert.equal(data.claude.fiveHour.remainingPct, 20);
  assert.equal(data.chatgpt.fiveHour.remainingPct, 30);
});

test('failed storage write does not poison later writes and returns an error', async () => {
  const h = setup();
  h.failNextWrite();
  const replies = h.dispatch({ type: 'SAVE_PROVIDER_QUOTA', provider: 'claude', data: quota });
  await flush();
  assert.equal(replies[0].error, 'write_failed');
  await h.run("saveProviderQuota('chatgpt', {weekly: null})");
  assert.ok(h.stored.ai_quota_data_v1.chatgpt);
});

test('unknown providers and empty quota payloads report failure', async () => {
  const h = setup();
  const replies = h.dispatch({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: 'unknown' });
  const empty = h.dispatch({ type: 'SAVE_PROVIDER_QUOTA', provider: 'gemini', data: {} });
  const junk = h.dispatch({ type: 'SAVE_PROVIDER_QUOTA', provider: 'gemini', data: { fiveHour: 'x', weekly: [] } });
  await flush();
  assert.equal(replies[0].error, 'invalid_provider');
  assert.equal(empty[0].error, 'no_quota_data');
  assert.equal(junk[0].error, 'no_quota_data');
  assert.equal(h.writes, 0);
});

test('saved quota keeps only known fields with clamped values', async () => {
  const h = setup();
  const replies = h.dispatch({ type: 'SAVE_PROVIDER_QUOTA', provider: 'claude', data: {
    fiveHour: { remainingPct: 140, resetAt: 'soon', extra: 1 }, weekly: { remainingPct: '30', resetAt: 1900000000000 },
    source: 'tab_api', error: null, injected: true, updatedAt: 1
  } });
  await flush();
  assert.equal(replies[0].ok, true);
  const saved = JSON.parse(JSON.stringify(h.stored.ai_quota_data_v1.claude));
  assert.deepEqual(saved.fiveHour, { remainingPct: 100, resetAt: null });
  assert.deepEqual(saved.weekly, { remainingPct: 30, resetAt: 1900000000000 });
  assert.equal(saved.injected, undefined);
  assert.ok(saved.updatedAt > 1);
});

test('a provider tab cannot write another provider quota', async () => {
  const h = setup();
  const replies = h.dispatch({ type: 'SAVE_PROVIDER_QUOTA', provider: 'claude', data: quota },
    { tab: { id: 1, url: 'https://chatgpt.com/c/1' } });
  await flush();
  assert.equal(replies[0].error, 'provider_mismatch');
  assert.equal(h.writes, 0);
});

test('settings are validated and handler errors still reply', async () => {
  const h = setup();
  const replies = h.dispatch({ type: 'SAVE_SETTINGS', settings: {
    enabled: { gemini: 'no', claude: false, evil: true }, providerOrder: ['chatgpt', 'x', 'chatgpt'],
    displayMode: 'bogus', language: 'xx', syncIntervalMinutes: 1, extra: 1
  } });
  await flush(); await flush();
  const saved = JSON.parse(JSON.stringify(replies[0].settings));
  assert.deepEqual(saved.enabled, { gemini: true, claude: false, chatgpt: true });
  assert.deepEqual(saved.providerOrder, ['chatgpt', 'gemini', 'claude']);
  assert.equal(saved.displayMode, 'remaining');
  assert.equal(saved.language, 'ko');
  assert.equal(saved.syncIntervalMinutes, undefined);
  assert.equal(saved.extra, undefined);
  h.run("chrome.storage.local.get = async () => { throw new Error('storage_down'); }");
  const state = h.dispatch({ type: 'GET_STATE' });
  await flush(); await flush();
  assert.deepEqual({ ...state[0] }, { ok: false, error: 'storage_down' });
});

const QUERY_PATH = '/_/BardChatUi/graphql/schemas/GEMINI_WEB_GRAPHQL/executeQuery';

function geminiEntries(pools, nested = true) {
  const rpcs = { getUsageInfo: { pools } };
  const viewer = nested ? { if_can_see_usage_limits: { rpcs } } : { rpcs };
  return [{ data: { viewer: {} } }, { data: { viewer } }];
}

function geminiResponse(pools, nested = true) {
  return { ok: true, text: async () => ")]}'\n" + JSON.stringify(geminiEntries(pools, nested)) };
}

function usagePage({ pools, signature } = {}) {
  const scripts = [];
  if (pools) {
    const [, entry] = geminiEntries(pools);
    const chunk = `[${JSON.stringify({ ...entry, path: [] })}`;
    scripts.push({ events: [{ id: 'usage:0', kind: 'chunk', chunk }] });
  }
  if (signature) {
    scripts.push({ expected: [{ id: 'usage:0', querySignature: signature, variables: { includeUsageLimits: true } }] });
  }
  const html = '<html><body>' + scripts.map((payload) =>
    `<script type="application/json" data-bg3-relay-preload nonce="n">${JSON.stringify(payload)}</script>`
  ).join('') + '</body></html>';
  return { ok: true, url: 'https://gemini.google.com/usage', text: async () => html };
}

test('Gemini reads limits from the /usage page preload and learns its query signature', async () => {
  const h = setup();
  const api = h.run("AIQuotaProviderAPI.get('gemini')");
  const requests = [];
  h.setFetch(async (url) => {
    const request = new URL(url);
    requests.push(request);
    if (request.pathname === '/usage') {
      return usagePage({ pools: [{ poolType: 'GXU_FIVE_HOURLY', percentageUsed: 0.16 }], signature: 'learned-sig' });
    }
    assert.equal(request.pathname, QUERY_PATH);
    return geminiResponse([{ poolType: 'GXU_WEEKLY', percentageUsed: 0.1 }]);
  });
  const first = await api.fetchUsage({});
  assert.equal(first.fiveHour.remainingPct, 84);
  assert.equal(requests.length, 1);
  const second = await api.fetchUsage({});
  assert.equal(second.weekly.remainingPct, 90);
  assert.equal(requests[1].searchParams.get('query_signature'), 'learned-sig');
  assert.equal(requests.length, 2);
});

test('Gemini joins streamed /usage chunks with the same id', async () => {
  const h = setup();
  const api = h.run("AIQuotaProviderAPI.get('gemini')");
  const [, entry] = geminiEntries([{ poolType: 'GXU_WEEKLY', percentageUsed: 0.2 }]);
  const html = '<script type="application/json" data-bg3-relay-preload>' + JSON.stringify({ events: [
    { id: 'usage:0', kind: 'chunk', chunk: '[{"data":{"viewer":{}},"path":[]}' },
    { id: 'usage:0', kind: 'chunk', chunk: `,${JSON.stringify(entry)}]` }
  ] }) + '</script>';
  const page = api.readUsagePage(html);
  assert.equal(page.quota.weekly.remainingPct, 80);
  assert.equal(api.readUsagePage('<script data-bg3-relay-preload>{"events":[{"kind":"chunk","chunk":"[{broken"}]}</script>').quota, null);
});

test('Gemini re-reads /usage when the learned query signature is rejected', async () => {
  const h = setup();
  const api = h.run("AIQuotaProviderAPI.get('gemini')");
  let pageVisits = 0;
  h.setFetch(async (url) => {
    const request = new URL(url);
    if (request.pathname === '/usage') {
      pageVisits++;
      return usagePage({ pools: [{ poolType: 'GXU_WEEKLY', percentageUsed: 0.5 }], signature: `sig-${pageVisits}` });
    }
    return { ok: false, status: 400 };
  });
  await api.fetchUsage({});
  const again = await api.fetchUsage({});
  assert.equal(again.weekly.remainingPct, 50);
  assert.equal(pageVisits, 2);
});

test('Gemini signed-out /usage redirect reports signed_out without querying', async () => {
  const h = setup();
  const api = h.run("AIQuotaProviderAPI.get('gemini')");
  const paths = [];
  h.setFetch(async (url) => {
    paths.push(new URL(url).pathname);
    return { ok: true, url: 'https://accounts.google.com/ServiceLogin', text: async () => '' };
  });
  await assert.rejects(api.fetchUsage({}), /signed_out/);
  assert.deepEqual(paths, ['/usage']);
});

test('Gemini page without preload falls back to the query and stores named limits', async () => {
  const h = setup();
  const weeklyReset = new Date(Date.now() + 60000).toISOString();
  const shortReset = new Date(Date.now() + 3600000).toISOString();
  h.setFetch(async (url, init) => {
    const request = new URL(url);
    if (request.pathname === '/usage') return usagePage();
    assert.equal(request.pathname, QUERY_PATH);
    assert.equal(JSON.parse(request.searchParams.get('variables')).includeUsageLimits, true);
    assert.equal(init.credentials, 'include');
    return geminiResponse([
      { poolType: 'GXU_WEEKLY', percentageUsed: 0.03, gxu: { windowRefreshesAt: weeklyReset } },
      { poolType: 'OVERAGE_CREDITS', percentageUsed: 1 },
      { poolType: 'GXU_FIVE_HOURLY', percentageUsed: 0.25, gxu: { windowRefreshesAt: shortReset } }
    ]);
  });
  const replies = h.dispatch({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: 'gemini' });
  await flush();
  assert.equal(replies[0].ok, true);
  const saved = h.stored.ai_quota_data_v1.gemini;
  assert.deepEqual(saved.fiveHour, { remainingPct: 75, resetAt: Date.parse(shortReset) });
  assert.deepEqual(saved.weekly, { remainingPct: 97, resetAt: Date.parse(weeklyReset) });
});

test('Gemini conversation refresh keeps a lone weekly limit in its own slot', async () => {
  const h = setup();
  const api = h.run("AIQuotaProviderAPI.get('gemini')");
  h.setFetch(async (url) => {
    assert.ok(new URL(url).pathname.startsWith('/u/2/'));
    return geminiResponse([{ poolType: 'GXU_WEEKLY', percentageUsed: 1 }], false);
  });
  const data = await api.fetchUsage({ pathname: '/u/2/app/conversation' });
  assert.equal(data.fiveHour, null);
  assert.equal(data.weekly.remainingPct, 0);
  assert.equal(data.weekly.resetAt, null);
});

test('Gemini refresh with no usable pools preserves the saved reading', async () => {
  const h = setup();
  await h.run("saveProviderQuota('gemini', {weekly: {remainingPct: 55}})");
  h.setFetch(async () => geminiResponse([{ poolType: 'GXU_WEEKLY', percentageUsed: null }]));
  const result = await h.run("syncProviderNow('gemini')");
  assert.equal(result.ok, false);
  assert.equal(h.stored.ai_quota_data_v1.gemini.weekly.remainingPct, 55);
});

test('live refresh waits for the five-second limit then fetches fresh data', async () => {
  const h = setup();
  await h.run(`
    Date.now = () => 100000;
    let syncCalls = 0;
    syncProviderNow = async () => { syncCalls++; return { ok: true, via: 'test' }; };
    refreshEnabledProviders();
  `);
  const initial = h.run('syncCalls');
  assert.ok(initial > 0);
  const pending = h.run('Date.now = () => 104999; refreshEnabledProviders()');
  await flush();
  assert.equal(h.run('syncCalls'), initial);
  h.run('Date.now = () => 105000');
  for (const [id, fn] of [...h.timers]) { h.timers.delete(id); fn(); }
  const fresh = await pending;
  assert.equal(h.run('syncCalls'), initial * 2);
  assert.ok(Object.values(fresh.results).every(result => result.ok && result.via === 'test'));
});

test('CLI snapshot carries dashboard display mode without changing canonical percentages', () => {
  const h = setup();
  const snapshot = h.run(`buildQuotaSnapshot({gemini: {fiveHour: {remainingPct: 75}}}, {
    enabled: {gemini: true}, providerOrder: ['gemini'], displayMode: 'used', language: 'ja'
  })`);
  assert.equal(snapshot.displayMode, 'used');
  assert.equal(snapshot.language, 'ja');
  assert.equal(snapshot.providers.gemini.fiveHour.remainingPct, 75);
  const defaults = h.run('buildQuotaSnapshot({}, DEFAULT_SETTINGS)');
  assert.equal(defaults.displayMode, 'remaining');
  assert.equal(defaults.language, 'ko');
});

test('hover, popup and CLI share one pending provider refresh using the active tab', async () => {
  const h = setup();
  h.stored.ai_quota_settings_v1 = { enabled: { gemini: true, claude: false, chatgpt: false } };
  h.run(`
    let tabRequests = 0;
    let selectedTab;
    let finishTab;
    chrome.tabs.query = async () => [{id: 1, active: false}, {id: 2, active: true}];
    chrome.tabs.sendMessage = async (id, msg) => {
      if (msg.type !== 'FORCE_SYNC_PROVIDER') return;
      tabRequests++;
      selectedTab = id;
      return new Promise(resolve => { finishTab = resolve; });
    };
  `);
  const hover = h.dispatch({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: 'gemini' });
  const popup = h.dispatch({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: 'gemini' });
  const cli = h.run('refreshEnabledProviders()');
  await flush();
  assert.equal(h.run('tabRequests'), 1);
  assert.equal(h.run('selectedTab'), 2);
  await h.run(`saveProviderQuota('gemini', {fiveHour: {remainingPct: 42}}).then(data => finishTab({ok: true, data}))`);
  const result = await cli;
  await flush();
  assert.equal(result.snapshot.providers.gemini.fiveHour.remainingPct, 42);
  assert.equal(hover[0].data.fiveHour.remainingPct, 42);
  assert.equal(popup[0].data.fiveHour.remainingPct, 42);
});

test('a broken tab falls back to the background using the tab account', async () => {
  const h = setup();
  h.run(`chrome.tabs.query = async () => [{id: 2, active: true, url: 'https://gemini.google.com/u/1/app'}];
    chrome.tabs.sendMessage = async () => { throw new Error('Receiving end does not exist.'); };`);
  const paths = [];
  h.setFetch(async (url) => {
    paths.push(new URL(url).pathname);
    return geminiResponse([{ poolType: 'GXU_FIVE_HOURLY', percentageUsed: 0.5 }]);
  });
  const result = await h.run("syncProviderNow('gemini')");
  assert.equal(result.ok, true);
  assert.equal(result.via, 'background');
  assert.deepEqual(paths, ['/u/1/usage', `/u/1${QUERY_PATH}`]);
  assert.equal(h.stored.ai_quota_data_v1.gemini.source, 'background_api');
});

test('a tab with an unknown account does not fall back to the default account', async () => {
  const h = setup();
  h.run(`chrome.tabs.query = async () => [{id: 2, active: true}];
    chrome.tabs.sendMessage = async () => ({ok: false, error: 'signed_out'});`);
  let requests = 0;
  h.setFetch(async () => { requests++; throw new Error('unexpected'); });
  const result = await h.run("syncProviderNow('gemini')");
  assert.equal(result.error, 'signed_out');
  assert.equal(requests, 0);
});

test('a rejected Gemini query signature reports api_changed', async () => {
  const h = setup();
  h.setFetch(async () => ({ ok: false, status: 400 }));
  const result = await h.run("syncProviderNow('gemini')");
  assert.match(result.error, /background:api_changed/);
});

test('periodic alarm syncs enabled Claude and ChatGPT tabs but never Gemini', async () => {
  const h = setup();
  h.stored.ai_quota_settings_v1 = { enabled: { gemini: true, claude: true, chatgpt: false } };
  h.run(`
    const synced = [];
    chrome.tabs.query = async ({ url }) => [{ id: 3, url: url.replace('*', '') }];
    syncProviderNow = async (p) => { synced.push(p); return { ok: true }; };
  `);
  await h.run('syncOpenProviders()');
  assert.deepEqual([...h.run('synced')], ['claude']);
});

test('native status retries the host and reports a missing host as disconnected', async () => {
  const h = setup();
  const ports = [];
  h.connectNative(() => {
    const port = { onMessage: { addListener() {} }, onDisconnect: { addListener(fn) { port.disconnect = fn; } } };
    ports.push(port);
    return port;
  });
  const settle = () => { const [id, fn] = [...h.timers].pop(); h.timers.delete(id); fn(); };
  const missing = h.run('getNativeStatus()');
  const [[id, finishWait]] = [...h.timers];
  h.timers.delete(id);
  ports[0].disconnect();
  finishWait();
  assert.equal((await missing).connected, false);
  const installed = h.run('getNativeStatus()');
  settle();
  assert.equal((await installed).connected, true);
});
