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

test('unknown providers and empty Gemini responses report failure', async () => {
  const h = setup();
  const replies = h.dispatch({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: 'unknown' });
  assert.equal(replies[0].error, 'invalid_provider');
  const empty = h.dispatch({ type: 'GEMINI_USAGE_PARSED', data: {} });
  assert.equal(empty[0].error, 'no_quota_data');
  assert.equal(h.writes, 0);
});

function geminiFetch(rows, calls = []) {
  return async (url, init = {}) => {
    calls.push({ url, init });
    if (url.endsWith('/app')) {
      return { ok: true, status: 200, url, text: async () => '{"SNlM0e":"xsrf","cfb2h":"bl-1","FdrFJe":"sid-1"}' };
    }
    const payload = JSON.stringify([rows]);
    const line = JSON.stringify([['wrb.fr', 'qpEbW', payload, null, null, null, 'generic']]);
    return { ok: true, status: 200, url, text: async () => `)]}'\n\n${line.length}\n${line}\n` };
  };
}

test('Gemini syncs in background through the usage RPC without a tab', async () => {
  const h = setup();
  const now = Date.now();
  const sec = (ms) => [Math.floor(ms / 1000), 0];
  const calls = [];
  h.setFetch(geminiFetch([
    [[1, 2, null], 1, 3, sec(now + 7 * 24 * 3600e3), 97, 100],
    [[1, 2, null], 1, 25, sec(now + 2 * 3600e3), 75, 100],
    [[1, 1, null], 1, 90, sec(now + 3600e3), 10, 100]
  ], calls));
  const replies = h.dispatch({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: 'gemini' });
  for (let i = 0; i < 10 && !replies.length; i++) await flush();
  assert.equal(replies[0].ok, true);
  assert.equal(replies[0].via, 'background');
  const saved = h.stored.ai_quota_data_v1.gemini;
  assert.equal(saved.fiveHour.remainingPct, 75);
  assert.equal(saved.weekly.remainingPct, 97);
  assert.equal(saved.source, 'background_api');
  const rpc = calls.find((c) => c.url.includes('batchexecute'));
  assert.ok(rpc.url.includes('rpcids=qpEbW'));
  assert.equal(new URLSearchParams(rpc.init.body.toString()).get('at'), 'xsrf');
});

test('Gemini usage fractions and single windows map to the right slot', () => {
  const h = setup();
  const now = 1_900_000_000_000;
  const api = h.run('AIQuotaGeminiAPI');
  const q = api.parseQuotaRows([[[[1, 2], 1, 0.4, [Math.floor((now + 3600e3) / 1000), 0]]]], now);
  assert.equal(q.fiveHour.remainingPct, 60);
  assert.equal(q.weekly, null);
  const w = api.parseQuotaRows([[[[1, 2], 1, 10, [Math.floor((now + 48 * 3600e3) / 1000), 0]]]], now);
  assert.equal(w.weekly.remainingPct, 90);
  assert.equal(w.fiveHour, null);
  assert.equal(api.accountPrefix('/u/2/app'), '/u/2');
  assert.equal(api.accountPrefix('/app'), '');
  assert.throws(() => api.parseBatchResponse(")]}'\n[[\"wrb.fr\",\"qpEbW\",null,null,null,[7]]]"), /rpc_error_7/);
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

test('Gemini tab failure does not silently fetch a different default account', async () => {
  const h = setup();
  h.run(`chrome.tabs.query = async () => [{id: 2, active: true}];
    chrome.tabs.sendMessage = async () => ({ok: false, error: 'signed_out'});`);
  let requests = 0;
  h.setFetch(async () => { requests++; throw new Error('unexpected'); });
  const result = await h.run("syncProviderNow('gemini')");
  assert.equal(result.error, 'signed_out');
  assert.equal(requests, 0);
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
