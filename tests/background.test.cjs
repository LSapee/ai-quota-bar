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
  let closes = 0;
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
    offscreen: { async createDocument() {}, async closeDocument() { closes++; } },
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
  const context = vm.createContext({ chrome, URL, crypto: { randomUUID },
    setTimeout(fn) { const id = Symbol(); timers.set(id, fn); return id; },
    clearTimeout(id) { timers.delete(id); }
  });
  vm.runInContext(fs.readFileSync(require.resolve('../background.js'), 'utf8'), context);
  const dispatch = (msg, sender = {}) => {
    const responses = [];
    for (const listener of [...listeners]) listener(msg, sender, (r) => responses.push(r));
    return responses;
  };
  return { stored, listeners, timers, dispatch,
    run: (code) => vm.runInContext(code, context),
    get writes() { return writes; }, get url() { return requestedUrl; },
    get closes() { return closes; }, failNextWrite() { failWrite = true; }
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

test('matching offscreen response is saved exactly once; other requests are ignored', async () => {
  const h = setup();
  const sync = h.run('syncGeminiViaOffscreen()');
  await flush();
  const requestId = new URL(h.url).searchParams.get('ai_quota_request');
  h.dispatch({ type: 'GEMINI_USAGE_PARSED', source: 'offscreen', requestId: 'old', data: quota }, { url: h.url });
  await flush();
  assert.equal(h.writes, 0);
  const replies = h.dispatch({ type: 'GEMINI_USAGE_PARSED', source: 'offscreen', requestId, data: quota }, { url: h.url });
  const result = await sync;
  assert.equal(result.ok, true);
  assert.equal(replies.length, 1);
  assert.equal(h.writes, 1);
  assert.equal(h.listeners.size, 1);
  assert.equal(h.timers.size, 0);
  assert.equal(h.closes, 1);
});

test('timeout removes listener; late response cannot change saved data; retry succeeds', async () => {
  const h = setup();
  const sync = h.run('syncGeminiViaOffscreen()');
  await flush();
  const oldUrl = h.url;
  for (const timer of [...h.timers.values()]) timer();
  assert.equal((await sync).error, 'timeout');
  assert.equal(h.listeners.size, 1);
  const retry = h.run('syncGeminiViaOffscreen()');
  await flush();
  h.dispatch({ type: 'GEMINI_USAGE_PARSED', source: 'offscreen', requestId: new URL(oldUrl).searchParams.get('ai_quota_request'), data: quota }, { url: oldUrl });
  assert.equal(h.writes, 0);
  h.dispatch({ type: 'GEMINI_USAGE_PARSED', source: 'offscreen', requestId: new URL(h.url).searchParams.get('ai_quota_request'), data: quota }, { url: h.url });
  assert.equal((await retry).ok, true);
  assert.equal(h.writes, 1);
});

test('passive usage page cannot complete a pending offscreen request', async () => {
  const h = setup();
  const sync = h.run('syncGeminiViaOffscreen()');
  await flush();
  h.dispatch({ type: 'GEMINI_USAGE_PARSED', source: 'usage_page', data: quota });
  await flush();
  assert.equal(h.writes, 1);
  assert.equal(h.listeners.size, 2);
  for (const timer of [...h.timers.values()]) timer();
  assert.equal((await sync).error, 'timeout');
});

test('unknown providers and empty Gemini responses report failure', async () => {
  const h = setup();
  const replies = h.dispatch({ type: 'SYNC_ACTIVE_TAB_PROVIDER', provider: 'unknown' });
  assert.equal(replies[0].error, 'invalid_provider');
  const empty = h.dispatch({ type: 'GEMINI_USAGE_PARSED', data: {} });
  assert.equal(empty[0].error, 'no_quota_data');
  assert.equal(h.writes, 0);
});
