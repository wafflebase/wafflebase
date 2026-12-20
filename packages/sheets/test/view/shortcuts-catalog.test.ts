import { describe, expect, it } from 'vitest';
import { formatCombo, parseCombo } from '@wafflebase/core/keymap';
import {
  SHEET_KEYS,
  SHORTCUTS,
} from '../../src/view/shortcuts-catalog';

const catalogCombos = new Set(SHORTCUTS.flatMap((entry) => entry.keys));
const boundCombos = new Set<string>(Object.values(SHEET_KEYS).flat());

/**
 * Catalog rows the runtime matches with a predicate rather than a
 * `SHEET_KEYS` array: one rule per arrow, Tab and Enter that read Shift
 * themselves, and the pointer gesture.
 */
const PREDICATE_ROWS = new Set([
  'Arrow ←/→/↑/↓',
  'Shift+Arrow ←/→/↑/↓',
  'Mod+Arrow ←/→/↑/↓',
  'Mod+Shift+Arrow ←/→/↑/↓',
  'Tab',
  'Shift+Tab',
  'Enter',
  'Tab … Enter',
  'Mod+Click',
]);

const has = (combo: string) => catalogCombos.has(combo);

describe('sheets shortcuts catalog', () => {
  it('lists every combo the runtime binds', () => {
    const missing = [...boundCombos].filter((combo) => !has(combo));
    expect(missing).toEqual([]);
  });

  it('advertises nothing the runtime does not bind', () => {
    const unbound = [...catalogCombos].filter(
      (combo) => !boundCombos.has(combo) && !PREDICATE_ROWS.has(combo),
    );
    expect(unbound).toEqual([]);
  });

  it('writes every binding as a parseable combo', () => {
    for (const combo of boundCombos) {
      expect(parseCombo(combo).key, combo).not.toBe('');
    }
  });

  it('lists the Google-parity bindings the grid ships', () => {
    for (const combo of [
      'Mod+D',
      'Mod+R',
      'F2',
      'Shift+Space',
      'Ctrl+Space',
      'Mod+Shift+V',
      'Home',
      'Mod+End',
      'PageDown',
      'Alt+Up',
      'Mod+;',
      'Mod+\\',
      'Mod+Shift+E',
    ]) {
      expect(has(combo), combo).toBe(true);
    }
  });

  it('binds strikethrough where Google does', () => {
    expect(SHEET_KEYS.strikethrough).toEqual(['Mod+Shift+X', 'Alt+Shift+5']);
    expect(has('Mod+Shift+S')).toBe(false);
  });

  it('lists the zoom chords the frontend zoom kit binds', () => {
    const view = SHORTCUTS.filter((s) => s.category === 'View').flatMap((s) => s.keys);
    expect(view).toEqual(['Mod+=', 'Mod+-', 'Mod+0']);
  });

  it('renders a literal Ctrl as the control key on macOS', () => {
    expect(formatCombo('Ctrl+Space', true)).toBe('⌃Space');
    expect(formatCombo('Ctrl+Space', false)).toBe('Ctrl+Space');
    expect(formatCombo('Mod+D', true)).toBe('⌘D');
  });
});
