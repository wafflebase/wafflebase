// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../../src/view/canvas/test-canvas-env';
import { isMac } from '@wafflebase/core/keymap';
import { generateId } from '../../../../src/model/element';
import { MemSlidesStore } from '../../../../src/store/memory';
import { initialize, type SlidesEditor } from '../../../../src/view/editor/editor';

/**
 * A page served over plain http from a LAN address: no `randomUUID`, no
 * `navigator.clipboard`, no `ClipboardItem` (jsdom lacks the last two too).
 */

const MOD = isMac ? { metaKey: true } : { ctrlKey: true };

let editor: SlidesEditor | null = null;
let copied: string | null = null;

function clipboardEvent(type: string, clipboardData: object): Event {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: clipboardData });
  return event;
}

function paste(text: string): Event {
  const event = clipboardEvent('paste', {
    getData: (type: string) => (type === 'text/plain' ? text : ''),
  });
  document.body.dispatchEvent(event);
  return event;
}

async function press(key: string): Promise<void> {
  document.dispatchEvent(
    new KeyboardEvent('keydown', { key, ...MOD, bubbles: true, cancelable: true }),
  );
  await new Promise((r) => setTimeout(r, 0));
}

function fixture() {
  document.body.innerHTML = '<canvas></canvas><div></div>';
  const store = new MemSlidesStore();
  let elementId = '';
  store.batch(() => {
    elementId = store.addElement(store.addSlide('blank'), {
      type: 'shape',
      frame: { x: 100, y: 100, w: 200, h: 100, rotation: 0 },
      data: { kind: 'rect' },
    });
  });
  editor = initialize({
    canvas: document.querySelector('canvas')!,
    overlay: document.querySelector('div')!,
    store,
    hostWidth: 960,
    hostHeight: 540,
    dpr: 1,
  });
  editor.setSelection([elementId]);
  return { store, elements: () => store.read().slides[0].elements };
}

beforeEach(() => {
  copied = null;
  const { crypto } = globalThis;
  vi.stubGlobal('crypto', { getRandomValues: crypto.getRandomValues.bind(crypto) });
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: () => {
      document.body.dispatchEvent(
        clipboardEvent('copy', { setData: (_: string, v: string) => (copied = v) }),
      );
      return true;
    },
  });
});

afterEach(() => {
  editor?.detach();
  editor = null;
  Reflect.deleteProperty(document, 'execCommand');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('slides in an insecure context', () => {
  it('generates element ids', () => {
    expect(generateId()).toMatch(/^[0-9a-f]{8}$/);
  });

  it('copies with Mod+C and pastes from the paste event', async () => {
    const { elements } = fixture();
    await press('c');
    expect(copied).toContain('"rect"');

    // The key alone reads nothing here, and must not throw.
    await press('v');
    expect(elements()).toHaveLength(1);

    expect(paste(copied!).defaultPrevented).toBe(true);
    expect(elements()).toHaveLength(2);
    expect(elements()[1].frame).toMatchObject({ x: 110, y: 110 });
  });

  it('leaves other text, and a focused field, to their owners', async () => {
    const { elements } = fixture();
    await press('c');
    expect(paste('plain text').defaultPrevented).toBe(false);

    const input = document.body.appendChild(document.createElement('input'));
    const event = clipboardEvent('paste', { getData: () => copied });
    input.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
    expect(elements()).toHaveLength(1);
  });

  it('does not paste twice where the key can read the clipboard', async () => {
    const { elements } = fixture();
    await press('c');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {} });
    try {
      paste(copied!);
      expect(elements()).toHaveLength(1);
    } finally {
      Reflect.deleteProperty(navigator, 'clipboard');
    }
  });
});
