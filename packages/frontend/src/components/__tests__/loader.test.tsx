import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { Loader } from '../loader';

/**
 * jsdom has no layout engine — every `getBoundingClientRect()` here is a zero
 * rect — so these assert the *class contract* that produces the layout rather
 * than the layout itself. The geometry was measured in a real browser: before
 * this contract existed, the loader rendered 63px wide at x=256 inside a
 * 1016px-wide `PreviewSurface`, i.e. shrink-to-fit and pinned to the left.
 */
describe('Loader', () => {
  /**
   * The loader's own outermost box. Found by the `aria-live` region rather
   * than by `parentElement`, so adding a wrapper around the label can't
   * silently move the assertions onto the wrong node.
   */
  function root() {
    return screen.getByText('Loading…').closest('[aria-live]')!;
  }

  const has = (cls: string) => root().classList.contains(cls);

  // `flex-1` is `flex: 1 1 0%`, which fills the *main* axis of a flex parent
  // in either orientation: the width of the row-flex `PreviewSurface` every
  // editor's canvas sits in, and the height of a column-flex page body.
  // Without it the loader is shrink-to-fit on that axis —
  // `justify-content: flex-start` then parks it at the start edge while its
  // own `items-center` centres the spinner inside the collapsed box, which is
  // why the bug looked deliberate.
  it('fills the main axis of a flex parent in either orientation', () => {
    render(<Loader />);
    expect(has('flex-1')).toBe(true);
  });

  // `w-full` is redundant in every parent shape the app has today — see the
  // component's own comment. It is pinned anyway because it is the guard
  // against a parent that opts out of the cross-axis stretch
  // (`flex-col items-center`) reintroducing shrink-to-fit one axis over.
  it('keeps the cross-axis guard for a parent that opts out of stretch', () => {
    render(<Loader />);
    expect(has('w-full')).toBe(true);
  });

  // Filling the box is only half of it: the content has to be centred inside
  // the box it now fills.
  it('centres its content on both axes', () => {
    render(<Loader />);
    expect(has('items-center')).toBe(true);
    expect(has('justify-center')).toBe(true);
  });

  it('announces itself to a screen reader', () => {
    render(<Loader />);
    expect(root().getAttribute('role')).toBe('status');
    expect(root().getAttribute('aria-live')).toBe('polite');
  });

  // The mark is decoration; the label is what a screen reader hears.
  it('shows the pouring mark, hidden from assistive tech', () => {
    render(<Loader />);
    const mark = root().querySelector('svg')!;
    expect(mark.classList.contains('waffle-pour')).toBe(true);
    expect(mark.getAttribute('aria-hidden')).toBe('true');
  });
});

const here = path.dirname(fileURLToPath(import.meta.url));
const srcDir = path.resolve(here, '../..');

/** Every `.ts`/`.tsx`/`.css` file under `src`, tests excluded. */
function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name === 'node_modules' || entry.name === 'dist') continue;
      sourceFiles(full, out);
      continue;
    }
    if (!/\.(tsx?|css)$/.test(entry.name)) continue;
    // A test is not user-visible, and this file has to be able to name the
    // spelling it forbids.
    if (/\.test\.tsx?$/.test(entry.name)) continue;
    out.push(full);
  }
  return out;
}

/**
 * Every user-visible loading label, so the app spells the word one way.
 *
 * It was previously spelled four ways at once, because each was written at
 * its own call site. The ASCII three-dot form is the one that drifts back in,
 * since it is what a keyboard types, so this scan is what keeps it out.
 *
 * Only the three-dot form is rejected: a real ellipsis inside a longer label
 * ("Loading PDF… 42%") is fine and deliberate.
 *
 * The dots must terminate the label itself — `Loading`, then only whole words
 * — rather than merely appear later on the line. A looser rule matches this
 * codebase's own vocabulary and reports lines that carry no label at all:
 * `const { isLoading, ...rest } = useQuery()` and `<LoadingOverlay {...p} />`
 * both contain `Loading` followed by `...`.
 */
const ASCII_ELLIPSIS_LABEL = /Loading(?: [A-Za-z]+)*\.\.\./;

describe('the loading label', () => {
  it('is spelled with an ellipsis character everywhere', () => {
    const offenders: string[] = [];
    for (const file of sourceFiles(srcDir)) {
      readFileSync(file, 'utf8')
        .split('\n')
        .forEach((line, i) => {
          if (ASCII_ELLIPSIS_LABEL.test(line)) {
            offenders.push(`${path.relative(srcDir, file)}:${i + 1}`);
          }
        });
    }
    expect(offenders, 'use "…" rather than "..."').toEqual([]);
  });

  // The rule is only worth having if it still fires. Pinning both sides
  // keeps a later tightening from quietly turning it into a no-op.
  it('catches the ASCII form without catching React idioms', () => {
    expect(ASCII_ELLIPSIS_LABEL.test('<p>Loading...</p>')).toBe(true);
    expect(ASCII_ELLIPSIS_LABEL.test('<span>Loading rows...</span>')).toBe(true);
    expect(ASCII_ELLIPSIS_LABEL.test('title ?? "Loading..."')).toBe(true);
    expect(
      ASCII_ELLIPSIS_LABEL.test('const { isLoading, ...rest } = useQuery()'),
    ).toBe(false);
    expect(ASCII_ELLIPSIS_LABEL.test('<LoadingOverlay {...props} />')).toBe(
      false,
    );
  });
});

/**
 * In the iOS app the page stays see-through over the native launch screen
 * while it loads (index.html), and each mounted `Loader` holds it so: the
 * route loaders behind it are never seen, and the first real screen
 * crossfades in. A fresh module per test: the launch's state is per page
 * load.
 */
describe('Loader and the iOS launch', () => {
  const html = document.documentElement;
  const leaving = () => html.classList.contains('launch-leaving');
  const nextFrame = () =>
    new Promise<void>((done) => requestAnimationFrame(() => done()));
  /**
   * The launch leaves once the insets and the settle check have each seen
   * two frames. An expected release is awaited rather than counted, so a
   * loaded run cannot outpace it; an expected hold still counts frames, as
   * there is nothing to wait for.
   */
  const settles = () => vi.waitFor(() => expect(leaving()).toBe(true));

  /**
   * jsdom has no layout, so every box is 0×0; give the loader the box it
   * would have. A route-level loader fills the screen (jsdom's 1024×768).
   */
  function loaderBox(width: number, height: number) {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
      new DOMRect(0, 0, width, height),
    );
  }

  async function setUp() {
    vi.resetModules();
    loaderBox(window.innerWidth, window.innerHeight);
    document.body.innerHTML =
      '<div id="launch-backdrop" style="padding-top: 62px"></div>';
    html.classList.add('launch-ios');
    const { Loader: FreshLoader } = await import('../loader');
    const lib = await import('@/lib/launch-overlay');
    // Insets resolve after two frames that read one.
    lib.startLaunchOverlay();
    await nextFrame();
    await nextFrame();
    return { FreshLoader, lib };
  }

  afterEach(async () => {
    vi.restoreAllMocks();
    // A launch that left removes its classes 300 ms later from a timer
    // `resetModules` does not cancel. Let it fire here, or it lands in the
    // next test after its setUp and ends that launch early.
    await vi.waitFor(() => expect(leaving()).toBe(false), { timeout: 2000 });
    html.classList.remove('launch-ios', 'launch-leaving');
    document.getElementById('launch-backdrop')?.remove();
  });

  it('holds the launch while mounted and releases it on unmount', async () => {
    const { FreshLoader, lib } = await setUp();
    const { unmount } = render(<FreshLoader />);
    lib.launchOverlayRendered('default');
    await nextFrame();
    await nextFrame();
    expect(leaving()).toBe(false);

    unmount();
    await settles();
  });

  it('keeps holding while a second loader is still mounted', async () => {
    const { FreshLoader, lib } = await setUp();
    const first = render(<FreshLoader />);
    render(<FreshLoader />);
    lib.launchOverlayRendered('default');
    first.unmount();
    await nextFrame();
    await nextFrame();
    expect(leaving()).toBe(false);
  });

  // A spinner inside a screen that is otherwise up (a side panel, a dialog
  // section) must not keep that screen invisible: only a loader that is the
  // screen's content holds the launch.
  it('does not hold for a loader inside a rendered screen', async () => {
    const { FreshLoader, lib } = await setUp();
    // A 320px side panel beside the page.
    loaderBox(320, window.innerHeight);
    render(
      <main>
        <h1>Documents</h1>
        <aside>
          <FreshLoader />
        </aside>
      </main>,
    );
    lib.launchOverlayRendered('default');
    await settles();
  });

  it('does not hold for a loader in a short band', async () => {
    const { FreshLoader, lib } = await setUp();
    loaderBox(window.innerWidth, 300);
    render(<FreshLoader />);
    lib.launchOverlayRendered('default');
    await settles();
  });
});
