const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(now = Date.now()) {
  const window = { top: {}, self: {} };
  const document = { body: { innerText: '', querySelector: () => null }, querySelectorAll: () => [] };
  class FixedDate extends Date {
    constructor(...args) { super(...(args.length ? args : [now])); }
    static now() { return now; }
  }
  const chrome = { runtime: {
    sendMessage: () => Promise.reject(new Error('no_extension')),
    onMessage: { addListener() {} }
  } };
  const context = vm.createContext({ window, document, chrome, Date: FixedDate, location: { pathname: '/' } });
  vm.runInContext(fs.readFileSync(require.resolve('../shared/i18n.js'), 'utf8'), context);
  vm.runInContext(fs.readFileSync(require.resolve('../shared/format.js'), 'utf8'), context);
  const source = fs.readFileSync(require.resolve('../providers/gemini.js'), 'utf8');
  const marker = '  // If user directly visits gemini.google.com/usage, scrape passively too';
  assert.ok(source.includes(marker));
  vm.runInContext(source.replace(marker,
    '  window.parsers = { extractPctFromBlock, parseGeminiUsageDOM, parseGeminiResetTime };\n' + marker), context);
  return { ...window.parsers, format: window.AIQuotaFormat, document };
}

function progress(attributes, tagName = 'DIV') {
  return { tagName, getAttribute: (key) => attributes[key] ?? null };
}

test('reset countdown labels never change Gemini used-percent semantics', () => {
  const { extractPctFromBlock } = setup();
  for (const text of ['5시간 25% 2시간 남음', '5-hour 25% 2 hours remaining', '5-hour 25% 2 hours left', '사용량 25%']) {
    assert.equal(extractPctFromBlock(text, null), 75, text);
    assert.equal(extractPctFromBlock(text, progress({ 'aria-valuenow': '25' })), 75, text);
  }
});

test('Gemini used percentage converts once and renders both display modes', () => {
  const { extractPctFromBlock, format } = setup();
  for (const used of [0, 25, 50, 80, 100]) {
    const data = { remainingPct: extractPctFromBlock(`${used}% 사용`, null) };
    assert.equal(data.remainingPct, 100 - used);
    assert.equal(format.getDisplayPct(data, 'remaining'), 100 - used);
    assert.equal(format.getDisplayPct(data, 'used'), used);
  }
});

test('progress range is converted to a percentage before inversion', () => {
  const { extractPctFromBlock } = setup();
  assert.equal(extractPctFromBlock('', progress({ 'aria-valuenow': '0.25', 'aria-valuemax': '1' })), 75);
  assert.equal(extractPctFromBlock('', progress({ 'aria-valuenow': '60', 'aria-valuemin': '20', 'aria-valuemax': '100' })), 50);
  assert.equal(extractPctFromBlock('', progress({ value: '0.25' }, 'PROGRESS')), 75);
  assert.equal(extractPctFromBlock('', progress({ value: '50', max: '200' }, 'PROGRESS')), 75);
});

test('invalid progress values fall back to visible usage; invalid percentages stay unknown', () => {
  const { extractPctFromBlock } = setup();
  for (const value of ['', 'NaN', 'Infinity', 'bad', '101', '-1']) {
    assert.equal(extractPctFromBlock('사용량 25%', progress({ 'aria-valuenow': value })), 75);
  }
  for (const text of ['', '초기화까지 2시간 남음', '101%', '1250%', '-5%', 'Infinity%']) {
    assert.equal(extractPctFromBlock(text, null), null, text);
  }
});

test('DOM text parsing keeps five-hour and weekly usage independent', () => {
  const { document, parseGeminiUsageDOM, format } = setup();
  document.body.innerText = '5시간\n25%\n초기화까지 2시간 남음\n\n주간\n80%\n초기화까지 3일 남음';
  const quota = parseGeminiUsageDOM();
  assert.equal(quota.fiveHour.remainingPct, 75);
  assert.equal(quota.weekly.remainingPct, 20);
  assert.equal(format.getDisplayPct(quota.fiveHour, 'used'), 25);
  assert.equal(format.getDisplayPct(quota.weekly, 'used'), 80);
});


test('screenshot: current usage 0%, weekly usage 3%, Korean reset dates', () => {
  const now = new Date(2026, 10, 30, 20, 15).getTime();
  const { document, parseGeminiUsageDOM, format } = setup(now);
  document.body.innerText = '사용량 한도\nPRO\n10분 전에 업데이트됨\n현재 사용량\n0% 사용됨\n오후 10:13에 초기화\n주간 한도\n12월 1일 오후 5:13에 초기화\n3% 사용됨';
  const quota = parseGeminiUsageDOM();
  assert.equal(quota.fiveHour.remainingPct, 100);
  assert.equal(quota.weekly.remainingPct, 97);
  assert.equal(quota.fiveHour.resetAt, new Date(2026, 10, 30, 22, 13).getTime());
  assert.equal(quota.weekly.resetAt, new Date(2026, 11, 1, 17, 13).getTime());
  assert.equal(format.formatResetCountdown(quota.fiveHour.resetAt), '1:58 후');
  assert.equal(format.formatResetCountdown(quota.weekly.resetAt), '20:58 후');
  assert.equal(format.getDisplayPct(quota.weekly, 'used'), 3);
});

test('injected quota widget percentages are excluded from source text', () => {
  const { document, parseGeminiUsageDOM } = setup();
  const official = { nodeType: 1, innerText: '현재 사용량\n0% 사용됨\n주간 한도\n3% 사용됨', matches: () => false, querySelector: () => null };
  const widget = { nodeType: 1, innerText: '100% 23:58 후\n57% 1:18 후', matches: () => true };
  document.body = { querySelector: () => widget, childNodes: [widget, official] };
  const quota = parseGeminiUsageDOM();
  assert.equal(quota.fiveHour.remainingPct, 100);
  assert.equal(quota.weekly.remainingPct, 97);
});

test('visible percentage wins over stale progress; mixed percentages are rejected', () => {
  const { extractPctFromBlock, document, parseGeminiUsageDOM } = setup();
  assert.equal(extractPctFromBlock('3% 사용됨', progress({ 'aria-valuenow': '43' })), 97);
  assert.equal(extractPctFromBlock('3% 사용됨 57% 남음', null), null);
  document.body.innerText = '이름 없는 사용량 43%\n다른 사용량 3%';
  assert.equal(parseGeminiUsageDOM(), null);
});

test('Korean calendar reset handles year rollover and rejects invalid dates', () => {
  const { parseGeminiResetTime } = setup(new Date(2026, 11, 31, 20, 0).getTime());
  assert.equal(parseGeminiResetTime('1월 1일 오후 5:13에 초기화'), new Date(2027, 0, 1, 17, 13).getTime());
  assert.equal(parseGeminiResetTime('2월 30일 오후 5:13에 초기화'), null);
  assert.equal(parseGeminiResetTime('현재 사용량 0%'), null);
});
