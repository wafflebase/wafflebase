import { describe, it, expect } from 'vitest';
import { readHwp3 } from '../../../src/import/hwp/hwp3/index.js';
import { createHwpReadContext, HwpImportError } from '../../../src/import/hwp/index.js';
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
