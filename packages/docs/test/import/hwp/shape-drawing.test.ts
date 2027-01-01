// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { parseSection } from '../../../src/import/hwp/hwp5/bodytext.js';
import { readHwpx } from '../../../src/import/hwp/hwpx/index.js';
import { createHwpReadContext } from '../../../src/import/hwp/index.js';
import type { HwpDrawItem, HwpInline, HwpPathOp, HwpShape } from '../../../src/import/hwp/ir.js';
import { parseEmf } from '../../../src/import/hwp/metafile/emf.js';
import { drawingToEmf } from '../../../src/import/hwp/shape-emf.js';
import { TAG, W, commonAttr, ctrl, makeCtx, para as hwp5Para, rec, toTree } from './helpers/hwp5-body-builder.js';
import { createHwpx } from './helpers/hwpx-builder.js';
import { DEFAULT_HWP_LIMITS } from '../../../src/import/hwp/limits.js';
import { PNG_BYTES, bin, blockText, control, makeDoc, para, run, section, text } from './map-fixtures.js';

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
  o: {
    ow: number;
    oh: number;
    cw: number;
    ch: number;
    line?: [number, number, number];
    fill?: number;
    /** Raw fill block (표 30) in place of `fill`; may be truncated. */
    fillBytes?: Uint8Array;
    /** A grouped child stores its control id once. */
    child?: boolean;
    tx?: number;
    ty?: number;
  },
): Uint8Array {
  const w = new W().id(id);
  if (!o.child) w.id(id);
  const head = w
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
    1, 0, o.tx ?? 0, 0, 1, o.ty ?? 0, // translation
    o.cw / o.ow, 0, 0, 0, o.ch / o.oh, 0, // scale
    1, 0, 0, 0, 1, 0, // rotation
  ]);
  const [color, width, attr] = o.line ?? [0, 0, 0];
  const line = new W().u32(color).i32(width).u32(attr).u8(0).done();
  const fill =
    o.fillBytes ??
    (o.fill === undefined ? new W().u32(0).u32(0).done() : new W().u32(1).u32(o.fill).u32(0).i32(-1).u32(0).done());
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
    expect(uploads).toEqual(['shape-1.png']);
    expect(blockText(doc.blocks[0])).toBe('as-is\uFFFCto-be');
    const image = doc.blocks[0].inlines.find((i) => i.style.image)!.style.image!;
    // Its own size: the outline makes the picture 46 × 40, for which a line has no room in Hangul.
    expect(image).toMatchObject({ src: 'https://img/arrow', width: 45, height: 39 });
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

function rectRecord(w: number, h: number): Uint8Array {
  return new W().u8(0).i32(0).i32(0).i32(w).i32(0).i32(w).i32(h).i32(0).i32(h).done();
}

function gsoShape(component: Uint8Array, children: ReturnType<typeof rec>[], width: number, height: number): HwpShape {
  const ctx = makeCtx();
  const gso = ctrl('gso ', commonAttr({ treatAsChar: true, width, height }).done(), [
    rec(TAG.SHAPE_COMPONENT, component, children),
  ]);
  const sec = parseSection(toTree([hwp5Para([{ ctrl: 11, id: 'gso ' }], { controls: [gso] })], ctx), ctx);
  return onlyShape(sec.paragraphs[0].inlines);
}

describe('HWP 5.0 fill and group details', () => {
  const rect = (fillBytes: Uint8Array) =>
    decodeGso(
      fullComponent('$rec', { ow: 1000, oh: 500, cw: 1000, ch: 500, line: [0, 10, 1], fillBytes }),
      TAG.SHAPE_COMPONENT_RECTANGLE,
      rectRecord(1000, 500),
    ).drawing![0];

  it('reads no fill from a truncated fill block instead of opaque black', () => {
    // Solid flag, then the record ends before the colour.
    expect(rect(new W().u32(1).done()).fill).toBeUndefined();
    // Solid colour present but the pattern fields cut short.
    expect(rect(new W().u32(1).u32(0x0000ff).done()).fill).toBeUndefined();
    // Gradient flag with its header cut short.
    expect(rect(new W().u32(4).u8(0).u32(0).done()).fill).toBeUndefined();
    // Gradient that claims colours it does not carry.
    expect(rect(new W().u32(4).u8(1).zeros(16).u32(2).done()).fill).toBeUndefined();
    // The outline is unaffected.
    expect(rect(new W().u32(1).done()).stroke).toMatchObject({ color: '#000000', width: 10 });
  });

  it("takes a gradient's first colour, skipping positions past two stops", () => {
    const twoStops = new W().u32(4).u8(1).zeros(16).u32(2).u32(0x0000ff).u32(0xff0000).done();
    expect(rect(twoStops).fill).toBe('#ff0000');
    const threeStops = new W().u32(4).u8(1).zeros(16).u32(3).i32(0).i32(50).i32(100).u32(0x00ff00).u32(0).u32(0).done();
    expect(rect(threeStops).fill).toBe('#00ff00');
    // A solid colour wins over the gradient.
    const both = new W().u32(5).u32(0x123456).u32(0).i32(-1).u8(1).zeros(16).u32(2).u32(0x0000ff).u32(0).done();
    expect(rect(both).fill).toBe('#563412');
  });

  it("draws a resized group's members with their own matrices (no second container scale)", () => {
    // The group was drawn at 2000×1000 and resized to 4000×2000. Hangul
    // folds that resize into each member's matrix (rhwp shape_layout.rs:
    // members use only their own render matrix, offset by the group
    // origin), so the container's matrix must not be applied again.
    const member = (tx: number) =>
      rec(TAG.SHAPE_COMPONENT, fullComponent('$rec', { ow: 1000, oh: 1000, cw: 2000, ch: 2000, child: true, tx, line: [0, 10, 1] }), [
        rec(TAG.SHAPE_COMPONENT_RECTANGLE, rectRecord(1000, 1000)),
      ]);
    const group = gsoShape(fullComponent('$con', { ow: 2000, oh: 1000, cw: 4000, ch: 2000 }), [member(0), member(2000)], 4000, 2000);
    expect(group).toMatchObject({ shapeType: 'container', width: 4000, height: 2000 });
    expect(group.children).toMatchObject([0, 2000].map((x) => ({ offset: [x, 0], width: 2000, height: 2000 })));
    const paths = group.children!.map((c) => (c.kind === 'shape' ? c.drawing![0].path : []));
    expect(paths).toEqual([
      [['M', 0, 0], ['L', 2000, 0], ['L', 2000, 2000], ['L', 0, 2000], ['Z']],
      [['M', 2000, 0], ['L', 4000, 0], ['L', 4000, 2000], ['L', 2000, 2000], ['Z']],
    ]);
  });
});

describe('HWPX fill and group details', () => {
  const read = async (xml: string) => {
    const doc = await readHwpx(await createHwpx({ sections: [xml] }), createHwpReadContext());
    return onlyShape(doc.sections[0].paragraphs[0].inlines);
  };
  const rectXml = (inner: string, tx = 0) => `<hp:rect id="2" ratio="0">
      <hp:orgSz width="1000" height="1000"/><hp:curSz width="2000" height="2000"/>
      <hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="${tx}" e4="0" e5="1" e6="0"/>
        <hc:scaMatrix e1="2" e2="0" e3="0" e4="0" e5="2" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>
      <hp:lineShape color="#000000" width="10" style="SOLID"/>${inner}
      <hc:pt0 x="0" y="0"/><hc:pt1 x="1000" y="0"/><hc:pt2 x="1000" y="1000"/><hc:pt3 x="0" y="1000"/>
      <hp:sz width="2000" height="2000"/><hp:pos treatAsChar="1"/></hp:rect>`;
  const wrap = (body: string) => `<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0">${body}</hp:run></hp:p>`;

  it("fills with a gradation's first colour when there is no face colour", async () => {
    const shape = await read(
      wrap(rectXml('<hc:fillBrush><hc:gradation type="LINEAR" angle="0"><hc:color value="#3366FF"/><hc:color value="#FFFFFF"/></hc:gradation></hc:fillBrush>')),
    );
    expect(shape.drawing![0].fill).toBe('#3366ff');
  });

  it("draws a resized container's members with their own matrices", async () => {
    const shape = await read(
      wrap(`<hp:container id="1"><hp:sz width="4000" height="2000"/><hp:pos treatAsChar="1"/>
        <hp:orgSz width="2000" height="1000"/><hp:curSz width="4000" height="2000"/>
        <hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/>
          <hc:scaMatrix e1="2" e2="0" e3="0" e4="0" e5="2" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>
        ${rectXml('')}${rectXml('', 2000)}</hp:container>`),
    );
    expect(shape).toMatchObject({ shapeType: 'container', width: 4000, height: 2000 });
    const paths = shape.children!.map((c) => (c.kind === 'shape' ? c.drawing![0].path : []));
    expect(paths).toEqual([
      [['M', 0, 0], ['L', 2000, 0], ['L', 2000, 2000], ['L', 0, 2000], ['Z']],
      [['M', 2000, 0], ['L', 4000, 0], ['L', 4000, 2000], ['L', 2000, 2000], ['Z']],
    ]);
  });
});

describe('drawingToEmf arrowheads', () => {
  const line = (stroke: Partial<HwpDrawItem['stroke']>, path: HwpDrawItem['path'] = [['M', 0, 500], ['L', 7500, 500]]): HwpDrawItem => ({
    path,
    stroke: { color: '#ff0000', width: 75, lineType: 'solid', ...stroke },
  });
  const commands = (item: HwpDrawItem) => parseEmf(drawingToEmf([item])!.bytes)!.commands;

  it('draws spear heads open, filled heads filled and unfilled heads stroked only', () => {
    const cmds = commands(
      line({ startArrow: { style: 'spear', filled: true, size: 4 }, endArrow: { style: 'diamond', filled: true, size: 4 } }),
    );
    expect(cmds).toHaveLength(3);
    expect(cmds[1].kind === 'path' && cmds[1].fill).toBeFalsy();
    expect(cmds[2]).toMatchObject({ fill: { color: '#ff0000' } });
    for (const style of ['concave', 'square', 'circle', 'diamond'] as const) {
      const [, head] = commands(line({ endArrow: { style, filled: false, size: 4 } }));
      expect(head).toMatchObject({ kind: 'path', stroke: { color: '#ff0000' } });
      expect(head.kind === 'path' && head.fill).toBeFalsy();
    }
  });

  it('sizes heads from max(line width, 3.84 px): length by size ÷ 3, width by size mod 3', () => {
    // unit = max(75, 3.84 × 75) = 288 HWPUNIT; pad = 37.5 (thinnest half line).
    // Size 4: half-width = 288 × (2 + 2·1) / 2 = 576 → height 2 × (576 + 37.5).
    expect(drawingToEmf([line({ endArrow: { style: 'arrow', filled: true, size: 4 } })])!.height).toBe(1228);
    // Size 0: half-width 288.
    expect(drawingToEmf([line({ endArrow: { style: 'arrow', filled: true, size: 0 } })])!.height).toBe(652);
    // Size 6 on a 100-long line: length 288 × (2 + 2·2) = 1728 overhangs the
    // start by 1628, half-width stays 288.
    const short = drawingToEmf([line({ endArrow: { style: 'square', filled: true, size: 6 } }, [['M', 0, 500], ['L', 100, 500]])])!;
    expect(short.width).toBe(1666 + 138);
    expect(short.height).toBe(652);
  });

  it('adds start heads, and none on closed paths', () => {
    expect(commands(line({ startArrow: { style: 'circle', filled: true, size: 4 } }))).toHaveLength(2);
    const closed = line({ endArrow: { style: 'arrow', filled: true, size: 4 } }, [['M', 0, 0], ['L', 100, 0], ['L', 100, 100], ['Z']]);
    expect(commands(closed)).toHaveLength(1);
  });
});

describe('mapper: drawing limits and accounting', () => {
  const shape = (width: number, drawing: HwpDrawItem[] = [ARROW_ITEM]): HwpShape => ({
    kind: 'shape', shapeType: 'polygon', width, height: 2925, placement: 'inline', drawing,
  });
  const group = (children: HwpShape[]): HwpShape => ({
    kind: 'shape', shapeType: 'container', width: 8000, height: 3000, placement: 'inline', children,
  });
  const docOf = (...shapes: HwpShape[]) => makeDoc({ sections: [section([para(shapes.map((s) => control(s)))])] });
  const converter = () => vi.fn(async () => ({ bytes: PNG_BYTES, mime: 'image/png' }));

  it('rasterizes at most maxDrawings distinct drawings and shares identical ones', async () => {
    const convertImage = converter();
    let n = 0;
    const { doc, report } = await run(docOf(shape(3344), shape(5000), shape(3344), shape(6000)), {
      convertImage,
      imageUploader: async () => `https://img/${++n}`,
      limits: { ...DEFAULT_HWP_LIMITS, maxDrawings: 2 },
    });
    // The duplicate reuses the first picture; the third distinct one is dropped.
    expect(convertImage).toHaveBeenCalledTimes(2);
    const srcs = doc.blocks[0].inlines.filter((i) => i.style.image).map((i) => i.style.image!.src);
    expect(srcs).toEqual(['https://img/1', 'https://img/2', 'https://img/1']);
    expect(report.shapes).toBe(1);
  });

  it('keeps at most maxDrawingBytes of encoded drawings', async () => {
    const convertImage = converter();
    const { report } = await run(docOf(shape(3344), shape(5000)), {
      convertImage,
      imageUploader: async () => 'u',
      limits: { ...DEFAULT_HWP_LIMITS, maxDrawingBytes: 1 },
    });
    // Neither encoding fits a one-byte budget, so both are reported dropped.
    expect(convertImage).not.toHaveBeenCalled();
    expect(report.shapes).toBe(2);
  });

  it('keeps at most maxDrawingPixels of displayed drawing area', async () => {
    const convertImage = converter();
    const { report } = await run(docOf(shape(3344), shape(5000)), {
      convertImage,
      imageUploader: async () => 'u',
      limits: { ...DEFAULT_HWP_LIMITS, maxDrawingPixels: 1 },
    });
    expect(convertImage).not.toHaveBeenCalled();
    expect(report.shapes).toBe(2);
  });

  it('skips drawings over maxDrawingPoints, drawing a too-large group member by member', async () => {
    const convertImage = converter();
    const limits = { ...DEFAULT_HWP_LIMITS, maxDrawingPoints: 10 };
    // The arrow has 8 points: two exceed the cap together but not alone.
    const grouped = await run(docOf(group([shape(1), shape(2, [{ ...ARROW_ITEM, fill: '#00ff00' }])])), {
      convertImage, imageUploader: async () => 'u', limits,
    });
    expect(convertImage).toHaveBeenCalledTimes(2);
    expect(grouped.report.shapes).toBe(0);
    const single = await run(docOf(shape(3344)), {
      convertImage, imageUploader: async () => 'u', limits: { ...limits, maxDrawingPoints: 7 },
    });
    expect(convertImage).toHaveBeenCalledTimes(2);
    expect(single.report.shapes).toBe(1);
  });

  it('counts every member of a group picture that fails to render', async () => {
    const { report } = await run(docOf(group([group([shape(1), shape(2)]), shape(3)])), {
      convertImage: async () => undefined,
      imageUploader: async () => 'u',
    });
    expect(report.shapes).toBe(3);
    expect(report.unsupportedImages).toBe(0);
  });

  it('keeps drawings out of the bin-id namespace and reports one progress run', async () => {
    // A hostile manifest may name a bin item like a synthetic drawing id.
    const convertImage = converter();
    const uploads: string[] = [];
    const progress = vi.fn();
    const ir = makeDoc({
      binData: new Map([['shape-1', bin(PNG_BYTES)], ['#shape-1', bin(PNG_BYTES)]]),
      sections: [
        section([
          para([
            control({ kind: 'picture', binDataId: 'shape-1', width: 7500, height: 7500, placement: 'inline' }),
            control(shape(3344)),
            control({ kind: 'picture', binDataId: '#shape-1', width: 7500, height: 7500, placement: 'inline' }),
          ]),
        ]),
      ],
    });
    const { doc } = await run(ir, {
      convertImage,
      onProgress: progress,
      imageUploader: async (blob, name) => {
        uploads.push(`${name}:${blob.type}`);
        return `https://img/${uploads.length}`;
      },
    });
    // Both pictures upload their own PNG; the shape goes through the converter.
    expect(convertImage).toHaveBeenCalledTimes(1);
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/emf');
    const srcs = doc.blocks[0].inlines.filter((i) => i.style.image).map((i) => i.style.image!.src);
    expect(srcs).toEqual(['https://img/1', 'https://img/3', 'https://img/2']);
    expect(progress.mock.calls).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]]);
  });
});

/**
 * Line, ellipse, arc and curve primitives, decoded from real records and
 * elements. Every shape is stored in source space and placed by the same
 * matrix — scale (2, 1) then translate (100, 50) — so the expected paths
 * are the source points pushed through `place`.
 */
describe('drawing primitives: line, ellipse, arc, curve', () => {
  const place = ([x, y]: [number, number]): [number, number] => [2 * x + 100, y + 50];
  const M = (p: [number, number]): HwpPathOp => ['M', ...place(p)];
  const L = (p: [number, number]): HwpPathOp => ['L', ...place(p)];
  const C = (a: [number, number], b: [number, number], c: [number, number]): HwpPathOp => [
    'C', ...place(a), ...place(b), ...place(c),
  ];
  const STROKE = { color: '#000000', width: 20, lineType: 'solid' };

  function expectPath(actual: HwpPathOp[] | undefined, expected: HwpPathOp[]): void {
    expect(actual?.map((op) => op[0])).toEqual(expected.map((op) => op[0]));
    actual!.forEach((op, i) => {
      for (let j = 1; j < op.length; j++) expect(op[j] as number).toBeCloseTo(expected[i][j] as number, 6);
    });
  }

  // A 1000×600 box: centre mid, axis1 right, axis2 top.
  const CENTER: [number, number] = [500, 300];
  const AX1: [number, number] = [1000, 300];
  const AX2: [number, number] = [500, 0];
  const K = 0.5522847498307936;
  // Quarter from axis1 to axis2.
  const QUARTER = C([1000, 300 - 300 * K], [500 + 500 * K, 0], [500, 0]);
  const ELLIPSE: HwpPathOp[] = [
    M(AX1),
    QUARTER,
    C([500 - 500 * K, 0], [0, 300 - 300 * K], [0, 300]),
    C([0, 300 + 300 * K], [500 - 500 * K, 600], [500, 600]),
    C([500 + 500 * K, 600], [1000, 300 + 300 * K], AX1),
    ['Z'],
  ];
  const ARCS: [number, string, HwpPathOp[]][] = [
    [0, 'NORMAL', [M(AX1), QUARTER]],
    [1, 'PIE', [M(AX1), QUARTER, L(CENTER), ['Z']]],
    [2, 'CHORD', [M(AX1), QUARTER, ['Z']]],
  ];
  // Curved, straight, curved: smoothing restarts after the straight piece.
  const CURVE_POINTS: [number, number][] = [[0, 0], [600, 0], [600, 600], [0, 600]];
  const CURVE_TYPES = [1, 0, 1];
  const CURVE: HwpPathOp[] = [
    M([0, 0]),
    // b = end − (p2 − start)/6; a = mid(start, b)
    C([250, -50], [500, -100], [600, 0]),
    L([600, 600]),
    // Last, no previous end: a = start + (end − p1)/6; b = mid(a, end)
    C([500, 700], [250, 650], [0, 600]),
  ];

  describe('HWP 5.0 records', () => {
    const component = (id: string, ow: number, oh: number, fill?: number) =>
      fullComponent(id, { ow, oh, cw: 2 * ow, ch: oh, tx: 100, ty: 50, line: [0, 20, 1], fill });
    const pts = (w: W, ...points: [number, number][]) => {
      for (const [x, y] of points) w.i32(x).i32(y);
      return w;
    };

    it('decodes a line (start, end, attribute) and never fills it', () => {
      // 표 92: start x/y, end x/y, then the u16 "started right or bottom" flag.
      const shape = decodeGso(
        component('$lin', 1000, 600, 0x00ff00),
        TAG.SHAPE_COMPONENT_LINE,
        pts(new W(), [0, 600], [1000, 0]).u16(0).done(),
      );
      expect(shape.shapeType).toBe('line');
      expect(shape.drawing).toEqual([{ path: [M([0, 600]), L([1000, 0])], stroke: STROKE }]);
    });

    it('starts a line flagged as reversed at its end, so an arrow points the right way', () => {
      // The reservist treatment claim: "지급 통지" runs from right to left.
      const shape = decodeGso(
        component('$lin', 1000, 600),
        TAG.SHAPE_COMPONENT_LINE,
        pts(new W(), [0, 0], [1000, 600]).i32(1).done(),
      );
      expect(shape.drawing![0].path).toEqual([M([1000, 600]), L([0, 0])]);
    });

    /** A connector: kind, subject ids and indexes, then points of x, y and a u16 type. */
    const connector = (kind: number, points: [number, number][], count = points.length) => {
      const w = pts(new W(), points[0], points[points.length - 1]).u32(kind).zeros(16).u32(count);
      for (const [x, y] of points) w.i32(x).i32(y).u16(2);
      return w.u32(0).done();
    };
    const ELBOW: [number, number][] = [[1000, 0], [500, 0], [500, 600], [0, 600]];

    it('draws an elbow connector through its corners', () => {
      const shape = decodeGso(component('$col', 1000, 600), TAG.SHAPE_COMPONENT_LINE, connector(4, ELBOW));
      expect(shape.drawing![0].path).toEqual([M(ELBOW[0]), L(ELBOW[1]), L(ELBOW[2]), L(ELBOW[3])]);
    });

    it('draws a straight connector, or one whose points are cut off, from end to end', () => {
      const straight = decodeGso(component('$col', 1000, 600), TAG.SHAPE_COMPONENT_LINE, connector(1, ELBOW));
      expect(straight.drawing![0].path).toEqual([M(ELBOW[0]), L(ELBOW[3])]);
      const cut = decodeGso(component('$col', 1000, 600), TAG.SHAPE_COMPONENT_LINE, connector(4, ELBOW, 1e9));
      expect(cut.drawing![0].path).toEqual([M(ELBOW[0]), L(ELBOW[3])]);
    });

    it('decodes an ellipse (attribute, centre, two axes, arc points) with its fill', () => {
      // 표 96: attr, centre, axis1, axis2, then start1/end1/start2/end2.
      const data = pts(new W().u32(0), CENTER, AX1, AX2, [0, 0], [0, 0], [0, 0], [0, 0]).done();
      const shape = decodeGso(component('$ell', 1000, 600, 0x00ff00), TAG.SHAPE_COMPONENT_ELLIPSE, data);
      expect(shape.shapeType).toBe('ellipse');
      const [item] = shape.drawing!;
      expectPath(item.path, ELLIPSE);
      expect(item).toMatchObject({ fill: '#00ff00', stroke: STROKE });
    });

    it.each(ARCS)('decodes an arc of type %i (%s)', (type, _name, expected) => {
      // 표 98: u8 arc type, centre, axis1, axis2.
      const data = pts(new W().u8(type), CENTER, AX1, AX2).done();
      const shape = decodeGso(component('$arc', 1000, 600), TAG.SHAPE_COMPONENT_ARC, data);
      expect(shape.shapeType).toBe('arc');
      expectPath(shape.drawing![0].path, expected);
    });

    it('decodes a curve (count, points, segment types) with mixed segments', () => {
      // 표 100: i32 count, the points, count − 1 u8 segment types, 4 trailing bytes.
      const w = pts(new W().i32(CURVE_POINTS.length), ...CURVE_POINTS);
      for (const t of CURVE_TYPES) w.u8(t);
      const shape = decodeGso(component('$cur', 600, 600), TAG.SHAPE_COMPONENT_CURVE, w.u32(0).done());
      expect(shape.shapeType).toBe('curve');
      expectPath(shape.drawing![0].path, CURVE);
    });
  });

  describe('HWPX elements', () => {
    const read = async (el: string, ow: number, oh: number, body: string, attrs = '') => {
      const xml = `<hp:p paraPrIDRef="0" styleIDRef="0"><hp:run charPrIDRef="0"><hp:${el} id="9"${attrs}>
        <hp:orgSz width="${ow}" height="${oh}"/><hp:curSz width="${2 * ow}" height="${oh}"/>
        <hp:renderingInfo><hc:transMatrix e1="1" e2="0" e3="100" e4="0" e5="1" e6="50"/>
          <hc:scaMatrix e1="2" e2="0" e3="0" e4="0" e5="1" e6="0"/><hc:rotMatrix e1="1" e2="0" e3="0" e4="0" e5="1" e6="0"/></hp:renderingInfo>
        <hp:lineShape color="#000000" width="20" style="SOLID"/>
        <hc:fillBrush><hc:winBrush faceColor="#00FF00" hatchColor="#000000" alpha="0"/></hc:fillBrush>
        ${body}<hp:sz width="${2 * ow}" height="${oh}"/><hp:pos treatAsChar="1"/></hp:${el}></hp:run></hp:p>`;
      const doc = await readHwpx(await createHwpx({ sections: [xml] }), createHwpReadContext());
      return onlyShape(doc.sections[0].paragraphs[0].inlines);
    };
    const xy = (name: string, [x, y]: [number, number]) => `<hc:${name} x="${x}" y="${y}"/>`;
    const axes = xy('center', CENTER) + xy('ax1', AX1) + xy('ax2', AX2);

    it('decodes hp:line from startPt / endPt and never fills it', async () => {
      const shape = await read('line', 1000, 600, xy('startPt', [0, 600]) + xy('endPt', [1000, 0]));
      expect(shape.drawing).toEqual([{ path: [M([0, 600]), L([1000, 0])], stroke: STROKE }]);
    });

    it('reverses a flagged hp:line and bends an elbow hp:connectLine at its points', async () => {
      const ends = xy('startPt', [0, 0]) + xy('endPt', [1000, 600]);
      const line = await read('line', 1000, 600, ends, ' isReverseHV="1"');
      expect(line.drawing![0].path).toEqual([M([1000, 600]), L([0, 0])]);
      const corners: [number, number][] = [[0, 0], [500, 0], [500, 600], [1000, 600]];
      const points = `<hp:controlPoints>${corners.map(([x, y]) => `<hp:point x="${x}" y="${y}" type="2"/>`).join('')}</hp:controlPoints>`;
      const elbow = await read('connectLine', 1000, 600, ends + points, ' type="STROKE_ONEWAY"');
      expect(elbow.drawing![0].path).toEqual([M(corners[0]), L(corners[1]), L(corners[2]), L(corners[3])]);
      const straight = await read('connectLine', 1000, 600, ends + points, ' type="STRAIGHT_ONEWAY"');
      expect(straight.drawing![0].path).toEqual([M([0, 0]), L([1000, 600])]);
    });

    it('decodes hp:ellipse from center / ax1 / ax2 with its fill', async () => {
      const shape = await read('ellipse', 1000, 600, axes + xy('start1', [0, 0]) + xy('end1', [0, 0]));
      const [item] = shape.drawing!;
      expectPath(item.path, ELLIPSE);
      expect(item).toMatchObject({ fill: '#00ff00', stroke: STROKE });
    });

    it.each(ARCS)('decodes hp:arc of type %i (type="%s")', async (_type, name, expected) => {
      const shape = await read('arc', 1000, 600, axes, ` type="${name}"`);
      expectPath(shape.drawing![0].path, expected);
    });

    it('decodes hp:curve from its seg chain with mixed segment types', async () => {
      const segs = CURVE_TYPES.map((t, i) => {
        const [[x1, y1], [x2, y2]] = [CURVE_POINTS[i], CURVE_POINTS[i + 1]];
        return `<hp:seg type="${t === 1 ? 'CURVE' : 'LINE'}" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/>`;
      }).join('');
      const shape = await read('curve', 600, 600, segs);
      expectPath(shape.drawing![0].path, CURVE);
    });
  });
});
