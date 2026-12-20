import { describe, it, expect } from 'vitest';
import { SHORTCUTS, docsShortcuts, formatCombo } from '../../src/view/shortcuts-catalog';
import { DOCS_HOST_SHORTCUTS, docsBoundCombos } from '../../src/view/keymap';

describe('shortcuts catalog', () => {
  it('every entry has at least one non-empty key combo', () => {
    for (const entry of SHORTCUTS) {
      expect(entry.keys.length).toBeGreaterThan(0);
      for (const combo of entry.keys) {
        expect(combo).not.toBe('');
      }
    }
  });

  it('every entry has a non-empty description', () => {
    for (const entry of SHORTCUTS) {
      expect(entry.description.length).toBeGreaterThan(0);
    }
  });

  it('every entry uses a known category', () => {
    const allowed = new Set([
      'Editing', 'Navigation', 'Format', 'Paragraph',
      'Find', 'Comments', 'History', 'View', 'Help',
    ]);
    for (const entry of SHORTCUTS) {
      expect(allowed.has(entry.category)).toBe(true);
    }
  });

  it.each([true, false])('lists every chord the editor binds (mac=%s)', (mac) => {
    const combos = new Set(docsShortcuts(mac).flatMap((s) => s.keys));
    for (const combo of docsBoundCombos(mac)) {
      expect(combos, combo).toContain(combo);
    }
    for (const combo of Object.values(DOCS_HOST_SHORTCUTS)) {
      expect(combos, combo).toContain(combo);
    }
    // Word-level caret movement + deletion live in the caret switch.
    expect(combos.has('WordMod+Arrow ←/→')).toBe(true);
    expect(combos.has('WordMod+Backspace')).toBe(true);
    expect(combos.has('WordMod+Delete')).toBe(true);
  });

  it('binds find & replace to ⌘⇧H on a Mac (⌘H hides the app) and Ctrl+H elsewhere', () => {
    const keysOf = (mac: boolean) =>
      docsShortcuts(mac).find((s) => s.description === 'Find and replace')?.keys;
    expect(keysOf(true)).toEqual(['Mod+Shift+H']);
    expect(keysOf(false)).toEqual(['Mod+H']);
  });

  it('lists the Mac-only ⌃⌘- subscript alias after ⌘,', () => {
    const keysOf = (mac: boolean) =>
      docsShortcuts(mac).find((s) => s.description === 'Subscript')?.keys;
    expect(keysOf(true)).toEqual(['Mod+,', 'Ctrl+Mod+-']);
    expect(keysOf(false)).toEqual(['Mod+,']);
    expect(formatCombo('Ctrl+Mod+-', true)).toBe('⌃⌘-');
  });

  it('lists find next / previous', () => {
    for (const mac of [true, false]) {
      const keys = docsShortcuts(mac).flatMap((s) => s.keys);
      expect(keys).toContain('Mod+G');
      expect(keys).toContain('Mod+Shift+G');
    }
  });

  it('lists the caret keys a MacBook has (⌘←/→, ⌘↑/↓, ⌘⌫)', () => {
    const keysOf = (mac: boolean, description: string) =>
      docsShortcuts(mac).find((s) => s.description === description)?.keys ?? [];
    expect(keysOf(true, 'Go to start / end of line')).toEqual(
      expect.arrayContaining(['Mod+ArrowLeft', 'Mod+ArrowRight']),
    );
    expect(keysOf(true, 'Go to start / end of document')).toEqual(
      expect.arrayContaining(['Mod+ArrowUp', 'Mod+ArrowDown']),
    );
    expect(keysOf(true, 'Delete to start of line')).toEqual(['Mod+Backspace']);
    // Elsewhere Ctrl+← is word-wise and Ctrl+Backspace deletes a word.
    expect(keysOf(false, 'Go to start / end of line')).toEqual(['Home', 'End']);
    expect(keysOf(false, 'Go to start / end of document')).toEqual(['Mod+Home', 'Mod+End']);
    expect(keysOf(false, 'Delete to start of line')).toEqual([]);
  });

  it('lists the zoom chords the frontend zoom kit binds', () => {
    const view = SHORTCUTS.filter((s) => s.category === 'View').flatMap((s) => s.keys);
    expect(view).toEqual(['Mod+=', 'Mod+-', 'Mod+0']);
  });

  it('covers the high-visibility shortcuts', () => {
    const descriptions = SHORTCUTS.map((s) => s.description.toLowerCase());
    expect(descriptions.some((d) => d.includes('select all'))).toBe(true);
    expect(descriptions.some((d) => d.includes('bold'))).toBe(true);
    expect(descriptions.some((d) => d.includes('heading'))).toBe(true);
    expect(descriptions.some((d) => d.includes('page break'))).toBe(true);
    expect(descriptions.some((d) => d.includes('keyboard shortcuts'))).toBe(true);
  });
});

describe('formatCombo', () => {
  it('rewrites Mod to ⌘ on mac and Ctrl elsewhere', () => {
    expect(formatCombo('Mod+A', true)).toBe('⌘A');
    expect(formatCombo('Mod+A', false)).toBe('Ctrl+A');
  });

  it('combines modifiers in platform order', () => {
    expect(formatCombo('Mod+Shift+X', true)).toBe('⇧⌘X');
    expect(formatCombo('Mod+Shift+X', false)).toBe('Ctrl+Shift+X');
    expect(formatCombo('Mod+Alt+1', true)).toBe('⌥⌘1');
    expect(formatCombo('Mod+Alt+1', false)).toBe('Ctrl+Alt+1');
  });

  it('rewrites WordMod to ⌥ on mac and Ctrl elsewhere', () => {
    expect(formatCombo('WordMod+Backspace', true)).toBe('⌥⌫');
    expect(formatCombo('WordMod+Backspace', false)).toBe('Ctrl+Backspace');
  });

  it('preserves named keys', () => {
    expect(formatCombo('Arrow ←/→', true)).toBe('Arrow ←/→');
    expect(formatCombo('Enter', false)).toBe('Enter');
  });
});
