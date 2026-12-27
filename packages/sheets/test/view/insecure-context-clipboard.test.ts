// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isMac } from '@wafflebase/core/keymap';
import { Spreadsheet } from '../../src/view/spreadsheet';
import { Worksheet } from '../../src/view/worksheet';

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

function pasteEvent(data: Record<string, string>): ClipboardEvent {
  return clipboardEvent('paste', { getData: (t: string) => data[t] ?? '' });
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
    pendingPaste: null,
    paste: vi.fn(),
    pasteValues: vi.fn(),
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

  it('takes Mod+V from the paste event the browser fires', async () => {
    const ctx = createContext();
    const key = new KeyboardEvent('keydown', {
      key: 'v',
      ...MOD,
      cancelable: true,
    });
    await worksheet.handleGridKeydown.call(ctx, key);
    // Cancelling the key would cancel the paste event with it.
    expect(key.defaultPrevented).toBe(false);
    expect(ctx.paste).not.toHaveBeenCalled();

    const paste = pasteEvent({ 'text/plain': 'a', 'text/html': '<b>a</b>' });
    await worksheet.handlePendingPaste.call(ctx, paste);
    expect(paste.defaultPrevented).toBe(true);
    expect(ctx.sheet.paste).toHaveBeenCalledWith({ text: 'a', html: '<b>a</b>' });
    expect(ctx.render).toHaveBeenCalled();
  });

  it('pastes values only after Mod+Shift+V', async () => {
    const ctx = createContext();
    await worksheet.handleGridKeydown.call(
      ctx,
      new KeyboardEvent('keydown', { key: 'v', ...MOD, shiftKey: true }),
    );
    await worksheet.handlePendingPaste.call(
      ctx,
      pasteEvent({ 'text/plain': 'a', 'text/html': '<b>a</b>' }),
    );
    expect(ctx.sheet.pasteValues).toHaveBeenCalledWith({ text: 'a' });
    expect(ctx.sheet.paste).not.toHaveBeenCalled();
  });

  it('leaves a paste the grid did not ask for, and an image, alone', async () => {
    const ctx = createContext();
    const typing = pasteEvent({ 'text/plain': 'a' });
    await worksheet.handlePendingPaste.call(ctx, typing);
    expect(typing.defaultPrevented).toBe(false);

    await worksheet.handleGridKeydown.call(
      ctx,
      new KeyboardEvent('keydown', { key: 'v', ...MOD }),
    );
    const image = pasteEvent({});
    await worksheet.handlePendingPaste.call(ctx, image);
    expect(image.defaultPrevented).toBe(false);
    expect(ctx.sheet.paste).not.toHaveBeenCalled();
  });
});
