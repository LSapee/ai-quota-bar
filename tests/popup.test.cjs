const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup() {
  const elements = new Map();
  function element(id) {
    if (!elements.has(id)) elements.set(id, {
      style: {}, classList: { toggle() {} }, appendChild() {},
      querySelector: selector => element(`${id}/${selector}`)
    });
    return elements.get(id);
  }
  let listener;
  let getState;
  const window = {};
  const document = { getElementById: element, querySelector: element, addEventListener() {} };
  const chrome = {
    runtime: { sendMessage: () => getState() },
    storage: { onChanged: { addListener(fn) { listener = fn; } } }
  };
  const context = vm.createContext({ window, document, chrome, structuredClone });
  vm.runInContext(fs.readFileSync(require.resolve('../shared/format.js'), 'utf8'), context);
  const source = fs.readFileSync(require.resolve('../popup.js'), 'utf8');
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, 'window.loadState = loadState; })();'), context);
  return { element, load: window.loadState,
    setState(fn) { getState = fn; },
    change(changes, area = 'local') { listener(changes, area); },
    pct: () => element('metrics-gemini/[data-field="5h-pct"]').textContent
  };
}
const settings = { enabled: { gemini: true, claude: true, chatgpt: true }, displayMode: 'remaining' };
const data = pct => ({ gemini: { fiveHour: { remainingPct: pct } } });

test('open dashboard updates after CLI storage writes and follows display mode changes', async () => {
  const h = setup();
  h.setState(async () => ({ ok: true, settings, data: data(90) }));
  await h.load();
  assert.equal(h.pct(), '90%');
  h.change({ ai_quota_data_v1: { newValue: data(75) } });
  assert.equal(h.pct(), '75%');
  h.change({ ai_quota_settings_v1: { newValue: { ...settings, displayMode: 'used' } } });
  assert.equal(h.pct(), '25%');
  h.change({ ai_quota_data_v1: { newValue: data(10) } }, 'sync');
  assert.equal(h.pct(), '25%');
});

test('stale GET_STATE response cannot overwrite a newer quota update', async () => {
  const h = setup();
  h.setState(async () => ({ ok: true, settings, data: data(90) }));
  await h.load();
  let resolveOld;
  h.setState(() => new Promise(resolve => { resolveOld = resolve; }));
  const pending = h.load();
  await new Promise(setImmediate);
  h.change({ ai_quota_data_v1: { newValue: data(75) } });
  h.setState(async () => ({ ok: true, settings, data: data(75) }));
  resolveOld({ ok: true, settings, data: data(90) });
  await pending;
  assert.equal(h.pct(), '75%');
});
