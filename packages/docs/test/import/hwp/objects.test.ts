import { describe, it, expect } from 'vitest';
import type { Block, Inline } from '../../../src/model/types.js';
import type { HwpControl, HwpObjectPosition, HwpPicture, HwpShape, HwpTable } from '../../../src/import/hwp/ir.js';
import { memberBox } from '../../../src/import/hwp/drawing.js';
import { PNG_BYTES, bin, blockText, cell, control, makeDoc, para, paraShape, run, section, text } from './map-fixtures.js';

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
const map = async (paragraphs: ReturnType<typeof para>[], shapes = [paraShape({})]) => {
  const { doc, report } = await run(
    makeDoc({ binData: new Map([['1', bin(PNG_BYTES)]]), paraShapes: shapes, sections: [section(paragraphs)] }),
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
    const anchor = async (patch: Partial<HwpObjectPosition>) => {
      const { blocks } = await map([para([control(textBox(300, 60, 'box', { placement: 'floating', position: at(patch) }))])]);
      return blocks.find((b) => b.type === 'table')!.tableData!.anchorHeight;
    };
    for (const wrap of ['topBottom', 'front', 'behind'] as const) expect(await anchor({ wrap })).toBeCloseTo(FONT, 1);
    expect(await anchor({ wrap: 'front', inPage: true })).toBeUndefined();
    expect(await anchor({ wrap: 'beside' })).toBeUndefined();
  });
});
