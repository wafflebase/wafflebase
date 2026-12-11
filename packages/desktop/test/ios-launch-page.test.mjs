// On iOS the shell's window opens at launch on `offline.html`, over a copy of
// the native launch screen (`configure_ios_webview` in lib.rs). The page is
// transparent there and draws no logo, so the launch screen's lockup shows
// through it unchanged; the status ("Connecting…", then "Can't reach …")
// appears later below the lockup, placed from the storyboard's own
// constraints, so a change on either side fails here rather than as a
// collision on a cold start. The desktop keeps its card with the mark.

import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { BACKGROUND } from '../scripts/launch-assets.mjs';

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8');

const HTML = read('../src/offline.html');
const CSS = read('../src/style.css');
const LAUNCH_JS = read('../src/launch.js');
const OFFLINE_JS = read('../src/offline.js');

/** The declarations of the first rule whose selector is exactly `selector`. */
function rule(css, selector) {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`).exec(css);
  assert.ok(match, `no rule for ${selector}`);
  return Object.fromEntries(
    match[1]
      .split(';')
      .map((d) => d.replace(/\/\*[\s\S]*?\*\//g, '').trim())
      .filter(Boolean)
      .map((d) => {
        const at = d.indexOf(':');
        return [d.slice(0, at).trim(), d.slice(at + 1).trim()];
      }),
  );
}

/** The body of the `prefers-color-scheme: dark` block holding `selector`. */
function darkRule(selector) {
  const blocks = [
    ...CSS.matchAll(
      /@media \(prefers-color-scheme: dark\)\s*\{([\s\S]*?\})\s*\}/g,
    ),
  ].map((m) => m[1]);
  const block = blocks.find((b) => b.includes(`${selector} {`));
  assert.ok(block, `no dark block for ${selector}`);
  return rule(block, selector);
}

const IOS = ':root[data-platform="ios"]';

test('the page spans the screen and picks its layout before painting', () => {
  assert.match(HTML, /<meta name="viewport" content="[^"]*viewport-fit=cover/);
  const head = HTML.slice(0, HTML.indexOf('</head>'));
  const launch = /<script src="launch\.js"([^>]*)><\/script>/.exec(head);
  assert.ok(launch, 'launch.js is loaded in <head>');
  assert.doesNotMatch(launch[1], /\b(defer|async|type="module")\b/);
});

test("the mark is inline, and mark.svg's", () => {
  const rects = (svg) => [...svg.matchAll(/<rect [^>]*\/>/g)].map((m) => m[0]);
  const file = read('../src/mark.svg');
  const inline = /<svg class="mark"([^>]*)>([\s\S]*?)<\/svg>/.exec(HTML);
  assert.ok(inline, 'offline.html draws the mark inline');
  assert.deepEqual(rects(inline[2]), rects(file));
  assert.equal(rects(file).length, 9);
  assert.match(inline[1], /viewBox="0 0 32 32"/);
  assert.match(file, /viewBox="0 0 32 32"/);
  assert.match(inline[1], /fill="currentColor"/);
  assert.match(inline[1], /aria-hidden="true"/);
});

test('on iOS the page is transparent and draws no logo', () => {
  // The launch screen behind the webview shows the logo (lib.rs).
  assert.equal(rule(CSS, IOS)['--bg'], 'transparent');
  assert.equal(rule(CSS, 'body')['background'], 'var(--bg)');
  assert.equal(rule(CSS, `${IOS} main`)['background'], 'none');
  assert.equal(rule(CSS, `${IOS} .mark`).display, 'none');
  // Nothing else on iOS paints a background.
  const iosRules = [
    ...CSS.matchAll(/:root\[data-platform="ios"\][^{]*\{([^}]*)\}/g),
  ];
  for (const [, body] of iosRules) {
    for (const [, value] of body.matchAll(
      /background(?:-color)?:\s*([^;]+)/g,
    )) {
      assert.ok(
        ['none', 'transparent', 'var(--bg)'].includes(value.trim()),
        value,
      );
    }
  }
});

/** WCAG contrast of two `#rrggbb` colours. */
function contrast(a, b) {
  const lum = (hex) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

test("the status reads on the launch screen's background in both schemes", () => {
  const light = rule(CSS, ':root');
  const dark = darkRule(':root');
  for (const [scheme, vars, bg] of [
    ['light', light, BACKGROUND.any],
    ['dark', dark, BACKGROUND.dark],
  ]) {
    for (const name of ['--text', '--muted']) {
      const ratio = contrast(vars[name], bg.toLowerCase());
      assert.ok(
        ratio >= 4.5,
        `${scheme} ${name} ${vars[name]} on ${bg}: ${ratio.toFixed(2)}`,
      );
    }
  }
});

/**
 * Where the launch screen's lockup ends, in points below the safe area's
 * centre, solved from the storyboard's constraints: every view's top,
 * bottom, centre and height along the vertical axis, from equalities
 * between them (multiplier 1), constant heights, and image sizes.
 */
function lockupBottom(storyboard) {
  const images = Object.fromEntries(
    [
      ...storyboard.matchAll(/<image name="([^"]+)"[^>]*\bheight="([\d.]+)"/g),
    ].map((m) => [m[1], Number(m[2])]),
  );
  const attrs = (text) =>
    Object.fromEntries(
      [...text.matchAll(/([\w.]+)="([^"]*)"/g)].map((m) => m.slice(1)),
    );
  // Walk the tags, tracking which view a <constraints> block belongs to.
  const stack = [];
  const views = {};
  const constraints = [];
  let safe;
  for (const [, close, tag, rest, self] of storyboard.matchAll(
    /<(\/?)([\w]+)((?:\s[^>]*?)?)(\/?)>/g,
  )) {
    if (close) {
      stack.pop();
      continue;
    }
    const a = attrs(rest);
    if (tag === 'viewLayoutGuide' && a.key === 'safeArea') safe = a.id;
    if (a.id && /view$|View$|^label$|^button$/.test(tag)) views[a.id] = a;
    if (tag === 'constraint') {
      const owner = [...stack].reverse().find((e) => e.id && views[e.id]);
      constraints.push({ ...a, owner: owner?.id });
    }
    if (!self) stack.push({ tag, id: a.id });
  }
  assert.ok(safe, 'the view has a safe-area guide');
  const known = new Map([[`${safe}.centerY`, 0]]);
  const set = (key, value) => {
    if (known.has(key)) {
      assert.ok(
        Math.abs(known.get(key) - value) < 1e-6,
        `${key} over-constrained`,
      );
      return false;
    }
    known.set(key, value);
    return true;
  };
  const vertical = new Set(['top', 'bottom', 'centerY', 'height']);
  for (const [id, view] of Object.entries(views)) {
    if (
      view.image &&
      images[view.image] !== undefined &&
      view.translatesAutoresizingMaskIntoConstraints === 'NO'
    ) {
      known.set(`${id}.intrinsic`, images[view.image]);
    }
  }
  for (let changed = true; changed; ) {
    changed = false;
    for (const c of constraints) {
      if (!vertical.has(c.firstAttribute)) continue;
      assert.ok(
        !c.multiplier || Number(c.multiplier) === 1,
        `multiplier in ${c.id}`,
      );
      assert.ok(!c.relation || c.relation === 'equal', `inequality in ${c.id}`);
      const first = `${c.firstItem ?? c.owner}.${c.firstAttribute}`;
      const k = Number(c.constant ?? 0);
      if (!c.secondItem) {
        changed = set(first, k) || changed;
        continue;
      }
      const second = `${c.secondItem}.${c.secondAttribute}`;
      if (known.has(second) && !known.has(first))
        changed = set(first, known.get(second) + k) || changed;
      if (known.has(first) && !known.has(second))
        changed = set(second, known.get(first) - k) || changed;
    }
    // Each view's own edges from its centre or an edge and its height.
    for (const id of Object.keys(views)) {
      const get = (attr) => known.get(`${id}.${attr}`);
      if (get('height') === undefined && get('intrinsic') !== undefined) {
        changed = set(`${id}.height`, get('intrinsic')) || changed;
      }
      const h = get('height');
      if (h === undefined) continue;
      const centre =
        get('centerY') ??
        (get('top') !== undefined ? get('top') + h / 2 : undefined) ??
        (get('bottom') !== undefined ? get('bottom') - h / 2 : undefined);
      if (centre === undefined) continue;
      for (const [attr, value] of [
        ['centerY', centre],
        ['top', centre - h / 2],
        ['bottom', centre + h / 2],
      ]) {
        if (get(attr) === undefined)
          changed = set(`${id}.${attr}`, value) || changed;
      }
    }
  }
  const drawn = Object.entries(views).filter(
    ([, v]) => v.image || v.text !== undefined,
  );
  assert.ok(drawn.length > 0, 'the launch screen draws something');
  return Math.max(
    ...drawn.map(([id, v]) => {
      const bottom = known.get(`${id}.bottom`);
      assert.ok(
        bottom !== undefined,
        `${v.image ?? id} is not placed vertically`,
      );
      return bottom;
    }),
  );
}

test("on iOS the status sits below the launch screen's lockup", () => {
  const main = rule(CSS, `${IOS} main`);
  assert.equal(main.position, 'fixed');
  for (const side of ['top', 'right', 'bottom', 'left']) {
    assert.equal(main[side], `env(safe-area-inset-${side})`, side);
  }
  assert.equal(main.padding, '0');
  assert.equal(main.border, '0');
  const ios = rule(CSS, IOS);
  const status = rule(CSS, `${IOS} .status`);
  assert.equal(status.position, 'absolute');
  assert.equal(
    status.top,
    'calc(50% + var(--lockup-bottom) + var(--status-gap))',
  );
  assert.equal(ios['--status-gap'], '32px');
  const storyboard = read('../src-tauri/gen/apple/LaunchScreen.storyboard');
  assert.equal(
    ios['--lockup-bottom'],
    `${lockupBottom(storyboard)}px`,
    "the lockup's bottom, below the safe area's centre, as the storyboard lays it out",
  );
  // Hidden, not removed, while the page is the launch page.
  assert.equal(rule(CSS, ':root.launch .status').visibility, 'hidden');
});

test("the lockup solver follows the storyboard's constraints", () => {
  // Lockup A's shape: the mark 26pt above the safe-area centre, the
  // wordmark 16pt below it.
  const lockup = `
    <view key="view" id="root"><subviews>
      <imageView image="M" translatesAutoresizingMaskIntoConstraints="NO" id="m"/>
      <imageView image="W" translatesAutoresizingMaskIntoConstraints="NO" id="w">
        <constraints><constraint firstAttribute="height" constant="36" id="wh"/></constraints>
      </imageView>
    </subviews>
    <viewLayoutGuide key="safeArea" id="safe"/>
    <constraints>
      <constraint firstItem="m" firstAttribute="centerY" secondItem="safe" secondAttribute="centerY" constant="-26" id="a"/>
      <constraint firstItem="w" firstAttribute="top" secondItem="m" secondAttribute="bottom" constant="16" id="b"/>
    </constraints></view>
    <resources><image name="M" width="72" height="72"/><image name="W" width="124" height="40"/></resources>`;
  assert.equal(lockupBottom(lockup), 62);
  // The mark alone, centred: half its height.
  const mark = lockup
    .replace(/<imageView image="W"[\s\S]*?<\/imageView>/, '')
    .replace(/<constraint firstItem="w"[^>]*\/>/, '')
    .replace('constant="-26" ', '');
  assert.equal(lockupBottom(mark), 36);
});

test('the status shows when the shell would have shown the page', () => {
  const rust = read('../src-tauri/src/connection.rs');
  const after =
    /const SHOW_CHECKING_AFTER: Duration = Duration::from_millis\((\d+)\);/.exec(
      rust,
    );
  assert.ok(after);
  const page = /const SHOW_STATUS_AFTER_MS = (\d+);/.exec(OFFLINE_JS);
  assert.ok(page);
  assert.equal(page[1], after[1]);
  // And at once once the server is found unreachable.
  assert.match(
    OFFLINE_JS,
    /status\.state === "unreachable"\) \{\s*showStatus\(\);/,
  );
});

/** Run launch.js against a fake window; returns the root's state. */
function runLaunch(marker, historyLength) {
  const classes = new Set();
  const root = { dataset: {}, classList: { add: (c) => classes.add(c) } };
  const window = {};
  if (marker) window.__WAFFLEBASE_DESKTOP__ = marker;
  vm.runInNewContext(LAUNCH_JS, {
    window,
    document: { documentElement: root },
    history: { length: historyLength },
  });
  return { platform: root.dataset.platform, launch: classes.has('launch') };
}

test("only the iOS window's first page is the launch page", () => {
  const ios = { version: '0.6.22', platform: 'ios' };
  assert.deepEqual(runLaunch(ios, 1), { platform: 'ios', launch: true });
  // Reached from the picker or after the cached app's try: status at once.
  assert.deepEqual(runLaunch(ios, 3), { platform: 'ios', launch: false });
  // The desktop and a plain browser keep the card layout.
  const macos = { version: '0.6.22', platform: 'macos' };
  assert.deepEqual(runLaunch(macos, 1), { platform: undefined, launch: false });
  assert.deepEqual(runLaunch(null, 1), { platform: undefined, launch: false });
});

// The shell turns off UIKit's safe-area inset adjustment for the webview's
// whole life (`configure_ios_webview`), so every bundled page lays itself out
// under the status bar unless it opts in to the insets: each one covers the
// screen and the shared body keeps its content inside the safe area.
test('every bundled page keeps its content inside the safe area', () => {
  for (const page of ['index.html', 'signin.html', 'handoff.html', 'offline.html']) {
    assert.match(read(`../src/${page}`), /name="viewport"[^>]*viewport-fit=cover/, page);
  }
  const body = rule(CSS, 'body');
  for (const side of ['top', 'right', 'bottom', 'left']) {
    assert.ok(
      body[`padding-${side}`]?.includes(`env(safe-area-inset-${side}`),
      `body padding-${side} follows the safe area`,
    );
  }
});

// "Can't reach <host>" and the message quote the server address, which has
// no spaces to break at: a long internal hostname must wrap inside the
// status instead of pushing the page sideways.
test('the status wraps a long server address', () => {
  assert.equal(rule(CSS, '.status')['overflow-wrap'], 'anywhere');
});
