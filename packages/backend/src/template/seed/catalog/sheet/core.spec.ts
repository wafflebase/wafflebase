import {
  parseRef,
  resolveConditionalFormatStyleAt,
  type Cell,
} from '@wafflebase/sheets';
import { sheetFormatProblems } from '../../builders';
import { seeds } from './core';

/**
 * Widths and conditional formats for `core.ts`. The cached totals of these
 * seven are re-derived in `catalog.spec.ts` ("cached totals match the sample
 * data they summarise"); this file checks only the formatting layered on top.
 */
const content = (slug: string) => {
  const seed = seeds.find((s) => s.slug === slug);
  if (!seed || seed.content.kind !== 'sheet') {
    throw new Error(`${slug} is not a sheet seed in core.ts`);
  }
  return seed.content;
};

/** The value at `a1` and the fill its conditional formats give it. */
const fillAt = (slug: string, a1: string): [string, string | undefined] => {
  const sheet = content(slug);
  const cell: Cell | undefined = sheet.cells[a1];
  const { r, c } = parseRef(a1);
  return [
    cell?.v ?? '',
    resolveConditionalFormatStyleAt(sheet.conditionalFormats ?? [], r, c, cell)
      ?.bg,
  ];
};

describe('sheet/core formatting', () => {
  it('sizes columns and writes conditional formats the store would keep', () => {
    for (const s of seeds) {
      if (s.content.kind !== 'sheet') continue;
      expect([s.slug, sheetFormatProblems(s.content)]).toEqual([s.slug, []]);
    }
  });

  it('sprint-task-tracker: colours each status, and its summary label', () => {
    expect(
      ['C2', 'C3', 'C4', 'C5'].map((r) => fillAt('sprint-task-tracker', r)),
    ).toEqual([
      ['Done', '#E0EAD0'],
      ['In progress', '#FBE8A8'],
      ['Blocked', '#F4C2C5'],
      ['To do', undefined],
    ]);
    expect(
      ['H2', 'H3', 'H4', 'H5'].map((r) => fillAt('sprint-task-tracker', r)),
    ).toEqual([
      ['To do', undefined],
      ['In progress', '#FBE8A8'],
      ['Blocked', '#F4C2C5'],
      ['Done', '#E0EAD0'],
    ]);
    // The summary's totals below the legend are not status words.
    expect(fillAt('sprint-task-tracker', 'H6')[1]).toBeUndefined();
  });

  it('content-calendar: published and drafts stand out, ideas stay plain', () => {
    expect(
      ['E2', 'E3', 'E4'].map((r) => fillAt('content-calendar', r)),
    ).toEqual([
      ['Published', '#E0EAD0'],
      ['Draft', '#FBE8A8'],
      ['Idea', undefined],
    ]);
  });
});
