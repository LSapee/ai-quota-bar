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
  let os = 'mac';
  const copied = [];
  const window = {};
  const translated = ['refresh', 'usedOption', 'weekly'].map(key => ({ dataset: { i18n: key } }));
  const document = { documentElement: { lang: 'ko' }, getElementById: element, querySelector: element, addEventListener() {},
    querySelectorAll: selector => selector === '[data-i18n]' ? translated : [] };
  const chrome = {
    runtime: { id: 'abcdefghijklmnop'.repeat(2), sendMessage: () => getState(), getPlatformInfo: async () => ({ os }) },
    storage: { onChanged: { addListener(fn) { listener = fn; } } }
  };
  const context = vm.createContext({ window, document, chrome, structuredClone,
    navigator: { clipboard: { writeText: async text => { copied.push(text); } } } });
  vm.runInContext(fs.readFileSync(require.resolve('../shared/i18n.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('../shared/format.js'), 'utf8'), context);
  const source = fs.readFileSync(require.resolve('../popup.js'), 'utf8');
  vm.runInContext(source.replace(/\}\)\(\);\s*$/, 'Object.assign(window, { loadState, loadAiqStatus, copyInstallCommand }); })();'), context);
  return { element, document, copied, loadAiq: window.loadAiqStatus, copy: window.copyInstallCommand, setOs(value) { os = value; }, load: window.loadState, texts: () => translated.map(el => el.textContent),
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

test('language setting translates the dashboard and unknown languages fall back to Korean', async () => {
  const h = setup();
  const resetAt = Date.now() + 80 * 60000;
  const quota = { gemini: { fiveHour: { remainingPct: 90, resetAt } } };
  const time = () => h.element('metrics-gemini/[data-field="5h-time"]').textContent;
  h.setState(async () => ({ ok: true, settings, data: quota }));
  await h.load();
  assert.deepEqual(h.texts(), ['새로고침', '사용량 (%)', '1주일']);
  assert.equal(time(), '1:20 후');
  for (const [language, lang, texts, countdown] of [
    ['en', 'en', ['Refresh', 'Used (%)', '1w'], 'in 1:20'],
    ['ja', 'ja', ['更新', '使用量 (%)', '1週間'], '1:20 後'],
    ['xx', 'ko', ['새로고침', '사용량 (%)', '1주일'], '1:20 후']
  ]) {
    h.change({ ai_quota_settings_v1: { newValue: { ...settings, language } } });
    assert.deepEqual(h.texts(), texts);
    assert.equal(time(), countdown);
    assert.equal(h.document.documentElement.lang, lang);
    assert.equal(h.element('select-language').value, lang);
  }
});

test('popup copies a ready-to-run aiq command for the current platform', async () => {
  const h = setup();
  const id = 'abcdefghijklmnop'.repeat(2);
  h.setState(async () => ({ ok: true, connected: false }));
  await h.loadAiq();
  assert.equal(h.element('aiq-section').hidden, false);
  assert.equal(h.element('btn-copy-aiq').textContent, '설치 명령 복사');
  await h.copy();
  assert.match(h.copied[0], new RegExp(`^curl -fsSL https://\\S+/scripts/install-native-host\\.sh \\| sh -s -- ${id}$`));
  assert.match(h.element('status-msg').textContent, /터미널에 붙여넣어/);

  h.setOs('win');
  h.setState(async () => ({ ok: true, connected: true }));
  await h.loadAiq();
  assert.equal(h.element('btn-copy-aiq').textContent, '업데이트 명령 복사');
  await h.copy();
  assert.match(h.copied[1], new RegExp(`install-native-host\\.ps1\\)\\)\\) -ExtensionId ${id}$`));
  assert.match(h.element('status-msg').textContent, /PowerShell/);

  h.setOs('linux');
  await h.loadAiq();
  assert.equal(h.element('aiq-section').hidden, true);
});
