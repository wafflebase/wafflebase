import { describe, it, expect } from 'vitest';
import { resolvePageSetup, type Block, type Inline } from '../../../src/model/types.js';
import type {
  HwpBorder, HwpBorderFill, HwpControl, HwpObjectPosition, HwpPageDef, HwpParagraph, HwpPicture, HwpShape, HwpTable,
} from '../../../src/import/hwp/ir.js';
import { memberBox } from '../../../src/import/hwp/drawing.js';
import { recordFit } from '../../../src/import/hwp/recorded-lines.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS } from '../../../src/view/layout.js';
import { floatsOnPage } from '../../../src/view/floats.js';
import { paginateLayout } from '../../../src/view/pagination.js';
import { computeCellLineLayouts } from '../../../src/view/table-geometry.js';
import { stubMeasurer } from '../../view/_stub-measurer.js';
import { PNG_BYTES, bin, blockText, cell, charShape, control, makeDoc, para, paraShape, run, section, text } from './map-fixtures.js';

/** 75 HWP units are 1 px. */
const PX = 75;
/** Text of the fixtures is 10 pt, with a pitch of 160 %. */
const FONT = 1000 / PX;
const PITCH = FONT * 1.6;

const at = (patch: Partial<HwpObjectPosition> = {}): HwpObjectPosition => ({
  horzRelTo: 'column', horzAlign: 'left', horzOffset: 0, vertRelTo: 'para', vertAlign: 'top', vertOffset: 0, wrap: 'topBottom', ...patch,
});
const picture = (width: number, height: number, position?: HwpObjectPosition, extra: Partial<HwpPicture> = {}): HwpPicture => ({
  kind: 'picture', binDataId: '1', width: width * PX, height: height * PX, placement: position ? 'floating' : 'inline',
  ...(position && { position }), ...extra,
});
const textBox = (width: number, height: number, content: string, extra: Partial<HwpShape> = {}): HwpShape => ({
  kind: 'shape', shapeType: 'rect', width: width * PX, height: height * PX, placement: 'inline', textParagraphs: [para([text(content)])],
  textBox: { marginLeft: 2 * PX, marginRight: 2 * PX, marginTop: PX, marginBottom: PX, verticalAlign: 'top' },
  ...extra,
});
const group = (width: number, height: number, children: HwpControl[], extra: Partial<HwpShape> = {}): HwpShape => ({
  kind: 'shape', shapeType: 'container', width: width * PX, height: height * PX, placement: 'inline', children, ...extra,
});
const laidOut = (top: number, left = 0, width = 624) => ({ top: top * PX, count: 1, left: left * PX, width: width * PX });

const floats = (b: Block): Inline[] => b.inlines.filter((i) => i.style.image?.float);
const inLine = (b: Block): Inline[] => b.inlines.filter((i) => i.style.image && !i.style.image.float);
/** A4 with margins of 1 inch. */
const A4 = {
  width: 59528, height: 84188, landscape: false, marginLeft: 7200, marginRight: 7200, marginTop: 7200, marginBottom: 7200,
  marginHeader: 0, marginFooter: 0, marginGutter: 0,
};
const map = async (paragraphs: ReturnType<typeof para>[], shapes = [paraShape({})], pageDef?: HwpPageDef) => {
  const { doc, report } = await run(
    makeDoc({ binData: new Map([['1', bin(PNG_BYTES)]]), paraShapes: shapes, sections: [section(paragraphs, { pageDef })] }),
    { imageUploader: async () => 'u' },
  );
  return { blocks: doc.blocks, report };
};

describe('memberBox', () => {
  it('is what a turned and scaled object covers in its group', () => {
    expect(memberBox([2, 0, 10, 0, 3, 20], 100, 50)).toEqual({ offset: [10, 20], width: 200, height: 150 });
    // A quarter turn swaps the sides and puts the origin right.
    expect(memberBox([0, -1, 50, 1, 0, 0], 100, 50)).toEqual({ offset: [0, 0], width: 50, height: 100 });
  });
});

describe('floating pictures', () => {
  it('gives one the text goes above and below its height, offset and margins, and no line', async () => {
    const { blocks, report } = await map([
      para([control(picture(200, 100, at({ vertOffset: 10 * PX, horzOffset: 30 * PX }), { outerMargin: [0, 0, 2 * PX, 5 * PX] }))]),
      para([text('after')]),
    ]);
    expect(blocks.map(blockText)).toEqual(['\uFFFC', 'after']);
    expect(blocks[0].style).toMatchObject({ marginTop: 12, marginBottom: 5, marginLeft: 30, lineHeight: 1 });
    expect(inLine(blocks[0])[0].style.image).toMatchObject({ width: 200, height: 100 });
    expect(report.floatingObjectsInlined).toBe(0);
  });

  it('puts it before the text of its paragraph, or after when its offset leaves room for the line', async () => {
    const above = await map([para([text('own'), control(picture(200, 100, at()))])]);
    expect(above.blocks.map(blockText)).toEqual(['\uFFFC', 'own']);
    const below = await map([para([text('own'), control(picture(200, 100, at({ vertOffset: 30 * PX })))])]);
    expect(below.blocks.map(blockText)).toEqual(['own', '\uFFFC']);
    expect(below.blocks[1].style.marginTop).toBeCloseTo(30 - PITCH, 1);
  });

  it('keeps several of one paragraph where they are in the room of the lowest', async () => {
    const { blocks } = await map([para([
      control(picture(100, 40, at({ horzOffset: 300 * PX, vertOffset: 5 * PX }))),
      control(picture(200, 100, at())),
    ])]);
    expect(blocks).toHaveLength(1);
    expect(inLine(blocks[0])[0].style.image).toMatchObject({ width: 200, height: 100 });
    expect(floats(blocks[0])[0].style.image).toMatchObject({ width: 100, float: { x: 300, y: 5 } });
  });

  it('leaves the empty line when that is no lower', async () => {
    const { blocks } = await map([para([control(picture(100, 10, at({ vertOffset: 2 * PX })))])]);
    expect(blocks).toHaveLength(1);
    expect(inLine(blocks[0])).toHaveLength(0);
    expect(blocks[0].style.lineHeight).not.toBe(1);
    expect(floats(blocks[0])[0].style.image!.float).toEqual({ x: 0, y: 2 });
  });

  it('gives those over or behind the text no room, the lower in the stack first', async () => {
    const { blocks, report } = await map([para([
      text('text'),
      control(picture(100, 100, at({ wrap: 'front', zOrder: 9 }))),
      control(picture(200, 90, at({ wrap: 'behind', zOrder: 3, horzOffset: 7 * PX, vertOffset: 8 * PX }))),
    ])]);
    expect(blocks).toHaveLength(1);
    expect(floats(blocks[0]).map((i) => i.style.image!.float)).toEqual([{ x: 7, y: 8, behind: true }, { x: 0, y: 0 }]);
    expect(blockText(blocks[0])).toBe('\uFFFC\uFFFCtext');
    expect(report.floatingObjectsInlined).toBe(0);
  });

  it('counts one of a file that does not say how the text goes around it', async () => {
    const { blocks, report } = await map([para([text('a'), control(picture(50, 50, at({ wrap: undefined })))])]);
    expect(blockText(blocks[0])).toBe('a\uFFFC');
    expect(report.floatingObjectsInlined).toBe(1);
  });

  it('moves one kept on the page up until its bottom is on it', async () => {
    const pageDef = {
      width: 700 * PX, height: 1000 * PX, landscape: false,
      marginLeft: 50 * PX, marginRight: 50 * PX, marginTop: 50 * PX, marginBottom: 50 * PX, marginHeader: 0, marginFooter: 0, marginGutter: 0,
    };
    const top = async (inPage: boolean) => {
      const { doc } = await run(makeDoc({
        binData: new Map([['1', bin(PNG_BYTES)]]),
        sections: [section([para([control(picture(200, 820, at({ vertOffset: 40 * PX, inPage })))], { laidOut: laidOut(60) })],
          { pageDef })],
      }), { imageUploader: async () => 'u' });
      return doc.blocks[0].style.marginTop;
    };
    // 900 px of text area, less the 60 above it and its own 820.
    expect(await top(true)).toBe(20);
    expect(await top(false)).toBe(40);
  });
});

describe('pictures of a paragraph with only a table', () => {
  const box = (rows: number, rowHeight: number): HwpTable => ({
    kind: 'table', rowCount: rows, colCount: 1, placement: 'inline', width: 600 * PX, height: rows * rowHeight * PX, pageBreak: 'cell',
    cells: Array.from({ length: rows }, (_, row) => ({ ...cell(row, 0, 'x'), width: 600 * PX, height: rowHeight * PX })),
  });
  const arrow = picture(9, 9, at({ vertRelTo: 'paper', horzRelTo: 'paper', vertOffset: 300 * PX, horzOffset: 200 * PX, wrap: 'front' }));

  /** The page and height each picture prints on, and the pages of its table. */
  const pagesOf = async (paragraphs: HwpParagraph[]) => {
    const { doc } = await run(
      makeDoc({ binData: new Map([['1', bin(PNG_BYTES)]]), sections: [section(paragraphs, { pageDef: A4 })] }), { imageUploader: async () => 'u' });
    const setup = resolvePageSetup(doc.pageSetup);
    const { layout } = computeLayout(doc.blocks, stubMeasurer(), 624, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
    const { pages } = paginateLayout(layout, setup);
    const last = layout.blocks.map((b) => !!b.layoutTable).lastIndexOf(true);
    return {
      pictures: pages.flatMap((page, i) => floatsOnPage(page, layout.blocks).map(({ y }) => [i, y])),
      table: pages.flatMap((page, i) => (page.lines.some((l) => l.blockIndex === last) ? [i] : [])),
    };
  };

  it('go to the next page with it', async () => {
    const own = para([control(box(2, 300)), control(arrow)]);
    expect(await pagesOf([para([control(box(1, 800))]), own])).toEqual({ pictures: [[1, 300]], table: [1] });
    expect(await pagesOf([para([text('a')]), own])).toEqual({ pictures: [[0, 300]], table: [0] });
  });

  it('are where the line of the paragraph is, below a table with text above and below', async () => {
    const floating: HwpTable = { ...box(5, 300), placement: 'floating', position: at() };
    for (const own of [para([control(floating), control(arrow)]), para([control(arrow), control(floating)], { laidOut: laidOut(600) })]) {
      expect(await pagesOf([para([text('a')]), own])).toEqual({ pictures: [[1, 300]], table: [0, 1] });
    }
  });

  it('are there once when a rule follows', async () => {
    const none = { type: 'none', width: 0, color: '#000000' } as const;
    const floating: HwpTable = { ...box(1, 300), placement: 'floating', position: at() };
    const { doc } = await run(makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)]]),
      borderFills: [{ left: none, right: none, top: none, bottom: { type: 'solid', width: 12, color: '#000000' } }] as never,
      paraShapes: [paraShape({}), paraShape({ borderFillId: 0 })],
      sections: [section([para([control(floating), control(arrow)]), para([], { paraShapeId: 1 })], { pageDef: A4 })],
    }), { imageUploader: async () => 'u' });
    expect(doc.blocks.filter((b) => b.type === 'horizontal-rule')).toHaveLength(1);
    expect(doc.blocks.flatMap((b) => b.inlines).filter(({ style }) => style.image)).toHaveLength(1);
  });

  it('stay at the top of that table when they are placed from the paragraph', async () => {
    const floating: HwpTable = { ...box(5, 300), placement: 'floating', position: at() };
    const own = para([control(floating), control(picture(9, 9, at({ vertOffset: 20 * PX, wrap: 'front' })))]);
    expect((await pagesOf([own])).pictures).toEqual([[0, 96 + 20]]);
  });
});

describe('pictures with text beside them', () => {
  const beside = at({ wrap: 'beside', horzOffset: 424 * PX });

  it('indents the lines Hangul set next to one', async () => {
    const { blocks } = await map([
      para([text('own'), control(picture(200, 100, beside))], { laidOut: laidOut(0, 0, 424) }),
      para([text('next')], { laidOut: laidOut(21, 0, 424) }),
      para([text('below')], { laidOut: laidOut(105) }),
    ]);
    expect(blocks.map((b) => b.style.marginRight ?? 0)).toEqual([200, 200, 0]);
    expect(floats(blocks[0])[0].style.image!.float).toEqual({ x: 424, y: 0 });
  });

  it('gives one that leaves no room beside it the room of one with text above and below', async () => {
    const { blocks } = await map([para([control(picture(615, 100, at({ wrap: 'beside' })))]), para([text('next')])]);
    expect(blocks.map(blockText)).toEqual(['\uFFFC', 'next']);
    expect(inLine(blocks[0])).toHaveLength(1);
    // Of the height of the picture alone.
    expect(blocks[0].style.lineHeight).toBe(1);
  });
});

describe('floating tables', () => {
  const table = (position: HwpObjectPosition): HwpTable => ({
    kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 60 * PX, placement: 'floating', position, cells: [cell(0, 0, 'cell', { height: 60 * PX })],
  });

  it('takes its offset as room above it', async () => {
    const { blocks, report } = await map([para([control(table(at({ vertOffset: 25 * PX })))]), para([text('x')])]);
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
    expect(blocks[0].style.marginTop).toBe(25);
    expect(report.floatingObjectsInlined).toBe(0);
  });

  it('takes the empty lines Hangul laid beside it', async () => {
    const { blocks } = await map([
      para([control(table(at({ wrap: 'beside' })))], { laidOut: laidOut(0) }),
      ...[20, 40, 60].map((top) => para([], { laidOut: laidOut(top) })),
      para([text('x')], { laidOut: laidOut(70) }),
    ]);
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph', 'paragraph']);
    expect(blocks[0].style.marginBottom).toBe(0);
  });
});

describe('text boxes', () => {
  it('becomes a table of one cell with its size, frame and margins, whose text can be edited', async () => {
    const { blocks, report } = await map([para([control(textBox(300, 80, 'boxed', {
      textBox: { marginLeft: 4 * PX, marginRight: 4 * PX, marginTop: 3 * PX, marginBottom: 3 * PX, verticalAlign: 'middle',
        fill: '#ffee00', stroke: { color: '#ff0000', width: 75, lineType: 'solid' } },
    }))])]);
    expect(blocks[0].type).toBe('table');
    const { rows, columnWidths } = blocks[0].tableData!;
    const [only] = rows[0].cells;
    expect(columnWidths).toHaveLength(1);
    expect(blockText(only.blocks[0])).toBe('boxed');
    expect(only.style).toMatchObject({ backgroundColor: '#ffee00', verticalAlign: 'middle' });
    expect(only.style.borderTop).toMatchObject({ color: '#ff0000', style: 'solid' });
    expect(blocks[0].tableData!.rowHeights).toEqual([80]);
    expect(report.textBoxesFlattened).toBe(0);
  });

  it('stands beside the pictures of its line', async () => {
    const { blocks } = await map([para([control(textBox(300, 40, 'boxed')), control(picture(100, 30))])]);
    // The document ends in a paragraph.
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
    const [first] = blocks[0].tableData!.rows[0].cells;
    expect(blockText(first.blocks[0])).toBe('\uFFFCboxed');
    expect(floats(first.blocks[0])[0].style.image!.float).toMatchObject({ x: 300, behind: true });
  });
});

describe('a text box over the free end of a line of pictures', () => {
  const beside = (patch: Partial<HwpObjectPosition>, laid = laidOut(100)) => map([para([
    control(textBox(200, 80, 'boxed', { placement: 'floating', position: at({ wrap: 'front', horzOffset: 250 * PX, ...patch }) })),
    control(picture(240, 150)),
  ], { laidOut: laid })], undefined, A4);
  const texts = ({ blocks }: Awaited<ReturnType<typeof beside>>) => blocks.map((b) => (b.type === 'table' ? 'table' : blockText(b)));

  it('is one group with them', async () => {
    const result = await beside({ vertOffset: 20 * PX });
    expect(texts(result)).toEqual(['table', '']);
    const { rows, rowHeights } = result.blocks[0].tableData!;
    expect(rowHeights).toEqual([150]);
    const [line] = rows[0].cells[0].blocks;
    expect(blockText(line)).toBe('\uFFFCboxed');
    expect(line.style).toMatchObject({ marginLeft: 252, marginTop: 21 });
    expect(floats(line)[0].style.image).toMatchObject({ width: 240, float: { x: 0, y: -21 } });
    // The same place, counted from the paper.
    const onPaper = await beside({ vertRelTo: 'paper', vertOffset: 7200 + 120 * PX, horzRelTo: 'paper', horzOffset: 7200 + 250 * PX });
    expect(onPaper.blocks[0].tableData!.rows[0].cells[0].blocks[0].style).toMatchObject({ marginLeft: 252, marginTop: 21 });
  });

  it('leaves a picture with a caption alone', async () => {
    const { blocks } = await map([para([
      control(textBox(200, 80, 'boxed', { placement: 'floating', position: at({ wrap: 'front', horzOffset: 250 * PX }) })),
      control(picture(240, 150, undefined, { caption: [para([text('caption')])] })),
    ], { laidOut: laidOut(100) })], undefined, A4);
    expect(blocks.map((b) => (b.type === 'table' ? '' : blockText(b)))).toContain('caption');
  });

  it('stays apart when it covers them or ends below them', async () => {
    for (const patch of [{ horzOffset: 200 * PX }, { vertOffset: 90 * PX }, { vertOffset: -50 * PX }]) {
      const { blocks } = await beside(patch);
      expect(blocks.some((b) => b.type === 'paragraph' && inLine(b).length === 1)).toBe(true);
    }
  });
});

describe('a table over the free end of the pictures below its paragraph', () => {
  const steps = (patch: Partial<HwpObjectPosition>, extra: Partial<HwpTable> = {}): HwpTable => ({
    kind: 'table', rowCount: 1, colCount: 1, width: 200 * PX, height: 80 * PX, placement: 'floating', pageBreak: 'none',
    position: at({ wrap: 'front', horzOffset: 250 * PX, vertOffset: 30 * PX, ...patch }),
    cells: [cell(0, 0, 'steps', { width: 200 * PX, height: 80 * PX })], ...extra,
  });
  const beside = async (table: HwpTable, pictures = [picture(120, 100), picture(120, 100)], next = laidOut(120)) => (await map([
    para([control(table), text('heading')], { laidOut: laidOut(100) }),
    para(pictures.map(control), { laidOut: next }),
    para([text('after')], { laidOut: laidOut(220) }),
  ], undefined, A4)).blocks;

  it('stands beside them, and takes no room of its own', async () => {
    const blocks = await beside(steps({}));
    expect(blocks.map((b) => (b.type === 'table' ? 'table' : blockText(b)))).toEqual(['heading', 'table', 'after']);
    const { rows, rowHeights } = blocks[1].tableData!;
    expect(rowHeights).toEqual([100]);
    const [left, right] = rows[0].cells;
    expect(inLine(left.blocks[0])).toHaveLength(2);
    // 30 px below the top of its paragraph, which is 20 px above the pictures.
    expect(right.blocks[0].style.marginTop).toBe(10);
    expect(blockText(right.blocks[0].tableData!.rows[0].cells[0].blocks[0])).toBe('steps');
  });

  it('stays apart from pictures with a number, which both cells would have', async () => {
    const { blocks } = await map([
      para([control(steps({})), text('heading')], { laidOut: laidOut(100) }),
      para([control(picture(240, 100))], { laidOut: laidOut(120), paraShapeId: 1 }),
      para([text('after')], { laidOut: laidOut(220) }),
    ], [paraShape({}), paraShape({ headingType: 'number' })], A4);
    expect(blocks.some((b) => b.listKind && inLine(b).length === 1)).toBe(true);
  });

  it('stays apart from pictures with margins or spacing, which both cells would have', async () => {
    for (const patch of [{ marginLeft: 40 * PX }, { marginRight: 60 * PX }, { indent: 40 * PX }, { spacingBefore: 20 * PX }, { spacingAfter: 20 * PX }]) {
      const { blocks } = await map([
        para([control(steps({})), text('heading')], { laidOut: laidOut(100) }),
        para([control(picture(120, 100)), control(picture(120, 100))], { laidOut: laidOut(120), paraShapeId: 1 }),
        para([text('after')], { laidOut: laidOut(220) }),
      ], [paraShape({}), paraShape(patch)], A4);
      expect(blocks.some((b) => b.type === 'paragraph' && inLine(b).length === 2), JSON.stringify(patch)).toBe(true);
    }
  });

  it('has room for pictures as wide as they are drawn, in whole pixels', async () => {
    const blocks = await beside(steps({ horzOffset: 238 * PX }), [picture(120.6, 100), picture(120.6, 100)]);
    const { columnWidths, rows } = blocks[1].tableData!;
    expect(inLine(rows[0].cells[0].blocks[0]).map((i) => i.style.image!.width)).toEqual([121, 121]);
    // Of the text area of A4, 602 px.
    expect(columnWidths[0] * 602).toBeGreaterThanOrEqual(242 - 0.01);
  });

  it('counts its place from above the spacing of its paragraph', async () => {
    const { blocks } = await map([
      para([control(steps({ vertOffset: 50 * PX })), text('heading')], { laidOut: laidOut(100), paraShapeId: 1 }),
      para([control(picture(240, 100))], { laidOut: laidOut(120) }),
      para([text('after')], { laidOut: laidOut(220) }),
    ], [paraShape({}), paraShape({ spacingBefore: 20 * PX })], A4);
    expect(blocks[1].tableData!.rows[0].cells[1].blocks[0].style.marginTop).toBe(10);
  });

  it('is placed by the paper of its own section, and left alone in a cell', async () => {
    const paragraphs = [
      para([control(steps({ horzRelTo: 'paper', horzOffset: 300 * PX })), text('heading')], { laidOut: laidOut(100) }),
      para([control(picture(240, 100))], { laidOut: laidOut(120) }),
      para([text('after')], { laidOut: laidOut(220) }),
    ];
    const { doc } = await run(makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)]]),
      sections: [section([para([text('first')])], { pageDef: A4 }), section(paragraphs, { pageDef: { ...A4, marginLeft: 3600 } })],
    }), { imageUploader: async () => 'u' });
    expect(doc.blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells).toHaveLength(2);
    const { blocks } = await map([para([control({
      kind: 'table', rowCount: 1, colCount: 1, width: 500 * PX, height: 300 * PX, placement: 'inline', pageBreak: 'none',
      cells: [{ ...cell(0, 0, '', { width: 500 * PX, height: 300 * PX }), paragraphs: [para([control(steps({})), text('heading')], { laidOut: laidOut(100) }), ...paragraphs.slice(1)] }],
    })])], undefined, A4);
    expect(blocks[0].tableData!.rows[0].cells[0].blocks.some((b) => b.type === 'paragraph' && inLine(b).length === 1)).toBe(true);
  });

  it('is placed by the paper its section was laid out on, though the document has another', async () => {
    const { doc } = await run(makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)]]),
      sections: [section([para([text('first')])], { pageDef: A4 }), section([
        para([control(steps({ horzRelTo: 'paper', horzOffset: 298 * PX })), text('heading')], { laidOut: laidOut(100) }),
        para([control(picture(240, 100))], { laidOut: laidOut(120) }),
        para([text('after')], { laidOut: laidOut(220) }),
      ], { pageDef: { ...A4, width: 51592, height: 72852, marginLeft: 3600 } })],
    }), { imageUploader: async () => 'u' });
    // 298 px less the margin of 48 are 250.
    const table = doc.blocks.find((b) => b.type === 'table')!.tableData!;
    expect(table.rows[0].cells).toHaveLength(2);
    expect(table.columnWidths[0] / table.columnWidths[1]).toBeCloseTo(250 / 200, 1);
  });

  it('stays apart with a caption, and leaves blanks the width they have', async () => {
    const captioned = await beside(steps({}, { caption: [para([text('caption')])] } as Partial<HwpTable>));
    expect(captioned.some((b) => b.type === 'paragraph' && inLine(b).length === 2)).toBe(true);
    // Two blanks of 10 pt at 200 % are 27 px where 10 are free.
    const { doc } = await run(makeDoc({
      binData: new Map([['1', bin(PNG_BYTES)]]), charShapes: [charShape({ ratios: charShape({}).ratios.map(() => 200) as never })],
      sections: [section([
        para([control(steps({})), text('heading')], { laidOut: laidOut(100) }),
        para([control(picture(120, 100)), text('  '), control(picture(120, 100))], { laidOut: laidOut(120) }),
        para([text('after')], { laidOut: laidOut(220) }),
      ], { pageDef: A4 })],
    }), { imageUploader: async () => 'u' });
    expect(doc.blocks.some((b) => b.type === 'paragraph' && inLine(b).length === 2)).toBe(true);
  });

  it('stays with what else its paragraph holds, which may be drawn over its cells', async () => {
    const { blocks } = await map([
      para([control(steps({})), control(textBox(150, 40, 'B', { placement: 'floating', position: at({ wrap: 'front', horzOffset: 260 * PX, vertOffset: 40 * PX }) })), text('heading')], { laidOut: laidOut(100) }),
      para([control(picture(240, 100))], { laidOut: laidOut(120) }),
      para([text('after')], { laidOut: laidOut(220) }),
    ], undefined, A4);
    expect(blocks.some((b) => b.type === 'paragraph' && inLine(b).length === 1)).toBe(true);
  });

  it('leaves room for the blanks between them', async () => {
    const row = (blanks: string) => map([
      para([control(steps({})), text('heading')], { laidOut: laidOut(100) }),
      para([control(picture(120, 100)), text(blanks), control(picture(120, 100))], { laidOut: laidOut(120) }),
      para([text('after')], { laidOut: laidOut(220) }),
    ], undefined, A4);
    expect((await row(' ')).blocks.map((b) => b.type)).toEqual(['paragraph', 'table', 'paragraph']);
    // Two of 10 pt are 13 px where 10 are free: the table starts 3 further right. Four are 27, which is too far.
    const near = (await row('  ')).blocks[1].tableData!;
    expect(near.columnWidths[0] * 602).toBeCloseTo(253.3, 0);
    expect((await row('    ')).blocks[1].tableData?.rows[0].cells).not.toHaveLength(2);
  });

  it('stays apart when it covers them, goes past them or has text around it', async () => {
    const apart = [
      await beside(steps({ horzOffset: 200 * PX })), await beside(steps({ vertOffset: 60 * PX })), await beside(steps({ vertOffset: 0 })),
      await beside(steps({ wrap: 'topBottom' })), await beside(steps({ horzOffset: 500 * PX })),
      // On the next page.
      await beside(steps({}), undefined, laidOut(0)),
      await beside(steps({}), [picture(240, 100, undefined, { caption: [para([text('caption')])] })]),
    ];
    for (const blocks of apart) {
      expect(blocks.some((b) => b.type === 'paragraph' && inLine(b).length > 0)).toBe(true);
    }
  });
});

describe('a drawing over an empty cell', () => {
  const chart = (position: HwpObjectPosition) => group(300, 90, [
    picture(300, 80, undefined, { offset: [0, 10 * PX] }), textBox(60, 20, 'unit', { offset: [0, 0] }),
  ], { placement: 'floating', position });
  const reserved = (extra: Partial<HwpTable> = {}): HwpTable => ({
    kind: 'table', rowCount: 2, colCount: 1, width: 400 * PX, height: 140 * PX, placement: 'inline', ...extra,
    cells: [cell(0, 0, '', { width: 400 * PX, height: 100 * PX, paragraphs: [para([])] }), cell(1, 0, 'title', { width: 400 * PX, height: 40 * PX })],
  });
  const first = (blocks: Block[]) => blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0].blocks;

  it('is what the cell holds', async () => {
    const { blocks } = await map([para([control(chart(at({ wrap: 'front', vertOffset: 5 * PX }))), control(reserved())])], undefined, A4);
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
    const [inner] = first(blocks);
    expect(blockText(inner.tableData!.rows[0].cells[0].blocks[0])).toContain('unit');
  });

  it('is found below the text of its paragraph when the table says how far down it is', async () => {
    const inText = (extra: Partial<HwpTable>) => map([para([
      text('text'), control(chart(at({ wrap: 'front', vertOffset: 55 * PX }))), control(reserved(extra)),
    ])], undefined, A4);
    const { blocks } = await inText({ placement: 'floating', position: at({ vertOffset: 50 * PX }) });
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'table', 'paragraph']);
    expect(first(blocks)[0].type).toBe('table');
    expect((await inText({})).blocks.filter((b) => b.type === 'table')).toHaveLength(2);
  });

  it('gives each of two cells its own', async () => {
    const at2 = (top: number) => control(chart(at({ wrap: 'front', vertOffset: top * PX })));
    const two = reserved({ rowCount: 2, height: 200 * PX });
    two.cells = [0, 1].map((r) => cell(r, 0, '', { width: 400 * PX, height: 100 * PX, paragraphs: [para([])] }));
    const { blocks } = await map([para([at2(105), at2(5), control(two)])], undefined, A4);
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
    expect(blocks[0].tableData!.rows.map((r) => r.cells[0].blocks[0].type)).toEqual(['table', 'table']);
  });

  it('stays apart when it is not within the cell or the text goes around it', async () => {
    for (const position of [at({ wrap: 'front', vertOffset: 30 * PX }), at({ wrap: 'topBottom' })]) {
      const { blocks } = await map([para([control(chart(position)), control(reserved())])], undefined, A4);
      expect(blocks.filter((b) => b.type === 'table')).toHaveLength(2);
    }
  });
});

it('starts a table in the gap below the text above it', async () => {
  const room = async (offset: number) => {
    const { blocks } = await map([para([text('title'), control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 60 * PX, placement: 'floating', outerMargin: [0, 0, 4 * PX, 4 * PX],
      position: at({ vertOffset: offset * PX }), cells: [cell(0, 0, 'x', { height: 60 * PX })],
    })], { laidOut: laidOut(0) })]);
    return blocks.find((b) => b.type === 'table')!.style.marginTop;
  };
  // The text is 13.3 px high and its line 21.3.
  expect(await room(19)).toBeCloseTo(19 + 4 - PITCH, 1);
  expect(await room(14)).toBe(0);
  expect(await room(30)).toBeCloseTo(30 + 4 - PITCH, 1);
});

describe('the line of a table that is a character', () => {
  const table = (extra: Partial<HwpTable> = {}) => control({
    kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 60 * PX, placement: 'inline', cells: [cell(0, 0, 'x', { height: 60 * PX })], ...extra,
  });
  const lines = (...sizes: [number, number, number][]) => ({
    laidOut: { top: sizes[0][0] * PX, count: sizes.length, left: 0, width: 600 * PX, sizes: sizes.map((line) => line.map((v) => v * PX) as [number, number, number]) },
  });
  const rooms = async (inlines: Parameters<typeof para>[0], sizes: Parameters<typeof lines>) => {
    const { blocks } = await map([para(inlines, lines(...sizes))]);
    return blocks.filter((b) => b.type === 'table').map(({ style }) => [style.marginTop, Math.round(style.marginBottom)]);
  };

  it('has the gap the file has below it, which may be of a smaller character', async () => {
    expect(await rooms([table()], [[0, 60, 5]])).toEqual([[0, 5]]);
    expect(await rooms([table(), table()], [[0, 60, 5], [65, 60, 12]])).toEqual([[0, 5], [0, 12]]);
    // Nor does one no page can have.
    for (const gap of [-1e7, 1e7, NaN, -Infinity]) expect(await rooms([table()], [[0, 60, gap]])).toEqual([[0, 8]]);
    // A record of something else does not count.
    expect(await rooms([table()], [[0, 80, 5]])).toEqual([[0, 8]]);
  });

  it('is followed by the blanks that had no room on it, and starts below those before it', async () => {
    expect(await rooms([table(), text('  ')], [[0, 60, 5], [65, 13, 8]])).toEqual([[0, 26]]);
    expect(await rooms([text('  '), table()], [[0, 13, 8], [21, 60, 5]])).toEqual([[21, 5]]);
    // Hangul may record both over each other.
    expect(await rooms([table({ hiddenAfter: true, width: 700 * PX })], [[0, 60, 5], [2, 60, 5]])).toEqual([[0, 7]]);
    // What is a block of its own has its room already.
    expect(await rooms([table(), { kind: 'lineBreak' }], [[0, 60, 5], [65, 13, 8]])).toEqual([[0, 5]]);
    expect(await rooms([{ kind: 'lineBreak' }, table()], [[0, 13, 8], [21, 60, 5]])).toEqual([[0, 5]]);
    expect(await rooms([control(picture(300, 100)), table()], [[0, 100, 8], [108, 60, 5]])).toEqual([[0, 5]]);
    expect(await rooms([control(picture(300, 100)), text('  '), table()], [[0, 100, 8], [108, 13, 8], [129, 60, 5]])).toEqual([[0, 5]]);
    // The rest may be on the next page.
    expect(await rooms([table(), text('  ')], [[800, 60, 5], [0, 13, 8]])).toEqual([[0, 5]]);
  });
});

describe('the paragraphs after a table with text above and below', () => {
  const lineAt = (top: number) => ({ laidOut: { top: top * PX, count: 1, left: 0, width: 600 * PX } });
  // Both have 4 px above them. The recorded line is below that, the table is not.
  const after = async (...rest: ReturnType<typeof para>[]) => (await map([
    para([control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 100 * PX, placement: 'floating',
      position: at(), cells: [cell(0, 0, 'x', { height: 100 * PX })],
    })], { paraShapeId: 1, ...lineAt(4) }), ...rest,
  ], [paraShape({}), paraShape({ spacingBefore: 4 * PX })])).blocks;

  it('keep an empty line that starts at its bottom', async () => {
    const blocks = await after(para([], lineAt(100)), para([text('next')], lineAt(110)));
    expect(blocks.map((b) => (b.type === 'table' ? 'table' : blockText(b)))).toEqual(['table', '', 'next']);
  });

  it('do not add the spacing above them to its room', async () => {
    const top = async (y: number) => (await after(para([text('next')], { paraShapeId: 1, ...lineAt(y) }))).at(-1)!.style.marginTop;
    expect(await top(100)).toBe(0);
    // The next page starts with it.
    expect(await top(0)).toBe(4);
  });

  it('are at its bottom too when text stands above it', async () => {
    const { blocks } = await map([
      para([text('title'), control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 100 * PX, placement: 'floating',
        position: at({ vertOffset: 40 * PX }), cells: [cell(0, 0, 'x', { height: 100 * PX })],
      })], lineAt(0)),
      para([text('next')], { paraShapeId: 1, ...lineAt(140) }),
    ], [paraShape({}), paraShape({ spacingBefore: 4 * PX })]);
    expect(blocks.map((b) => b.type)).toEqual(['paragraph', 'table', 'paragraph']);
    expect(blocks[2].style.marginTop).toBe(0);
  });

  it('keep the empty line after a table that ends on the next page', async () => {
    const { blocks } = await map([
      para([control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 5000 * PX, placement: 'floating',
        position: at({}), cells: [cell(0, 0, 'x', { height: 5000 * PX })],
      })], lineAt(60)),
      para([], lineAt(500)),
      para([text('next')], lineAt(520)),
    ], undefined, A4);
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph', 'paragraph']);
  });

  it('keep the part of their spacing that goes below it', async () => {
    const { blocks } = await map([
      para([text('title'), control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 5 * PX, placement: 'floating',
        position: at({ vertOffset: 22 * PX }), cells: [cell(0, 0, 'x', { height: 5 * PX })],
      })], lineAt(0)),
      para([text('next')], { paraShapeId: 1, ...lineAt(61) }),
    ], [paraShape({}), paraShape({ spacingBefore: 40 * PX })]);
    expect(blocks[blocks.length - 1].style.marginTop).toBeCloseTo(PITCH + 40 - 27, 1);
  });

  it('come after the line of its own paragraph where that is below it', async () => {
    const table = control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 100 * PX, placement: 'floating', position: at(), cells: [cell(0, 0, 'x', { height: 100 * PX })],
    });
    const below = async (...paras: ReturnType<typeof para>[]) => {
      const { blocks } = await map(paras);
      return Math.round(blocks.filter((b) => b.type === 'table').at(-1)!.style.marginBottom);
    };
    const filled = (top: number) => ({ laidOut: lineAt(top).laidOut, laidOutBottom: (top + FONT) * PX });
    expect(await below(para([table], lineAt(100)), para([text('next')], lineAt(100 + PITCH)))).toBe(Math.round(PITCH));
    expect(await below(para([text('a')], filled(10)), para([table], lineAt(140)), para([text('next')], lineAt(140 + PITCH)))).toBe(Math.round(PITCH));
    // The table starts above the spacing, and the line may be recorded below that only.
    const spaced = await map([para([table], { paraShapeId: 1, ...lineAt(60) }), para([text('next')], lineAt(60 + PITCH))], [paraShape({}), paraShape({ spacingBefore: 60 * PX })]);
    expect(spaced.blocks.find((b) => b.type === 'table')!.style.marginBottom).toBe(0);
    // Here it is beside the table, or right after a paragraph before it.
    expect(await below(para([table], lineAt(0)), para([text('next')], lineAt(100)))).toBe(0);
    expect(await below(para([text('a')], filled(100)), para([table], lineAt(100 + PITCH)), para([text('next')], lineAt(100 + 2 * PITCH)))).toBe(0);
    // What is above it is the table of the paragraph before.
    expect(await below(para([table], filled(0)), para([table], lineAt(130)), para([text('next')], lineAt(230)))).toBe(0);
  });

  it('are measured from the lowest of the tables', async () => {
    const table = (height: number) => control({
      kind: 'table', rowCount: 1, colCount: 1, width: 200 * PX, height: height * PX, placement: 'floating',
      position: at({ vertOffset: 14 * PX }), cells: [cell(0, 0, 'x', { height: height * PX })],
    });
    for (const heights of [[100, 3], [3, 100]]) {
      const { blocks } = await map([
        para([text('title'), ...heights.map(table)], lineAt(0)), para([text('next')], { paraShapeId: 1, ...lineAt(114) }),
      ], [paraShape({}), paraShape({ spacingBefore: 40 * PX })]);
      expect(blocks[blocks.length - 1].style.marginTop).toBe(0);
    }
  });

  it('are measured from where each of the tables is laid out', async () => {
    const table = (offset: number) => control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 10 * PX, placement: 'floating',
      position: at({ vertOffset: offset * PX }), cells: [cell(0, 0, 'x', { height: 10 * PX })],
    });
    const { blocks } = await map([
      para([text('title'), table(30), table(40)], lineAt(0)), para([text('next')], { paraShapeId: 1, ...lineAt(75) }),
    ], [paraShape({}), paraShape({ spacingBefore: 25 * PX })]);
    expect(blocks[blocks.length - 1].style.marginTop).toBe(0);
  });

  it('are no lower than the text for a thin table within its line', async () => {
    const { blocks } = await map([
      para([text('title'), control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 3 * PX, placement: 'floating',
        position: at({ vertOffset: 14 * PX }), cells: [cell(0, 0, 'x', { height: 3 * PX })],
      })], lineAt(0)),
      para([text('next')], { paraShapeId: 1, ...lineAt(21) }),
    ], [paraShape({}), paraShape({})]);
    expect(blocks[blocks.length - 1].style.marginTop).toBe(0);
  });

  it('keep their spacing when the text goes on below it', async () => {
    const { blocks } = await map([
      para([text('one two three '.repeat(20)), control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 100 * PX, placement: 'floating',
        position: at({ vertOffset: 25 * PX }), cells: [cell(0, 0, 'x', { height: 100 * PX })],
      })], { laidOut: { ...laidOut(0), count: 3 } }),
      para([text('next')], { paraShapeId: 1, ...lineAt(187) }),
    ], [paraShape({}), paraShape({ spacingBefore: 20 * PX })]);
    expect(blocks[blocks.length - 1].style.marginTop).toBe(20);
  });

  it('take no line of blanks a table stands over with them', async () => {
    const { blocks } = await map([
      para([text('   '), control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 100 * PX, placement: 'floating',
        position: at({ wrap: 'front' }), cells: [cell(0, 0, 'x', { height: 100 * PX })],
      })]), para([text('next')]),
    ]);
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
  });

  it('keep underlined blanks, which are a line to write on', async () => {
    const { doc } = await run(makeDoc({
      charShapes: [charShape({ underline: 'bottom' })],
      sections: [section([para([text('      ', 0), control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 100 * PX, placement: 'floating',
        position: at({ wrap: 'front', horzOffset: 200 * PX }), cells: [cell(0, 0, 'x', { height: 100 * PX })],
      })]), para([text('next')])])],
    }));
    expect(doc.blocks.some((b) => b.inlines.some((i) => i.style.underline && i.text.trim() === ''))).toBe(true);
    // Next to a table in the line they would be lines above and below it, which Hangul has not.
    const beside = await run(makeDoc({
      charShapes: [charShape({ underline: 'bottom' })],
      sections: [section([para([text('  '), control({
        kind: 'table', rowCount: 1, colCount: 1, width: 60 * PX, height: 20 * PX, placement: 'inline', cells: [cell(0, 0, 'x')],
      }), text('  ')])])],
    }));
    expect(beside.doc.blocks.flatMap((b) => b.inlines).map((i) => i.text).join('')).toBe('');
  });

  it('measure how far a table goes from where its line is recorded, and by the lowest', async () => {
    const table = (height: number) => control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: height * PX, placement: 'floating',
      position: at({}), cells: [cell(0, 0, 'x', { height: height * PX })],
    });
    const emptyLines = async (heights: number[], top: number, spacingBefore = 0) => {
      const { blocks } = await map([
        para(heights.map(table), lineAt(top)), para([], { paraShapeId: 1, ...lineAt(top + 100) }), para([], { paraShapeId: 1, ...lineAt(top + 200) }),
        para([text('next')], { paraShapeId: 1, ...lineAt(top + 300) }),
      ], [paraShape({ spacingBefore: spacingBefore * PX }), paraShape({})], A4);
      return blocks.filter((b) => b.type === 'paragraph' && blockText(b) === '').length;
    };
    // The page has room for 930 px.
    expect(await emptyLines([850], 60)).toBe(0);
    expect(await emptyLines([890], 60, 40)).toBe(0);
    expect(await emptyLines([1000, 50], 100)).toBe(2);
    expect(await emptyLines([50, 1000], 100)).toBe(2);
  });

  it('keep a number, though there is nothing behind it', async () => {
    const { blocks } = await map([para([text('  '), control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 100 * PX, placement: 'floating',
      position: at({ wrap: 'front' }), cells: [cell(0, 0, 'x', { height: 100 * PX })],
    })])], [paraShape({ headingType: 'number' })]);
    expect(blocks.some((b) => b.type === 'list-item')).toBe(true);
  });

  it('measure a table against the page of its own section', async () => {
    const wide = { ...A4, width: A4.height, height: A4.width };
    const table = control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 300 * PX, placement: 'floating',
      position: at({}), cells: [cell(0, 0, 'x', { height: 300 * PX })],
    });
    const after = async (first: HwpPageDef) => {
      const { doc } = await run(makeDoc({ sections: [
        section([para([text('first')])], { pageDef: first }),
        section([para([table], lineAt(400)), para([], lineAt(500)), para([], lineAt(600)), para([text('next')], lineAt(720))], { pageDef: A4 }),
      ] }));
      const at = doc.blocks.findIndex((b) => b.type === 'table');
      return doc.blocks.slice(at + 1).findIndex((b) => blockText(b) === 'next');
    };
    expect(await after(wide)).toBe(await after(A4));
  });

  it('take no line for an indent that leaves none', async () => {
    const indent = async (width: number, first = 100, marginLeft = 0) => {
      const { blocks } = await map([para([control({
        kind: 'table', rowCount: 1, colCount: 1, width: width * PX, height: 60 * PX, placement: 'inline',
        cells: [cell(0, 0, '', { width: width * PX, height: 60 * PX, paragraphs: [para([text('x')], { paraShapeId: 1 })] })],
      })])], [paraShape({}), paraShape({ indent: first * PX, marginLeft: marginLeft * PX })]);
      return blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0].blocks[0].style.textIndent;
    };
    expect(await indent(80)).toBe(0);
    expect(await indent(300)).toBe(100);
    // One that hangs starts the line further left.
    expect(await indent(40, -20, 45)).toBe(-20);
  });

  it('keep the width of a table that is wider than the text of its cell', async () => {
    const inner = async (width: number) => {
      const table = (w: number, extra: object) => control({
        kind: 'table', rowCount: 1, colCount: 1, width: w * PX, height: 60 * PX, placement: 'inline',
        cells: [cell(0, 0, 'x', { width: w * PX, height: 60 * PX, padding: [7 * PX, 7 * PX, 0, 0], ...extra })],
      });
      const { blocks } = await map([para([table(300, { paragraphs: [para([table(width, {})])] })])]);
      const outer = blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0];
      return outer.blocks.find((b) => b.type === 'table')!.tableData!.columnWidths[0] * 286;
    };
    expect(await inner(290)).toBeCloseTo(290, 1);
    // Not past the edge of the cell.
    expect(await inner(400)).toBeCloseTo(293, 1);
  });

  it('keep the place of a picture that is above their text', async () => {
    const [, first] = await after(para([control(picture(50, 20, at({ vertOffset: 3 * PX }))), text('next')], { paraShapeId: 1, ...lineAt(100) }));
    expect(first.inlines[0].style.image).toBeDefined();
    expect(first.style.marginTop).toBe(3);
  });
});

describe('a small box in a line of text', () => {
  const label = (width: number, height: number, extra: Partial<HwpShape> = {}) => map([para([
    text('before '), control(textBox(width, height, 'label', {
      textBox: { marginLeft: 0, marginRight: 0, marginTop: 0, marginBottom: 0, verticalAlign: 'middle', fill: '#ffee00' }, ...extra,
    })), text(' after'),
  ])]);

  it('is a run of that line with its fill and its width', async () => {
    const { blocks } = await label(FONT * 5, 20);
    expect(blocks).toHaveLength(1);
    const run = blocks[0].inlines.find((i) => i.style.backgroundColor)!;
    expect(run.style.backgroundColor).toBe('#ffee00');
    // Five letters of half an em each, and as much room beside them.
    expect(run.text).toBe('\u00A0\u00A0label\u00A0\u00A0\u00A0');
    expect(blockText(blocks[0])).toBe(`before ${run.text} after`);
  });

  it('is a table when it has a caption or a link, which a run would lose', async () => {
    const table = (extra: Partial<HwpTable>, href?: string): HwpTable => ({
      kind: 'table', rowCount: 1, colCount: 1, width: 100 * PX, height: 20 * PX, placement: 'inline', ...extra,
      cells: [cell(0, 0, '', { paragraphs: [para([{ ...text('label'), ...(href && { href }) }])] })],
    });
    const types = async (t: HwpTable) => (await map([para([text('before '), control(t), text(' after')])])).blocks.map((b) => b.type);
    expect(await types(table({}))).toEqual(['paragraph']);
    expect(await types(table({ caption: [para([text('caption')])] }))).toContain('table');
    expect(await types(table({}, 'https://example.com/'))).toContain('table');
  });

  it('cuts a picture at the edge of the cell, whatever margin its paragraph has', async () => {
    for (const marginRight of [0, -40 * PX]) {
      const { blocks } = await map([para([control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 200 * PX, placement: 'inline',
        cells: [cell(0, 0, '', { width: 300 * PX, height: 200 * PX, paragraphs: [para([control(picture(320, 100))], { paraShapeId: 1 })] })],
      })])], [paraShape({}), paraShape({ marginRight })]);
      const [inner] = blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0].blocks;
      expect(inner.inlines[0].style.image!.width).toBeLessThanOrEqual(300);
    }
  });

  it('cuts a picture at the edge among text, and where it is centred', async () => {
    for (const [align, inlines] of [['center', []], ['left', [text('x')]]] as const) {
      const { blocks } = await map([para([control({
        kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 200 * PX, placement: 'inline',
        cells: [cell(0, 0, '', { width: 300 * PX, height: 200 * PX, paragraphs: [para([control(picture(320, 100)), ...inlines], { paraShapeId: 1 })] })],
      })])], [paraShape({}), paraShape({ marginRight: -40 * PX, align })]);
      const [{ inlines: [shown], style }] = blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0].blocks;
      expect(shown.style.image!.width).toBeLessThanOrEqual(300);
      expect(style.marginRight! < -10).toBe(align === 'left');
    }
  });

  it('leaves a paragraph its own margin, for the pictures next to one that is cut', async () => {
    const { blocks } = await map([para([control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 200 * PX, placement: 'inline',
      cells: [cell(0, 0, '', { width: 300 * PX, height: 200 * PX, paragraphs: [para([control(picture(320, 100)), control(picture(15, 15))], { paraShapeId: 1 })] })],
    })])], [paraShape({}), paraShape({ marginRight: -40 * PX })]);
    const [inner] = blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0].blocks;
    expect(inner.style.marginRight).toBe(-40);
  });

  it('cuts a picture that has an equation behind it', async () => {
    const { blocks } = await map([para([control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 200 * PX, placement: 'inline',
      cells: [cell(0, 0, '', { width: 300 * PX, height: 200 * PX, paragraphs: [para([control(picture(400, 100)), control({ kind: 'equation', script: 'x' } as HwpControl)])] })],
    })])]);
    const [inner] = blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0].blocks;
    expect(inner.inlines[0].style.image!.width).toBeLessThanOrEqual(300);
  });

  it('is its picture when it holds nothing else', async () => {
    const holding = async (height: number, extra: Partial<HwpTable> = {}) => (await map([para([
      text('before '),
      control({
        kind: 'table', rowCount: 1, colCount: 1, width: 60 * PX, height: height * PX, placement: 'inline', ...extra,
        cells: [cell(0, 0, '', { paragraphs: [para([control(picture(60, height))])] })],
      }),
      text(' after'),
    ])])).blocks;
    const blocks = await holding(20);
    expect(blocks).toHaveLength(1);
    expect(inLine(blocks[0]).find((i) => i.style.image)!.style.image).toMatchObject({ width: 60, height: 20 });
    expect((await holding(200)).map((b) => b.type)).toContain('table');
    expect((await holding(20, { caption: [para([text('caption')])] })).map((b) => b.type)).toContain('table');
  });

  it('may have text that starts left of its cell', async () => {
    // The cell's room is for its text, which a picture's cut would shorten.
    const { blocks } = await map([para([control({
      kind: 'table', rowCount: 1, colCount: 1, width: 300 * PX, height: 200 * PX, placement: 'inline',
      cells: [cell(0, 0, '', { height: 200 * PX, paragraphs: [
        para([text('wide')], { paraShapeId: 1 }),
        para([text('beside '), control(picture(30, 10))], { paraShapeId: 1 }),
      ] })],
    })])], [paraShape({}), paraShape({ marginLeft: -20 * PX, marginRight: -20 * PX })]);
    const inner = blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0].blocks;
    expect(inner).toHaveLength(2);
    for (const { style } of inner) expect(style).toMatchObject({ marginLeft: -20, marginRight: -20 });
  });

  it('is a table when it is higher than two lines, wider than half of one, or floats', async () => {
    for (const { blocks } of [await label(60, 40), await label(400, 20),
      await label(60, 20, { placement: 'floating', position: at() })]) {
      expect(blocks.some((b) => b.type === 'table')).toBe(true);
    }
  });
});

describe('groups', () => {
  it('has its pictures where they are in it, in the room of the group', async () => {
    const { blocks } = await map([para([control(group(400, 100, [
      picture(400, 100, undefined, { offset: [0, 0] }),
      picture(80, 40, undefined, { offset: [300 * PX, 20 * PX] }),
    ]))])]);
    expect(blocks).toHaveLength(1);
    expect(inLine(blocks[0])[0].style.image).toMatchObject({ width: 400, height: 100 });
    expect(floats(blocks[0])[0].style.image).toMatchObject({ width: 80, height: 40, float: { x: 300, y: 20 } });
  });

  it('has a row of its own for a box under several others', async () => {
    const box = (left: number, top: number, width: number, content: string) => textBox(width, 30, content, { offset: [left * PX, top * PX] });
    const { blocks } = await map([para([control(group(400, 150, [
      box(0, 10, 90, 'person'), box(150, 10, 90, 'office'), box(300, 10, 90, 'region'), box(160, 50, 40, 'ask'),
      box(120, 110, 260, 'bureau'),
    ]))])]);
    const [first, second] = blocks[0].tableData!.rows;
    const texts = (row: typeof first) => row.cells.filter((c) => c.colSpan !== 0).map((c) => c.blocks.map(blockText).join('/'));
    expect(texts(first)).toEqual(['person', 'office/ask', 'region']);
    expect(texts(second)).toEqual(['bureau']);
    // It stands where its box is: the row starts at the top of the box.
    expect(blocks[0].tableData!.rowHeights).toEqual([110, 40]);
    expect(second.cells[0].blocks[0].style).toMatchObject({ marginTop: 1, marginLeft: 122 });
  });

  it('keeps the order of boxes that start left of it', async () => {
    const box = (left: number, width: number, content: string) => textBox(width, 30, content, { offset: [left * PX, 10 * PX] });
    const { blocks } = await map([para([control(group(400, 50, [picture(400, 50, undefined, { offset: [0, 0] }), box(-20, 10, 'a'), box(-5, 90, 'b'), box(300, 90, 'c')]))])]);
    const [row] = blocks[0].tableData!.rows;
    expect(row.cells.map((c) => [c.colSpan ?? 1, c.blocks.map(blockText).join('/')])).toEqual([[1, '\uFFFCa'], [1, 'b'], [1, 'c']]);
    expect(floats(row.cells[0].blocks[0])[0].style.image!.float!.x).toBe(20);
    // Each has the room from its box to the next, so no text is drawn over that of another.
    const [first, second] = blocks[0].tableData!.columnWidths;
    expect(second / first).toBeCloseTo(305 / 15, 1);
    expect(row.cells[1].blocks[0].style.marginLeft).toBe(2);
  });

  it('keeps the text of more boxes than a table has columns', async () => {
    const box = (left: number, top: number, width: number, content: string) => textBox(width, 30, content, { offset: [left * PX, top * PX] });
    const top = Array.from({ length: 257 }, (_, i) => box(i * 10, 0, 9, `top${i}`));
    const { blocks, report } = await map([para([control(group(2570, 100, [...top, box(0, 50, 2570, 'bottom')]))])]);
    const all = JSON.stringify(blocks);
    for (const name of ['top0', 'top255', 'top256', 'bottom']) expect(all, name).toContain(`"${name}"`);
    expect(report.textBoxesFlattened).toBe(258);
  });

  it('has its text boxes as columns when side by side, over its pictures', async () => {
    const { blocks, report } = await map([para([control(group(400, 100, [
      picture(400, 100, undefined, { offset: [0, 0] }),
      textBox(100, 40, 'left', { offset: [20 * PX, 10 * PX] }),
      textBox(150, 40, 'right', { offset: [200 * PX, 30 * PX] }),
    ]))])]);
    // The document ends in a paragraph.
    expect(blocks.map((b) => b.type)).toEqual(['table', 'paragraph']);
    const { cells } = blocks[0].tableData!.rows[0];
    expect(cells.map((c) => blockText(c.blocks[0]))).toEqual(['\uFFFCleft', 'right']);
    // The box's own place and inner margin.
    expect(cells[0].blocks[0].style).toMatchObject({ marginLeft: 22, marginTop: 11 });
    expect(cells[1].blocks[0].style).toMatchObject({ marginLeft: 2, marginTop: 31 });
    expect(floats(cells[0].blocks[0])[0].style.image).toMatchObject({ width: 400, float: { x: 0, y: -11, behind: true } });
    expect(report.textBoxesFlattened).toBe(0);
  });

  it('draws frames of one size, which share a picture, each around its own text', async () => {
    const framed = (content: string, x: number, y: number) => textBox(100, 40, content, {
      offset: [x * PX, y * PX],
      drawing: [{
        path: [['M', x * PX, y * PX], ['L', (x + 100) * PX, y * PX], ['L', (x + 100) * PX, (y + 40) * PX], ['L', x * PX, (y + 40) * PX], ['Z']],
        stroke: { color: '#000000', width: 0, lineType: 'solid' },
      }],
    });
    const { doc } = await run(makeDoc({
      sections: [section([para([control(group(400, 100, [framed('a', 0, 10), framed('b', 150, 10), framed('c', 300, 30)]))])])],
    }), { imageUploader: async () => 'u', convertImage: async () => ({ bytes: PNG_BYTES, mime: 'image/png' }) });
    const [first] = doc.blocks[0].tableData!.rows[0].cells[0].blocks;
    const [a, b, c] = floats(first).map((i) => i.style.image!.float!);
    expect([b.x - a.x, b.y - a.y]).toEqual([150, 0]);
    expect([c.x - a.x, c.y - a.y]).toEqual([300, 20]);
  });

  it('puts only the text boxes that overlap in one column, each where it is', async () => {
    const { blocks } = await map([para([control(group(400, 300, [
      textBox(100, 40, 'a', { offset: [0, 0] }),
      textBox(150, 40, 'b', { offset: [200 * PX, 0] }),
      textBox(100, 40, 'label', { offset: [60 * PX, 100 * PX] }),
      textBox(150, 40, 'c', { offset: [200 * PX, 200 * PX] }),
    ]))])]);
    const { cells } = blocks[0].tableData!.rows[0];
    expect(cells.map((c) => c.blocks.map(blockText))).toEqual([['a', 'label'], ['b', 'c']]);
    // Below the line of the box above, whose pitch it takes up.
    expect(cells[0].blocks[1].style.marginTop).toBeCloseTo(100 - PITCH, 1);
    expect(cells[1].blocks[1].style.marginTop).toBeCloseTo(200 - PITCH, 1);
  });
});

describe('a text box at the end of a page', () => {
  it('stays with its line unless it is kept in the text area or has text beside it', async () => {
    const anchor = async (patch: Partial<HwpObjectPosition>, width = 300) => {
      const { blocks } = await map([para([control(textBox(width, 60, 'box', { placement: 'floating', position: at(patch) }))])]);
      return blocks.find((b) => b.type === 'table')!.tableData!.anchorHeight;
    };
    for (const wrap of ['topBottom', 'front', 'behind'] as const) expect(await anchor({ wrap })).toBeCloseTo(FONT, 1);
    expect(await anchor({ wrap: 'front', inPage: true })).toBeUndefined();
    expect(await anchor({ wrap: 'beside' })).toBeUndefined();
    // As wide as the page it has none.
    expect(await anchor({ wrap: 'beside' }, 620)).toBeCloseTo(FONT, 1);
  });

  it('stays where its paragraph starts above a line that is only a table, and below a line of text', async () => {
    const box = (vertOffset: number) => control(textBox(300, 60, 'box', { placement: 'floating', position: at({ vertOffset: vertOffset * PX }) }));
    const title = control({ kind: 'table', rowCount: 1, colCount: 1, width: 400 * PX, height: 40 * PX, placement: 'inline', cells: [cell(0, 0, 'title')] });
    const anchor = async (...inlines: Parameters<typeof para>[0]) => (await map([para(inlines)])).blocks
      .find((b) => b.type === 'table' && blockText(b.tableData!.rows[0].cells[0].blocks[0]) === 'box')!.tableData!.anchorHeight;
    expect(await anchor(box(0), title)).toBe(1);
    expect(await anchor(box(30), title)).toBeUndefined();
    expect(await anchor(text('line'), box(30))).toBeDefined();
    expect(await anchor(text('line'), box(0))).toBeUndefined();
  });
});

describe('a cell filled with a picture', () => {
  const mapped = async (verticalAlign: 'top' | 'middle' | 'bottom', paragraphs: HwpParagraph[]) => {
    const line: HwpBorder = { type: 'none', widthMm: 0.1 };
    const fill: HwpBorderFill = { left: line, right: line, top: line, bottom: line, fillPicture: '1' };
    const table: HwpTable = {
      kind: 'table', rowCount: 1, colCount: 1, placement: 'inline', width: 15000, height: 7500,
      cells: [cell(0, 0, '', { width: 15000, height: 7500, borderFillId: 0, verticalAlign, padding: [750, 750, 375, 375], paragraphs })],
    };
    const { doc } = await run(
      makeDoc({ borderFills: [fill], binData: new Map([['1', bin(PNG_BYTES)]]), sections: [section([para([control(table)])])] }),
      { imageUploader: async () => 'u' },
    );
    return doc.blocks.find((b) => b.type === 'table')!.tableData!.rows[0].cells[0].blocks[0].inlines;
  };
  const words = [{ ...para([text('제목')]), laidOutBottom: 1000 }];

  it('has it behind its text, as large as the cell', async () => {
    const [picture, words_] = await mapped('top', words);
    expect(picture.style.image).toMatchObject({ src: 'u', width: 200, height: 100, float: { x: -10, y: -5, behind: true } });
    expect(words_.text).toBe('제목');
  });

  it('has it at the top of the cell wherever the text is', async () => {
    // 90 px of room for text 13.33 px high.
    expect((await mapped('middle', words))[0].style.image!.float!.y).toBeCloseTo(-5 - 76.67 / 2, 1);
    expect((await mapped('bottom', words))[0].style.image!.float!.y).toBeCloseTo(-5 - 76.67, 1);
  });

  it('keeps it without any text', async () => {
    expect((await mapped('top', [para([])]))[0].style.image).toMatchObject({ src: 'u' });
  });
});

describe('a cell filled with a picture, laid out by us', () => {
  const none: HwpBorder = { type: 'none', widthMm: 0.1 };
  const fill: HwpBorderFill = { left: none, right: none, top: none, bottom: none, fillPicture: '1' };
  /** The filled cell, and where the layout has its top left corner from what the picture hangs on. */
  const mapped = async (paragraphs: HwpParagraph[], verticalAlign: 'top' | 'middle' | 'bottom', shapes = [paraShape({})], height = 7500) => {
    const table: HwpTable = {
      kind: 'table', rowCount: 1, colCount: 1, placement: 'inline', width: 15000, height,
      cells: [cell(0, 0, '', { width: 15000, height, borderFillId: 0, verticalAlign, padding: [750, 750, 375, 375], paragraphs })],
    };
    const { doc } = await run(
      makeDoc({ borderFills: [fill], paraShapes: shapes, binData: new Map([['1', bin(PNG_BYTES)]]), sections: [section([para([control(table)])])] }),
      { imageUploader: async () => 'u' },
    );
    const block = doc.blocks.find((b) => b.type === 'table')!;
    const { layoutTable } = computeLayout([block], recordFit().measurers[0], 624, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS).layout.blocks[0];
    const own = block.tableData!.rows[0].cells[0];
    const { lines, blockBoundaries } = layoutTable!.cells[0][0];
    const at = own.blocks.findIndex((b) => b.inlines.some((i) => i.style.image?.float?.behind));
    const [line] = computeCellLineLayouts(lines, own, 0, layoutTable!.rowYOffsets, layoutTable!.rowHeights).slice(blockBoundaries[at]);
    const image = own.blocks[at].inlines[0].style.image!;
    return { image, top: line.runLineY + image.float!.y, height: layoutTable!.rowHeights[0], own };
  };

  it('has it at the top of the cell with spacing above the text, whatever height the file recorded', async () => {
    const spaced = [paraShape({ spacingBefore: 1500 })];
    for (const align of ['top', 'middle', 'bottom'] as const) {
      expect((await mapped([para([text('제목')])], align, spaced)).top).toBeCloseTo(0, 1);
      expect((await mapped([{ ...para([text('제목')]), laidOutBottom: 5000 }], align)).top).toBeCloseTo(0, 1);
    }
  });

  it('has it as high as a row that the text makes higher', async () => {
    const { image, height } = await mapped(Array.from({ length: 9 }, () => para([text('줄')])), 'top');
    expect(height).toBeGreaterThan(150);
    expect(image.height).toBe(Math.round(height));
  });

  it('hangs it on the text behind a table that comes first', async () => {
    const inner: HwpTable = { kind: 'table', rowCount: 1, colCount: 1, placement: 'inline', width: 7500, height: 1500, cells: [cell(0, 0, '안')] };
    const { top, own } = await mapped([para([control(inner)]), para([text('뒤')])], 'top');
    expect(own.blocks[0].type).toBe('table');
    expect(own.blocks[1].inlines[0].style.image).toBeDefined();
    expect(top).toBeCloseTo(0, 1);
  });
});

describe('a picture in the top margin', () => {
  const heights = async (vertOffset: number, top: number) => {
    const picture = control({
      kind: 'picture', binDataId: '1', width: 6000, height: 3000, placement: 'floating',
      position: { horzRelTo: 'column', horzAlign: 'left', horzOffset: 0, vertRelTo: 'para', vertAlign: 'top', vertOffset, wrap: 'topBottom' },
    });
    const { doc } = await run(
      makeDoc({ binData: new Map([['1', bin(PNG_BYTES)]]), sections: [section([{ ...para([picture, text('본문')]), laidOut: { top, count: 1, left: 0, width: 40000 } }])] }),
      { imageUploader: async () => 'u' },
    );
    return doc.blocks.map((b) => b.inlines[0].style.image?.float?.y);
  };

  it('takes no room above the first paragraph of a page', async () => {
    expect(await heights(-3500, 0)).toEqual([-46.67]);
  });

  it('takes it where it reaches down to the text, or text is above', async () => {
    expect(await heights(-2000, 0)).toHaveLength(2);
    expect(await heights(-3500, 1600)).toHaveLength(2);
  });
});
