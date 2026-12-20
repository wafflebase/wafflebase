// The JavaScript the Rust shell evals in the frontend page, run as
// JavaScript: `UNSAVED_WORK_SCRIPT` (close_guard.rs), which the window-close
// and Quit guard sends, and `client_route_script` (lib.rs), which Settings…
// sends. The Rust unit tests only substring-match these strings; here they are
// parsed and executed in a fresh VM context, and the hook name the close
// guard calls is pinned to the one the frontend installs (unsaved-work.ts),
// so a rename on either side fails this test instead of silently disabling
// the guard. If a literal's shape changes so it can no longer be extracted,
// the test fails with a message saying which one.

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const CLOSE_GUARD = read('../src-tauri/src/close_guard.rs');
const LIB = read('../src-tauri/src/lib.rs');
const UNSAVED_WORK_TS = read('../../frontend/src/lib/unsaved-work.ts');

/** The value of `pub const UNSAVED_WORK_SCRIPT: &str = "...";`. */
function unsavedWorkScript() {
  const match = CLOSE_GUARD.match(
    /pub const UNSAVED_WORK_SCRIPT: &str = "((?:[^"\\]|\\.)*)";/,
  );
  assert.ok(
    match,
    'UNSAVED_WORK_SCRIPT in close_guard.rs is no longer a one-line plain ' +
      'string literal; update the extraction in this test',
  );
  // Plain Rust escapes (\" \\ \n) read the same as JSON ones.
  return JSON.parse(`"${match[1]}"`);
}

/** What `eval_with_callback` would hand Rust: the value as JSON, or an error. */
function evalInPage(script, window) {
  try {
    return JSON.stringify(vm.runInNewContext(script, { window }));
  } catch (e) {
    return `error: ${e}`;
  }
}

test('the close guard answers true only when the hook says true', () => {
  const script = unsavedWorkScript();
  const hook = /__wafflebase\w+/.exec(script)[0];
  const answer = (window) => evalInPage(script, window);

  assert.equal(answer({}), 'false', 'no hook installed');
  assert.equal(answer({ [hook]: 'yes' }), 'false', 'hook not a function');
  assert.equal(answer({ [hook]: () => true }), 'true');
  assert.equal(answer({ [hook]: () => false }), 'false');
  assert.equal(answer({ [hook]: () => 1 }), 'false', 'only a literal true');
  // The script catches, so a throwing hook answers false (clean) rather
  // than escaping as an eval error; Rust treats both as clean.
  assert.equal(
    answer({
      [hook]: () => {
        throw new Error('boom');
      },
    }),
    'false',
  );
});

test('the close guard calls the hook the frontend installs', () => {
  const inRust = new Set(unsavedWorkScript().match(/__wafflebase\w+/g));
  const installed = /SHELL_UNSAVED_WORK_HOOK = "(__wafflebase\w+)"/.exec(
    UNSAVED_WORK_TS,
  );
  assert.ok(
    installed,
    'SHELL_UNSAVED_WORK_HOOK in frontend/src/lib/unsaved-work.ts not found',
  );
  assert.deepEqual([...inRust], [installed[1]]);
});

/**
 * `client_route_script(url)` for a path, rebuilt from its `format!` literal:
 * line continuations joined, `{{`/`}}` unescaped, `{path:?}` filled in.
 */
function clientRouteScript(path) {
  const match = LIB.match(
    /fn client_route_script\([^]*?format!\(\s*"((?:[^"\\]|\\[^])*)"\s*\)/,
  );
  assert.ok(
    match,
    'client_route_script in lib.rs is no longer a single format! literal; ' +
      'update the extraction in this test',
  );
  const template = match[1]
    .replace(/\\\n\s*/g, '')
    .replaceAll('{{', '\u0000')
    .replaceAll('}}', '\u0001');
  assert.ok(template.includes('{path:?}'), 'no {path:?} placeholder');
  return template
    .replace('{path:?}', JSON.stringify(path))
    .replaceAll('\u0000', '{')
    .replaceAll('\u0001', '}');
}

test('Settings… routes the page client-side', () => {
  const script = clientRouteScript('/settings');
  assert.doesNotThrow(() => new vm.Script(script), 'parses as JavaScript');

  const pushed = [];
  const events = [];
  const history = {
    state: { idx: 2 },
    pushState(state, _title, url) {
      pushed.push(url);
      this.state = state;
    },
  };
  const window = { dispatchEvent: (e) => events.push(e) };
  class PopStateEvent {
    constructor(type, init) {
      this.type = type;
      this.state = init.state;
    }
  }
  const location = {
    pathname: '/d/1',
    search: '',
    assign: () => assert.fail('should not fall back to a load'),
  };
  vm.runInNewContext(script, { window, history, location, PopStateEvent });

  assert.deepEqual(pushed, ['/settings']);
  assert.equal(history.state.idx, 3);
  assert.equal(events[0].type, 'popstate');
});
