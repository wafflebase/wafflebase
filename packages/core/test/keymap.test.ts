import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  ariaKeyShortcuts,
  detectMac,
  formatCombo,
  isEditableTarget,
  isImeKeyEvent,
  keyMatches,
  matchesAny,
  matchesCombo,
  parseCombo,
  watchModifierHold,
  withShortcut,
} from '../src/keymap/index.ts';

type Ev = Partial<
  Pick<KeyboardEvent, 'key' | 'code' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>
>;
const ev = (e: Ev) => ({
  key: '',
  code: '',
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...e,
});

describe('detectMac', () => {
  it('reads Mac, iPhone and iPad user agents', () => {
    expect(detectMac({ userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)' })).toBe(true);
    expect(detectMac({ userAgent: 'Mozilla/5.0 (iPad; CPU OS 17_0 like Mac OS X)' })).toBe(true);
    expect(detectMac({ userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' })).toBe(false);
    expect(detectMac(undefined)).toBe(false);
  });
});

describe('keyMatches', () => {
  it('matches a letter by key, case-insensitively', () => {
    expect(keyMatches(ev({ key: 'B', code: 'KeyB' }), 'b')).toBe(true);
  });

  it('falls back to the physical key when Option rewrote it (macOS)', () => {
    expect(keyMatches(ev({ key: '©', code: 'KeyG' }), 'g')).toBe(true);
    expect(keyMatches(ev({ key: 'µ', code: 'KeyM' }), 'M')).toBe(true);
  });

  it('falls back to the physical key when Shift rewrote a digit', () => {
    expect(keyMatches(ev({ key: '&', code: 'Digit7', shiftKey: true }), '7')).toBe(true);
    expect(keyMatches(ev({ key: '>', code: 'Period', shiftKey: true }), '.')).toBe(true);
  });

  it('trusts unshifted ASCII punctuation over its position (German)', () => {
    // German Ctrl+- reports `-` on the US `/` key.
    expect(keyMatches(ev({ key: '-', code: 'Slash' }), '/')).toBe(false);
    expect(keyMatches(ev({ key: '-', code: 'Slash' }), '-')).toBe(true);
  });

  it('falls back on non-Latin layouts (Korean, Cyrillic)', () => {
    expect(keyMatches(ev({ key: 'ㅠ', code: 'KeyB' }), 'b')).toBe(true);
    expect(keyMatches(ev({ key: 'и', code: 'KeyB' }), 'b')).toBe(true);
  });

  it('trusts a Latin letter over its position (Dvorak)', () => {
    // Dvorak types "x" on the QWERTY B key: Mod+B must not fire.
    expect(keyMatches(ev({ key: 'x', code: 'KeyB' }), 'b')).toBe(false);
  });

  it('matches named keys', () => {
    expect(keyMatches(ev({ key: 'Enter', code: 'Enter' }), 'Enter')).toBe(true);
    expect(keyMatches(ev({ key: 'Enter' }), 'Tab')).toBe(false);
  });
});

describe('matchesCombo', () => {
  it('uses ⌘ as Mod on a Mac and rejects Ctrl', () => {
    const combo = { key: 'b', mod: true };
    expect(matchesCombo(ev({ key: 'b', metaKey: true }), combo, true)).toBe(true);
    expect(matchesCombo(ev({ key: 'b', ctrlKey: true }), combo, true)).toBe(false);
  });

  it('uses Ctrl as Mod elsewhere and rejects Meta', () => {
    const combo = { key: 'b', mod: true };
    expect(matchesCombo(ev({ key: 'b', ctrlKey: true }), combo, false)).toBe(true);
    expect(matchesCombo(ev({ key: 'b', metaKey: true }), combo, false)).toBe(false);
  });

  it('requires omitted modifiers to be up', () => {
    const combo = { key: 'b', mod: true };
    expect(matchesCombo(ev({ key: 'b', metaKey: true, shiftKey: true }), combo, true)).toBe(false);
    expect(matchesCombo(ev({ key: 'f', code: 'KeyF', metaKey: true, altKey: true }), { key: 'f', mod: true }, true)).toBe(false);
  });

  it('checks the Control key separately on a Mac', () => {
    const combo = { key: ' ', ctrl: true };
    expect(matchesCombo(ev({ key: ' ', ctrlKey: true }), combo, true)).toBe(true);
    expect(matchesCombo(ev({ key: ' ', metaKey: true }), combo, true)).toBe(false);
  });

  it('matches Mod+Alt+M on macOS where key is µ', () => {
    expect(
      matchesCombo(ev({ key: 'µ', code: 'KeyM', metaKey: true, altKey: true }), { key: 'm', mod: true, alt: true }, true),
    ).toBe(true);
  });
});

describe('matchesCombo — layout fallbacks', () => {
  it('German Ctrl+- does not match Mod+/', () => {
    const e = ev({ key: '-', code: 'Slash', ctrlKey: true });
    expect(matchesCombo(e, parseCombo('Mod+/', false), false)).toBe(false);
    expect(matchesCombo(e, parseCombo('Mod+-', false), false)).toBe(true);
  });

  it('Shift+7 (&) matches Mod+Shift+7', () => {
    const e = ev({ key: '&', code: 'Digit7', ctrlKey: true, shiftKey: true });
    expect(matchesCombo(e, parseCombo('Mod+Shift+7', false), false)).toBe(true);
  });

  it('Mac ⌘⌥M (µ) matches Mod+Alt+M', () => {
    const e = ev({ key: 'µ', code: 'KeyM', metaKey: true, altKey: true });
    expect(matchesCombo(e, parseCombo('Mod+Alt+M', true), true)).toBe(true);
  });

  it('Korean ㅠ on KeyB matches Mod+B', () => {
    const e = ev({ key: 'ㅠ', code: 'KeyB', ctrlKey: true });
    expect(matchesCombo(e, parseCombo('Mod+B', false), false)).toBe(true);
  });
});

describe('matchesCombo — AltGr typing (Windows/Linux)', () => {
  const altGr = (key: string, code: string) =>
    ev({ key, code, ctrlKey: true, altKey: true });

  it('does not fire Mod+Alt chords for characters AltGr typed', () => {
    // German: AltGr+0 is `}`, AltGr+2 `²`, AltGr+3 `³`, AltGr+M `µ`.
    expect(matchesCombo(altGr('}', 'Digit0'), parseCombo('Mod+Alt+0', false), false)).toBe(false);
    expect(matchesCombo(altGr('²', 'Digit2'), parseCombo('Mod+Alt+2', false), false)).toBe(false);
    expect(matchesCombo(altGr('³', 'Digit3'), parseCombo('Mod+Alt+3', false), false)).toBe(false);
    expect(matchesCombo(altGr('µ', 'KeyM'), parseCombo('Mod+Alt+M', false), false)).toBe(false);
    // Polish: AltGr+C is `ć`.
    expect(matchesCombo(altGr('ć', 'KeyC'), parseCombo('Mod+Alt+C', false), false)).toBe(false);
  });

  it('still matches Ctrl+Alt chords whose key is the plain character', () => {
    expect(matchesCombo(altGr('2', 'Digit2'), parseCombo('Mod+Alt+2', false), false)).toBe(true);
    expect(matchesCombo(altGr('m', 'KeyM'), parseCombo('Mod+Alt+M', false), false)).toBe(true);
  });

  it('keeps the physical-key fallback on non-Latin layouts', () => {
    expect(matchesCombo(altGr('ㅡ', 'KeyM'), parseCombo('Mod+Alt+M', false), false)).toBe(true);
    expect(matchesCombo(altGr('ь', 'KeyM'), parseCombo('Mod+Alt+M', false), false)).toBe(true);
  });

  it('keeps the Option fallback on a Mac', () => {
    expect(
      matchesCombo(ev({ key: 'µ', code: 'KeyM', metaKey: true, altKey: true, ctrlKey: true }), parseCombo('Ctrl+Mod+Alt+M', true), true),
    ).toBe(true);
  });
});

describe('parseCombo / matchesAny', () => {
  it('parses tokens', () => {
    expect(parseCombo('Mod+Shift+Z', true)).toEqual({ key: 'Z', mod: true, shift: true });
    expect(parseCombo('Ctrl+Space', true)).toEqual({ key: ' ', ctrl: true });
    expect(parseCombo('Ctrl+Space', false)).toEqual({ key: ' ', mod: true });
    expect(parseCombo('WordMod+ArrowLeft', true)).toEqual({ key: 'ArrowLeft', alt: true });
    expect(parseCombo('Mod++', false)).toEqual({ key: '+', mod: true });
    expect(parseCombo('Esc', false)).toEqual({ key: 'Escape' });
  });

  it('matches any of several combos', () => {
    const redo = ['Mod+Shift+Z', 'Mod+Y'];
    expect(matchesAny(ev({ key: 'y', ctrlKey: true }), redo, false)).toBe(true);
    expect(matchesAny(ev({ key: 'Z', metaKey: true, shiftKey: true }), redo, true)).toBe(true);
    expect(matchesAny(ev({ key: 'z', metaKey: true }), redo, true)).toBe(false);
  });
});

describe('formatCombo', () => {
  it('uses Apple modifier order on a Mac', () => {
    expect(formatCombo('Mod+Shift+Z', true)).toBe('⇧⌘Z');
    expect(formatCombo('Mod+Alt+Shift+M', true)).toBe('⌥⇧⌘M');
    expect(formatCombo('Ctrl+Space', true)).toBe('⌃Space');
    expect(formatCombo('Mod+Enter', true)).toBe('⌘↵');
  });

  it('spells modifiers out elsewhere', () => {
    expect(formatCombo('Mod+Shift+Z', false)).toBe('Ctrl+Shift+Z');
    expect(formatCombo('Mod+Alt+1', false)).toBe('Ctrl+Alt+1');
    expect(formatCombo('Ctrl+Space', false)).toBe('Ctrl+Space');
    expect(formatCombo('WordMod+Backspace', false)).toBe('Ctrl+Backspace');
  });

  it('passes catalog prose through', () => {
    expect(formatCombo('Arrow ←/→/↑/↓', true)).toBe('Arrow ←/→/↑/↓');
    expect(formatCombo('Shift+Arrow ←/→', false)).toBe('Shift+Arrow ←/→');
    expect(formatCombo('Mod+Click', true)).toBe('⌘Click');
  });

  it('builds tooltip labels', () => {
    expect(withShortcut('Bold', 'Mod+B', true)).toBe('Bold (⌘B)');
    expect(withShortcut('Bold', undefined, true)).toBe('Bold');
  });
});

describe('ariaKeyShortcuts', () => {
  it('maps Mod per platform', () => {
    expect(ariaKeyShortcuts('Mod+Shift+Z', true)).toBe('Meta+Shift+Z');
    expect(ariaKeyShortcuts(['Mod+Shift+Z', 'Mod+Y'], false)).toBe('Control+Shift+Z Control+Y');
    expect(ariaKeyShortcuts('Esc', true)).toBe('Escape');
    expect(ariaKeyShortcuts('Mod+/', true)).toBe('Meta+/');
  });
});

describe('isImeKeyEvent', () => {
  it('flags composition and keyCode 229', () => {
    expect(isImeKeyEvent({ isComposing: true, keyCode: 0 })).toBe(true);
    expect(isImeKeyEvent({ isComposing: false, keyCode: 229 })).toBe(true);
    expect(isImeKeyEvent({ isComposing: false, keyCode: 66 })).toBe(false);
  });
});

describe('isEditableTarget', () => {
  // Core tests run in Node; a duck-typed element stands in for the DOM.
  const el = (init: Record<string, unknown>, closestHit = false) =>
    ({
      isContentEditable: false,
      tagName: 'DIV',
      closest: () => (closestHit ? {} : null),
      ...init,
    }) as unknown as EventTarget;

  it('recognises text inputs and contenteditable', () => {
    expect(isEditableTarget(el({ tagName: 'INPUT', type: 'text' }))).toBe(true);
    expect(isEditableTarget(el({ tagName: 'INPUT', type: 'checkbox' }))).toBe(false);
    expect(isEditableTarget(el({ tagName: 'TEXTAREA' }))).toBe(true);
    expect(isEditableTarget(el({ isContentEditable: true }))).toBe(true);
    expect(isEditableTarget(el({ tagName: 'SPAN' }, true))).toBe(true);
    expect(isEditableTarget(el({ tagName: 'BUTTON' }))).toBe(false);
    expect(isEditableTarget(null)).toBe(false);
  });
});

describe('watchModifierHold', () => {
  afterEach(() => vi.useRealTimers());

  // Node has EventTarget but no window or KeyboardEvent.
  const makeWindow = () => {
    const win = new EventTarget() as EventTarget & { document: EventTarget & { visibilityState: string } };
    win.document = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    return win;
  };
  const fire = (target: EventTarget, type: string, init: Record<string, unknown> = {}) =>
    target.dispatchEvent(
      Object.assign(new Event(type), {
        key: '',
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        shiftKey: false,
        repeat: false,
        isComposing: false,
        keyCode: 0,
        ...init,
      }),
    );
  const watch = (win: EventTarget, opts: Parameters<typeof watchModifierHold>[1]) =>
    watchModifierHold(win as unknown as Window, opts);

  it('shows after the delay and hides on release', () => {
    vi.useFakeTimers();
    const win = makeWindow();
    const onShow = vi.fn();
    const onHide = vi.fn();
    const dispose = watch(win, { onShow, onHide, mac: true, delayMs: 500 });
    fire(win, 'keydown', { key: 'Meta', metaKey: true });
    vi.advanceTimersByTime(499);
    expect(onShow).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onShow).toHaveBeenCalledTimes(1);
    fire(win, 'keyup', { key: 'Meta' });
    expect(onHide).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('never shows for a chord', () => {
    vi.useFakeTimers();
    const win = makeWindow();
    const onShow = vi.fn();
    const dispose = watch(win, { onShow, onHide: vi.fn(), mac: true });
    fire(win, 'keydown', { key: 'Meta', metaKey: true });
    fire(win, 'keydown', { key: 'c', metaKey: true });
    vi.advanceTimersByTime(2000);
    expect(onShow).not.toHaveBeenCalled();
    dispose();
  });

  it('cancels on blur, pointerdown and hidden pages', () => {
    vi.useFakeTimers();
    const win = makeWindow();
    const onShow = vi.fn();
    const onHide = vi.fn();
    const dispose = watch(win, { onShow, onHide, mac: false });
    fire(win, 'keydown', { key: 'Control', ctrlKey: true });
    vi.advanceTimersByTime(600);
    expect(onShow).toHaveBeenCalledTimes(1);
    fire(win, 'blur');
    expect(onHide).toHaveBeenCalledTimes(1);

    fire(win, 'keydown', { key: 'Control', ctrlKey: true });
    fire(win, 'pointerdown');
    vi.advanceTimersByTime(600);
    expect(onShow).toHaveBeenCalledTimes(1);

    fire(win, 'keydown', { key: 'Control', ctrlKey: true });
    win.document.visibilityState = 'hidden';
    fire(win.document, 'visibilitychange');
    vi.advanceTimersByTime(600);
    expect(onShow).toHaveBeenCalledTimes(1);
    dispose();
  });

  it('ignores the other platform modifier and IME keys', () => {
    vi.useFakeTimers();
    const win = makeWindow();
    const onShow = vi.fn();
    const dispose = watch(win, { onShow, onHide: vi.fn(), mac: true });
    fire(win, 'keydown', { key: 'Control', ctrlKey: true });
    vi.advanceTimersByTime(1000);
    fire(win, 'keydown', { key: 'Meta', metaKey: true, keyCode: 229 });
    vi.advanceTimersByTime(1000);
    expect(onShow).not.toHaveBeenCalled();
    dispose();
  });

  it('stops listening once disposed', () => {
    vi.useFakeTimers();
    const win = makeWindow();
    const onShow = vi.fn();
    watch(win, { onShow, onHide: vi.fn(), mac: true })();
    fire(win, 'keydown', { key: 'Meta', metaKey: true });
    vi.advanceTimersByTime(1000);
    expect(onShow).not.toHaveBeenCalled();
  });
});
