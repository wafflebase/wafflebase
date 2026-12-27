// @vitest-environment jsdom

/**
 * Model-equivalence round-trip suite for the PPTX exporter.
 *
 * For each fixture: import → export → re-import, then assert
 * normalize(b) deep-equals normalize(a) under the documented lossy
 * exclusions in normalize.ts.
 */

import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { normalizeBlockStyle } from '@wafflebase/docs';
import { autofitLimit, savedAutofit } from '../../../src/model/autofit.js';
import { importPptx } from '../../../src/import/pptx/index.js';
import { exportPptx } from '../../../src/export/pptx/index.js';
import { buildMinimalPptx } from '../../import/pptx/__fixtures__/build-minimal-pptx.js';
import { buildRichPptx } from '../../import/pptx/__fixtures__/build-rich-pptx.js';
import { normalize, fromDataUrl } from './normalize.js';
import type { SlidesDocument } from '../../../src/model/presentation.js';

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

async function roundTrip(buf: ArrayBuffer): Promise<{ a: SlidesDocument; b: SlidesDocument }> {
  const a = (await importPptx(buf)).document;
  const bytes = await exportPptx(a, { fetchImage: fromDataUrl });
  const ab = toArrayBuffer(bytes);
  const b = (await importPptx(ab)).document;
  return { a, b };
}

describe('fromDataUrl', () => {
  it('decodes a standard base64 data URL', async () => {
    const b64 = btoa('hello');
    const src = `data:image/png;base64,${b64}`;
    const { mime, bytes } = await fromDataUrl(src);
    expect(mime).toBe('image/png');
    expect(bytes).toEqual(Uint8Array.from('hello', (c) => c.charCodeAt(0)));
  });

  it('handles a data URL with extra MIME params (e.g. charset)', async () => {
    // Some encoders emit data:image/png;charset=utf-8;base64,...
    const b64 = btoa('world');
    const src = `data:image/png;charset=utf-8;base64,${b64}`;
    const { mime, bytes } = await fromDataUrl(src);
    expect(mime).toBe('image/png');
    expect(bytes).toEqual(Uint8Array.from('world', (c) => c.charCodeAt(0)));
  });

  it('throws for a non-base64 data URL', async () => {
    await expect(fromDataUrl('data:text/plain,hello')).rejects.toThrow('not a base64 data URL');
  });
});

describe('PPTX round-trip (model equivalence)', () => {
  it('minimal deck round-trips', async () => {
    const { a, b } = await roundTrip(await buildMinimalPptx());
    expect(normalize(b)).toEqual(normalize(a));
  });

  it('shape (roundRect, fill, text) round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    // Only test slide 1 (shape).
    const slideA = { ...a, slides: [a.slides[0]] };

    const bytes = await exportPptx({ ...a, slides: [a.slides[0]] }, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const slideB = { ...b, slides: [b.slides[0]] };

    expect(normalize(slideB)).toEqual(normalize(slideA));
  });

  it('text box (txBox, bold run, grow autofit) round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    const slide2 = a.slides[1];
    const deckA = { ...a, slides: [slide2] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('table (merged cell, tableStyleId) round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    const slide3 = a.slides[2];
    const deckA = { ...a, slides: [slide3] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('gives a table that names no style a grid, but not in our own older exports', async () => {
    const a = (await importPptx(await buildRichPptx())).document;
    const zip = await JSZip.loadAsync(
      await exportPptx({ ...a, slides: [a.slides[2]] }, { fetchImage: fromDataUrl }),
    );
    const path = 'ppt/slides/slide1.xml';
    const xml = (await zip.file(path)!.async('string')).replace(/<a:ln([LRTB])\b.*?<\/a:ln\1>/g, '');
    const older = xml.replace(/<a:tableStyleId>.*?<\/a:tableStyleId>/, '');
    expect(older).not.toBe(xml);
    zip.file(path, older);
    const borders = async () => {
      const { document } = await importPptx(await zip.generateAsync({ type: 'arraybuffer' }));
      const [table] = document.slides[0].elements.flatMap((el) => (el.type === 'table' ? [el] : []));
      return table.data.rows[0].cells[0].style.border;
    };
    expect(await borders()).toBeUndefined();
    // Google Slides writes this one only.
    zip.file('ppt/presProps.xml', '<p:presentationPr/>');
    expect(await borders()).toBeDefined();
  });

  it('fits text that shrinks again, unless PowerPoint fitted it', async () => {
    const { document } = await importPptx(await buildRichPptx());
    const slide = document.slides[0];
    const frame = { x: 0, y: 0, w: 400, h: 100, rotation: 0 };
    const blocks = [{
      id: 'b', type: 'paragraph' as const, style: normalizeBlockStyle({}),
      inlines: [{ text: 'word '.repeat(200), style: { fontSize: 40 } }],
    }];
    const roundTrip = async (data: object) => {
      const el = { id: 'x', type: 'text' as const, frame, data: { blocks, autofit: 'shrink' as const, ...data } };
      const bytes = await exportPptx({ ...document, slides: [{ ...slide, elements: [el] }] });
      const back = (await importPptx(toArrayBuffer(bytes))).document.slides[0].elements[0];
      if (back.type !== 'text') throw new Error('not a text box');
      return autofitLimit(back.data.autofitSaved, back.data.blocks, back.frame);
    };
    expect(await roundTrip({})).toBeUndefined();
    expect(await roundTrip({ autofitSaved: savedAutofit(blocks, frame, 0.25) })).toBe(1);
  });

  it('image round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf, {
      uploadImage: async (bytes, mime) => {
        const b64 = btoa(String.fromCharCode(...bytes));
        return `data:${mime};base64,${b64}`;
      },
    })).document;
    const slide4 = a.slides[3];
    const deckA = { ...a, slides: [slide4] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab, {
      uploadImage: async (imgBytes, mime) => {
        const b64 = btoa(String.fromCharCode(...imgBytes));
        return `data:${mime};base64,${b64}`;
      },
    })).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('group (containing a shape child) round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    const slide5 = a.slides[4];
    const deckA = { ...a, slides: [slide5] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('connector (straight, stroke color) round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    const slide6 = a.slides[5];
    const deckA = { ...a, slides: [slide6] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('text box with lineHeight, marL/indent, highlight, and bullet marker round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    const slide7 = a.slides[6];
    const deckA = { ...a, slides: [slide7] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });


  it('shape with drop shadow and reflection (effects) round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    const slide8 = a.slides[7];
    const deckA = { ...a, slides: [slide8] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('freeform custGeom (triangle M/L/L/Z path) round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    const slide9 = a.slides[8];
    const deckA = { ...a, slides: [slide9] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('image with crop, recolor, opacity, and brightness round-trips', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf, {
      uploadImage: async (bytes, mime) => {
        const b64 = btoa(String.fromCharCode(...bytes));
        return `data:${mime};base64,${b64}`;
      },
    })).document;
    const slide10 = a.slides[9];
    const deckA = { ...a, slides: [slide10] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab, {
      uploadImage: async (imgBytes, mime) => {
        const b64 = btoa(String.fromCharCode(...imgBytes));
        return `data:${mime};base64,${b64}`;
      },
    })).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('slide transition and object animations round-trip', async () => {
    const buf = await buildRichPptx();
    const a = (await importPptx(buf)).document;
    const slide11 = a.slides[10];
    const deckA = { ...a, slides: [slide11] };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const ab = toArrayBuffer(bytes);
    const b = (await importPptx(ab)).document;
    const deckB = { ...b, slides: [b.slides[0]] };

    expect(normalize(deckB)).toEqual(normalize(deckA));
  });

  it('full rich deck (all 11 slides) round-trips', async () => {
    const buf = await buildRichPptx();
    const { a, b } = await roundTrip(buf);
    expect(normalize(b)).toEqual(normalize(a));
  });

  it('shape border dash survives export and re-import', async () => {
    // The half of the trip that was missing: `lineXml` has always written
    // `<a:prstDash>`, but `parseShapeStroke` read only `w` and
    // `<a:solidFill>`, so a dashed border came back solid. Since #1074 the
    // renderer paints the model faithfully, which made that loss silent.
    //
    // Built on the minimal deck's own presentation/theme scaffolding, with
    // slide 1's elements replaced, rather than by extending
    // `buildRichPptx` — which would renumber every slide index the cases
    // above address by position.
    const base = (await importPptx(await buildMinimalPptx())).document;
    const frame = { x: 10, y: 20, w: 300, h: 150, rotation: 0 };
    const deckA: SlidesDocument = {
      ...base,
      slides: [
        {
          ...base.slides[0],
          elements: (['dashed', 'dotted', 'solid'] as const).map((dash, i) => ({
            id: `s${i}`,
            type: 'shape' as const,
            frame: { ...frame, y: 20 + i * 200 },
            data: {
              kind: 'rect' as const,
              stroke: { color: '#112233', width: 2, dash },
            },
          })),
        },
      ],
    };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const b = (await importPptx(toArrayBuffer(bytes))).document;

    const dashes = b.slides[0].elements.map((el) =>
      el.type === 'shape' ? el.data.stroke?.dash : 'not-a-shape',
    );
    // `'solid'` comes back absent by design: the exporter writes no
    // `<a:prstDash>` for it, so recording one on import would be a key the
    // XML never carried. Absent renders continuous either way.
    // The toolbar's styles come back as the presets they were written as.
    expect(dashes).toEqual(['dash', 'sysDot', undefined]);
  });

  it('marker ink (smoothed path, round cap, translucent colour) survives', async () => {
    // What the board's marker / highlighter writes: a `Q`-smoothed open
    // freeform with `cap: 'round'` and an alpha colour.
    const base = (await importPptx(await buildMinimalPptx())).document;
    const deckA: SlidesDocument = {
      ...base,
      slides: [
        {
          ...base.slides[0],
          elements: [
            {
              id: 'ink',
              type: 'shape' as const,
              frame: { x: 10, y: 20, w: 300, h: 150, rotation: 0 },
              data: {
                kind: 'freeform' as const,
                path: {
                  commands: [
                    { c: 'M' as const, x: 0, y: 1 },
                    { c: 'Q' as const, x1: 0.5, y1: 0, x: 1, y: 1 },
                  ],
                },
                stroke: {
                  color: { kind: 'srgb' as const, value: 'FFC53D', alpha: 0.35 },
                  width: 20,
                  cap: 'round' as const,
                },
              },
            },
          ],
        },
      ],
    };
    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const b = (await importPptx(toArrayBuffer(bytes))).document;
    const el = b.slides[0].elements[0];
    expect(el.type).toBe('shape');
    if (el.type !== 'shape') return;
    expect(el.data.kind).toBe('freeform');
    expect(el.data.path?.commands.map((c) => c.c)).toEqual(['M', 'Q']);
    expect(el.data.stroke?.cap).toBe('round');
    const color = el.data.stroke?.color;
    expect(typeof color === 'object' && color.kind === 'srgb' ? color.alpha : null).toBeCloseTo(0.35);
  });

  it('connector dash survives export and re-import', async () => {
    // `parseCxnSp` shares `parseShapeStroke` with shapes, so teaching the
    // importer to read `<a:prstDash>` gave connectors a `dash` the connector
    // exporter — which builds its `<a:ln>` by hand rather than through
    // `lineXml` — did not write back.
    const base = (await importPptx(await buildMinimalPptx())).document;
    const deckA: SlidesDocument = {
      ...base,
      slides: [
        {
          ...base.slides[0],
          elements: (['dashed', 'dotted', 'solid'] as const).map((dash, i) => ({
            id: `c${i}`,
            type: 'connector' as const,
            frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
            routing: 'straight' as const,
            start: { kind: 'free' as const, x: 10, y: 20 + i * 200 },
            end: { kind: 'free' as const, x: 310, y: 120 + i * 200 },
            arrowheads: {},
            stroke: { color: '#112233', width: 2, dash },
          })),
        },
      ],
    };

    const bytes = await exportPptx(deckA, { fetchImage: fromDataUrl });
    const b = (await importPptx(toArrayBuffer(bytes))).document;

    const dashes = b.slides[0].elements.map((el) =>
      el.type === 'connector' ? el.stroke?.dash : 'not-a-connector',
    );
    // `'solid'` comes back absent for the same reason as the shape case.
    // The toolbar's styles come back as the presets they were written as.
    expect(dashes).toEqual(['dash', 'sysDot', undefined]);
  });

  it('hidden slides stay hidden', async () => {
    const base = (await importPptx(await buildMinimalPptx())).document;
    expect(base.slides[0].hidden).toBeUndefined();
    const deck: SlidesDocument = { ...base, slides: [{ ...base.slides[0], hidden: true }] };
    const bytes = await exportPptx(deck, { fetchImage: fromDataUrl });
    const back = (await importPptx(toArrayBuffer(bytes))).document;
    expect(back.slides[0].hidden).toBe(true);
  });
});
