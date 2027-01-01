import yorkie, { Document as YorkieDocument } from '@yorkie-js/sdk';
import {
  DEFAULT_BLOCK_STYLE,
  applyFillEdits,
  normalizeInlines,
  parseMarkdownToBlocks,
  type FillEdit,
  type FillSpan,
} from '@wafflebase/docs';
import { DocsYorkieRoot, readDocsRoot, writeDocsRoot } from './docs-tree';
import {
  DocsBlockNotFoundError,
  DocsLastBlockError,
  DocsTextChangedError,
  TooManyReplacementsError,
  deleteDocsBlock,
  fillDocsFields,
  insertDocsBlocks,
  listDocsBlocks,
  replaceDocsText,
} from './docs-tree-edit';
import type { DocsBlock, DocsDocument, DocsInline } from './yorkie.types';

function para(id: string, inlines: DocsInline[]): DocsBlock {
  return { id, type: 'paragraph', inlines, style: { ...DEFAULT_BLOCK_STYLE } };
}

function t(text: string, style: DocsInline['style'] = {}): DocsInline {
  return { text, style };
}

const opts = { all: true, maxReplacements: 1000 };

describe('docs-tree-edit', () => {
  let doc: YorkieDocument<DocsYorkieRoot>;

  const seed = (d: DocsDocument) =>
    doc.update((root) => writeDocsRoot(root, d));
  const read = () => readDocsRoot(doc.getRoot());

  beforeEach(() => {
    doc = new yorkie.Document<DocsYorkieRoot>(
      `test-edit-${Date.now()}-${Math.random()}`,
    );
  });

  describe('listDocsBlocks', () => {
    it('returns [] for a document with no tree', () => {
      expect(listDocsBlocks(doc.getRoot())).toEqual([]);
    });

    it('summarizes body blocks, skipping header and footer', () => {
      seed({
        header: { blocks: [para('h', [t('head')])], marginFromEdge: 36 },
        blocks: [
          {
            id: 'b1',
            type: 'heading',
            headingLevel: 2,
            inlines: [t('Title')],
            style: { ...DEFAULT_BLOCK_STYLE },
          },
          {
            id: 'b2',
            type: 'list-item',
            listKind: 'ordered',
            listLevel: 1,
            inlines: [t('a '), t('b', { bold: true })],
            style: { ...DEFAULT_BLOCK_STYLE },
          },
          ...parseMarkdownToBlocks('| x | y |\n|---|---|\n| 1 | 2 |'),
        ],
        footer: { blocks: [para('f', [t('foot')])], marginFromEdge: 36 },
      });
      const list = listDocsBlocks(doc.getRoot());
      expect(list.slice(0, 2)).toEqual([
        { id: 'b1', type: 'heading', text: 'Title', headingLevel: 2 },
        {
          id: 'b2',
          type: 'list-item',
          text: 'a b',
          listKind: 'ordered',
          listLevel: 1,
        },
      ]);
      expect(list[2]).toMatchObject({ type: 'table', text: 'x\ty\n1\t2' });
      expect(list).toHaveLength(3);
    });
  });

  describe('insertDocsBlocks', () => {
    beforeEach(() =>
      seed({
        header: { blocks: [para('h', [t('head')])], marginFromEdge: 36 },
        blocks: [para('a', [t('A')]), para('b', [t('B')])],
        footer: { blocks: [para('f', [t('foot')])], marginFromEdge: 36 },
      }),
    );

    const ids = () => read().blocks.map((b) => b.id);

    it('inserts after a block without touching the others', () => {
      const before = read().blocks;
      const blocks = parseMarkdownToBlocks('# New\n\ntext');
      let inserted: string[] = [];
      doc.update((root) => {
        inserted = insertDocsBlocks(root, blocks, { afterBlockId: 'a' });
      });
      expect(inserted).toEqual(blocks.map((b) => b.id));
      expect(ids()).toEqual(['a', ...inserted, 'b']);
      const after = read();
      expect(after.blocks[0]).toEqual(before[0]);
      expect(after.blocks[3]).toEqual(before[1]);
      expect(after.blocks[1]).toMatchObject({
        type: 'heading',
        headingLevel: 1,
        inlines: [{ text: 'New', style: {} }],
      });
      expect(after.header?.blocks[0].id).toBe('h');
      expect(after.footer?.blocks[0].id).toBe('f');
    });

    it('inserts at the start (after the header) and end (before the footer)', () => {
      const [s] = parseMarkdownToBlocks('start');
      const [e] = parseMarkdownToBlocks('end');
      doc.update((root) => {
        insertDocsBlocks(root, [s], { position: 'start' });
        insertDocsBlocks(root, [e], { position: 'end' });
      });
      expect(ids()).toEqual([s.id, 'a', 'b', e.id]);
      expect(read().footer?.blocks[0].id).toBe('f');
    });

    it('inserts at the end before the regions of other pages', () => {
      seed({
        blocks: [para('a', [t('a')])],
        firstHeader: { blocks: [para('fh', [t('first')])], marginFromEdge: 36 },
        evenFooter: { blocks: [para('ef', [t('even')])], marginFromEdge: 36 },
      });
      const [e] = parseMarkdownToBlocks('end');
      doc.update((root) => insertDocsBlocks(root, [e], { position: 'end' }));
      expect(ids()).toEqual(['a', e.id]);
      expect(read().firstHeader?.blocks[0].id).toBe('fh');
      expect(read().evenFooter?.blocks[0].id).toBe('ef');
    });

    it('inserts a table', () => {
      const blocks = parseMarkdownToBlocks('| x | y |\n|---|---|\n| 1 | 2 |');
      doc.update((root) => {
        insertDocsBlocks(root, blocks, { position: 'end' });
      });
      const table = read().blocks[2];
      expect(table.type).toBe('table');
      expect(table.tableData?.rows).toHaveLength(2);
    });

    it('throws DocsBlockNotFoundError for an unknown or non-body block', () => {
      const blocks = parseMarkdownToBlocks('x');
      for (const id of ['nope', 'h']) {
        expect(() =>
          doc.update((root) => {
            insertDocsBlocks(root, blocks, { afterBlockId: id });
          }),
        ).toThrow(DocsBlockNotFoundError);
      }
      expect(ids()).toEqual(['a', 'b']);
    });

    it('creates the tree when the document has none', () => {
      const fresh = new yorkie.Document<DocsYorkieRoot>(
        `fresh-${Math.random()}`,
      );
      const blocks = parseMarkdownToBlocks('hello');
      fresh.update((root) => {
        insertDocsBlocks(root, blocks, { position: 'end' });
      });
      expect(readDocsRoot(fresh.getRoot()).blocks.map((b) => b.id)).toEqual([
        blocks[0].id,
      ]);
    });
  });

  describe('deleteDocsBlock', () => {
    it('removes exactly one body block', () => {
      seed({ blocks: [para('a', [t('A')]), para('b', [t('B')])] });
      doc.update((root) => deleteDocsBlock(root, 'a'));
      expect(read().blocks).toEqual([para('b', [t('B')])]);
    });

    it('refuses the last block and unknown ids', () => {
      seed({ blocks: [para('a', [t('A')])] });
      expect(() => doc.update((root) => deleteDocsBlock(root, 'a'))).toThrow(
        DocsLastBlockError,
      );
      expect(() => doc.update((root) => deleteDocsBlock(root, 'x'))).toThrow(
        DocsBlockNotFoundError,
      );
      expect(read().blocks).toHaveLength(1);
    });
  });

  describe('replaceDocsText', () => {
    const replace = (find: string, rep: string, o = opts) => {
      let n = 0;
      doc.update((root) => {
        n = replaceDocsText(root, find, rep, o);
      });
      return n;
    };

    it('replaces within one run, keeping the run style', () => {
      seed({
        blocks: [para('a', [t('say '), t('hello world', { bold: true })])],
      });
      expect(replace('world', 'there')).toBe(1);
      expect(read().blocks[0].inlines).toEqual([
        t('say '),
        t('hello there', { bold: true }),
      ]);
    });

    it('spans runs; the replacement takes the first matched char style', () => {
      seed({
        blocks: [
          para('a', [
            t('ab'),
            t('cd', { bold: true }),
            t('ef', { italic: true }),
          ]),
        ],
      });
      expect(replace('bcde', 'X')).toBe(1);
      expect(read().blocks[0].inlines).toEqual([
        t('aX'),
        t('f', { italic: true }),
      ]);
    });

    it('replaces the first occurrence only unless all is set', () => {
      seed({ blocks: [para('a', [t('x x')]), para('b', [t('x')])] });
      expect(replace('x', 'y', { all: false, maxReplacements: 1000 })).toBe(1);
      expect(read().blocks.map((b) => b.inlines[0].text)).toEqual(['y x', 'x']);
      expect(replace('x', 'y')).toBe(2);
      expect(read().blocks.map((b) => b.inlines[0].text)).toEqual(['y y', 'y']);
    });

    it('deletes with an empty replacement, keeping one inline', () => {
      seed({ blocks: [para('a', [t('gone', { bold: true })])] });
      expect(replace('gone', '')).toBe(1);
      const inlines = read().blocks[0].inlines;
      expect(inlines.map((i) => i.text).join('')).toBe('');
      expect(inlines.length).toBeGreaterThanOrEqual(1);
    });

    it('reaches blocks inside table cells', () => {
      seed({
        blocks: parseMarkdownToBlocks('| cat | dog |\n|---|---|\n| cat | x |'),
      });
      expect(replace('cat', 'cow')).toBe(2);
      const rows = read().blocks[0].tableData!.rows;
      expect(rows.map((r) => r.cells[0].blocks[0].inlines[0].text)).toEqual([
        'cow',
        'cow',
      ]);
    });

    it('does not match across blocks or touch the header', () => {
      seed({
        header: { blocks: [para('h', [t('ab')])], marginFromEdge: 36 },
        blocks: [para('a', [t('a')]), para('b', [t('b')])],
      });
      expect(replace('ab', 'X')).toBe(0);
      expect(read().header?.blocks[0].inlines[0].text).toBe('ab');
    });

    it('throws before changing anything when over the limit', () => {
      seed({ blocks: [para('a', [t('aaaa')])] });
      expect(() =>
        replace('a', 'b', { all: true, maxReplacements: 3 }),
      ).toThrow(TooManyReplacementsError);
      expect(read().blocks[0].inlines[0].text).toBe('aaaa');
    });

    it('matches across text nodes an earlier keystroke split', () => {
      seed({ blocks: [para('a', [t('helo world', { italic: true })])] });
      // What the editor's `insertText` does for a typed character.
      doc.update((root) => {
        root.content!.editByPath([0, 0, 3], [0, 0, 3], {
          type: 'text',
          value: 'l',
        });
      });
      expect(replace('hello w', 'J')).toBe(1);
      expect(read().blocks[0].inlines).toEqual([t('Jorld', { italic: true })]);
    });

    it('returns 0 when nothing matches', () => {
      seed({ blocks: [para('a', [t('abc')])] });
      expect(replace('zzz', 'y')).toBe(0);
      expect(read().blocks[0].inlines[0].text).toBe('abc');
    });
  });

  it('keeps the number of a note when the text around it is replaced', () => {
    seed({
      blocks: [para('b1', [t('see'), t('*', { footnote: 'n1' }), t(' here')])],
      footnotes: { notes: [{ id: 'n1', blocks: [para('p', [t('Note')])] }] },
    });

    doc.update((root) => replaceDocsText(root, '*', 'x', opts));
    doc.update((root) => replaceDocsText(root, 'see', 'look', opts));

    expect(read().blocks[0].inlines.map((inline) => inline.text)).toEqual([
      'look',
      '*',
      ' here',
    ]);
    expect(read().footnotes?.notes).toHaveLength(1);
  });

  describe('fillDocsFields', () => {
    /**
     * The layout is measured on what `applyFillEdits` makes, so the document
     * has to end up the same. Runs of one style may be split differently.
     */
    const joined = (d: DocsDocument) => {
      const walk = (blocks: DocsBlock[]): unknown[] =>
        blocks.map((b) => ({
          id: b.id,
          keepWords: b.style?.keepWords === true,
          inlines: normalizeInlines(b.inlines),
          cells: b.tableData?.rows.map((row) =>
            row.cells.map((c) => walk(c.blocks)),
          ),
        }));
      return walk(d.blocks);
    };
    const IMAGE = { src: 'https://x.test/a.png', width: 1, height: 1 };

    it.each<[string, DocsInline[], FillSpan[]]>([
      [
        'a blank run',
        [t('', { fontSize: 11 })],
        [{ start: 0, end: 0, text: 'Kim' }],
      ],
      [
        'a shaded run in a shaded cell',
        [t('(', { bold: true }), t('  ', { backgroundColor: '#ff0' }), t(')')],
        [{ start: 1, end: 3, text: 'Kim', fontSize: 8 }],
      ],
      [
        'an insertion after a shaded run',
        [t('no.', { backgroundColor: '#ff0', italic: true }), t('end')],
        [{ start: 3, end: 3, text: '7' }],
      ],
      [
        'an insertion beside an image and at the start',
        [t('\uFFFC', { image: IMAGE, bold: true }), t('x')],
        [{ start: 1, end: 1, text: 'Kim' }],
      ],
      [
        'an insertion beside an empty run',
        [t('ab', { bold: true }), t('', { italic: true }), t('c')],
        [{ start: 2, end: 2, text: 'K' }],
      ],
      [
        'a strike over runs of several styles',
        [
          t('yes', { bold: true }),
          t(' or ', { color: '#00f' }),
          t('no'),
          t('.'),
        ],
        [{ start: 1, end: 9, text: 'es or no', strikethrough: true }],
      ],
      [
        'a strike taken off, a size set, and a fill to the right',
        [
          t('yes', { strikethrough: true, strikeStyle: 'double', bold: true }),
          t('no [  ]'),
        ],
        [
          { start: 0, end: 3, text: 'yes', strikethrough: false, fontSize: 9 },
          { start: 7, end: 9, text: 'V' },
        ],
      ],
      [
        'letters set narrower, and back to their own width',
        [t('no '), t('[  ]'), t('ab', { charScale: 0.7, fontSize: 6 })],
        [
          { start: 4, end: 6, text: 'V', fontSize: 6, charScale: 0.8 },
          { start: 7, end: 9, text: 'c', charScale: 1 },
        ],
      ],
    ])('writes what applyFillEdits does: %s', (_name, inlines, spans) => {
      for (const backgroundColor of [undefined, '#eee']) {
        seed({
          blocks: [
            {
              id: 'table',
              type: 'table',
              inlines: [],
              style: { ...DEFAULT_BLOCK_STYLE },
              tableData: {
                columnWidths: [1],
                rows: [
                  {
                    cells: [
                      {
                        blocks: [para('a', inlines), para('b', [t('rest')])],
                        style: backgroundColor ? { backgroundColor } : {},
                      },
                    ],
                  },
                ],
              },
            },
          ],
        });
        const expected = inlines.map((i) => i.text).join('');
        const edits: FillEdit[] = [
          { block: 'a', expected, spans, keepWords: true },
        ];
        const wanted = applyFillEdits(read(), edits);
        doc.update((root) => fillDocsFields(root, edits));
        expect(joined(read())).toEqual(joined(wanted));
      }
    });

    const fill = (...edits: FillEdit[]) =>
      doc.update((root) => fillDocsFields(root, edits));
    const span = (
      start: number,
      end: number,
      text: string,
      style: Partial<FillSpan> = {},
    ): FillSpan => ({ start, end, text, ...style });
    /** One paragraph 'a' filled with spans; answers its runs. */
    const filled = (inlines: DocsInline[], ...spans: FillSpan[]) => {
      seed({ blocks: [para('a', inlines)] });
      const expected = inlines.map((i) => i.text).join('');
      fill({ block: 'a', expected, spans });
      return read().blocks[0].inlines;
    };

    it('writes into an empty paragraph, taking its run style', () => {
      expect(
        filled(
          [t('', { bold: true, fontSize: 11 })],
          span(0, 0, 'Kim', { fontSize: 9 }),
        ),
      ).toEqual([t('Kim', { bold: true, fontSize: 9 })]);
    });

    it('writes into a paragraph with no run at all', () => {
      expect(filled([], span(0, 0, 'Kim', { fontSize: 9 }))).toEqual([
        t('Kim', { fontSize: 9 }),
      ]);
    });

    it('splits a run so only the inserted text is resized', () => {
      expect(
        filled(
          [t('name(    )dong', { bold: true })],
          span(5, 9, 'Hill', { fontSize: 7 }),
        ),
      ).toEqual([
        t('name(', { bold: true }),
        t('Hill', { bold: true, fontSize: 7 }),
        t(')dong', { bold: true }),
      ]);
    });

    it('does not split a run that already has the size', () => {
      expect(
        filled(
          [t('(  )', { fontSize: 10 })],
          span(1, 3, 'x', { fontSize: 10 }),
        ),
      ).toEqual([t('(x)', { fontSize: 10 })]);
    });

    it('writes several gaps of one run', () => {
      expect(
        filled(
          [t('  y  m  d')],
          span(0, 2, '2026', { fontSize: 8 }),
          span(3, 5, '12'),
          span(6, 8, '31', { fontSize: 8 }),
        ),
      ).toEqual([
        t('2026', { fontSize: 8 }),
        t('y12m'),
        t('31', { fontSize: 8 }),
        t('d'),
      ]);
    });

    it.each<[string, Partial<FillSpan>, Partial<FillSpan>]>([
      ['plain, plain', {}, {}],
      ['plain, resized', {}, { fontSize: 8 }],
      ['resized, plain', { fontSize: 8 }, {}],
      ['resized, resized', { fontSize: 8 }, { fontSize: 7 }],
    ])('keeps adjacent gaps apart (%s)', (_name, left, right) => {
      const runs = filled(
        [t('ab  cd')],
        span(0, 2, 'LL', left),
        span(2, 4, 'RR', right),
        span(4, 4, '!'),
      );
      expect(runs.map((r) => r.text).join('')).toBe('LLRR!cd');
      const sizeAt = (text: string) =>
        runs.find((r) => r.text.includes(text))?.style.fontSize;
      expect(sizeAt('LL')).toBe(left.fontSize);
      expect(sizeAt('RR')).toBe(right.fontSize);
      expect(sizeAt('cd')).toBeUndefined();
    });

    it('spans several runs, removing the ones it empties', () => {
      expect(
        filled(
          [
            t('a: '),
            t('__', { bold: true }),
            t('__', { italic: true }),
            t('_ end', { underline: true }),
          ],
          span(3, 8, 'Kim'),
        ),
      ).toEqual([
        t('a: '),
        t('Kim', { bold: true }),
        t(' end', { underline: true }),
      ]);
    });

    it('strikes through only the inserted text, and clears it again', () => {
      const struck = filled(
        [t('receipt / invoice')],
        span(10, 17, 'invoice', { strikethrough: true }),
      );
      expect(struck).toEqual([
        t('receipt / '),
        t('invoice', { strikethrough: true }),
      ]);
      fill({
        block: 'a',
        expected: 'receipt / invoice',
        spans: [span(10, 17, 'invoice', { strikethrough: false })],
      });
      expect(read().blocks[0].inlines).toEqual([t('receipt / '), t('invoice')]);
    });

    it('empties a gap, keeping one run', () => {
      expect(filled([t('Kim', { bold: true })], span(0, 3, ''))).toEqual([
        t('', { bold: true }),
      ]);
      expect(
        filled([t('n:'), t('Kim', { bold: true })], span(2, 5, '')),
      ).toEqual([t('n:')]);
    });

    it('reaches a table cell and leaves the other cells alone', () => {
      const [table] = parseMarkdownToBlocks('| x | y |\n|---|---|\n|  | 2 |');
      seed({ blocks: [para('p', [t('head')]), table] });
      const cell = () => read().blocks[1].tableData!.rows[1].cells;
      const id = cell()[0].blocks[0].id;
      fill({ block: id, expected: '', spans: [span(0, 0, 'Kim')] });
      expect(cell().map((c) => c.blocks[0].inlines[0].text)).toEqual([
        'Kim',
        '2',
      ]);
      expect(cell()[0].blocks[0].id).toBe(id);
    });

    it.each<[string, FillEdit]>([
      ['changed text', { block: 'b', expected: 'old', spans: [] }],
      ['a missing block', { block: 'zz', expected: '', spans: [] }],
      ['a shared id', { block: 'dup', expected: 'x', spans: [] }],
      ['an image', { block: 'img', expected: '￼', spans: [span(0, 1, 'x')] }],
    ])('writes nothing at all on %s', (_name, bad) => {
      seed({
        blocks: [
          para('a', [t('__')]),
          para('b', [t('new')]),
          para('dup', [t('x')]),
          para('dup', [t('x')]),
          para('img', [
            t('￼', { image: { src: '/i.png', width: 10, height: 10 } }),
          ]),
        ],
      });
      const before = read();
      expect(() =>
        fill({ block: 'a', expected: '__', spans: [span(0, 2, 'Kim')] }, bad),
      ).toThrow(DocsTextChangedError);
      expect(read()).toEqual(before);
    });
  });

  describe('a block that starts a landscape section', () => {
    const turned = (id: string, pageOrientation?: 'landscape' | 'portrait') => {
      const block = para(id, [t(id)]);
      return pageOrientation
        ? { ...block, style: { ...block.style, pageOrientation } }
        : block;
    };

    it('leaves the section to the next block when it is deleted', () => {
      seed({ blocks: [turned('a'), turned('b', 'landscape'), turned('c')] });

      doc.update((root) => deleteDocsBlock(root, 'b'));

      expect(read().blocks.map((b) => [b.id, b.style.pageOrientation])).toEqual(
        [
          ['a', undefined],
          ['c', 'landscape'],
        ],
      );
    });
  });
});
