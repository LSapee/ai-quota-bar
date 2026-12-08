const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

function setup(refresh = () => Promise.resolve()) {
  let now = 0;
  let nextId = 0;
  let calls = 0;
  const timers = new Map();
  const events = {};
  const windowEvents = {};
  function element() {
    const classes = new Set();
    return {
      style: {}, isConnected: true,
      classList: {
        add: (...names) => names.forEach(name => classes.add(name)),
        remove: (...names) => names.forEach(name => classes.delete(name)),
        contains: name => classes.has(name)
      },
      setAttribute() {}, addEventListener() {},
      appendChild(child) { child.parentElement = this; },
      matches: () => false,
      getBoundingClientRect: () => ({ left: 0, right: 200, top: 650, bottom: 700 })
    };
  }
  const document = {
    body: element(), documentElement: { addEventListener() {} },
    createElement: element,
    addEventListener(name, fn) { events[name] = fn; },
    getElementById: () => widget.root
  };
  const window = { innerHeight: 800, addEventListener(name, fn) { windowEvents[name] = fn; } };
  const context = vm.createContext({ window, document,
    Date: { now: () => now },
    setTimeout(fn, delay) { const id = ++nextId; timers.set(id, { fn, at: now + delay }); return id; },
    clearTimeout: id => timers.delete(id),
    requestAnimationFrame(fn) { const id = ++nextId; timers.set(id, { fn, at: now }); return id; }
  });
  vm.runInContext(fs.readFileSync(require.resolve('../shared/ui.js'), 'utf8'), context);
  const widget = window.AIQuotaUI.createWidget({ provider: 'chatgpt', onManualRefresh: () => { calls++; return refresh(); } });
  const anchor = element();
  anchor.getBoundingClientRect = () => ({ left: 0, right: 200, top: 720, bottom: 780, width: 200, height: 60 });
  window.AIQuotaUI.mountWidget(widget.root, { container: anchor });
  async function advance(ms) {
    const end = now + ms;
    while (true) {
      const due = [...timers].filter(([, t]) => t.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      now = due[1].at;
      timers.delete(due[0]);
      due[1].fn();
      await new Promise(setImmediate);
    }
    now = end;
    await new Promise(setImmediate);
  }
  return { advance, widget, windowEvents, get calls() { return calls; },
    move(x = 100, y = 750) { events.pointermove({ clientX: x, clientY: y }); }
  };
}

test('profile hover fetches immediately and refreshes after five seconds without pointer movement', async () => {
  const h = setup();
  h.move();
  await h.advance(0);
  assert.equal(h.calls, 1);
  for (let i = 0; i < 10; i++) { h.move(); await h.advance(0); }
  await h.advance(4999);
  assert.equal(h.calls, 1);
  await h.advance(1);
  assert.equal(h.calls, 2);
  h.move(500, 300);
  await h.advance(10000);
  assert.equal(h.calls, 2);
  assert.equal(h.widget.root.classList.contains('aqb-revealed'), false);
});

test('reentering during cooldown retries while hovered and blur cancels refresh', async () => {
  const h = setup();
  h.move(); await h.advance(0);
  h.move(500, 300); await h.advance(1000);
  h.move(); await h.advance(0);
  assert.equal(h.calls, 1);
  await h.advance(5000);
  assert.equal(h.calls, 2);
  h.windowEvents.blur(); await h.advance(10000);
  assert.equal(h.calls, 2);
});

test('hover never overlaps a pending request and recovers after rejection', async () => {
  let reject;
  const h = setup(() => new Promise((resolve, fail) => { reject = fail; }));
  h.move(); await h.advance(15000);
  assert.equal(h.calls, 1);
  reject(new Error('network'));
  await h.advance(0);
  assert.equal(h.widget.root.classList.contains('aqb-loading'), false);
  await h.advance(5000);
  assert.equal(h.calls, 2);
});
