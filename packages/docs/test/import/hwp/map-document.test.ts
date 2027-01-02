import { hangulPaging } from '../../../src/view/header-footer-layout.js';
import { blockTextIndents, listMarkerX } from '../../../src/model/list-geometry.js';
import { describe, it, expect, vi } from 'vitest';
import { defaultCharShape } from '../../../src/import/hwp/ir.js';
import type { HwpMasterPage, HwpObjectPosition, HwpPageDef, HwpParagraph, HwpSection, HwpShape } from '../../../src/import/hwp/ir.js';
import { mapPageSetup } from '../../../src/import/hwp/hwp-to-document.js';
import { docsFirstBaseline } from '../../../src/import/hwp/master-page.js';
import { recordFit } from '../../../src/import/hwp/recorded-lines.js';
import { getEffectiveDimensions, resolvePageSetup, type Block } from '../../../src/model/types.js';
import { cellListLabels, computeLayout, computeListCounters, DOCS_LAYOUT_OPTIONS } from '../../../src/view/layout.js';
import { bodyPageSetup } from '../../../src/view/header-footer-layout.js';
import { paginateLayout } from '../../../src/view/pagination.js';
import { docsSingleLineMetrics } from '../../../src/view/font-metrics.js';
import { stubMeasurer } from '../../view/_stub-measurer.js';
import {
  makeDoc,
  section,
  para,
  text,
  control,
  paraShape,
  charShape,
  bin,
  run,
  blockText,
  cell,
  PNG_BYTES,
  BMP_BYTES,
  WMF_BYTES,
} from './map-fixtures.js';

const A4: HwpPageDef = {
  width: 59528,
  height: 84188,
  landscape: false,
  marginLeft: 8504,
  marginRight: 8504,
  marginTop: 5668,
  marginBottom: 4252,
  marginHeader: 4252,
  marginFooter: 4252,
  marginGutter: 0,
};

describe('block kinds', () => {
  it('maps outline paragraphs and 개요 styles to headings', async () => {
    const ir = makeDoc({
      paraShapes: [paraShape({}), paraShape({ headingType: 'outline', headingLevel: 1 })],
      styles: [
        { name: '바탕글', kind: 'para', paraShapeId: 0, charShapeId: 0 },
        { name: '개요 3', kind: 'para', paraShapeId: 0, charShapeId: 0 },
      ],
      sections: [section([para([text('a')], { paraShapeId: 1 }), para([text('b')], { styleId: 1 })])],
    });
    const { doc } = await run(ir);
    expect(doc.blocks[0]).toMatchObject({ type: 'heading', headingLevel: 2 });
    expect(doc.blocks[1]).toMatchObject({ type: 'heading', headingLevel: 3 });
  });

  it('maps number/bullet paragraphs to list items', async () => {
    const ir = makeDoc({
      paraShapes: [
        paraShape({ headingType: 'number', headingLevel: 0 }),
        paraShape({ headingType: 'bullet', headingLevel: 2 }),
      ],
      sections: [section([para([text('one')]), para([text('dot')], { paraShapeId: 1 })])],
    });
    const { doc } = await run(ir);
    expect(doc.blocks[0]).toMatchObject({ type: 'list-item', listKind: 'ordered', listLevel: 0 });
    expect(doc.blocks[1]).toMatchObject({ type: 'list-item', listKind: 'unordered', listLevel: 2 });
    // The margins are Hangul's own, not those the editor gives a level.
    expect(doc.blocks.map((b) => b.marker)).toEqual([{ marginLevel: 0 }, { marginLevel: 2, char: '●' }]);
  });

  describe('numbers of a list that other paragraphs interrupt', () => {
    const level = (start = 1) => ({ format: '^1.', numberFormat: 'digit' as const, start });
    const numbered = (paragraphs: string, starts = [1, 1]) => ({
      numberings: starts.map((start) => ({ levels: [level(start), level()] })),
      // Paragraph shapes: plain, then a list and its second level for each numbering.
      paraShapes: [paraShape({}), ...starts.flatMap((_, headingRefId) => [0, 1].map((headingLevel) =>
        paraShape({ headingType: 'number', headingRefId, headingLevel })))],
      paragraphs: [...paragraphs].map((c) => para([text(c)], { paraShapeId: Number(c) })),
    });
    it('sets the text after the number, however small the indent of its lines is', async () => {
      const { paragraphs: own, ...ir } = numbered('1'.repeat(10));
      ir.paraShapes[1].indent = -840;
      const { blocks } = (await run(makeDoc({ ...ir, sections: [section(own)] }))).doc;
      expect(blocks[0].marker?.textRoom).toBeCloseTo(1.4);
      // "10." is a digit wider.
      expect(blocks[9].marker?.textRoom).toBeCloseTo(1.9);
      expect(blocks[0].style.textIndent).toBeCloseTo(-11.2);
    });

    const inBody = async (paragraphs: string, starts?: number[]) => {
      const { paragraphs: own, ...ir } = numbered(paragraphs, starts);
      const { blocks } = (await run(makeDoc({ ...ir, sections: [section(own)] }))).doc;
      const labels = computeListCounters(blocks);
      return { blocks, labels: blocks.map((b) => labels.get(b.id) ?? '') };
    };

    it('goes on behind them, as Hangul does', async () => {
      const { blocks, labels } = await inBody('1100112');
      expect(labels).toEqual(['1.', '2.', '', '', '3.', '4.', 'a.']);
      // Only those the editor would number wrongly say so.
      expect(blocks.map((b) => b.marker?.startAt)).toEqual([undefined, undefined, undefined, undefined, 3, 3, undefined]);
    });

    it('starts over, and where the file says', async () => {
      expect((await inBody('110330')).labels).toEqual(['1.', '2.', '', '1.', '2.', '']);
      expect((await inBody('110331', [1, 5])).labels).toEqual(['1.', '2.', '', '5.', '6.', '3.']);
      expect((await inBody('1133')).labels).toEqual(['1.', '2.', '1.', '2.']);
      expect((await inBody('12201202')).labels).toEqual(['1.', 'a.', 'b.', '', '2.', 'a.', '', 'b.']);
    });

    it('leaves a list alone that the editor numbers the same', async () => {
      const { blocks } = await inBody('11221033');
      expect(blocks.every((b) => b.marker?.numbering === undefined && b.marker?.startAt === undefined)).toBe(true);
    });

    it('does so in a table cell, on from the text before it', async () => {
      const { paragraphs, ...ir } = numbered('1011');
      const table = control({ kind: 'table', rowCount: 1, colCount: 1, cells: [cell(0, 0, '', { paragraphs })] } as never);
      const { doc } = await run(makeDoc({ ...ir, sections: [section([para([text('x')], { paraShapeId: 1 }), para([table])])] }));
      const { blocks } = doc.blocks.find((b) => b.tableData)!.tableData!.rows[0].cells[0];
      const labels = cellListLabels(blocks);
      expect(blocks.map((b) => labels.get(b.id) ?? '')).toEqual(['2.', '', '3.', '4.']);
    });
  });

  it('puts the text of a list item at its own indent, not at the built-in one', async () => {
    const ir = makeDoc({
      paraShapes: [paraShape({ headingType: 'number', headingLevel: 1, marginLeft: 750, indent: -1125 })],
      sections: [section([para([text('one')])])],
    });
    const { doc } = await run(ir);
    // Number at 10 px and its text half an em behind it, 1.4 em in all: the indent is for the lines below.
    const { marginLeft, textIndent } = blockTextIndents(doc.blocks[0]);
    expect(marginLeft).toBe(25);
    expect(marginLeft + textIndent).toBeCloseTo(10 + 1.4 * doc.blocks[0].inlines[0].style.fontSize! * 96 / 72, 1);
    expect(listMarkerX(doc.blocks[0])).toBe(10);
  });

  it.each([['-', 1], ['■', 1.5]])('starts the text half an em after the bullet %s, whatever the indent', async (char, room) => {
    for (const indent of [0, -3000, -300]) {
      const { doc } = await run(makeDoc({
        bullets: [{ char }],
        paraShapes: [paraShape({ headingType: 'bullet', headingRefId: 0, marginLeft: 750, indent })],
        sections: [section([para([text('one')])])],
      }));
      const [block] = doc.blocks;
      const { marginLeft, textIndent } = blockTextIndents(block);
      const em = block.inlines[0].style.fontSize! * 96 / 72;
      expect(block.marker!.char).toBe(char);
      expect(listMarkerX(block)).toBeCloseTo(10, 1);
      expect(marginLeft + textIndent).toBeCloseTo(10 + room * em, 1);
      // The other lines keep the indent of the file, if it has one.
      expect(marginLeft).toBeCloseTo(10 + (indent === 0 ? room * em : -indent / 75), 1);
    }
  });

  it('hangs the text of a list item after its marker when the file sets no indent', async () => {
    const ir = makeDoc({
      paraShapes: [paraShape({ headingType: 'number', marginLeft: 750, indent: 0 })],
      sections: [section([para([text('one')])])],
    });
    const { doc } = await run(ir);
    const { marginLeft, textIndent } = blockTextIndents(doc.blocks[0]);
    const em = doc.blocks[0].inlines[0].style.fontSize! * 96 / 72;
    expect(listMarkerX(doc.blocks[0])).toBeCloseTo(10, 1);
    // Every line, not only the first, starts after the marker.
    expect(marginLeft).toBeCloseTo(10 + 1.4 * em, 1);
    expect(textIndent).toBe(0);
  });

  it('inserts a page break before a breakBefore paragraph', async () => {
    const ir = makeDoc({
      sections: [section([para([text('a')]), para([text('b')], { breakBefore: 'page' })])],
    });
    const { doc } = await run(ir);
    expect(doc.blocks.map((b) => b.type)).toEqual(['paragraph', 'page-break', 'paragraph']);
  });

  it('breaks the page once before a section whose first paragraph asks for it too, and not before the first', async () => {
    const own = section([para([text('a')], { breakBefore: 'page' })]);
    const { doc } = await run(makeDoc({ sections: [own, own] }));
    expect(doc.blocks.map((b) => b.type)).toEqual(['paragraph', 'page-break', 'paragraph']);
  });

  describe('a page break with nothing after it', () => {
    const page = (t: string) => para(t ? [text(t)] : [], { breakBefore: 'page' });
    const typesOf = async (paragraphs: HwpParagraph[], extra: Partial<HwpSection> = {}) =>
      (await run(makeDoc({ sections: [section(paragraphs, extra)] }))).doc.blocks.map((b) => b.type);

    it('leaves out the empty page', async () => {
      expect(await typesOf([para([text('a')]), page(''), para([text(' ')])])).toEqual(['paragraph']);
      expect(await typesOf([para([text('a')]), page(''), page('')])).toEqual(['paragraph']);
    });

    it('keeps an empty page between others, and one with a header', async () => {
      expect(await typesOf([para([text('a')]), page(''), page('b')])).toEqual(['paragraph', 'page-break', 'paragraph', 'page-break', 'paragraph']);
      const headers: HwpSection['headers'] = [{ kind: 'header', apply: 'both', paragraphs: [para([text('h')])] }];
      expect(await typesOf([para([text('a')]), page('')], { headers })).toEqual(['paragraph', 'page-break', 'paragraph']);
    });

    it('keeps a page with a line to write on', async () => {
      const charShapes = [defaultCharShape(), { ...defaultCharShape(), underline: 'bottom' as const }];
      const { doc } = await run(makeDoc({ charShapes, sections: [section([para([text('a')]), para([text('      ', 1)], { breakBefore: 'page' })])] }));
      expect(doc.blocks.map((b) => b.type)).toEqual(['paragraph', 'page-break', 'paragraph']);
    });

    it('keeps the empty lines before it', async () => {
      expect(await typesOf([para([text('a')]), para([]), page('')])).toEqual(['paragraph', 'paragraph']);
    });
  });
});

describe('a document that ends in a table', () => {
  /** Pages of one table `short` px lower than the text area of the page. */
  async function pagesOf(short: number, then: string[] = []) {
    const pageDef = { ...A4, marginBottom: 5668 };
    const area = A4.height - pageDef.marginTop - pageDef.marginHeader - pageDef.marginBottom - pageDef.marginFooter;
    const table = control({
      kind: 'table', rowCount: 1, colCount: 1, placement: 'inline',
      cells: [cell(0, 0, 'a', { height: area - short * 75 })],
    });
    const { doc } = await run(makeDoc({
      sections: [section([para([table]), ...then.map((t) => para([text(t)]))], { pageDef })],
    }));
    const setup = resolvePageSetup(doc.pageSetup);
    const width = setup.paperSize.width - setup.margins.left - setup.margins.right;
    const { layout } = computeLayout(doc.blocks, stubMeasurer(), width);
    return { doc, pages: paginateLayout(layout, setup).pages };
  }

  it('keeps a caret paragraph after it without a blank page', async () => {
    const { doc, pages } = await pagesOf(5);
    expect(doc.blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
    expect(pages.map((p) => p.lines.map((l) => l.blockIndex))).toEqual([[0, 1]]);
    // Typing there is normal-sized text.
    expect(doc.blocks[1].inlines).toEqual([{ text: '', style: {} }]);
  });

  it('still moves text that follows it to the next page', async () => {
    const { pages } = await pagesOf(5, ['b']);
    expect(pages.map((p) => p.lines.map((l) => l.blockIndex))).toEqual([[0], [1]]);
  });
});

describe('sections and page setup', () => {
  it('maps A4 portrait with header/footer folded into body margins', async () => {
    const setup = mapPageSetup(A4);
    expect(setup.paperSize.name).toBe('A4');
    expect(setup.orientation).toBe('portrait');
    expect(setup.margins.left).toBeCloseTo(113.39, 1);
    expect(setup.margins.top).toBeCloseTo((5668 + 4252) / 75, 1);
  });

  it('keeps the width of the text, which the paper in whole px does not have', () => {
    const room = (pd: HwpPageDef) => {
      const setup = mapPageSetup(pd);
      return (getEffectiveDimensions(setup).width - setup.margins.left - setup.margins.right) * 75;
    };
    const sides = A4.marginLeft + A4.marginGutter + A4.marginRight;
    // A4 is 793.7 px wide and the paper 794: 22 HWP units more, the syllable that just fits.
    expect(Math.abs(room(A4) - (A4.width - sides))).toBeLessThan(1);
    expect(Math.abs(room({ ...A4, landscape: true }) - (A4.height - sides))).toBeLessThan(1);
    expect(Math.abs(room({ ...A4, width: 36020, height: 50000 }) - (36020 - sides))).toBeLessThan(1);
    expect(mapPageSetup({ ...A4, width: 36040, marginRight: 0 }).margins.right).toBeGreaterThanOrEqual(0);
  });

  it('maps landscape and custom sizes', () => {
    const land = mapPageSetup({ ...A4, landscape: true });
    expect(land.orientation).toBe('landscape');
    expect(land.paperSize).toMatchObject({ name: 'A4', width: 794, height: 1123 });
    const custom = mapPageSetup({ ...A4, width: 36000, height: 50000 });
    expect(custom.paperSize).toMatchObject({ name: 'Custom', width: 480 });
  });

  it('joins sections with page breaks and counts differing setups and columns', async () => {
    const ir = makeDoc({
      sections: [
        section([para([text('one')])], { pageDef: A4 }),
        section([para([text('two')])], { pageDef: A4, columnCount: 2 }),
        section([para([text('three')])], { pageDef: { ...A4, height: 70000 } }),
      ],
    });
    const { doc, report } = await run(ir);
    expect(doc.blocks.map((b) => b.type)).toEqual([
      'paragraph', 'page-break', 'paragraph', 'page-break', 'paragraph',
    ]);
    expect(report.sectionsMerged).toBe(1);
    expect(report.multiColumnFlattened).toBe(1);
    expect(doc.pageSetup?.paperSize.name).toBe('A4');
  });

  describe('a later section on the same paper', () => {
    const px = (hwpUnit: number) => Math.round(hwpUnit / 0.75) / 100;
    const low: HwpPageDef = { ...A4, marginTop: 1417, marginHeader: 1000, marginBottom: 2000, marginFooter: 500 };
    const LOW = [px(2417), px(2500)];
    const FIRST = [px(9920), px(8504)];
    const marks = (doc: Awaited<ReturnType<typeof run>>['doc']) => doc.blocks
      .filter(({ type }) => type !== 'page-break').map(({ style }) => [style.pageTop, style.pageBottom]);
    const sections = (...defs: (HwpPageDef | undefined)[]) =>
      defs.map((pageDef) => section([para([text('a')]), para([text('b')])], { pageDef }));

    it('keeps its top and bottom margins, header and footer areas included', async () => {
      const { doc, report } = await run(makeDoc({ sections: sections(A4, low, low, A4) }));
      const none = [undefined, undefined];
      expect(marks(doc)).toEqual([none, none, LOW, none, none, none, FIRST, none]);
      expect(report.sectionsMerged).toBe(0);
    });

    it('keeps them on a table too, for the pages from there on', async () => {
      const table = control({ kind: 'table', rowCount: 1, colCount: 1, placement: 'inline', cells: [cell(0, 0, 'a')] });
      const { doc } = await run(makeDoc({
        sections: [
          section([para([text('a')])], { pageDef: A4 }),
          section([para([table])], { pageDef: low }),
          section([para([text('b')])], { pageDef: A4 }),
        ],
      }));
      expect(doc.blocks[2]).toMatchObject({ type: 'table', style: { pageTop: LOW[0], pageBottom: LOW[1] } });
      const setup = bodyPageSetup(doc, resolvePageSetup(doc.pageSetup), stubMeasurer(), {});
      const { layout } = computeLayout(doc.blocks, stubMeasurer(), 500);
      expect(paginateLayout(layout, setup).pages.map(({ lines }) => lines[0].y)).toEqual([FIRST[0], LOW[0], FIRST[0]]);
    });

    it('is still reported for what the model does not keep', async () => {
      const other: [string, HwpPageDef | undefined, unknown[]][] = [
        ['paper', { ...low, height: 70000 }, [undefined, undefined]],
        ['no page', undefined, [undefined, undefined]],
        ['margins that leave no page', { ...low, marginTop: 80000 }, [undefined, undefined]],
      ];
      for (const [name, pageDef, mark] of other) {
        const { doc, report } = await run(makeDoc({ sections: sections(A4, pageDef) }));
        expect(marks(doc)[2], name).toEqual(mark);
        expect(report.sectionsMerged, name).toBe(1);
      }
      // After one on other paper the document's own margins hold again.
      const { doc } = await run(makeDoc({ sections: sections(A4, low, { ...low, height: 70000 }) }));
      expect(marks(doc)[4]).toEqual(FIRST);
    });

    it('turns the paper with its own side margins, which set nothing in', async () => {
      const turned = { ...low, landscape: true, marginLeft: A4.marginLeft + 3000 };
      const { doc, report } = await run(makeDoc({ sections: sections(A4, turned, A4) }));
      expect(doc.blocks[3].style).toMatchObject({
        pageOrientation: 'landscape', pageTop: LOW[0], pageBottom: LOW[1], pageLeft: px(turned.marginLeft), marginLeft: 0,
      });
      expect(doc.blocks[6].style).toMatchObject({ pageOrientation: 'portrait', pageTop: FIRST[0], pageLeft: px(A4.marginLeft) });
      expect(report.sectionsMerged).toBe(0);
    });

    it('is set in from the text of the widest section', async () => {
      const wide: HwpPageDef = { ...A4, marginLeft: A4.marginLeft - 1500, marginRight: A4.marginRight - 3000 };
      const table = control({ kind: 'table', rowCount: 1, colCount: 1, placement: 'inline', cells: [cell(0, 0, 'a')] });
      const ir = makeDoc({ sections: [
        section([para([text('a')]), para([table])], { pageDef: A4, headers: [{ kind: 'header', apply: 'both', paragraphs: [para([text('h')])] }] }),
        section([para([text('b')]), para([table])], { pageDef: wide }),
      ] });
      const { doc } = await run(ir);
      expect(doc.pageSetup!.margins).toMatchObject({ left: px(wide.marginLeft), right: expect.closeTo((wide.marginRight + 22) / 75, 1) });
      const sides = ({ style }: Block) => [style.marginLeft, style.marginRight ?? 0];
      expect(sides(doc.blocks[0])).toEqual([20, 40]);
      expect(sides(doc.header!.blocks[0])).toEqual([20, 40]);
      expect(doc.blocks[1].style.marginLeft).toBe(20);
      expect(sides(doc.blocks[3])).toEqual([0, 0]);
      expect(doc.blocks[4].style.marginLeft).toBe(0);
      // Both tables stay as wide as they are.
      const [first, second] = [1, 4].map((i) => doc.blocks[i].tableData!.columnWidths[0]);
      expect(first).toBeCloseTo(second, 5);
    });

    it('is not reported for the rounding of its lengths', async () => {
      const { doc, report } = await run(makeDoc({
        sections: sections(A4, { ...A4, marginLeft: A4.marginLeft + 1, marginRight: A4.marginRight - 1, marginTop: A4.marginTop + 1 }),
      }));
      expect(marks(doc)[2]).toEqual([undefined, undefined]);
      expect(report.sectionsMerged).toBe(0);
    });

    it('is reported when it moves a header the document has', async () => {
      const ir = makeDoc({ sections: sections(A4, low) });
      ir.sections[0].headers = [{ kind: 'header', apply: 'both', paragraphs: [para([text('h')])] }];
      const { doc, report } = await run(ir);
      expect(marks(doc)[2]).toEqual(LOW);
      expect(report.sectionsMerged).toBe(1);
    });
  });

  it('prefers the both-pages header, drops even/odd, and places it from the edge', async () => {
    const ir = makeDoc({
      sections: [
        section([para([text('body')])], {
          pageDef: A4,
          headers: [
            { kind: 'header', apply: 'even', paragraphs: [para([text('even')])] },
            { kind: 'header', apply: 'both', paragraphs: [para([text('both')])] },
          ],
          footers: [{ kind: 'footer', apply: 'odd', paragraphs: [para([text('odd')])] }],
        }),
      ],
    });
    const { doc, report } = await run(ir);
    expect(blockText(doc.header!.blocks[0])).toBe('both');
    expect(doc.header!.marginFromEdge).toBeCloseTo(5668 / 75, 1);
    expect(blockText(doc.footer!.blocks[0])).toBe('odd');
    expect(report.evenOddHeaderFooterDropped).toBe(1);
  });

  it('lets the last header of a kind replace earlier ones, even when empty', async () => {
    const floatingTable = control({
      kind: 'table',
      rowCount: 1,
      colCount: 1,
      cells: [cell(0, 0, 'old header')],
      placement: 'floating',
    });
    const ir = makeDoc({
      sections: [
        section([para([text('body')])], {
          pageDef: A4,
          headers: [
            { kind: 'header', apply: 'both', paragraphs: [para([floatingTable])] },
            { kind: 'header', apply: 'both', paragraphs: [para([])] },
          ],
          footers: [
            { kind: 'footer', apply: 'odd', paragraphs: [para([text('first')])] },
            { kind: 'footer', apply: 'odd', paragraphs: [para([text('second')])] },
          ],
        }),
      ],
    });
    const { doc, report } = await run(ir);
    expect(doc.header).toBeUndefined();
    expect(doc.footer!.blocks.map(blockText)).toEqual(['second']);
    // Replaced controls are not lost content: Hangul never shows them.
    expect(report.evenOddHeaderFooterDropped).toBe(0);
    expect(report.floatingObjectsInlined).toBe(0);
    expect(report.notices()).toEqual([]);
  });

  it('keeps the headers of odd and even pages', async () => {
    const hf = (kind: 'header' | 'footer', apply: 'even' | 'odd', t: string) => ({ kind, apply, paragraphs: [para([text(t)])] });
    const { doc, report } = await run(makeDoc({ sections: [section([para([text('body')])], {
      pageDef: A4, headers: [hf('header', 'even', 'E'), hf('header', 'odd', 'O')], footers: [hf('footer', 'odd', 'F')],
    })] }));
    expect([doc.header, doc.evenHeader, doc.footer].map((r) => blockText(r!.blocks[0]))).toEqual(['O', 'E', 'F']);
    // Even pages have no footer.
    expect(doc.evenFooter!.blocks.map(blockText)).toEqual(['']);
    expect(report.evenOddHeaderFooterDropped).toBe(0);
  });

  it('leaves out of the first page what it hides', async () => {
    const hf = (kind: 'header' | 'footer') => ({ kind, apply: 'both' as const, paragraphs: [para([text(kind)])] });
    const line = (top: number) => ({ top, count: 1, left: 0, width: 30000 });
    const docOf = async (paragraphs: HwpParagraph[], extra: Partial<HwpSection> = {}) =>
      (await run(makeDoc({ sections: [section(paragraphs, { pageDef: A4, headers: [hf('header')], pageNumberPosition: 'bottom', ...extra })] }))).doc;
    const hides = { header: true, pageNumber: true } as const;
    const onFirst = await docOf([para([text('a')]), para([text('b')], { hides })]);
    expect(onFirst.header!.blocks.map(blockText)).toEqual(['header']);
    expect(onFirst.firstHeader!.blocks.map(blockText)).toEqual(['']);
    expect(onFirst.footer!.blocks).toHaveLength(1);
    expect(onFirst.firstFooter!.blocks.map(blockText)).toEqual(['']);
    expect((await docOf([para([text('a')])], { hidesFirst: { header: true } })).firstHeader).toBeDefined();
    // A later page can not be told from the others.
    for (const later of [
      [para([text('a')]), para([text('b')], { breakBefore: 'page', hides })],
      [para([text('a')], { laidOut: line(500) }), para([text('b')], { laidOut: line(0), hides })],
    ]) {
      const doc = await docOf(later);
      expect([doc.firstHeader, doc.firstFooter]).toEqual([undefined, undefined]);
    }
  });

  it('counts one dropped header per other page kind that has content', async () => {
    const hf = (apply: 'both' | 'even' | 'odd', t: string) => ({
      kind: 'header' as const,
      apply,
      paragraphs: [para(t ? [text(t)] : [])],
    });
    const ir = makeDoc({
      sections: [
        section([para([text('body')])], {
          pageDef: A4,
          headers: [hf('even', 'even 1'), hf('even', 'even 2'), hf('odd', ''), hf('both', 'all')],
        }),
      ],
    });
    const { doc, report } = await run(ir);
    expect(blockText(doc.header!.blocks[0])).toBe('all');
    // The two evens are one page kind; the empty odd hides nothing.
    expect(report.evenOddHeaderFooterDropped).toBe(1);
  });

  it('reports later-section headers/footers that differ from the first section', async () => {
    const hf = (kind: 'header' | 'footer', t: string) => ({ kind, apply: 'both' as const, paragraphs: [para([text(t)])] });
    const ir = makeDoc({
      sections: [
        section([para([text('one')])], { pageDef: A4, headers: [hf('header', 'Title')], footers: [hf('footer', 'p')] }),
        // Same header repeated: not a loss.
        section([para([text('two')])], { pageDef: A4, headers: [hf('header', 'Title')] }),
        // New header and footer: both lost.
        section([para([text('three')])], { pageDef: A4, headers: [hf('header', 'Annex')], footers: [hf('footer', 'q')] }),
      ],
    });
    const { doc, report } = await run(ir);
    expect(blockText(doc.header!.blocks[0])).toBe('Title');
    expect(report.sectionHeaderFooterDropped).toBe(2);
    expect(report.notices().map((n) => n.kind)).toContain('sectionHeaderFooterDropped');
  });

  describe('master pages', () => {
    const textBox = (t: string) =>
      control({ kind: 'shape', shapeType: 'rect', width: 20000, height: 3000, placement: 'floating', textParagraphs: [para([text(t)])] });
    const master = (t: string, extra: Partial<HwpMasterPage> = {}): HwpMasterPage => ({
      apply: 'both',
      paragraphs: [para([textBox(t)])],
      ...extra,
    });

    it('puts the master page text box in the header when the header is empty', async () => {
      const ir = makeDoc({
        sections: [
          section([para([text('body')])], {
            pageDef: A4,
            headers: [
              { kind: 'header', apply: 'both', paragraphs: [para([text('replaced')])] },
              { kind: 'header', apply: 'both', paragraphs: [para([])] },
            ],
            masterPages: [master('공공서식 한글에서 작성된 문서입니다.')],
          }),
          // A later section repeating the same master page loses nothing.
          section([para([text('two')])], { pageDef: A4, masterPages: [master('공공서식 한글에서 작성된 문서입니다.')] }),
        ],
      });
      const { doc, report } = await run(ir);
      expect(doc.header!.blocks.map(blockText)).toEqual(['공공서식 한글에서 작성된 문서입니다.']);
      expect(doc.header!.marginFromEdge).toBeCloseTo(5668 / 75, 1);
      expect(report.masterPagesDropped).toBe(0);
      expect(report.textBoxesFlattened).toBe(0);
      expect(report.notices()).toEqual([]);
    });

    it('keeps a page-number position alongside master page text, and skips page-bound pages', async () => {
      const ir = makeDoc({
        sections: [
          section([para([text('body')])], {
            pageDef: A4,
            pageNumberPosition: 'top',
            pageNumberAlign: 'right',
            masterPages: [master('Notice'), master('Last page only', { pageSpecific: true })],
          }),
        ],
      });
      const { doc, report } = await run(ir);
      expect(doc.header!.blocks.map(blockText)).toEqual(['Notice', '#']);
      expect(doc.header!.blocks[1].style.alignment).toBe('right');
      expect(report.masterPagesDropped).toBe(0);
      expect(report.pageMasterPagesDropped).toBe(1);
      expect(report.summary('en')).toBe(
        'Imported with 1 master page(s) for the last page or a given page dropped (one header applies to every page).',
      );
    });

    // A4 here: body box x 113.39–680.32 px, body top 132.27 px.
    const placedBox = (t: string, patch: Partial<HwpShape> = {}) =>
      control({
        kind: 'shape',
        shapeType: 'rect',
        width: 20160,
        height: 3166,
        placement: 'floating',
        textParagraphs: [para([text(t)], { paraShapeId: 1 })],
        position: {
          horzRelTo: 'paper',
          horzAlign: 'left',
          horzOffset: 19729,
          vertRelTo: 'paper',
          vertAlign: 'top',
          vertOffset: 2477,
        },
        textBox: { marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0, verticalAlign: 'middle' },
        ...patch,
      });
    const placed = (box: ReturnType<typeof control>, align: 'center' | 'left' | 'right' = 'center') =>
      makeDoc({
        paraShapes: [paraShape({}), paraShape({ align })],
        sections: [section([para([text('body')])], { pageDef: A4, masterPages: [{ apply: 'both', paragraphs: [para([box])] }] })],
      });

    it('places master text where Hangul draws its text box', async () => {
      // The sample notice: a 268.8 × 42.2 px box at (263.05, 33.03) on the
      // paper, its 10 pt line centred both ways. rhwp draws the baseline at
      // y 58.8 and centres the text on x 397.45.
      const { doc, report } = await run(placed(placedBox('공공서식 한글에서 작성된 문서입니다.')));
      const [block] = doc.header!.blocks;
      expect(block.style.alignment).toBe('center');
      // Centred in [113.39 + indent, 680.32] → centre 397.45.
      expect(block.style.marginLeft).toBeCloseTo(1.2, 1);
      const hangulBaseline = 2477 / 75 + (3166 / 75 - 1000 / 75) / 2 + 0.85 * (1000 / 75);
      expect(doc.header!.marginFromEdge + docsFirstBaseline(block)).toBeCloseTo(hangulBaseline, 1);
      expect(report.notices()).toEqual([]);
    });

    it('indents left-aligned master text to the box and keeps right-aligned text flush', async () => {
      const left = await run(placed(placedBox('L', {
        textBox: { marginLeft: 1500, marginRight: 0, marginTop: 0, marginBottom: 0, verticalAlign: 'top' },
      }), 'left'));
      // 19729 + 1500 HU = 283.05 px; less the band's 113.39.
      expect(left.doc.header!.blocks[0].style).toMatchObject({ alignment: 'left' });
      expect(left.doc.header!.blocks[0].style.marginLeft).toBeCloseTo(169.66, 1);

      const flush: Partial<HwpShape> = {
        position: { horzRelTo: 'page', horzAlign: 'right', horzOffset: 0, vertRelTo: 'paper', vertAlign: 'top', vertOffset: 2477 },
      };
      const right = await run(placed(placedBox('R', flush), 'right'));
      expect(right.doc.header!.blocks[0].style.alignment).toBe('right');
    });

    it('falls back to left alignment where no indent can reach the box', async () => {
      // A centred box left of the band's centre, and right-aligned text whose
      // box ends short of the band's right edge: the model has no right indent.
      const offLeft: Partial<HwpShape> = {
        position: { horzRelTo: 'page', horzAlign: 'left', horzOffset: 0, vertRelTo: 'paper', vertAlign: 'top', vertOffset: 0 },
      };
      for (const align of ['center', 'right'] as const) {
        const { doc } = await run(placed(placedBox('X', offLeft), align));
        expect(doc.header!.blocks[0].style).toMatchObject({ alignment: 'left', marginLeft: 0 });
      }
    });

    it('keeps the header edge for a box below the header band, and reports a visible frame', async () => {
      const low: Partial<HwpShape> = {
        position: { horzRelTo: 'page', horzAlign: 'center', horzOffset: 0, vertRelTo: 'page', vertAlign: 'bottom', vertOffset: 0 },
        textBox: {
          marginLeft: 0,
          marginRight: 0,
          marginTop: 0,
          marginBottom: 0,
          verticalAlign: 'top',
          stroke: { color: '#000000', width: 12, lineType: 'solid' },
          fill: '#ffffff',
        },
      };
      const { doc, report } = await run(placed(placedBox('Footer-ish', low)));
      expect(doc.header!.marginFromEdge).toBeCloseTo(5668 / 75, 1);
      expect(report.textBoxesFlattened).toBe(1);
    });

    it('reports the master page as dropped when a header exists', async () => {
      const ir = makeDoc({
        sections: [
          section([para([text('body')])], {
            pageDef: A4,
            headers: [{ kind: 'header', apply: 'both', paragraphs: [para([text('Title')])] }],
            masterPages: [master('Notice'), { apply: 'even', paragraphs: [para([])] }],
          }),
        ],
      });
      const { doc, report } = await run(ir);
      expect(doc.header!.blocks.map(blockText)).toEqual(['Title']);
      // The empty even master page carried nothing.
      expect(report.masterPagesDropped).toBe(1);
      expect(report.summary('en')).toBe('Imported with 1 master page(s) dropped.');
      expect(report.summary('ko')).toBe('가져오기 완료: 바탕쪽 1개 제외.');
    });
  });

  it('puts the page number below a footer of the file, but not next to one of its own', async () => {
    const lines = async (inlines: Parameters<typeof para>[0], hidesFirst?: { footer?: true; pageNumber?: true }) => {
      const { doc } = await run(makeDoc({
        sections: [section([para([text('x')])], {
          pageDef: A4, pageNumberPosition: 'bottom', footers: [{ kind: 'footer', apply: 'both', paragraphs: [para(inlines)] }],
          ...(hidesFirst && { hidesFirst }),
        })],
      }));
      const shown = (blocks?: Block[]) => blocks?.map((b) => b.inlines.map((i) => (i.style.pageNumber ? '[n]' : i.text)).join(''));
      return [shown(doc.footer?.blocks), shown(doc.firstFooter?.blocks)];
    };
    const [[own, number]] = await lines([text('foot')]) as string[][];
    expect([own, number]).toEqual(['foot', expect.stringContaining('[n]')]);
    expect(await lines([text('foot')], { pageNumber: true })).toEqual([[own, number], [own]]);
    expect(await lines([text('foot')], { footer: true })).toEqual([[own, number], [number]]);
  });

  it('synthesizes a page-number footer from pageNumberPosition', async () => {
    const ir = makeDoc({
      sections: [section([para([text('x')])], { pageDef: A4, pageNumberPosition: 'bottom', pageNumberAlign: 'right' })],
    });
    const { doc } = await run(ir);
    expect(doc.header).toBeUndefined();
    const block = doc.footer!.blocks[0];
    expect(block.style.alignment).toBe('right');
    expect(block.inlines[0]).toMatchObject({ text: '#', style: { pageNumber: true } });
  });

  it('gives the page number no room of the body where it fits below it', async () => {
    const pagings = async (...bottoms: number[]) => {
      const sections = bottoms.map((marginBottom) => section([para([text('x')], { hides: { pageNumber: true } })], {
        pageDef: { ...A4, marginBottom, marginFooter: 0 }, pageNumberPosition: 'bottom',
      }));
      const { doc } = await run(makeDoc({ sections }));
      // The first page hides it, and keeps the room of the others.
      return [doc.footer!, doc.firstFooter!].map(({ blocks }) => blocks.map(hangulPaging));
    };
    // 5 mm hold the text of its line, if not all of the line.
    for (const enough of [[4252], [1417], [4252, 1417]]) expect(await pagings(...enough)).toEqual([[true], [true]]);
    for (const low of [[0], [850], [4252, 850]]) expect(await pagings(...low)).toEqual([[false], [false]]);
  });

  it('draws the page-number dash and prefix/suffix around the field', async () => {
    const footer = async (decoration: { prefix?: string; suffix?: string; dash?: string }) => {
      const ir = makeDoc({
        sections: [section([para([text('x')])], { pageDef: A4, pageNumberPosition: 'bottom', pageNumberDecoration: decoration })],
      });
      return (await run(ir)).doc.footer!.blocks[0].inlines;
    };
    const dashed = await footer({ dash: '-' });
    expect(dashed.map((i) => i.text)).toEqual(['- ', '#', ' -']);
    expect(dashed[1].style.pageNumber).toBe(true);
    expect((await footer({ prefix: '(', suffix: ')' })).map((i) => i.text)).toEqual(['(', '#', ')']);
    expect((await footer({ prefix: '<', suffix: '>', dash: '-' })).map((i) => i.text)).toEqual(['- <', '#', '> -']);
  });
});

describe('symbol characters', () => {
  it('draws a soft hyphen of the text as a hyphen, as Hangul does', async () => {
    const ir = makeDoc({ sections: [section([para([text('□□\u00ad□□')])])] });
    const { doc } = await run(ir);
    expect(blockText(doc.blocks[0])).toBe('□□-□□');
  });

  it('decodes Wingdings private-use characters under a Korean face', async () => {
    const ir = makeDoc({ sections: [section([para([text('신고\uf09e신청서 \uf0a7 \uf081 \u{f0854}책\u{f0855} \u{f012b}\u{f00e1} \u{f0095} \uf0ea')])])] });
    const { doc } = await run(ir);
    expect(blockText(doc.blocks[0])).toBe('신고·신청서 ▪ ① 『책』 ㊞㊞ ㉾ \u{1F87B}');
  });

  it('decodes the arrows, the seal and the numbers in black squares of Hangul', async () => {
    const ir = makeDoc({ sections: [section([para([text('\u{F0035}\u{F0036} \u{F0099} \u{F02CE}\u{F02D6} \u{F02FC}')])])] });
    const { doc } = await run(ir);
    // Unicode has white digits only in black circles.
    expect(blockText(doc.blocks[0])).toBe('\u2191\u2193 \u329E \u2776\u277E \u25BA');
  });

  it('decodes with the Symbol table when the run names the Symbol face', async () => {
    const ir = makeDoc({
      charShapes: [charShape({}), charShape({ fontIds: [0, 1, 0, 0, 0, 0, 0] })],
      sections: [section([para([text('\uf061\uf0b9\uf062', 1), text('\uf061')])])],
    });
    ir.fontFaces[1] = [{ name: 'Arial' }, { name: 'Symbol' }];
    const { doc } = await run(ir);
    // The second run names no symbol face: Wingdings has no 0x61, so it stays.
    expect(blockText(doc.blocks[0])).toBe('α≠β\uf061');
  });

  it('decodes the boxed numbers of Hangul', async () => {
    const { doc } = await run(makeDoc({ sections: [section([para([text('\u{F02B1} \u{F02C4} \u{F02C5}')])])] }));
    expect(blockText(doc.blocks[0])).toBe('1\u20DE 20\u20DE \u{F02C5}');
  });

  it('decodes the heavy arrows, the quotation marks and the Wingdings arrows', async () => {
    const { doc } = await run(makeDoc({ sections: [section([para([text('\u{F0039}\u{F003B} 본인이\u{F0852}√\u{F0853}표시 \uF0E0\uF0E1\uF0E2')])])] }));
    expect(blockText(doc.blocks[0])).toBe('\u2B05\u2B07 본인이“√”표시 \u{1F86A}\u{1F869}\u{1F86B}');
    expect(doc.blocks[0].inlines.map((i) => i.style.fontFamily === 'Noto Sans Symbols 2')).toEqual([true, false, true]);
  });

  it('joins the tens and the units of a number where one is of the other shape, or comes first', async () => {
    const numbers = '\u{F028A}\u{F02C6} \u{F02CC}\u{F02BF} \u{F02C5}\u{F02BA}\u{F02C3} \u{F02C3}\u{F02BA}';
    const { doc } = await run(makeDoc({ sections: [section([para([text(numbers)])])] }));
    // The tens say which shape; units before tens are no pair when units follow them, or when they are a number alone.
    expect(blockText(doc.blocks[0])).toBe('\u3253 69\u20DE \u{F02C5}10\u20DE 19\u20DE10\u20DE');
  });

  it('joins the tens and the units of a boxed number', async () => {
    const numbers = '\u{F02BA}\u{F02C3} \u{F02BB}\u{F02C4} \u{F02C2}\u{F02CC}';
    const { doc } = await run(makeDoc({ sections: [section([para([text(numbers)])])] }));
    expect(blockText(doc.blocks[0])).toBe('10\u20DE 21\u20DE 99\u20DE');
  });

  it('decodes the circled numbers Hangul builds from digits', async () => {
    const numbers = '\u{F0288}\u{F0291} \u{F0289}\u{F0292} \u{F028A}\u{F0293} \u{F028D}\u{F0292} \u{F028D}\u{F0293}';
    const { doc } = await run(makeDoc({ sections: [section([para([text(numbers)])])] }));
    // 0 and 9 alone, then 10, 21 and 50; Unicode has 51 only as digits and a circle.
    expect(blockText(doc.blocks[0])).toBe('\u24EA\u2468 \u2469 \u3251 \u32BF 51\u20DD');
  });

  it('decodes circled numbers of which the file keeps 16 bits', async () => {
    const { doc } = await run(makeDoc({ sections: [section([para([text('\uA28A\uA293 \uA28A \uA293')])])] }));
    // Alone they are what they say, syllables of Yi.
    expect(blockText(doc.blocks[0])).toBe('\u3251 \uA28A \uA293');
  });

  it('gives a paragraph with tabs the stops of Hangul', async () => {
    const ir = makeDoc({ sections: [section([para([text('a'), { kind: 'tab' }, text('b')]), para([text('c')])])] });
    ir.paraShapes[0].tabStops = [{ pos: 15000, align: 'right', leader: 'dot' }];
    const { doc } = await run(ir);
    expect(doc.blocks[0].style).toMatchObject({ tabStops: [{ pos: 200, align: 'right', leader: 'dot' }], defaultTab: 53.33 });
    expect(doc.blocks[1].style).not.toHaveProperty('tabStops');
    expect(doc.blocks[1].style).not.toHaveProperty('defaultTab');
  });

  it('takes a tab to the right edge where the paragraph says so', async () => {
    const ir = makeDoc({ sections: [section([para([text('a'), { kind: 'tab' }, text('b')])], { pageDef: A4 })] });
    ir.paraShapes[0].autoTabRight = true;
    const { doc } = await run(ir);
    const { paperSize, margins } = doc.pageSetup!;
    const [stop] = doc.blocks[0].style.tabStops!;
    expect(stop.align).toBe('right');
    expect(stop.pos).toBeCloseTo(paperSize.width - margins.left - margins.right, 0);
  });

  it('gives dingbat arrows, typed or decoded, to the symbol font', async () => {
    const { doc } = await run(makeDoc({ sections: [section([
      para([text('가\uF0E8나→\u279C')]), para([text('\uF0E8')]), para([text('가')]),
    ])] }));
    expect(doc.blocks[0].inlines.map((i) => [i.text, i.style.fontFamily === 'Noto Sans Symbols 2'])).toEqual([
      ['가', false], ['\u2794', true], ['나→', false], ['\u279C', true],
    ]);
    // The line height counts from the metrics of the face the line is in.
    const px = (b: (typeof doc.blocks)[number]) => b.style.lineHeight * ((m) => m.above + m.below)(docsSingleLineMetrics(b.inlines[0].style.fontFamily));
    expect(px(doc.blocks[1])).toBeCloseTo(px(doc.blocks[2]), 1);
  });

  it('keeps Wingdings 2 and unmapped codes as stored', async () => {
    const ir = makeDoc({
      charShapes: [charShape({}), charShape({ fontIds: [0, 1, 0, 0, 0, 0, 0] })],
      sections: [section([para([text('\uf09e', 1), text('\uf021')])])],
    });
    ir.fontFaces[1] = [{ name: 'Arial' }, { name: 'Wingdings 2' }];
    const { doc } = await run(ir);
    expect(blockText(doc.blocks[0])).toBe('\uf09e\uf021');
  });
});

describe('controls', () => {
  it('imports an equation as linear text in the run style', async () => {
    const ir = makeDoc({
      sections: [section([para([text('x = '), control({ kind: 'equation', script: '{a} over {b}', width: 1, height: 1, placement: 'inline' })])])],
    });
    const { doc, report } = await run(ir);
    expect(blockText(doc.blocks[0])).toBe('x = a/b');
    expect(doc.blocks[0].inlines).toHaveLength(1);
    expect(doc.blocks[0].inlines[0].style.italic).toBeUndefined();
    expect(report.equations).toBe(1);
  });

  it('styles top-level equation scripts as superscript/subscript runs', async () => {
    const ir = makeDoc({
      sections: [section([para([control({ kind: 'equation', script: 'a _{n} = x ^{2}', width: 1, height: 1, placement: 'inline' })])])],
    });
    const { doc } = await run(ir);
    const runs = doc.blocks[0].inlines.map((i) => [i.text, !!i.style.superscript, !!i.style.subscript]);
    expect(runs).toEqual([
      ['a', false, false],
      ['n', false, true],
      ['=x', false, false],
      ['2', true, false],
    ]);
  });

  it('keeps footnotes, and appends the text of endnotes after a rule', async () => {
    const ir = makeDoc({
      sections: [
        section([
          para([text('claim'), control({ kind: 'footnote', paragraphs: [para([text(' source')])] }), text(' more')]),
          para([text('next'), control({ kind: 'endnote', paragraphs: [para([text('end')])] })]),
        ]),
      ],
    });
    const { doc, report } = await run(ir);
    const { notes, ...format } = doc.footnotes!;
    expect(doc.blocks[0].inlines[1]).toMatchObject({ text: '*', style: { superscript: true, footnote: notes[0].id } });
    // What Hangul has when the file does not say, in px.
    expect(format).toEqual({ spaceAbove: 11.33, spaceBelow: 7.56, spaceBetween: 3.77, suffix: ')' });
    expect(notes[0].blocks.map(blockText)).toEqual(['source']);
    const types = doc.blocks.map((b) => b.type);
    expect(types.slice(2)).toEqual(['horizontal-rule', 'paragraph']);
    expect(blockText(doc.blocks[3])).toBe('1 end');
    expect(report.footnotes).toBe(0);
    expect(report.endnotes).toBe(1);
  });

  it('flattens text boxes, recurses containers, drops pure shapes', async () => {
    const ir = makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)]]),
      sections: [
        section([
          para([
            text('anchor'),
            control({ kind: 'shape', shapeType: 'rect', width: 1, height: 1, placement: 'floating', textParagraphs: [para([text('boxed')])] }),
            control({
              kind: 'shape', shapeType: 'container', width: 1, height: 1, placement: 'floating',
              children: [
                { kind: 'shape', shapeType: 'line', width: 1, height: 1, placement: 'floating' },
                { kind: 'picture', binDataId: '1', width: 7200, height: 7200, placement: 'floating' },
              ],
            }),
          ]),
        ]),
      ],
    });
    const { doc, report } = await run(ir, { imageUploader: async () => 'https://img/1' });
    expect(blockText(doc.blocks[0])).toBe('anchor\uFFFC');
    expect(blockText(doc.blocks[1])).toBe('boxed');
    expect(report.textBoxesFlattened).toBe(1);
    expect(report.shapes).toBe(1);
    expect(report.floatingObjectsInlined).toBe(1);
  });

  it('places an inline table at its anchor, splitting the paragraph', async () => {
    const ir = makeDoc({
      sections: [
        section([
          para([
            text('before'),
            control({
              kind: 'table', rowCount: 1, colCount: 1, placement: 'floating',
              cells: [{ row: 0, col: 0, rowSpan: 1, colSpan: 1, width: 100, height: 100, verticalAlign: 'top', paragraphs: [para([text('cell')])] }],
              caption: [para([text('Table 1')])],
            }),
            text('after'),
          ]),
        ]),
      ],
    });
    const { doc, report } = await run(ir);
    expect(doc.blocks.map((b) => b.type)).toEqual(['paragraph', 'table', 'paragraph', 'paragraph']);
    expect(blockText(doc.blocks[0])).toBe('before');
    expect(blockText(doc.blocks[2])).toBe('Table 1');
    expect(blockText(doc.blocks[3])).toBe('after');
    expect(report.floatingObjectsInlined).toBe(1);
  });

  it('adds a trailing paragraph after a final table', async () => {
    const ir = makeDoc({
      sections: [section([para([control({
        kind: 'table', rowCount: 1, colCount: 1, placement: 'inline',
        cells: [{ row: 0, col: 0, rowSpan: 1, colSpan: 1, width: 100, height: 100, verticalAlign: 'top', paragraphs: [] }],
      })])])],
    });
    const { doc } = await run(ir);
    expect(doc.blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
  });
});

describe('pictures', () => {
  const pic = (id: string, extra = {}) =>
    control({ kind: 'picture', binDataId: id, width: 14400, height: 7200, placement: 'inline', ...extra });

  it('uploads once per binData id with progress and sizes from HWPUNIT', async () => {
    const uploader = vi.fn(async (_b: Blob, name: string) => `https://img/${name}`);
    const progress = vi.fn();
    const ir = makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)], ['2', bin(PNG_BYTES, 'jpg')]]),
      sections: [section([para([pic('1'), pic('1', { crop: { left: 0.1, top: 0, right: 0.2, bottom: 0 }, alt: 'logo' }), pic('2')])])],
    });
    const { doc } = await run(ir, { imageUploader: uploader, onProgress: progress });
    expect(uploader).toHaveBeenCalledTimes(2);
    expect(uploader.mock.calls[0][0].type).toBe('image/png');
    expect(progress.mock.calls).toEqual([[0, 2], [1, 2], [2, 2]]);
    const imgs = doc.blocks[0].inlines.map((i) => i.style.image!);
    expect(imgs).toHaveLength(3);
    expect(imgs[0]).toMatchObject({ src: 'https://img/1.png', width: 192, height: 96 });
    expect(imgs[1]).toMatchObject({ cropLeft: 0.1, cropRight: 0.2, alt: 'logo' });
    expect(imgs[1].cropTop).toBeUndefined();
  });

  it('bakes a crop into the uploaded image instead of the model', async () => {
    const uploader = vi.fn(async (_b: Blob, name: string) => `https://img/${name}`);
    const convertImage = vi.fn(async () => ({ bytes: PNG_BYTES, mime: 'image/png' }));
    const crop = { left: 0.1, top: 0, right: 0.2, bottom: 0 };
    // Cropping needs a readable size, so give the PNG an IHDR (100 × 50).
    const png = new Uint8Array(33);
    png.set([...PNG_BYTES.subarray(0, 8), 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52, 0, 0, 0, 100, 0, 0, 0, 50]);
    const ir = makeDoc({
      binData: new Map([['1', bin(png)]]),
      sections: [section([para([pic('1'), pic('1', { crop })])])],
    });
    const { doc } = await run(ir, { imageUploader: uploader, convertImage });
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/png', crop);
    const imgs = doc.blocks[0].inlines.map((i) => i.style.image!);
    expect(imgs[0].src).toBe('https://img/1.png');
    expect(imgs[1].src).toBe('https://img/1-crop.png');
    // The hidden part is gone from the bytes, so the model carries no crop.
    expect(imgs[1].cropLeft).toBeUndefined();
    expect(imgs[1].cropRight).toBeUndefined();
  });

  it('keeps the size of a wide picture, which runs over to the right', async () => {
    const ir = makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)]]),
      sections: [section([para([pic('1', { width: 72000, height: 36000 })])], { pageDef: A4 })],
    });
    const { doc } = await run(ir, { imageUploader: async () => 'u' });
    const img = doc.blocks[0].inlines[0].style.image!;
    const content = (59528 - 2 * 8504) / 75;
    expect([img.width, img.height]).toEqual([960, 480]);
    expect(doc.blocks[0].style.marginRight).toBeCloseTo(content - 960, 1);
  });

  it('cuts a picture wider than its cell at the edge of the cell', async () => {
    const wide = control({ kind: 'picture', binDataId: '1', width: 9000, height: 3000, placement: 'inline' });
    const table = control({ kind: 'table', rowCount: 1, colCount: 1, placement: 'inline', cells: [
      cell(0, 0, '', { width: 7500, padding: [300, 300, 0, 0], paragraphs: [para([wide])] }),
    ] });
    const ir = makeDoc({ binData: new Map([['1', bin(PNG_BYTES)]]), sections: [section([para([table])], { pageDef: A4 })] });
    const { doc } = await run(ir, { imageUploader: async () => 'u' });
    const [block] = doc.blocks[0].tableData!.rows[0].cells[0].blocks;
    // 100 px of cell less 4 of padding on the left; the picture is 120 wide.
    expect(block.inlines[0].style.image).toMatchObject({ width: 96, height: 40, cropRight: expect.closeTo(0.2) });
    expect(block.style.marginRight).toBe(-4);
  });

  it('turns a picture in the box it takes', async () => {
    const ir = makeDoc({ binData: new Map([['1', bin(PNG_BYTES)]]), sections: [section([para([pic('1', { rotation: -90 })])])] });
    const { doc } = await run(ir, { imageUploader: async () => 'u' });
    expect(doc.blocks[0].inlines[0].style.image).toMatchObject({ width: 192, height: 96, rotation: 270 });
  });

  it('places a picture in front of the text above its paragraph', async () => {
    const position = { wrap: 'front', vertRelTo: 'para', horzRelTo: 'column', vertAlign: 'top', horzAlign: 'left', vertOffset: -750, horzOffset: 0 } as HwpObjectPosition;
    const ir = makeDoc({ binData: new Map([['1', bin(PNG_BYTES)]]), sections: [section([para([pic('1', { placement: 'floating', position }), text('a')])])] });
    const { doc } = await run(ir, { imageUploader: async () => 'u' });
    expect(doc.blocks[0].inlines[0].style.image!.float!.y).toBe(-10);
  });

  it('keeps the look of a heading and a link that Hangul does not dress up', async () => {
    const ir = makeDoc({
      paraShapes: [paraShape({ headingType: 'outline', headingLevel: 1 })],
      sections: [section([para([text('head'), text('link', 0, 'https://a.example')])])],
    });
    const { doc } = await run(ir);
    expect(doc.blocks[0]).toMatchObject({ type: 'heading', headingLevel: 2 });
    expect(doc.blocks[0].inlines.map(({ style }) => [style.bold, style.underline])).toEqual([[false, undefined], [false, false]]);
  });

  it('converts BMP and WMF via convertImage, skips them without one, never decodes EPS', async () => {
    const eps = new Uint8Array(Array.from('%!PS-Adobe', (c) => c.charCodeAt(0)));
    const ir = makeDoc({
      binData: new Map([['b', bin(BMP_BYTES, 'bmp')], ['w', bin(WMF_BYTES, 'wmf')], ['e', bin(eps, 'eps')]]),
      sections: [section([para([pic('b'), pic('w'), pic('e')])])],
    });
    const convert = vi.fn(async (_bytes: Uint8Array, _mime: string) => ({ bytes: PNG_BYTES, mime: 'image/png' }));
    const withConv = await run(ir, { imageUploader: async () => 'u', convertImage: convert });
    expect(convert.mock.calls.map((c) => c[1])).toEqual(['image/bmp', 'image/wmf']);
    expect(withConv.doc.blocks[0].inlines).toHaveLength(2);
    expect(withConv.report.unsupportedImages).toBe(1);

    const without = await run(ir, { imageUploader: async () => 'u' });
    expect(blockText(without.doc.blocks[0])).toBe('');
    expect(without.report.unsupportedImages).toBe(3);
  });

  it('counts links and failed uploads as skipped, and drops silently without an uploader', async () => {
    const ir = makeDoc({
      binData: new Map([['l', bin(PNG_BYTES, 'png', 'link')], ['f', bin(PNG_BYTES)]]),
      sections: [section([para([pic('l'), pic('f'), pic('missing')])])],
    });
    const failing = await run(ir, { imageUploader: async () => { throw new Error('nope'); } });
    expect(failing.report.imagesSkipped).toBe(3);
    expect(failing.doc.blocks[0].inlines).toEqual([{ text: '', style: expect.any(Object) }]);

    const none = await run(ir);
    expect(none.report.imagesSkipped).toBe(0);
    expect(none.report.unsupportedImages).toBe(0);
  });
});

describe('places and heights of a paragraph\'s own', () => {
  const pageDef = {
    width: 59528, height: 84188, landscape: false, marginLeft: 7200, marginRight: 7200, marginTop: 7200, marginBottom: 7200,
    marginHeader: 0, marginFooter: 0, marginGutter: 0,
  };

  const malgun = () => {
    const fontFaces = makeDoc().fontFaces.map(() => [{ name: '맑은 고딕' }, { name: '바탕' }]) as never;
    const inFace = (face: number, height: number) => charShape({ height, fontIds: charShape({}).fontIds.map(() => face) as never });
    return { fontFaces, inFace };
  };

  it('draws a paragraph without Korean in the Latin face, where the editor has it', async () => {
    const fontFaces = makeDoc().fontFaces.map((_, slot) => [{ name: slot === 1 ? 'Calibri' : '맑은 고딕' }, { name: slot === 1 ? 'HCI Poppy' : '맑은 고딕' }]) as never;
    const { charShapes: [shape] } = makeDoc();
    const inFace = (id: number) => ({ ...shape, fontIds: shape.fontIds.map(() => id) }) as typeof shape;
    const { doc } = await run(makeDoc({
      fontFaces, charShapes: [inFace(0), inFace(1)],
      sections: [section([para([text('Terms, 2026')]), para([text('Terms '), text('약관')]), para([text('2026')]), para([text('Terms', 1)])])],
    }));
    expect(doc.blocks.slice(0, 4).map((b) => b.inlines[0].style.fontFamily)).toEqual(['Calibri', '맑은 고딕', '맑은 고딕', '맑은 고딕']);
    expect(doc.blocks[0].inlines[0].style.hangulFaces).toBe('Calibri|맑은 고딕|Calibri|맑은 고딕');
    // The line is as high in either.
    const heights = doc.blocks.slice(0, 3).map((block) => computeLayout([block], recordFit().measurers[0], 600, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout.totalHeight);
    expect(heights[0]).toBeCloseTo(heights[2], 1);
  });

  it('goes back to the face of its own after a cell without Korean', async () => {
    const fontFaces = makeDoc().fontFaces.map((_, slot) => [{ name: slot === 1 ? 'Calibri' : '맑은 고딕' }]) as never;
    const { doc } = await run(makeDoc({
      fontFaces, sections: [section([para([text('가'), control({ kind: 'table', rowCount: 2, colCount: 2, placement: 'inline', cells: [cell(0, 0, 'Terms'), cell(0, 1, 'of'), cell(1, 0, 'the'), cell(1, 1, 'fair')] }), text('나')])])],
    }));
    const texts = doc.blocks.filter((b) => b.type !== 'table').flatMap((b) => b.inlines).filter((i) => /[가나]/.test(i.text));
    expect(texts.length).toBeGreaterThan(0);
    for (const { style } of texts) expect(style.fontFamily).toBe('맑은 고딕');
  });

  it('counts the gap below a table by the face of the character that is the largest', async () => {
    const { fontFaces, inFace } = malgun();
    const table = control({ kind: 'table', rowCount: 1, colCount: 1, width: 7500, height: 1500, placement: 'inline', pageBreak: 'none', cells: [cell(0, 0, 'x', { width: 7500, height: 1500 })] });
    const { doc } = await run(makeDoc({
      fontFaces, charShapes: [inFace(0, 1000), inFace(1, 2400)],
      paraShapes: [paraShape({ lineSpacingType: 'percent', lineSpacing: 160, fontLineHeight: true })],
      sections: [section([para([table], { charShapeId: 0, markCharShapeId: 1 }), para([text('x')])], { pageDef })],
    }));
    // 24 pt of 바탕, 32 px, of which 60 %.
    expect(doc.blocks[0].style.marginBottom).toBeCloseTo(19.2, 1);
  });

  it('counts the hidden line after a table by the face of its mark', async () => {
    const { fontFaces, inFace } = malgun();
    const after = async (hiddenAfter: boolean) => {
      const table = control({ kind: 'table', rowCount: 1, colCount: 1, width: 60000, height: 1500, placement: 'inline', pageBreak: 'none', ...(hiddenAfter && { hiddenAfter }), cells: [cell(0, 0, 'x', { width: 60000, height: 1500 })] });
      const { doc } = await run(makeDoc({
        fontFaces, charShapes: [inFace(0, 1000), inFace(1, 2400)],
        paraShapes: [paraShape({ lineSpacingType: 'percent', lineSpacing: 160, fontLineHeight: true })],
        sections: [section([para([table], { charShapeId: 0, markCharShapeId: 1 }), para([text('x')])], { pageDef })],
      }));
      return doc.blocks[0].style.marginBottom;
    };
    // 24 pt of 바탕 at 160 %.
    expect(await after(true) - await after(false)).toBeCloseTo(32 * 1.6, 1);
  });

  it('places the text of a master page by the height and baseline of its font', async () => {
    const { fontFaces, inFace } = malgun();
    const edge = async (face: number) => {
      const box = control({
        kind: 'shape', shapeType: 'rect', width: 20160, height: 3166, placement: 'floating', textParagraphs: [para([text('T')])],
        position: { horzRelTo: 'paper', horzAlign: 'left', horzOffset: 19729, vertRelTo: 'paper', vertAlign: 'top', vertOffset: 2477 },
        textBox: { marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0, verticalAlign: 'middle' },
      });
      const { doc } = await run(makeDoc({
        fontFaces, charShapes: [inFace(face, 1000)], paraShapes: [paraShape({ fontLineHeight: true })],
        sections: [section([para([text('body')])], { pageDef, masterPages: [{ apply: 'both', paragraphs: [para([box])] }] })],
      }));
      return doc.header!.marginFromEdge + docsFirstBaseline(doc.header!.blocks[0]);
    };
    const [middle, em] = [2477 / 75 + 3166 / 150, 1000 / 75];
    expect(await edge(0)).toBeCloseTo(middle + (1.089 - 1.332 / 2) * em, 1);
    expect(await edge(1)).toBeCloseTo(middle + (0.85 - 1 / 2) * em, 1);
  });

  it('puts an empty line above a table only where a line as high as its font fits', async () => {
    const { fontFaces, inFace } = malgun();
    const order = async (face: number, vertOffset: number) => {
      const table = control({
        kind: 'table', rowCount: 1, colCount: 1, width: 7500, height: 1500, placement: 'floating', pageBreak: 'none',
        position: { vertRelTo: 'para', horzRelTo: 'para', vertAlign: 'top', horzAlign: 'left', vertOffset, horzOffset: 0, wrap: 'topBottom' },
        cells: [cell(0, 0, 'x', { width: 7500, height: 1500 })],
      });
      const { doc } = await run(makeDoc({
        fontFaces, charShapes: [inFace(1, 1000), inFace(face, 1000)],
        paraShapes: [paraShape({ lineSpacingType: 'percent', lineSpacing: 50, fontLineHeight: true })],
        sections: [section([para([text('above'), table]), para([], { charShapeId: 1 }), para([text('below')])], { pageDef })],
      }));
      return doc.blocks.map((b) => (b.type === 'table' ? 'table' : blockText(b))).slice(0, 3);
    };
    // The empty line of 맑은 고딕 is 17.8 px high, that of 바탕 13.3.
    const first = async (face: number) => {
      for (let px = 10; px < 60; px += 0.5) if ((await order(face, px * 75))[1] === '') return px;
      return NaN;
    };
    expect(await first(0) - await first(1)).toBeCloseTo(4.4, 0);
  });

  it('counts the last line of a text box as high as its font', async () => {
    const { fontFaces, inFace } = malgun();
    const box = (y: number, content: string): HwpShape => ({
      kind: 'shape', shapeType: 'rect', width: 15000, height: 3000, placement: 'inline', offset: [0, y], textParagraphs: [para([text(content)])],
      textBox: { marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0, verticalAlign: 'top' },
    });
    const { doc } = await run(makeDoc({
      fontFaces, charShapes: [inFace(0, 1500)],
      paraShapes: [paraShape({ lineSpacingType: 'percent', lineSpacing: 160, fontLineHeight: true })],
      sections: [section([para([control({ kind: 'shape', shapeType: 'container', width: 15000, height: 15000, placement: 'inline', children: [box(0, 'one'), box(7500, 'two')] })])], { pageDef })],
    }));
    const [, second] = doc.blocks[0].tableData!.rows[0].cells[0].blocks;
    // 100 px less one line of 20 px, 1.332 em high, at 160 %.
    expect(second.style.marginTop).toBeCloseTo(100 - 42.6, 0);
  });

  it('keeps the spacing of an empty paragraph that becomes a rule', async () => {
    const none = { type: 'none', width: 0, color: '#000000' } as const;
    const { doc } = await run(makeDoc({
      borderFills: [{ left: none, right: none, top: none, bottom: { type: 'solid', width: 12, color: '#000000' } }] as never,
      paraShapes: [paraShape({ borderFillId: 0, spacingBefore: 7200, spacingAfter: 150 })],
      sections: [section([para([]), para([text('x')])])],
    }));
    expect(doc.blocks[0]).toMatchObject({ type: 'horizontal-rule', style: { marginTop: 96, marginBottom: 2 } });
  });

  it('places a picture from the page by the margins of its own section', async () => {
    const picture = control({
      kind: 'picture', binDataId: '1', width: 7500, height: 7500, placement: 'floating',
      position: { horzRelTo: 'page', horzAlign: 'left', horzOffset: 0, vertRelTo: 'page', vertAlign: 'top', vertOffset: 0, wrap: 'inFront' },
    } as never);
    const { doc } = await run(makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)]]) as never,
      sections: [
        section([para([picture, text('one')])], { pageDef }),
        section([para([picture, text('two')])], { pageDef: { ...pageDef, marginTop: 3600 } }),
      ],
    }), { imageUploader: async () => 'https://x/y.png' });
    const tops = doc.blocks.flatMap((b) => b.inlines).flatMap(({ style }) => (style.image?.float ? [style.image.float.y] : []));
    expect(tops).toEqual([96, 48]);
  });
});

describe('docsFirstBaseline', () => {
  it('is where the layout has it', async () => {
    const { doc } = await run(makeDoc({ sections: [section([para([text('가나다')])])] }));
    const [block] = doc.blocks;
    const [{ y, lines }] = computeLayout([block], recordFit().measurers[0], 600, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout.blocks;
    expect(docsFirstBaseline(block)).toBeCloseTo(y + lines[0].y + lines[0].baseline!, 2);
  });
});
