// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { parseSection } from '../../../src/import/hwp/hwp5/bodytext.js';
import { readHwpx } from '../../../src/import/hwp/hwpx/index.js';
import { createHwpReadContext } from '../../../src/import/hwp/index.js';
import type { HwpDrawItem, HwpInline, HwpShape } from '../../../src/import/hwp/ir.js';
import { parseEmf } from '../../../src/import/hwp/metafile/emf.js';
import { drawingToEmf } from '../../../src/import/hwp/shape-emf.js';
import { TAG, W, commonAttr, ctrl, makeCtx, para as hwp5Para, rec, toTree } from './helpers/hwp5-body-builder.js';
import { createHwpx } from './helpers/hwpx-builder.js';
import { PNG_BYTES, blockText, control, makeDoc, para, run, section, text } from './map-fixtures.js';

/** The block arrow (⇨) of the reference document, in its original 3344×2925 space. */
const ARROW: [number, number][] = [
  [2210, 0], [2210, 731], [0, 731], [0, 2194], [2210, 2194], [2210, 2925], [3344, 1462], [2210, 0],
];

function f64s(values: number[]): Uint8Array {
  const out = new Uint8Array(values.length * 8);
  const dv = new DataView(out.buffer);
  values.forEach((v, i) => dv.setFloat64(i * 8, v, true));
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.byteLength, 0));
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

/**
 * A full top-level SHAPE_COMPONENT: sizes, one scale/rotation pair, line
 * info (colour COLORREF, width, attribute) and a fill block.
 */
function fullComponent(
  id: string,
  o: { ow: number; oh: number; cw: number; ch: number; line?: [number, number, number]; fill?: number },
): Uint8Array {
  const head = new W()
    .id(id)
    .id(id)
    .i32(0)
    .i32(0)
    .u16(0)
    .u16(1)
    .u32(o.ow)
    .u32(o.oh)
    .u32(o.cw)
    .u32(o.ch)
    .u32(0) // flip
    .i16(0) // rotation
    .i32(0)
    .i32(0)
    .u16(1) // one scale/rotation pair
    .done();
  const matrices = f64s([
    1, 0, 0, 0, 1, 0, // translation
    o.cw / o.ow, 0, 0, 0, o.ch / o.oh, 0, // scale
    1, 0, 0, 0, 1, 0, // rotation
  ]);
  const [color, width, attr] = o.line ?? [0, 0, 0];
  const line = new W().u32(color).i32(width).u32(attr).u8(0).done();
  const fill =
    o.fill === undefined ? new W().u32(0).u32(0).done() : new W().u32(1).u32(o.fill).u32(0).i32(-1).u32(0).done();
  return concat(head, matrices, line, fill);
}

function polygonRecord(points: [number, number][]): Uint8Array {
  const w = new W().i32(points.length);
  for (const [x, y] of points) w.i32(x).i32(y);
  return w.u32(0).done();
}

function onlyShape(inlines: HwpInline[]): HwpShape {
  const c = inlines.find((i) => i.kind === 'control');
  if (!c || c.kind !== 'control' || c.control.kind !== 'shape') throw new Error('no shape');
  return c.control;
}

function decodeGso(component: Uint8Array, typeTag: number, typeData: Uint8Array, extra: object = {}) {
  const ctx = makeCtx();
  const gso = ctrl('gso ', commonAttr({ treatAsChar: true, width: 3300, height: 2886, ...extra }).done(), [
    rec(TAG.SHAPE_COMPONENT, component, [rec(typeTag, typeData)]),
  ]);
  const section = parseSection(toTree([hwp5Para([{ ctrl: 11, id: 'gso ' }], { controls: [gso] })], ctx), ctx);
  return onlyShape(section.paragraphs[0].inlines);
}

describe('HWP 5.0 drawing objects', () => {
  it('decodes a polygon with its rendering matrix, outline and no fill', () => {
    const shape = decodeGso(
      fullComponent('$pol', { ow: 3344, oh: 2925, cw: 3300, ch: 2886, line: [0x000000, 33, 1] }),
      TAG.SHAPE_COMPONENT_POLYGON,
      polygonRecord(ARROW),
    );
    expect(shape).toMatchObject({ shapeType: 'polygon', width: 3300, height: 2886, placement: 'inline' });
    const [item] = shape.drawing!;
    expect(item.fill).toBeUndefined();
    expect(item.stroke).toEqual({ color: '#000000', width: 33, lineType: 'solid' });
    // Original → displayed: the tip (3344, 1462) lands on the right edge.
    expect(item.path[0]).toEqual(['M', 2210 * (3300 / 3344), 0]);
    const tip = item.path[6];
    expect(tip[0]).toBe('L');
    expect(tip[1]).toBeCloseTo(3300);
    expect(tip[2]).toBeCloseTo(1462 * (2886 / 2925));
    // Last point repeats the first: closed.
    expect(item.path.at(-1)).toEqual(['Z']);
  });

  it('decodes a filled rectangle with a dashed outline and arrowless attribute bits', () => {
    const rect = new W().u8(0).i32(0).i32(0).i32(1000).i32(0).i32(1000).i32(500).i32(0).i32(500).done();
    const shape = decodeGso(
      fullComponent('$rec', { ow: 1000, oh: 500, cw: 2000, ch: 1000, line: [0x0000ff, 50, 2], fill: 0x00ff00 }),
      TAG.SHAPE_COMPONENT_RECTANGLE,
      rect,
    );
    expect(shape.drawing).toEqual([
      {
        path: [['M', 0, 0], ['L', 2000, 0], ['L', 2000, 1000], ['L', 0, 1000], ['Z']],
        fill: '#00ff00',
        stroke: { color: '#ff0000', width: 50, lineType: 'dash' },
      },
    ]);
  });

  it('leaves invisible shapes without geometry and bounds hostile point counts', () => {
    const invisible = decodeGso(
      fullComponent('$pol', { ow: 3344, oh: 2925, cw: 3300, ch: 2886 }),
      TAG.SHAPE_COMPONENT_POLYGON,
      polygonRecord(ARROW),
    );
    expect(invisible.drawing).toBeUndefined();
    const hostile = decodeGso(
      fullComponent('$pol', { ow: 3344, oh: 2925, cw: 3300, ch: 2886, line: [0, 0, 1] }),
      TAG.SHAPE_COMPONENT_POLYGON,
      // Claims a billion points but carries two.
      new W().i32(1e9).i32(0).i32(0).i32(10).i32(10).done(),
    );
    expect(hostile.drawing?.[0].path).toEqual([['M', 0, 0], ['L', 10 * (3300 / 3344), 10 * (2886 / 2925)]]);
  });
});

describe('HWPX drawing objects', () => {
  it('decodes a polygon with renderingInfo, lineShape and fillBrush', async () => {
    const pts = ARROW.map(([x, y]) => `<hc:pt x="${x}" y="${y}"/>`).join('');
    const xml = `<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:polygon id="7">
      <hp:orgSz width="3344" height="2925"/><hp:curSz width="3300" height="2886"/>
      <hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>
        <hc:scaMatrix e1="0.5" e2="0" e3="0" e4="0" e5="0.5" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>
      <hp:lineShape color="#336699" width="84" style="SOLID" headStyle="NORMAL" tailStyle="ARROW" tailSz="MEDIUM_MEDIUM" tailfill="1"/>
      <hc:fillBrush><hc:winBrush faceColor="#FFEECC" hatchColor="#000000" alpha="0"/></hc:fillBrush>
      ${pts}<hp:sz width="1672" height="1462"/><hp:pos treatAsChar="1"/></hp:polygon></hp:run></hp:p>`;
    const ctx = createHwpReadContext();
    const doc = await readHwpx(await createHwpx({ sections: [xml] }), ctx);
    const shape = onlyShape(doc.sections[0].paragraphs[0].inlines);
    const [item] = shape.drawing!;
    expect(item.fill).toBe('#ffeecc');
    // The tail arrow is kept, but the mapper only draws it on open paths.
    expect(item.stroke).toMatchObject({ color: '#336699', width: 84, lineType: 'solid', endArrow: { style: 'arrow', size: 4 } });
    expect(item.path[6]).toEqual(['L', 1672, 731]);
  });

  it('decodes a horizontal line whose vertical scale is zero', async () => {
    const xml = `<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:line id="8">
      <hp:orgSz width="100" height="100"/><hp:curSz width="5000" height="0"/>
      <hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>
        <hc:scaMatrix e1="50" e2="0" e3="0" e4="0" e5="0" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>
      <hp:lineShape color="#000000" width="56" style="DOT"/>
      <hc:startPt x="0" y="0"/><hc:endPt x="100" y="100"/><hp:sz width="5000" height="0"/><hp:pos treatAsChar="0"/></hp:line></hp:run></hp:p>`;
    const ctx = createHwpReadContext();
    const doc = await readHwpx(await createHwpx({ sections: [xml] }), ctx);
    expect(onlyShape(doc.sections[0].paragraphs[0].inlines).drawing).toEqual([
      { path: [['M', 0, 0], ['L', 5000, 0]], stroke: { color: '#000000', width: 56, lineType: 'dash' } },
    ]);
  });
});

const ARROW_ITEM: HwpDrawItem = {
  path: [...ARROW.map(([x, y], i): HwpDrawItem['path'][number] => [i === 0 ? 'M' : 'L', x, y]), ['Z']],
  stroke: { color: '#000000', width: 0, lineType: 'solid' },
};

describe('drawingToEmf', () => {
  it('encodes a metafile the EMF player draws at the displayed size', () => {
    const emf = drawingToEmf([ARROW_ITEM], { width: 3344, height: 2925 })!;
    const list = parseEmf(emf.bytes)!;
    expect(list.commands).toHaveLength(1);
    const [cmd] = list.commands;
    expect(cmd).toMatchObject({ kind: 'path', stroke: { color: '#000000' } });
    expect(cmd.kind === 'path' && cmd.fill).toBeFalsy();
    // Half the thinnest line (37.5 HWPUNIT) of overhang on each side.
    expect(emf.width).toBe(3344 + 76);
    expect(list.naturalSize!.width).toBeCloseTo(emf.width / 75, 1);
  });

  it('adds arrowheads to open lines and returns nothing for an empty drawing', () => {
    const line: HwpDrawItem = {
      path: [['M', 0, 500], ['L', 7500, 500]],
      stroke: { color: '#ff0000', width: 75, lineType: 'dash', endArrow: { style: 'arrow', filled: true, size: 4 } },
    };
    const list = parseEmf(drawingToEmf([line], { width: 7500, height: 1000 })!.bytes)!;
    expect(list.commands).toHaveLength(2);
    expect(list.commands[0]).toMatchObject({ stroke: { dash: expect.any(Array) } });
    expect(list.commands[1]).toMatchObject({ fill: { color: '#ff0000' } });
    expect(drawingToEmf([{ path: [['M', 0, 0]] }])).toBeUndefined();
  });
});

describe('mapper: drawing objects', () => {
  const arrowDoc = () =>
    makeDoc({
      sections: [
        section([
          para([
            text('as-is'),
            control({ kind: 'shape', shapeType: 'polygon', width: 3344, height: 2925, placement: 'inline', drawing: [ARROW_ITEM] }),
            text('to-be'),
          ]),
        ]),
      ],
    });

  it('rasterizes a shape through convertImage into an inline image', async () => {
    const convertImage = vi.fn(async () => ({ bytes: PNG_BYTES, mime: 'image/png' }));
    const uploads: string[] = [];
    const { doc, report } = await run(arrowDoc(), {
      convertImage,
      imageUploader: async (_blob, name) => {
        uploads.push(name);
        return 'https://img/arrow';
      },
    });
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/emf');
    expect(uploads).toEqual(['_shape-1.png']);
    expect(blockText(doc.blocks[0])).toBe('as-is\uFFFCto-be');
    const image = doc.blocks[0].inlines.find((i) => i.style.image)!.style.image!;
    expect(image).toMatchObject({ src: 'https://img/arrow', width: 46, height: 40 });
    expect(report.shapes).toBe(0);
    expect(report.unsupportedImages).toBe(0);
  });

  it('rasterizes a group of simple shapes as one image, and counts a shape it cannot draw', async () => {
    const convertImage = vi.fn(async () => ({ bytes: PNG_BYTES, mime: 'image/png' }));
    const member = (dx: number): HwpShape => ({
      kind: 'shape', shapeType: 'polygon', width: 1, height: 1, placement: 'floating',
      drawing: [{ ...ARROW_ITEM, path: ARROW_ITEM.path.map((op) => (op[0] === 'Z' ? op : [op[0], op[1] + dx, op[2]] as typeof op)) }],
    });
    const ir = makeDoc({
      sections: [
        section([
          para([
            control({ kind: 'shape', shapeType: 'container', width: 8000, height: 3000, placement: 'floating', children: [member(0), member(4000)] }),
          ]),
        ]),
      ],
    });
    const { doc, report } = await run(ir, { convertImage, imageUploader: async () => 'https://img/group' });
    expect(convertImage).toHaveBeenCalledTimes(1);
    expect(doc.blocks[0].inlines.filter((i) => i.style.image)).toHaveLength(1);
    expect(report.floatingObjectsInlined).toBe(1);

    // No converter (the CLI): the shape is a dropped shape, not an unsupported image.
    const cli = await run(arrowDoc(), { imageUploader: async () => 'https://img/x' });
    expect(blockText(cli.doc.blocks[0])).toBe('as-isto-be');
    expect(cli.report.shapes).toBe(1);
    expect(cli.report.unsupportedImages).toBe(0);
  });
});
