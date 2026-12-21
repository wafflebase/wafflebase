import { describe, expect, it } from 'vitest';
import { isMac } from '@wafflebase/core/keymap';
import {
  isModPressed,
  keyEquals,
  matchesKeyCombo,
} from '../../src/view/keymap';

type KeyEventLike = {
  key: string;
  code?: string;
  metaKey?: boolean;
  ctrlKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
};

const toEvent = ({
  key,
  code = '',
  metaKey = false,
  ctrlKey = false,
  altKey = false,
  shiftKey = false,
}: KeyEventLike): KeyboardEvent =>
  ({
    key,
    code,
    metaKey,
    ctrlKey,
    altKey,
    shiftKey,
  }) as KeyboardEvent;

/** The platform modifier, as the host running the tests has it. */
const mod = isMac ? { metaKey: true } : { ctrlKey: true };
const notMod = isMac ? { ctrlKey: true } : { metaKey: true };

describe('keymap helpers', () => {
  it('treats only the platform modifier as mod', () => {
    expect(isModPressed(toEvent({ key: 'a', ...mod }))).toBe(true);
    expect(isModPressed(toEvent({ key: 'a', ...notMod }))).toBe(false);
  });

  it('matches character keys case-insensitively', () => {
    expect(keyEquals(toEvent({ key: 'M' }), 'm')).toBe(true);
  });

  it('falls back to the physical key when a modifier rewrote it', () => {
    // Option+M on a Mac types µ; Shift+5 types %.
    expect(keyEquals(toEvent({ key: 'µ', code: 'KeyM' }), 'm')).toBe(true);
    expect(keyEquals(toEvent({ key: '%', code: 'Digit5', shiftKey: true }), '5')).toBe(true);
  });

  it('requires omitted modifiers to be up', () => {
    expect(
      matchesKeyCombo(toEvent({ key: 'z', ...mod }), { key: 'z', mod: true }),
    ).toBe(true);
    expect(
      matchesKeyCombo(toEvent({ key: 'Z', shiftKey: true, ...mod }), {
        key: 'z',
        mod: true,
      }),
    ).toBe(false);
  });
});
