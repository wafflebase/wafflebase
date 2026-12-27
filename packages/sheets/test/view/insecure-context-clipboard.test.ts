// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isMac } from '@wafflebase/core/keymap';
import { Spreadsheet } from '../../src/view/spreadsheet';
import { Worksheet } from '../../src/view/worksheet';
import { Sheet } from '../../src/model/worksheet/sheet';
import { MemStore } from '../../src/store/memory';

/**
 * A page served over plain http from a LAN address has no
 * `navigator.clipboard`: copy goes through `execCommand`, and a keyboard
 * paste through the browser's own `paste` event.
 */

const MOD = isMac ? { metaKey: true } : { ctrlKey: true };

type Method = (this: unknown, ...args: unknown[]) => Promise<void>;
const spreadsheet = Spreadsheet.prototype as unknown as Record<string, Method>;
const worksheet = Worksheet.prototype as unknown as Record<string, Method>;

let copied: string | null = null;

beforeEach(() => {
  copied = null;
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: undefined,
  });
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
  Reflect.deleteProperty(navigator, 'clipboard');
  Reflect.deleteProperty(document, 'execCommand');
  vi.restoreAllMocks();
});

function clipboardEvent(type: string, clipboardData: object): ClipboardEvent {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.defineProperty(event, 'clipboardData', { value: clipboardData });
  return event as ClipboardEvent;
}

function pasteEvent(
  data: Record<string, string>,
  files: File[] = [],
): ClipboardEvent {
  return clipboardEvent('paste', {
    getData: (t: string) => data[t] ?? '',
    files,
  });
}

function createContext() {
  return {
    sheet: {
      copy: vi.fn().mockResolvedValue({ text: '1\t2' }),
      cut: vi.fn().mockResolvedValue({ text: '3' }),
      paste: vi.fn().mockResolvedValue(undefined),
      pasteValues: vi.fn().mockResolvedValue(undefined),
    },
    worksheet: { render: vi.fn(), renderOverlay: vi.fn() },
    render: vi.fn(),
    renderOverlay: vi.fn(),
    notifySelectionChange: vi.fn(),
    readOnly: false,
    _readOnly: false,
  };
}

describe('clipboard in an insecure context', () => {
  it('copies and cuts from the menu and the keyboard', async () => {
    for (const proto of [spreadsheet, worksheet]) {
      const ctx = createContext();
      await proto.copy.call(ctx);
      expect(copied).toBe('1\t2');
      await proto.cut.call(ctx);
      expect(copied).toBe('3');
    }
  });

  it('fails a menu paste without throwing', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const ctx = createContext();
    await spreadsheet.paste.call(ctx);
    await spreadsheet.pasteValues.call(ctx);
    expect(ctx.sheet.paste).not.toHaveBeenCalled();
    expect(ctx.sheet.pasteValues).not.toHaveBeenCalled();
  });
});

/** A mounted grid, so the events go through its own listeners. */
describe('grid paste keys in an insecure context', () => {
  let container: HTMLDivElement;
  let worksheet: Worksheet;
  let sheet: Sheet;

  beforeEach(async () => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    );
    vi.spyOn(Worksheet.prototype, 'render').mockImplementation(() => {});
    container = document.createElement('div');
    document.body.appendChild(container);
    worksheet = new Worksheet(container, 'light', false);
    sheet = new Sheet(new MemStore());
    await worksheet.initialize(sheet);
    vi.spyOn(sheet, 'paste').mockResolvedValue(undefined);
    vi.spyOn(sheet, 'pasteValues').mockResolvedValue(undefined);
  });

  afterEach(() => {
    (worksheet as unknown as { cleanup: () => void }).cleanup();
    container.remove();
    vi.unstubAllGlobals();
  });

  const target = () => document.activeElement ?? document.body;
  const pressPaste = (mods: KeyboardEventInit = {}) => {
    const key = new KeyboardEvent('keydown', {
      key: 'v',
      ...MOD,
      ...mods,
      bubbles: true,
      cancelable: true,
    });
    target().dispatchEvent(key);
    return key;
  };
  const firePaste = (data: Record<string, string>, later = 0) => {
    const event = pasteEvent(data);
    if (later) {
      Object.defineProperty(event, 'timeStamp', {
        value: event.timeStamp + later,
      });
    }
    target().dispatchEvent(event);
    return event;
  };
  const both = { 'text/plain': 'a', 'text/html': '<b>a</b>' };

  it('takes Mod+V from the paste event the browser fires', () => {
    // Cancelling the key would cancel the paste event with it.
    expect(pressPaste().defaultPrevented).toBe(false);
    expect(sheet.paste).not.toHaveBeenCalled();
    expect(firePaste(both).defaultPrevented).toBe(true);
    expect(sheet.paste).toHaveBeenCalledWith({ text: 'a', html: '<b>a</b>' });
  });

  it('pastes values only after Mod+Shift+V', () => {
    pressPaste({ shiftKey: true });
    firePaste(both);
    expect(sheet.pasteValues).toHaveBeenCalledWith({ text: 'a' });
    expect(sheet.paste).not.toHaveBeenCalled();
  });

  it('leaves alone a paste it cannot use or did not ask for', () => {
    expect(firePaste(both).defaultPrevented).toBe(false);
    pressPaste();
    expect(firePaste({}).defaultPrevented).toBe(false);
    pressPaste({ shiftKey: true });
    expect(firePaste({ 'text/html': '<b>a</b>' }).defaultPrevented).toBe(false);
    pressPaste();
    const image = pasteEvent({ 'text/html': '<img src="x">' }, [
      new File(['x'], 'x.png', { type: 'image/png' }),
    ]);
    target().dispatchEvent(image);
    expect(image.defaultPrevented).toBe(false);
    // The key brought no event; this one is a later menu paste.
    pressPaste();
    expect(firePaste(both, 5000).defaultPrevented).toBe(false);
    expect(sheet.paste).not.toHaveBeenCalled();
    expect(sheet.pasteValues).not.toHaveBeenCalled();
  });
});
