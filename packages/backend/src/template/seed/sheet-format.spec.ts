import { cell, conditionalFormat, sheetFormatProblems } from './builders';
import type { SeedContent } from './types';

type SheetContent = Extract<SeedContent, { kind: 'sheet' }>;

/**
 * `sheetFormatProblems` is the only guard the sheet family specs rely on for
 * widths and conditional formats, and they only ever see it return `[]` — so
 * each rule it enforces is shown here failing on purpose.
 */
const RED = { bg: '#F4C2C5' };

const sheet = (extra: Partial<SheetContent> = {}): SheetContent => ({
  kind: 'sheet',
  tabName: 'Sheet1',
  cells: { A1: cell('Status'), A2: cell('OK'), A3: cell('Reorder') },
  ...extra,
});

describe('sheetFormatProblems', () => {
  it('passes a sheet whose widths and rules are sound', () => {
    expect(
      sheetFormatProblems(
        sheet({
          colWidths: { '1': 120 },
          conditionalFormats: [
            conditionalFormat(
              'reorder',
              'A2:A20',
              'textContains',
              RED,
              'Reorder',
            ),
          ],
        }),
      ),
    ).toEqual([]);
  });

  it('refuses a width keyed by letter, or out of range', () => {
    const problems = sheetFormatProblems(
      sheet({ colWidths: { A: 120, '2': 900, '3': 12.5 } }),
    );
    // Object keys iterate integers first, so compare as a set.
    expect(problems).toHaveLength(3);
    expect(problems).toEqual(
      expect.arrayContaining([
        'width key A is not a position',
        'width 2=900 is out of range',
        'width 3=12.5 is out of range',
      ]),
    );
  });

  it('refuses a repeated rule id', () => {
    const rule = conditionalFormat('dup', 'A2:A20', 'textContains', RED, 'OK');
    expect(
      sheetFormatProblems(sheet({ conditionalFormats: [rule, { ...rule }] })),
    ).toContain('rule id dup is repeated');
  });

  it('refuses a rule the store would rewrite', () => {
    // A reversed range normalises to a different rule.
    const rule = conditionalFormat('rev', 'A2:A20', 'textContains', RED, 'OK');
    const reversed = {
      ...rule,
      ranges: [[rule.ranges[0][1], rule.ranges[0][0]]],
    };
    expect(
      sheetFormatProblems(
        sheet({ conditionalFormats: [reversed as typeof rule] }),
      ),
    ).toEqual(['rule rev does not survive normalization']);
  });

  it('refuses a rule that reaches the header row', () => {
    expect(
      sheetFormatProblems(
        sheet({
          conditionalFormats: [
            conditionalFormat('head', 'A1:A20', 'textContains', RED, 'Reorder'),
          ],
        }),
      ),
    ).toEqual(['rule head reaches into the header row']);
  });

  it('refuses a rule that matches no sample cell', () => {
    expect(
      sheetFormatProblems(
        sheet({
          conditionalFormats: [
            // Misspelled against the data: the column says "Reorder".
            conditionalFormat('typo', 'A2:A20', 'textContains', RED, 'Reordr'),
            // Right word, wrong column.
            conditionalFormat('col', 'B2:B20', 'textContains', RED, 'Reorder'),
          ],
        }),
      ),
    ).toEqual([
      'rule typo matches no sample cell',
      'rule col matches no sample cell',
    ]);
  });
});
