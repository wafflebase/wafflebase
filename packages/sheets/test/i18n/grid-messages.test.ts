import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_LOCALE,
  findUntranslated,
  setLocale,
  type MessagesGetter,
} from '@wafflebase/core/i18n';
import { sheetsViewMessages } from '../../src/view/worksheet.messages';
import { sheetsShortcutsMessages } from '../../src/view/shortcuts.messages';
import { sheetsModelMessages } from '../../src/model/messages';
import { sheetsImportMessages } from '../../src/import/messages';
import { describeNumberRule } from '../../src/model/worksheet/data-validation';
import { buildNumberFormatPresets } from '../../src/model/worksheet/format-presets';
import { calculatePivot } from '../../src/model/pivot/calculate';
import { createSpreadsheetDocument } from '../../src/model/workbook/worksheet-document';
import { getNextDefaultSheetName } from '../../src/model/workbook/tab-name';
import {
  localizedShortcuts,
  shortcutCategoryLabel,
} from '../../src/view/shortcuts-catalog';
import { toSref } from '../../src/model/core/coordinates';
import type { Grid, PivotTableDefinition } from '../../src/model/core/types';

/** Identical in both languages on purpose: format and product names. */
const SAME_IN_BOTH = ['JSON', 'CSV', 'URL'];

const tables: Array<[string, MessagesGetter<unknown>]> = [
  ['sheetsViewMessages', sheetsViewMessages],
  ['sheetsShortcutsMessages', sheetsShortcutsMessages],
  ['sheetsModelMessages', sheetsModelMessages],
  ['sheetsImportMessages', sheetsImportMessages],
];

describe('sheets message tables', () => {
  it.each(tables)('%s translates every string', (_, getter) => {
    const { en, ko } = getter.tables;
    expect(findUntranslated(en, ko, SAME_IN_BOTH)).toEqual([]);
  });
});

describe('sheets in Korean', () => {
  afterEach(() => setLocale(DEFAULT_LOCALE));

  it('phrases validation rules in the UI language', () => {
    const rule: Parameters<typeof describeNumberRule>[0] = {
      id: 'rule-1',
      ranges: [[{ r: 1, c: 1 }, { r: 1, c: 1 }]],
      kind: 'number',
      operator: 'numberGreater',
      values: ['10'],
    };
    expect(describeNumberRule(rule)).toBe('must be greater than 10');
    setLocale('ko');
    expect(describeNumberRule(rule)).toBe('10보다 커야 합니다');
  });

  it('labels number formats in the UI language', () => {
    setLocale('ko');
    const presets = buildNumberFormatPresets({ locale: 'en-US' });
    expect(presets.find((p) => p.id === 'plain')?.label).toBe('일반 텍스트');
    expect(presets.find((p) => p.id === 'currency')?.label).toBe('통화');
  });

  it("names a new workbook's first sheet in the creator's language", () => {
    setLocale('ko');
    const doc = createSpreadsheetDocument();
    expect(Object.values(doc.tabs)[0].name).toBe('시트1');
    expect(getNextDefaultSheetName(doc.tabs)).toBe('시트2');
  });

  it('localizes the shortcuts help catalog', () => {
    setLocale('ko');
    const undo = localizedShortcuts().find((s) => s.keys.includes('Mod+Z'));
    expect(undo).toMatchObject({ categoryLabel: '실행 기록', description: '실행 취소' });
    expect(shortcutCategoryLabel('History')).toBe('실행 기록');
  });

  describe('pivot headers follow the pivot locale, not the viewer', () => {
    const grid: Grid = new Map();
    [
      ['Region', 'Revenue'],
      ['East', '10'],
      ['West', '20'],
    ].forEach((row, r) =>
      row.forEach((v, c) => grid.set(toSref({ r: r + 1, c: c + 1 }), { v })),
    );
    const def: PivotTableDefinition = {
      id: 'p',
      sourceTabId: 'tab-1',
      sourceRange: 'A1:B3',
      rowFields: [{ sourceColumn: 0, label: 'Region' }],
      columnFields: [],
      valueFields: [{ sourceColumn: 1, label: 'Revenue', aggregation: 'SUM' }],
      filterFields: [],
      showTotals: { rows: true, columns: false },
    };

    it('writes Korean headers for a Korean pivot under an English UI', () => {
      const result = calculatePivot(grid, { ...def, locale: 'ko' });
      expect(result.cells[0][1].value).toBe('Revenue의 SUM');
      expect(result.cells[3][0].value).toBe('총계');
    });

    it('keeps a pivot without a locale in English under a Korean UI', () => {
      setLocale('ko');
      const result = calculatePivot(grid, def);
      expect(result.cells[0][1].value).toBe('SUM of Revenue');
      expect(result.cells[3][0].value).toBe('Grand Total');
    });
  });
});
