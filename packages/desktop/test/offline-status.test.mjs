// Behaviour of `src/offline.js`, the unreachable-server page that doubles as
// the iOS launch page: the status stays hidden while the page is the launch
// page (`launch` class, set by launch.js), until the shell would have shown
// "Connecting…" anyway (1.5 s) or at once when the server is unreachable;
// and the copy names the device the app runs on. It runs against a minimal
// fake DOM, `window.__TAURI__` stub and virtual clock in a fresh VM context
// per test, so the package needs no browser or DOM dependency.

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const SCRIPT = readFileSync(
  new URL('../src/offline.js', import.meta.url),
  'utf8',
);

class Element {
  constructor() {
    this.textContent = '';
    this.hidden = false;
    this.disabled = false;
    this.listeners = {};
  }
  addEventListener(type, fn) {
    this.listeners[type] = fn;
  }
}

/**
 * Load offline.js as the page would be loaded: `platform` for the shell
 * marker, `launch` for the class launch.js sets, `status` for what
 * `connection_status` answers (a function of the call's time, or a value),
 * `online` for `navigator.onLine`. Returns the page and `advance(ms)`, which
 * moves the virtual clock, running due timers and the promise jobs they
 * start.
 */
async function load({
  platform = 'ios',
  launch = true,
  status,
  online = true,
}) {
  const classes = new Set(launch ? ['launch'] : []);
  const elements = Object.fromEntries(
    ['title', 'message', 'retry', 'again', 'change'].map((id) => [
      id,
      new Element(),
    ]),
  );
  let now = 0;
  let timers = [];
  const calls = [];
  const window = {
    __TAURI__: {
      core: {
        invoke: (command) => {
          calls.push(command);
          if (command !== 'connection_status') return Promise.resolve();
          return Promise.resolve(
            typeof status === 'function' ? status(now) : status,
          );
        },
      },
    },
    __WAFFLEBASE_DESKTOP__: platform
      ? { version: '0.6.22', platform }
      : undefined,
    addEventListener() {},
    location: {},
  };
  const context = {
    window,
    navigator: { onLine: online },
    document: {
      getElementById: (id) => elements[id],
      documentElement: {
        classList: {
          add: (c) => classes.add(c),
          remove: (c) => classes.delete(c),
          contains: (c) => classes.has(c),
        },
      },
    },
    setTimeout: (fn, ms) => timers.push({ at: now + ms, fn }),
    URL,
  };
  vm.runInNewContext(SCRIPT, context);
  const flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
  const advance = async (ms) => {
    const end = now + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers = timers.slice(1);
      now = next.at;
      next.fn();
      await flush();
    }
    now = end;
  };
  await flush();
  return { elements, calls, advance, launching: () => classes.has('launch') };
}

const checking = { origin: 'https://wafflebase.io', state: 'checking' };
const unreachable = {
  origin: 'https://wafflebase.io',
  state: 'unreachable',
  cause: 'dns',
  retryInSecs: 4,
};

test('the launch page shows its status only once Connecting… is due', async () => {
  const page = await load({ status: checking });
  assert.ok(page.launching());
  await page.advance(1499);
  assert.ok(page.launching(), 'hidden before 1.5 s');
  await page.advance(1);
  assert.ok(!page.launching(), 'shown at 1.5 s');
  assert.equal(page.elements.title.textContent, 'Connecting to wafflebase.io…');
});

test('an unreachable server shows the status at once', async () => {
  const page = await load({ status: unreachable });
  assert.ok(!page.launching());
  assert.equal(page.elements.title.textContent, "Can't reach wafflebase.io");
  assert.equal(page.elements.again.hidden, false);
  assert.equal(page.elements.retry.textContent, 'Trying again in 4 s.');
});

test('a server found unreachable while launching shows it then', async () => {
  const page = await load({
    status: (now) => (now < 1000 ? checking : unreachable),
  });
  await page.advance(999);
  assert.ok(page.launching());
  // The poll after 1 s reads `unreachable`.
  await page.advance(1);
  assert.ok(!page.launching(), 'before the 1.5 s reveal');
});

test('the page reached any other way shows its status from the start', async () => {
  const page = await load({ launch: false, status: checking });
  assert.ok(!page.launching());
  assert.equal(page.elements.title.textContent, 'Connecting to wafflebase.io…');
});

test('the copy names the device the app runs on', async () => {
  const ios = await load({ status: unreachable });
  assert.match(ios.elements.message.textContent, /this device is online/);
  const iosOffline = await load({ status: unreachable, online: false });
  assert.match(
    iosOffline.elements.message.textContent,
    /^This device is not connected/,
  );
  const mac = await load({
    platform: 'macos',
    launch: false,
    status: unreachable,
  });
  assert.match(mac.elements.message.textContent, /this computer is online/);
  const macOffline = await load({
    platform: 'macos',
    launch: false,
    status: unreachable,
    online: false,
  });
  assert.match(
    macOffline.elements.message.textContent,
    /^This computer is not connected/,
  );
});

test('reached with nothing running, the page starts an attempt once', async () => {
  const page = await load({
    launch: false,
    status: { origin: 'https://wafflebase.io', state: 'idle' },
  });
  await page.advance(2000);
  assert.equal(page.calls.filter((c) => c === 'retry_connection').length, 1);
});
