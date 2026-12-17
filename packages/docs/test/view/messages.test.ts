import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  findUntranslated,
  setLocale,
} from '@wafflebase/core/i18n';
import { docsViewMessages } from '../../src/view/messages';
import {
  SHORTCUTS,
  shortcutCategoryLabel,
} from '../../src/view/shortcuts-catalog';
import { formatResizeHud } from '../../src/view/image-selection-overlay';

afterEach(() => {
  setLocale(DEFAULT_LOCALE);
});

describe('docs view messages', () => {
  it('translates every English string into Korean', () => {
    const { en, ko } = docsViewMessages.tables;
    expect(findUntranslated(en, ko)).toEqual([]);
  });

  it('renders shortcut text in the UI language at read time', () => {
    const undo = SHORTCUTS.find((s) => s.keys.includes('Mod+Z'))!;
    expect(undo.description).toBe('Undo');
    expect(shortcutCategoryLabel('History')).toBe('History');

    setLocale('ko');
    expect(undo.description).toBe('실행 취소');
    expect(shortcutCategoryLabel('History')).toBe('실행 기록');
  });

  it('labels the image resize HUD in Korean', () => {
    setLocale('ko');
    const rect = { x: 0, y: 0, width: 120, height: 80 };
    expect(formatResizeHud('se', rect, true)).toBe('120 × 80  ·  비율 고정');
    expect(formatResizeHud('se', rect, false)).toBe('120 × 80  ·  자유');
  });
});
