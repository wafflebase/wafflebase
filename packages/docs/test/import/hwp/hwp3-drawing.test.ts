import { describe, it, expect, vi } from 'vitest';
import { readHwp3 } from '../../../src/import/hwp/hwp3/index.js';
import { createHwpReadContext, HwpImporter, HwpImportError } from '../../../src/import/hwp/index.js';
import type { HwpLimits } from '../../../src/import/hwp/limits.js';
import type { HwpControl, HwpDocument, HwpEquation, HwpParagraph, HwpShape } from '../../../src/import/hwp/ir.js';
import { buildHwp3, type DrawObjSpec, type Hwp3Spec, type Item } from './helpers/hwp3-builder.js';

async function read(spec: Hwp3Spec): Promise<HwpDocument> {
  return readHwp3(buildHwp3(spec), createHwpReadContext());
}

function text(p: HwpParagraph): string {
  return p.inlines.map((i) => (i.kind === 'text' ? i.text : '')).join('');
}

function controls(doc: HwpDocument): HwpControl[] {
  return doc.sections[0].paragraphs.flatMap((p) =>
    p.inlines.flatMap((i) => (i.kind === 'control' ? [i.control] : [])),
  );
}

/** Kind/geometry/text outline of a shape tree, for compact assertions. */
function outline(c: HwpControl): unknown {
  if (c.kind !== 'shape') return c.kind;
  return {
    type: c.shapeType,
    size: [c.width, c.height],
    ...(c.textParagraphs ? { text: c.textParagraphs.map(text) } : {}),
    ...(c.children ? { children: c.children.map(outline) } : {}),
  };
}

async function readItems(items: Item[]): Promise<HwpControl[]> {
  return controls(await read({ paragraphs: [{ items: ['앞', ...items, '뒤'] }] }));
}

describe('readHwp3 drawing objects (picture type 3)', () => {
  it('decodes a container tree with rect, ellipse, line, polygon and text boxes', async () => {
    const doc = await read({
      paragraphs: [
        {
          items: [
            '그림',
            {
              drawing: {
                width: 3000,
                height: 2000,
                objects: [
                  {
                    type: 0,
                    width: 3000,
                    height: 2000,
                    children: [
                      { type: 2, width: 1000, height: 500 },
                      { type: 3, width: 400, height: 400 },
                      { type: 1, width: 800, height: 0 },
                      { type: 5, width: 600, height: 300, points: 4 },
                      { type: 6, width: 900, height: 300, text: [{ items: ['글상자'] }, { items: ['둘째 줄'] }] },
                      { type: 2, width: 700, height: 200, text: [{ items: ['사각형 글'] }] },
                    ],
                  },
                ],
              },
            },
            '끝',
          ],
        },
      ],
    });
    const para = doc.sections[0].paragraphs[0];
    expect(text(para)).toBe('그림끝');
    const [shape] = controls(doc);
    expect((shape as HwpShape).placement).toBe('inline');
    // The single root's own size is the picture box; children keep object sizes (hunit × 4).
    expect(outline(shape)).toEqual({
      type: 'container',
      size: [12000, 8000],
      children: [
        { type: 'rect', size: [4000, 2000] },
        { type: 'ellipse', size: [1600, 1600] },
        { type: 'line', size: [3200, 0] },
        { type: 'polygon', size: [2400, 1200] },
        { type: 'textBox', size: [3600, 1200], text: ['글상자', '둘째 줄'] },
        { type: 'rect', size: [2800, 800], text: ['사각형 글'] },
      ],
    });
  });

  it('wraps several roots in a container and walks every detail-block size', async () => {
    const objects: DrawObjSpec[] = [
      { type: 4 }, // arc
      { type: 7, points: 5 }, // curve
      { type: 8 }, // modified ellipse
      { type: 9 }, // modified arc: no detail block
      { type: 10, points: 3 }, // extended curve: 9 bytes per point
      { type: 11, points: 6 }, // closed polygon
      { type: 2, options: 1 << 18 }, // bitmap pattern block, no rotation/gradient
      { type: 6, text: [{ items: ['마지막'] }] },
    ];
    const [shape] = await readItems([{ drawing: { width: 100, height: 100, hypertext: true, objects } }]);
    expect(outline(shape)).toEqual({
      type: 'container',
      size: [400, 400],
      children: [
        { type: 'arc', size: [0, 0] },
        { type: 'curve', size: [0, 0] },
        { type: 'ellipse', size: [0, 0] },
        { type: 'arc', size: [0, 0] },
        { type: 'curve', size: [0, 0] },
        { type: 'polygon', size: [0, 0] },
        { type: 'rect', size: [0, 0] },
        { type: 'textBox', size: [0, 0], text: ['마지막'] },
      ],
    });
  });

  it('promotes a single text-box root and keeps nested containers', async () => {
    const [tb, group] = await readItems([
      { drawing: { width: 500, height: 200, objects: [{ type: 6, text: [{ items: ['단독'] }] }] } },
      {
        drawing: {
          width: 500,
          height: 500,
          objects: [{ type: 0, children: [{ type: 0, children: [{ type: 3 }] }, { type: 1 }] }],
        },
      },
    ]);
    expect(outline(tb)).toEqual({ type: 'textBox', size: [2000, 800], text: ['단독'] });
    expect(outline(group)).toEqual({
      type: 'container',
      size: [2000, 2000],
      children: [
        { type: 'container', size: [0, 0], children: [{ type: 'ellipse', size: [0, 0] }] },
        { type: 'line', size: [0, 0] },
      ],
    });
  });

  it('consumes but drops children of a non-container object', async () => {
    const [shape] = await readItems([
      {
        drawing: {
          width: 10,
          height: 10,
          objects: [{ type: 2, children: [{ type: 1 }, { type: 3 }] }, { type: 6, text: [{ items: ['뒤 형제'] }] }],
        },
      },
    ]);
    expect(outline(shape)).toEqual({
      type: 'container',
      size: [40, 40],
      children: [
        { type: 'rect', size: [0, 0] },
        { type: 'textBox', size: [0, 0], text: ['뒤 형제'] },
      ],
    });
  });

  it('falls back to an opaque drawing shape when the drawing data is truncated', async () => {
    const objects: DrawObjSpec[] = [{ type: 0, children: [{ type: 2 }, { type: 6, text: [{ items: ['잘림'] }] }] }];
    for (const truncate of [1, 20, 200]) {
      const doc = await read({
        paragraphs: [{ items: ['앞', { drawing: { width: 100, height: 50, objects, truncate } }, '뒤'] }, { items: ['다음'] }],
      });
      expect(controls(doc).map(outline)).toEqual([{ type: 'drawing', size: [400, 200] }]);
      // The surrounding stream stays aligned.
      expect(doc.sections[0].paragraphs.map(text)).toEqual(['앞뒤', '다음']);
    }
    // Garbage that is not even a frame header.
    const [shape] = await readItems([{ drawing: { width: 1, height: 1, objects: [], raw: new Uint8Array([1, 2, 3]) } }]);
    expect(outline(shape)).toEqual({ type: 'drawing', size: [4, 4] });
  });

  it('rejects a hostile container nesting depth with a limit error, without blowing the stack', async () => {
    let obj: DrawObjSpec = { type: 2 };
    for (let k = 0; k < 500; k++) obj = { type: 0, children: [obj] };
    const bytes = buildHwp3({ paragraphs: [{ items: [{ drawing: { width: 1, height: 1, objects: [obj] } }] }] });
    const err = await readHwp3(bytes, createHwpReadContext()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(HwpImportError);
    expect(err).toMatchObject({ code: 'limit' });

    // Nesting within the cap is fine.
    let ok: DrawObjSpec = { type: 3 };
    for (let k = 0; k < 4; k++) ok = { type: 0, children: [ok] };
    const doc = await readHwp3(
      buildHwp3({ paragraphs: [{ items: [{ drawing: { width: 1, height: 1, objects: [ok] } }] }] }),
      createHwpReadContext({ maxNestingDepth: 8 }),
    );
    let depth = 0;
    for (let c: HwpControl | undefined = controls(doc)[0]; c?.kind === 'shape'; c = c.children?.[0]) depth++;
    expect(depth).toBe(5);
  });
});

/** No rotation / gradient block: geometry is the object box at its position. */
const PLAIN = 0;
const ROTATION = 1 << 17;
const GRADIENT = 1 << 16;
const NO_COLOR = 0x1000_0000;

async function drawn(objects: DrawObjSpec[], limits?: Partial<HwpLimits>): Promise<HwpShape[]> {
  const bytes = buildHwp3({ paragraphs: [{ items: [{ drawing: { width: 5000, height: 5000, objects } }] }] });
  const [root] = controls(await readHwp3(bytes, createHwpReadContext(limits))) as HwpShape[];
  return root.children?.length && objects.length > 1 ? (root.children as HwpShape[]) : [root];
}

describe('readHwp3 drawing geometry and styling', () => {
  it('places a line in the picture frame, flipped by its shape info, with arrowheads', async () => {
    const [line] = await drawn([
      { type: 1, options: PLAIN, x: 10, y: 20, width: 100, height: 50, shapeInfo: 1, lineStyle: 1, lineWidth: 8, arrowStart: 2, arrowEnd: 1 },
    ]);
    expect(line.drawing).toEqual([
      {
        path: [['M', 440, 80], ['L', 40, 280]],
        stroke: {
          color: '#000000',
          width: 32,
          lineType: 'solid',
          startArrow: { style: 'spear', filled: false, size: 0 },
          endArrow: { style: 'arrow', filled: true, size: 0 },
        },
      },
    ]);
  });

  it("follows rhwp's line rules: no-colour marker, style 0 with a width, style 2 = dot", async () => {
    const [none, solid, dot, hidden] = await drawn([
      { type: 1, options: PLAIN, width: 10, height: 0, lineStyle: 1, lineWidth: 8, lineColor: NO_COLOR },
      { type: 1, options: PLAIN, width: 10, height: 0, lineStyle: 0, lineWidth: 8, lineColor: 0x0000ff },
      { type: 1, options: PLAIN, width: 10, height: 0, lineStyle: 2, lineWidth: 0 },
      { type: 1, options: PLAIN, width: 10, height: 0, lineStyle: 0, lineWidth: 0 },
    ]);
    expect(none.drawing).toBeUndefined();
    expect(solid.drawing![0].stroke).toEqual({ color: '#ff0000', width: 32, lineType: 'solid' });
    expect(dot.drawing![0].stroke).toMatchObject({ lineType: 'dot', width: 0 });
    expect(hidden.drawing).toBeUndefined();
  });

  it("reads a rectangle's no-fill marker, rounded corners, and a text box's default white face", async () => {
    const [frame, round, box] = await drawn([
      { type: 2, options: PLAIN, x: 1, y: 2, width: 100, height: 50, lineStyle: 1, fillColor: NO_COLOR },
      { type: 2, options: PLAIN | 1, width: 100, height: 50, fillColor: 0x00ff00 },
      { type: 6, options: PLAIN, width: 40, height: 20, fillColor: NO_COLOR },
    ]);
    expect(frame.drawing).toEqual([
      {
        path: [['M', 4, 8], ['L', 404, 8], ['L', 404, 208], ['L', 4, 208], ['Z']],
        stroke: { color: '#000000', width: 0, lineType: 'solid' },
      },
    ]);
    // 10 % of the shorter side rounds the corners; no line, green face.
    expect(round.drawing![0]).toMatchObject({ fill: '#00ff00' });
    expect(round.drawing![0].stroke).toBeUndefined();
    expect(round.drawing![0].path[0]).toEqual(['M', 20, 0]);
    // An empty text box is drawn as its frame; the marker is white there.
    expect(box.drawing![0]).toMatchObject({ fill: '#ffffff', path: [['M', 0, 0], ['L', 160, 0], ['L', 160, 80], ['L', 0, 80], ['Z']] });
  });

  it("fills with the mean of a gradient's colours and draws both ellipse kinds in their box", async () => {
    const [ellipse, modified] = await drawn([
      { type: 3, options: GRADIENT, width: 100, height: 50, gradient: [0xffffff, 0xf80000] },
      { type: 8, options: PLAIN, x: 5, width: 20, height: 20, fillColor: 0x123456 },
    ]);
    const e = ellipse.drawing![0];
    expect(e.fill).toBe('#8080fc'); // mean of white and #0000f8
    expect(e.path[0]).toEqual(['M', 200, 0]);
    expect(e.path).toHaveLength(6);
    expect(modified.drawing![0]).toMatchObject({ fill: '#563412' });
    expect(modified.drawing![0].path[0]).toEqual(['M', 60, 0]);
  });

  it('applies the rotation parallelogram, ignores an all-zero one, and keeps an axis-aligned line length', async () => {
    const [flipped, zero, line] = await drawn([
      // Rotated 180°: the corners run from (100, 50) back to (0, 0).
      { type: 2, options: ROTATION, x: 10, width: 100, height: 50, fillColor: 1, parallelogram: [100, 50, 0, 50, 0, 0] },
      { type: 2, options: ROTATION, width: 10, height: 10, fillColor: 1 },
      // A stale parallelogram twice the stored size: the line keeps its size.
      { type: 1, options: ROTATION, width: 100, height: 0, lineStyle: 1, parallelogram: [0, 0, 200, 0, 200, 0] },
    ]);
    expect(flipped.drawing![0].path).toEqual([['M', 440, 200], ['L', 40, 200], ['L', 40, 0], ['L', 440, 0], ['Z']]);
    expect(zero.drawing![0].path).toEqual([['M', 0, 0], ['L', 40, 0], ['L', 40, 40], ['L', 0, 40], ['Z']]);
    expect(line.drawing![0].path).toEqual([['M', 0, 0], ['L', 400, 0]]);
  });

  it('draws polygons, closed polygons and curves through their points', async () => {
    const tri: [number, number][] = [[0, 0], [100, 0], [50, 80], [0, 0]];
    const [poly, closed, curve, extended, arc] = await drawn([
      { type: 5, options: PLAIN, x: 1, width: 100, height: 80, lineStyle: 1, pointList: tri },
      { type: 11, options: PLAIN, width: 100, height: 80, lineStyle: 1, pointList: tri },
      { type: 7, options: PLAIN, width: 100, height: 80, lineStyle: 1, pointList: [[0, 0], [50, 80], [100, 0]] },
      { type: 10, options: PLAIN, width: 100, height: 80, lineStyle: 1, points: 3 },
      { type: 4, options: PLAIN, width: 100, height: 80, lineStyle: 1 },
    ]);
    expect(poly.drawing![0].path).toEqual([['M', 4, 0], ['L', 404, 0], ['L', 204, 320], ['Z']]);
    expect(closed.drawing![0].path).toEqual([['M', 0, 0], ['L', 400, 0], ['L', 200, 320], ['Z']]);
    const ops = curve.drawing![0].path;
    expect(ops[0]).toEqual(['M', 0, 0]);
    expect(ops.slice(1).every((op) => op[0] === 'C')).toBe(true);
    expect(ops[ops.length - 1].slice(-2)).toEqual([400, 0]);
    // Extended curves and arcs carry too little to place (rhwp draws them empty too).
    expect(extended.drawing).toBeUndefined();
    expect(arc.drawing).toBeUndefined();
  });

  it('keeps group members in frame coordinates and leaves text-holding shapes undrawn', async () => {
    const [group] = await drawn([
      {
        type: 0,
        options: PLAIN,
        children: [
          { type: 2, options: PLAIN, x: 10, y: 10, width: 5, height: 5, lineStyle: 1 },
          { type: 2, options: PLAIN, width: 5, height: 5, lineStyle: 1, text: [{ items: ['글'] }] },
        ],
      },
    ]);
    expect(group.drawing).toBeUndefined();
    const [plain, labelled] = group.children as HwpShape[];
    expect(plain.drawing![0].path[0]).toEqual(['M', 40, 40]);
    expect(labelled.drawing).toBeUndefined();
    expect(labelled.textParagraphs!.map(text)).toEqual(['글']);
  });

  it('skips the geometry of a polygon over the point cap but keeps the stream aligned', async () => {
    const [big, next] = await drawn(
      [
        { type: 5, options: PLAIN, width: 100, height: 100, lineStyle: 1, points: 50 },
        { type: 2, options: PLAIN, width: 10, height: 10, lineStyle: 1 },
      ],
      { maxDrawingPoints: 10 },
    );
    expect(big.drawing).toBeUndefined();
    expect(next.drawing![0].path).toHaveLength(5);
  });

  it('treats a point count past the data as truncation', async () => {
    const bytes = buildHwp3({
      paragraphs: [{ items: [{ drawing: { width: 10, height: 10, objects: [{ type: 5, options: PLAIN, points: 4 }] } }] }],
    });
    // Patch the count (the u32 after the detail block's info1 length) to a huge value.
    const view = new Uint8Array(bytes);
    const needle = [0, 0, 0, 0, 4, 0, 0, 0, 0, 0, 0, 0];
    const at = view.findIndex((_, i) => needle.every((b, k) => view[i + k] === b));
    new DataView(bytes).setUint32(at + 4, 0x4000_0000, true);
    const [shape] = controls(await readHwp3(bytes, createHwpReadContext()));
    expect(outline(shape)).toEqual({ type: 'drawing', size: [40, 40] });
  });

  it('imports a drawing as one inline picture through convertImage', async () => {
    const bytes = buildHwp3({
      paragraphs: [
        {
          items: [
            '앞',
            {
              drawing: {
                width: 200,
                height: 100,
                objects: [
                  {
                    type: 0,
                    options: PLAIN,
                    children: [
                      { type: 2, options: PLAIN, width: 200, height: 100, lineStyle: 1, fillColor: NO_COLOR },
                      { type: 1, options: PLAIN, width: 200, height: 100, lineStyle: 1, arrowEnd: 1 },
                    ],
                  },
                ],
              },
            },
            '뒤',
          ],
        },
      ],
    });
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const convertImage = vi.fn(async () => ({ bytes: png, mime: 'image/png' }));
    const uploads: string[] = [];
    const { document, report } = await HwpImporter.import(bytes, {
      convertImage,
      imageUploader: async (_blob, name) => {
        uploads.push(name);
        return 'https://img/shape';
      },
    });
    expect(convertImage).toHaveBeenCalledWith(expect.any(Uint8Array), 'image/emf');
    expect(uploads).toEqual(['shape-1.png']);
    const image = document.blocks[0].inlines.find((i) => i.style.image)!.style.image!;
    expect(image.src).toBe('https://img/shape');
    expect(report.shapes).toBe(0);
  });
});

describe('readHwp3 box objects (code 10 types 1-3)', () => {
  it('maps a text box to a textBox shape with its cell paragraphs', async () => {
    const [box] = await readItems([
      { box: { type: 1, width: 2000, height: 1000, floating: true, paras: [{ items: ['상자 안'] }, { items: ['둘째'] }] } },
    ]);
    expect(box).toMatchObject({ kind: 'shape', shapeType: 'textBox', width: 8000, height: 4000, placement: 'floating' });
    expect((box as HwpShape).textParagraphs!.map(text)).toEqual(['상자 안', '둘째']);
  });

  it('maps an equation box to an equation control with its script', async () => {
    const [eq] = await readItems([
      { box: { type: 2, width: 1500, height: 600, paras: [{ items: ['{a+b} over 2'] }, { items: ['  = c  '] }] } },
    ]);
    expect(eq.kind).toBe('equation');
    expect(eq as HwpEquation).toMatchObject({ script: '{a+b} over 2\n  = c', width: 6000, height: 2400, placement: 'inline' });
  });

  it('maps a button to a button shape with its caption text', async () => {
    const [btn] = await readItems([{ box: { type: 3, width: 800, height: 300, paras: [{ items: ['확인'] }] } }]);
    expect(outline(btn)).toEqual({ type: 'button', size: [3200, 1200], text: ['확인'] });
  });

  it('keeps an empty text box and the text after it', async () => {
    const doc = await read({ paragraphs: [{ items: ['a', { box: { type: 1, width: 10, height: 10, paras: [] } }, 'b'] }] });
    expect(text(doc.sections[0].paragraphs[0])).toBe('ab');
    expect(controls(doc).map(outline)).toEqual([{ type: 'textBox', size: [40, 40], text: [] }]);
  });
});
