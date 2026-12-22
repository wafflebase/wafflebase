import type { Block } from '@wafflebase/docs';
import {
  DOCS_LINT_RULES,
  MAX_LINT_BLOCKS,
  MAX_LINT_CHARS,
  lintDocs,
  lintDocsBlocks,
  type DocsLintFinding,
  type DocsLintRule,
} from './docs-lint';

let seq = 0;

function block(
  type: Block['type'],
  text = '',
  extra: Partial<Block> = {},
): Block {
  seq += 1;
  return {
    id: `b${seq}`,
    type,
    inlines: text ? [{ text, style: {} }] : [],
    style: {} as Block['style'],
    ...extra,
  } as Block;
}

const h = (level: number, text: string) =>
  block('heading', text, { headingLevel: level as Block['headingLevel'] });
const p = (text: string) => block('paragraph', text);
const li = (text: string, level = 0) =>
  block('list-item', text, { listKind: 'unordered', listLevel: level });
const table = (cells: string[][]) =>
  block('table', '', {
    tableData: {
      rows: cells.map((row) => ({
        cells: row.map((text) => ({ blocks: [p(text)] })),
      })),
      columnWidths: cells[0]?.map(() => 1) ?? [],
    } as unknown as Block['tableData'],
  });

const rulesOf = (findings: DocsLintFinding[]) => findings.map((f) => f.rule);
const only = (blocks: Block[], rule: DocsLintRule) =>
  lintDocsBlocks(blocks, { rules: [rule] });
const words = (n: number, w = 'word') => Array(n).fill(w).join(' ');

describe('lintDocsBlocks', () => {
  it('exports every rule', () => {
    expect([...DOCS_LINT_RULES].sort()).toEqual(
      [
        'bullet-wall',
        'change-note',
        'deep-heading',
        'empty-section',
        'generic-heading',
        'long-cell',
        'long-paragraph',
        'missing-lead',
      ].sort(),
    );
  });

  it('returns nothing for a well-formed document', () => {
    const blocks = [
      block('title', 'Q3 plan'),
      h(1, 'Revenue grew 20% on enterprise deals'),
      p('Enterprise contracts drove most of the growth this quarter.'),
      li('Three new logos'),
      li('Two expansions'),
      h(2, 'Churn stayed flat'),
      p('No major accounts left.'),
    ];
    expect(lintDocsBlocks(blocks)).toEqual([]);
  });

  it('never throws on malformed blocks', () => {
    const bad = [
      { id: 'x', type: 'heading' },
      { id: 'y', type: 'table' },
      { id: 'z', type: 'table', tableData: { rows: [{}] } },
      { id: 'w', type: 'paragraph', inlines: [{}, null] },
      null,
      { type: 'list-item' },
    ] as unknown as Block[];
    expect(() => lintDocsBlocks(bad)).not.toThrow();
    expect(() => lintDocsBlocks(undefined as unknown as Block[])).not.toThrow();
  });

  describe('missing-lead', () => {
    it('flags a heading followed directly by a list', () => {
      const blocks = [h(1, 'Risks to launch'), li('a'), li('b')];
      const f = only(blocks, 'missing-lead');
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({
        rule: 'missing-lead',
        severity: 'warning',
        blockId: blocks[0].id,
        blockIndex: 0,
        excerpt: 'Risks to launch',
      });
    });

    it('flags a heading followed by a table or a deeper heading', () => {
      const blocks = [
        h(1, 'Pricing tiers'),
        table([['a', 'b']]),
        h(1, 'Market'),
        h(2, 'Korea leads adoption'),
        p('Lead.'),
      ];
      const f = only(blocks, 'missing-lead');
      expect(f.map((x) => x.blockIndex)).toEqual([0, 2]);
    });

    it('treats a whitespace-only paragraph as no lead', () => {
      const blocks = [h(2, '출시 리스크'), p('   '), li('일정 지연')];
      expect(rulesOf(only(blocks, 'missing-lead'))).toEqual(['missing-lead']);
    });

    it('does not flag a heading with a lead paragraph before the list', () => {
      const blocks = [
        h(1, 'Risks to launch'),
        p('Two risks could delay launch.'),
        li('a'),
        li('b'),
      ];
      expect(only(blocks, 'missing-lead')).toEqual([]);
    });

    it('ignores title and subtitle', () => {
      const blocks = [block('title', 'Doc'), block('subtitle', 'Sub'), li('a')];
      expect(lintDocsBlocks(blocks)).toEqual([]);
    });
  });

  describe('empty-section', () => {
    it('flags a heading at the end of the document', () => {
      const blocks = [p('Intro text.'), h(2, 'Next steps')];
      const f = lintDocsBlocks(blocks);
      expect(rulesOf(f)).toEqual(['empty-section']);
      expect(f[0]).toMatchObject({ blockIndex: 1, severity: 'warning' });
    });

    it('flags a heading followed by a same- or higher-level heading, without missing-lead', () => {
      const blocks = [
        h(2, '첫 번째 결정'),
        p(''),
        h(2, '두 번째 결정'),
        p('내용이 있습니다.'),
        h(3, 'Sub point'),
        h(1, 'Top'),
        p('Body.'),
      ];
      const f = lintDocsBlocks(blocks);
      expect(f.map((x) => [x.rule, x.blockIndex])).toEqual([
        ['empty-section', 0],
        ['empty-section', 4],
      ]);
    });

    it('does not flag a heading followed by a deeper heading', () => {
      const blocks = [h(1, 'Market'), h(2, 'Korea'), p('Body.')];
      expect(rulesOf(lintDocsBlocks(blocks))).toEqual(['missing-lead']);
    });
  });

  describe('bullet-wall', () => {
    it('does not flag 7 consecutive list items', () => {
      const blocks = [p('Lead.'), ...Array.from({ length: 7 }, () => li('x'))];
      expect(only(blocks, 'bullet-wall')).toEqual([]);
    });

    it('flags 8 consecutive list items once, on the first item', () => {
      const items = [
        li('a'),
        li('b', 1),
        li(''),
        ...Array.from({ length: 5 }, () => li('항목')),
      ];
      const blocks = [p('Lead.'), ...items, p('After.'), li('solo')];
      const f = only(blocks, 'bullet-wall');
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({
        blockId: items[0].id,
        blockIndex: 1,
        severity: 'warning',
      });
      expect(f[0].message).toContain('8');
    });

    it('respects maxListRun', () => {
      const blocks = [li('a'), li('b'), li('c')];
      expect(
        lintDocsBlocks(blocks, { rules: ['bullet-wall'], maxListRun: 2 }),
      ).toHaveLength(1);
    });
  });

  describe('long-cell', () => {
    it('flags a cell over 40 words with coordinates', () => {
      const t = table([
        ['Name', 'Notes'],
        ['A', words(41)],
      ]);
      const f = only([p('Lead.'), t], 'long-cell');
      expect(f).toHaveLength(1);
      expect(f[0]).toMatchObject({
        rule: 'long-cell',
        blockId: t.id,
        blockIndex: 1,
        cell: { row: 1, col: 1 },
      });
      expect(f[0].excerpt.length).toBeLessThanOrEqual(80);
    });

    it('does not flag a 40-word cell', () => {
      expect(only([table([[words(40)]])], 'long-cell')).toEqual([]);
    });

    it('counts Korean eojeol by spaces', () => {
      expect(only([table([[words(41, '단어')]])], 'long-cell')).toHaveLength(1);
      expect(only([table([[words(30, '단어')]])], 'long-cell')).toEqual([]);
    });

    it('counts long unspaced CJK runs by character pairs', () => {
      const zh = '这是一个非常长的没有空格的中文句子'.repeat(6); // 102 chars
      expect(only([table([[zh]])], 'long-cell')).toHaveLength(1);
    });
  });

  describe('long-paragraph', () => {
    it('flags a paragraph with too many sentences', () => {
      const text = 'One. Two! Three? Four. Five. Six.';
      const f = only([p(text)], 'long-paragraph');
      expect(f).toHaveLength(1);
      expect(f[0].severity).toBe('warning');
    });

    it('does not flag five sentences', () => {
      expect(
        only([p('One. Two! Three? Four. Five.')], 'long-paragraph'),
      ).toEqual([]);
    });

    it('does not split on decimals or abbreviations', () => {
      const text =
        'Revenue saw 3.5% growth. Costs rose 1.2 points. Mr. Kim agreed, e.g. on pricing. Dr. Lee did too, i.e. fully. Vendors etc. were fine.';
      expect(only([p(text)], 'long-paragraph')).toEqual([]);
    });

    it('flags a paragraph with too many words', () => {
      expect(only([p(words(121))], 'long-paragraph')).toHaveLength(1);
      expect(only([p(words(120))], 'long-paragraph')).toEqual([]);
    });

    it('flags a long Korean paragraph', () => {
      const text =
        '매출이 증가했다. 비용도 늘었다. 고객 만족도는 유지됐어요. 신규 고객이 늘었습니다. 이탈률은 낮아졌다. 다음 분기 목표를 정했다.';
      expect(only([p(text)], 'long-paragraph')).toHaveLength(1);
    });

    it('counts CJK full-width terminators', () => {
      const text = '一。二。三！四？五。六。';
      expect(only([p(text)], 'long-paragraph')).toHaveLength(1);
    });

    it('respects thresholds from options', () => {
      expect(
        lintDocsBlocks([p('One. Two. Three.')], {
          rules: ['long-paragraph'],
          maxParagraphSentences: 2,
        }),
      ).toHaveLength(1);
    });
  });

  describe('generic-heading', () => {
    it.each([
      'Overview',
      'introduction:',
      '1. Summary',
      '1.2 Background',
      'IV. Conclusion',
      '개요',
      '2. 요약',
      '세부사항',
    ])('flags %s', (text) => {
      const f = only([h(2, text), p('Body.')], 'generic-heading');
      expect(f).toHaveLength(1);
      expect(f[0].severity).toBe('info');
    });

    it('does not flag a heading that states a point', () => {
      expect(
        only([h(2, 'Summary of Q3 churn drivers'), p('x')], 'generic-heading'),
      ).toEqual([]);
      expect(only([h(2, '개요 및 목표'), p('x')], 'generic-heading')).toEqual(
        [],
      );
    });

    it('ignores titles', () => {
      expect(only([block('title', 'Overview')], 'generic-heading')).toEqual([]);
    });
  });

  describe('change-note', () => {
    it.each([
      'v0.2 갱신: 일정이 바뀌었다',
      '0.3.1 update: new numbers',
      '업데이트: 수치를 고쳤다',
      '변경 사항: 범위 축소',
      'Updated (Dec 3): pricing changed',
      'Changelog: stuff',
      '2026-12-01 업데이트: 담당자 변경',
      '(12/1 수정) 예산 반영',
    ])('flags %s', (text) => {
      const f = only([p(text)], 'change-note');
      expect(f).toHaveLength(1);
      expect(f[0].severity).toBe('warning');
    });

    it('flags list items too', () => {
      expect(only([li('추가: 새 항목')], 'change-note')).toHaveLength(1);
    });

    it('does not flag ordinary text', () => {
      expect(
        only(
          [
            p('We updated the pricing page last week.'),
            p('업데이트 일정은 다음 주입니다.'),
            p('3.5% growth was recorded.'),
            p('2026-12-01: kickoff meeting'),
          ],
          'change-note',
        ),
      ).toEqual([]);
    });

    it('ignores headings', () => {
      expect(only([h(2, '업데이트: 새 계획')], 'change-note')).toEqual([]);
    });
  });

  describe('deep-heading', () => {
    it('flags heading levels 5 and 6 as info', () => {
      const blocks = [h(4, 'ok'), p('x'), h(5, 'deep'), p('x'), h(6, 'deeper')];
      const f = only(blocks, 'deep-heading');
      expect(f.map((x) => x.blockIndex)).toEqual([2, 4]);
      expect(f.every((x) => x.severity === 'info')).toBe(true);
    });
  });

  describe('options.rules and ordering', () => {
    it('filters to the requested rules', () => {
      const blocks = [h(5, 'Overview'), li('a')];
      expect(rulesOf(lintDocsBlocks(blocks)).sort()).toEqual(
        ['deep-heading', 'generic-heading', 'missing-lead'].sort(),
      );
      expect(
        rulesOf(lintDocsBlocks(blocks, { rules: ['deep-heading'] })),
      ).toEqual(['deep-heading']);
      expect(lintDocsBlocks(blocks, { rules: [] })).toEqual([]);
    });

    it('returns findings in document order', () => {
      const blocks = [
        p('v1.0 update: changed'),
        h(2, 'Summary'),
        li('a'),
        p(words(130)),
      ];
      expect(lintDocsBlocks(blocks).map((f) => f.blockIndex)).toEqual(
        [...lintDocsBlocks(blocks).map((f) => f.blockIndex)].sort(
          (a, b) => a - b,
        ),
      );
      expect(lintDocsBlocks(blocks)[0].rule).toBe('change-note');
    });

    it('truncates excerpts to 80 chars', () => {
      const f = lintDocsBlocks([p(words(200))]);
      expect(f[0].excerpt.length).toBeLessThanOrEqual(80);
    });
  });

  describe('pathological input (ReDoS)', () => {
    const N = 100_000;
    const BUDGET_MS = 200;
    const timed = <T>(fn: () => T): { value: T; ms: number } => {
      const start = performance.now();
      const value = fn();
      return { value, ms: performance.now() - start };
    };

    // Each case targets a pattern that was quadratic before (about 4 s at
    // 50k chars): `\s*(kw)?\s*` runs, `\s*(\(.*?\))?\s*`, and the
    // unanchored trailing `[...]+$` strip in heading normalization.
    it.each([
      ['version + whitespace run', `1.1${' '.repeat(N)}x`],
      ['version + dotted digits', `1${'.1'.repeat(N / 2)}x`],
      ['keyword + whitespace run', `update${' '.repeat(N)}x`],
      ['keyword + open paren + closers', `update(${')'.repeat(N)}x`],
      ['bracket + whitespace run', `(${' '.repeat(N)}x`],
      ['date + whitespace run', `2026-12-01${' '.repeat(N)}x`],
      ['digits only', '9'.repeat(N)],
      ['punctuation only', '.'.repeat(N)],
      ['dots between letters', 'a.'.repeat(N / 2)],
      ['whitespace only', ' \t\n'.repeat(N / 3)],
    ])('paragraph: %s stays fast', (_name, text) => {
      const { value, ms } = timed(() => lintDocsBlocks([p(text), li(text)]));
      expect(ms).toBeLessThan(BUDGET_MS);
      expect(value.some((f) => f.rule === 'change-note')).toBe(false);
    });

    it('heading: long trailing punctuation run stays fast', () => {
      const text = `Overview${'.'.repeat(N)}x`;
      const { value, ms } = timed(() =>
        lintDocsBlocks([h(2, text), p('Body.')]),
      );
      expect(ms).toBeLessThan(BUDGET_MS);
      expect(rulesOf(value)).not.toContain('generic-heading');
      expect(value[0]?.excerpt.length ?? 0).toBeLessThanOrEqual(80);
    });

    it('heading: section-number and roman prefixes stay fast', () => {
      const blocks = [
        h(2, `1${'.1'.repeat(N / 2)}`),
        p('x'),
        h(2, 'i'.repeat(N)),
        p('x'),
        h(2, `${' '.repeat(N)}Summary${' -'.repeat(N / 2)}`),
        p('x'),
      ];
      const { value, ms } = timed(() => only(blocks, 'generic-heading'));
      expect(ms).toBeLessThan(BUDGET_MS);
      expect(value).toEqual([]);
    });

    it('still finds real problems in huge blocks', () => {
      const big = `v0.2 갱신: ${'word. '.repeat(N / 6)}`;
      const { value, ms } = timed(() =>
        lintDocsBlocks([p(big), table([[words(N / 5)]])]),
      );
      expect(ms).toBeLessThan(BUDGET_MS);
      expect(rulesOf(value).sort()).toEqual(
        ['change-note', 'long-cell', 'long-paragraph'].sort(),
      );
      for (const f of value) expect(f.excerpt.length).toBeLessThanOrEqual(80);
    });

    it('long unspaced CJK and sentence-dense text stays fast', () => {
      const { value, ms } = timed(() =>
        lintDocsBlocks([p('中'.repeat(N)), p('a. '.repeat(N / 3))]),
      );
      expect(ms).toBeLessThan(BUDGET_MS);
      expect(value.filter((f) => f.rule === 'long-paragraph')).toHaveLength(2);
    });
  });

  describe('work caps', () => {
    it('stops after MAX_LINT_BLOCKS blocks and says so', () => {
      const blocks = Array.from({ length: MAX_LINT_BLOCKS + 10 }, () =>
        p('Update: x'),
      );
      const { findings, limited } = lintDocs(blocks, {
        rules: ['change-note'],
      });
      expect(findings).toHaveLength(MAX_LINT_BLOCKS);
      expect(limited).toEqual({
        reason: 'blocks',
        lintedBlocks: MAX_LINT_BLOCKS,
        totalBlocks: MAX_LINT_BLOCKS + 10,
      });
    });

    it('stops once MAX_LINT_CHARS of text were linted and says so', () => {
      const chunk = 'x'.repeat(MAX_LINT_CHARS / 2);
      const blocks = [p(chunk), p(chunk), p('Update: late'), p('Update: x')];
      const { findings, limited } = lintDocs(blocks, {
        rules: ['change-note'],
      });
      expect(findings).toEqual([]);
      expect(limited).toEqual({
        reason: 'chars',
        lintedBlocks: 2,
        totalBlocks: 4,
      });
    });

    it('reports no limit for ordinary documents', () => {
      expect(lintDocs([h(2, 'Plan'), p('Body.')]).limited).toBeUndefined();
    });
  });
});
