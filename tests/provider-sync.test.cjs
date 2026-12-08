const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(provider, name) {
  const messages = [];
  let saved = { ok: true, data: { fiveHour: { remainingPct: 42 }, updatedAt: 123 } };
  const window = { AIQuotaUI: {}, AIQuotaGeminiAPI: {
    accountPrefix: () => '', fetchUsage: async () => ({ fiveHour: { remainingPct: 75 } })
  } };
  const context = vm.createContext({ window, AIQuotaGeminiAPI: window.AIQuotaGeminiAPI, location: { pathname: '/app' },
    document: { querySelectorAll: () => [] },
    chrome: { runtime: { onMessage: { addListener() {} }, async sendMessage(msg) {
      messages.push(msg);
      return msg.type === 'SAVE_PROVIDER_QUOTA' ? saved : { ok: true };
    } } },
    fetch: async url => ({ ok: true, json: async () => url.endsWith('/session') ? { accessToken: 'test' }
      : url.endsWith('/organizations') ? [{ uuid: 'test' }]
      : provider === 'claude' ? { five_hour: { utilization: 25 } }
      : { rate_limit: { primary_window: { used_percent: 25 } } } })
  });
  vm.runInContext(fs.readFileSync(require.resolve('../shared/i18n.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('../shared/format.js'), 'utf8'), context);
  const source = fs.readFileSync(require.resolve(`../providers/${provider}.js`), 'utf8');
  vm.runInContext(source.replace('  init();', `  window.testAPI = {
    sync: sync${name}Quota, fetchAndSave: fetchAndSave${name}Quota, quota: () => currentQuota
  };`), context);
  return { ...window.testAPI, messages, setSaved(value) { saved = value; } };
}

for (const [provider, name] of [['gemini', 'Gemini'], ['claude', 'Claude'], ['chatgpt', 'ChatGPT']]) {
  test(`${provider}: hover uses shared sync and renders only persisted data`, async () => {
    const h = setup(provider, name);
    await h.sync(true);
    assert.equal(h.messages[0].type, 'SYNC_ACTIVE_TAB_PROVIDER');
    assert.equal(h.messages.length, 1);
    const result = await h.fetchAndSave();
    assert.equal(result.ok, true);
    assert.equal(h.quota().fiveHour.remainingPct, 42);
    assert.equal(h.quota().updatedAt, 123);
    h.setSaved({ ok: false, error: 'write_failed' });
    const failed = await h.fetchAndSave();
    assert.equal(failed.ok, false);
    assert.equal(failed.error, 'write_failed');
    assert.equal(h.quota().fiveHour.remainingPct, 42);
  });
}
