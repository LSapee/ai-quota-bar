const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(provider, { pathname = '/app', alive = true } = {}) {
  const messages = [];
  const fetched = [];
  const listeners = [];
  let saved = { ok: true, data: { fiveHour: { remainingPct: 42 }, updatedAt: 123 } };
  const window = { AIQuotaUI: { createWidget() {}, mountWidget() {}, isFlex: () => true, findWideBottomButton: () => null } };
  const chrome = { runtime: {
    id: alive ? 'test' : undefined,
    onMessage: { addListener: (fn) => listeners.push(fn) },
    async sendMessage(msg) {
      messages.push(msg);
      return msg.type === 'SAVE_PROVIDER_QUOTA' ? saved : { ok: true };
    }
  } };
  const context = vm.createContext({ window, chrome, location: { pathname }, URL,
    document: { querySelector: () => null, querySelectorAll: () => [], body: {} },
    MutationObserver: class { observe() {} disconnect() {} },
    setTimeout: () => 0, setInterval: () => 0, clearInterval() {},
    fetch: async (url) => {
      fetched.push(url);
      const body = url.endsWith('/session') ? { accessToken: 'test' }
        : url.endsWith('/organizations') ? [{ uuid: 'test' }]
        : provider === 'claude' ? { five_hour: { utilization: 25 } }
        : { rate_limit: { primary_window: { used_percent: 25 } } };
      const gemini = ")]}'\n" + JSON.stringify([{ data: { viewer: { rpcs: { getUsageInfo: { pools: [
        { poolType: 'GXU_FIVE_HOURLY', percentageUsed: 0.25 }
      ] } } } } }]);
      return { ok: true, url, json: async () => body, text: async () => gemini };
    }
  });
  for (const file of ['shared/i18n.js', 'shared/format.js', 'shared/provider-api.js', `shared/${provider}-api.js`]) {
    vm.runInContext(fs.readFileSync(require.resolve(`../${file}`), 'utf8'), context);
  }
  vm.runInContext(fs.readFileSync(require.resolve('../shared/provider-runtime.js'), 'utf8'), context);
  let controller;
  const realStart = window.AIQuotaProviderRuntime.start;
  window.AIQuotaProviderRuntime.start = (config) => (controller = realStart(config));
  vm.runInContext(fs.readFileSync(require.resolve(`../providers/${provider}.js`), 'utf8'), context);
  const dispatch = (msg) => new Promise((resolve) => {
    for (const fn of listeners) fn(msg, {}, resolve);
  });
  return { controller, messages, fetched, dispatch, setSaved(value) { saved = value; } };
}

for (const provider of ['gemini', 'claude', 'chatgpt']) {
  test(`${provider}: hover uses shared sync and renders only persisted data`, async () => {
    const h = setup(provider);
    h.messages.length = 0;
    await h.controller.requestSync();
    assert.equal(h.messages[0].type, 'SYNC_ACTIVE_TAB_PROVIDER');
    assert.equal(h.messages[0].provider, provider);
    assert.equal(h.messages.length, 1);
    const result = await h.dispatch({ type: 'FORCE_SYNC_PROVIDER' });
    assert.equal(result.ok, true);
    const save = h.messages.find((m) => m.type === 'SAVE_PROVIDER_QUOTA');
    assert.equal(save.provider, provider);
    assert.equal(save.data.fiveHour.remainingPct, 75);
    assert.equal(save.data.source, 'tab_api');
    assert.equal(h.controller.getQuota().fiveHour.remainingPct, 42);
    assert.equal(h.controller.getQuota().updatedAt, 123);
    h.setSaved({ ok: false, error: 'write_failed' });
    const failed = await h.controller.fetchAndSave();
    assert.equal(failed.ok, false);
    assert.equal(failed.error, 'write_failed');
    assert.equal(h.controller.getQuota().fiveHour.remainingPct, 42);
  });
}

test('gemini tab fetch targets the account in the tab path', async () => {
  const h = setup('gemini', { pathname: '/u/3/app' });
  await h.controller.fetchAndSave();
  assert.ok(h.fetched.length > 0 && h.fetched.every((url) => new URL(url).pathname.startsWith('/u/3/')));
});

test('signed-out responses map to one shared error code', async () => {
  const ctx = vm.createContext({ URL, fetch: async () => ({ ok: false, status: 401 }) });
  vm.runInContext(fs.readFileSync(require.resolve('../shared/provider-api.js'), 'utf8'), ctx);
  for (const p of ['gemini', 'claude', 'chatgpt']) {
    vm.runInContext(fs.readFileSync(require.resolve(`../shared/${p}-api.js`), 'utf8'), ctx);
    await assert.rejects(vm.runInContext(`AIQuotaProviderAPI.fetchUsage('${p}', {})`, ctx), /signed_out/);
  }
});
