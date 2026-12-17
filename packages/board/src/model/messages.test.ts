import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  findUntranslated,
  setLocale,
} from '@wafflebase/core/i18n';
import { boardColorLabel, boardMessages } from './messages';
import { SECTION_COLORS, buildSectionInit, sectionOf } from './section';
import { STICKY_COLORS } from './sticky';

describe('board messages', () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it('translates every English string into Korean', () => {
    const { en, ko } = boardMessages.tables;
    expect(findUntranslated(en, ko)).toEqual([]);
  });

  it('labels every palette colour', () => {
    const names = [...STICKY_COLORS, ...SECTION_COLORS].map((c) => c.name);
    for (const name of names) {
      expect(Object.keys(boardMessages.tables.en.colors)).toContain(name);
    }
  });

  it('names colours and new sections in the creator language', () => {
    expect(boardColorLabel('Yellow')).toBe('Yellow');
    setLocale('ko');
    expect(boardColorLabel('Yellow')).toBe('노란색');
    const init = buildSectionInit({ x: 0, y: 0, w: 10, h: 10 });
    expect(sectionOf(init as never)?.title).toBe('섹션');
  });
});
