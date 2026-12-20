// @vitest-environment jsdom
import { describe, it, expect } from 'vitest';
import { codeForKey, isMac, parseCombo, type KeyCombo } from '@wafflebase/core/keymap';
import {
  SHORTCUTS,
  SHORTCUT_CATEGORY_ORDER,
  formatCombo,
} from '../../../src/view/editor/shortcuts-catalog';
import {
  buildKeyRules,
  type KeyboardContext,
} from '../../../src/view/editor/interactions/keyboard';

describe('shortcuts catalog', () => {
  it('every entry has at least one key combo', () => {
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
    const allowed = new Set(SHORTCUT_CATEGORY_ORDER);
    for (const entry of SHORTCUTS) {
      expect(allowed.has(entry.category)).toBe(true);
    }
  });

  it('lists the zoom chords the frontend zoom kit binds', () => {
    const view = SHORTCUTS.filter((s) => s.category === 'View').flatMap((s) => s.keys);
    expect(view).toEqual(['Mod+=', 'Mod+-', 'Mod+0']);
  });

  it('covers the high-visibility shortcuts shipped in this pass', () => {
    const descriptions = SHORTCUTS.map((s) => s.description.toLowerCase());
    expect(descriptions.some((d) => d.includes('select all'))).toBe(true);
    expect(descriptions.some((d) => d.includes('cycle'))).toBe(true);
    expect(descriptions.some((d) => d.includes('add a new slide'))).toBe(true);
    expect(descriptions.some((d) => d.includes('previous / next slide'))).toBe(true);
    expect(descriptions.some((d) => d.includes('start presentation from the current'))).toBe(true);
    expect(descriptions.some((d) => d.includes('keyboard shortcuts'))).toBe(true);
  });
});

describe('formatCombo', () => {
  it('rewrites Mod to ⌘ on mac and Ctrl elsewhere', () => {
    expect(formatCombo('Mod+A', true)).toBe('⌘A');
    expect(formatCombo('Mod+A', false)).toBe('Ctrl+A');
  });

  it('preserves named keys', () => {
    expect(formatCombo('Page Up', true)).toBe('Page Up');
    expect(formatCombo('Esc', false)).toBe('Esc');
  });

  it('combines modifiers correctly', () => {
    expect(formatCombo('Mod+Shift+D', true)).toBe('⇧⌘D');
    expect(formatCombo('Mod+Shift+D', false)).toBe('Ctrl+Shift+D');
  });
});

// --- catalog ⇄ key rules ----------------------------------------------------

/**
 * A context under which every rule can match: an insert armed, a format
 * paint staged, a cell range live, and every optional host hook wired.
 * Matching never reads the store, so a stub stands in.
 */
function permissiveContext(): KeyboardContext {
  return {
    store: {} as KeyboardContext['store'],
    selection: { get: () => [], getScope: () => [] } as unknown as KeyboardContext['selection'],
    currentSlideId: () => 'slide',
    setCurrentSlide: () => {},
    enterEditMode: () => {},
    requestRender: () => {},
    onStartPresentation: () => {},
    onShowShortcutsHelp: () => {},
    getInsertMode: () => 'rect',
    setInsertMode: () => {},
    group: () => {},
    ungroup: () => {},
    rotateBy: () => {},
    isPaintingFormat: () => true,
    cancelFormatPaint: () => {},
    getCellSelection: () => ({ tableId: 't', r0: 0, c0: 0, r1: 0, c1: 0 }),
    clearCellSelection: () => {},
  };
}

/** The keydown a real browser sends for `combo`, aimed at the page body. */
function eventFor(combo: KeyCombo): KeyboardEvent {
  const letter = /^[a-z]$/i.test(combo.key);
  const key = letter ? (combo.shift ? combo.key.toUpperCase() : combo.key.toLowerCase()) : combo.key;
  const event = new KeyboardEvent('keydown', {
    key,
    code: codeForKey(combo.key) ?? (combo.key === ' ' ? 'Space' : combo.key),
    metaKey: isMac && !!combo.mod,
    ctrlKey: isMac ? !!combo.ctrl : !!combo.mod,
    altKey: !!combo.alt,
    shiftKey: !!combo.shift,
    bubbles: true,
  });
  Object.defineProperty(event, 'target', { value: document.body });
  return event;
}

const canonical = (c: KeyCombo): string =>
  `${c.mod ? 'Mod+' : ''}${c.alt ? 'Alt+' : ''}${c.shift ? 'Shift+' : ''}${
    c.key.length === 1 ? c.key.toLowerCase() : c.key
  }`;

const ruleCombos = SHORTCUTS.filter((s) => s.source === undefined).flatMap((s) => s.keys);

describe('shortcuts catalog ⇄ key rules', () => {
  const rules = buildKeyRules(permissiveContext());
  const handled = (combo: KeyCombo) => rules.some((r) => r.match(eventFor(combo)));

  it('every catalog row the key rules own is bound by a rule', () => {
    const unbound = ruleCombos.filter((c) => !handled(parseCombo(c)));
    expect(unbound).toEqual([]);
  });

  it('every chord a rule binds is in the catalog', () => {
    const listed = new Set(ruleCombos.map((c) => canonical(parseCombo(c))));
    const keys = [
      ...'abcdefghijklmnopqrstuvwxyz0123456789/=-\\'.split(''),
      'Enter', 'Escape', 'Tab', 'F2', 'Delete', 'Backspace', ' ',
      'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
      'PageUp', 'PageDown', 'Home', 'End',
    ];
    const missing: string[] = [];
    for (const key of keys) {
      for (let bits = 0; bits < 8; bits++) {
        const combo: KeyCombo = {
          key,
          mod: !!(bits & 1),
          alt: !!(bits & 2),
          shift: !!(bits & 4),
        };
        // A printable key with at most Shift is type-to-edit's: it
        // types into the selected text, which no catalog row lists.
        if (key.length === 1 && !combo.mod && !combo.alt) continue;
        if (handled(combo) && !listed.has(canonical(combo))) missing.push(canonical(combo));
      }
    }
    expect(missing).toEqual([]);
  });
});
