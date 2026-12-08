const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');

require('../shared/i18n.js');
const I18N = globalThis.AIQuotaI18n;
const params = text => [...text.matchAll(/\{(\w+)\}/g)].map(m => m[1]).sort();

test('every language defines the same messages and placeholders', () => {
  const { ko, ...others } = I18N.MESSAGES;
  assert.deepEqual(Object.keys(others), ['en', 'ja']);
  for (const [language, messages] of Object.entries(others)) {
    assert.deepEqual(Object.keys(messages), Object.keys(ko), language);
    for (const key of Object.keys(ko)) assert.deepEqual(params(messages[key]), params(ko[key]), `${language}.${key}`);
  }
});

test('popup markup only uses defined messages and offers every language', () => {
  const html = fs.readFileSync(require.resolve('../popup.html'), 'utf8');
  const keys = [...html.matchAll(/data-i18n(?:-title)?="(\w+)"/g)].map(m => m[1]);
  assert.ok(keys.length > 0);
  for (const key of keys) assert.ok(Object.hasOwn(I18N.MESSAGES.ko, key), key);
  const options = html.match(/<select id="select-language">[\s\S]*?<\/select>/)[0];
  assert.deepEqual([...options.matchAll(/value="(\w+)"/g)].map(m => m[1]), Object.keys(I18N.MESSAGES));
});

test('first install follows the browser language and falls back to English', () => {
  for (const [browser, expected] of [['ko-KR', 'ko'], ['ja', 'ja'], ['en-GB', 'en'], ['fr', 'en'], [undefined, 'en']]) {
    assert.equal(I18N.detect(browser), expected);
  }
  assert.equal(I18N.normalize(undefined), 'ko');
  assert.equal(I18N.normalize('toString'), 'ko');
});
