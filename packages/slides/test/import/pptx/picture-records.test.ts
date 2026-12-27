// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { convertPicture } from '../../../src/import/pptx/picture';
import { createBitmap, type Bitmap } from '../../../src/import/pptx/picture/bitmap';
import { decodeBmp } from '../../../src/import/pptx/picture/dib';
import { playEmf, type Drawing } from '../../../src/import/pptx/picture/emf';
import { playPict } from '../../../src/import/pptx/picture/pict';
import { applyRop3, rop2OfRop3, rop2Passes } from '../../../src/import/pptx/picture/rop';
import { sniffForeign } from '../../../src/import/pptx/picture/sniff';
import { decodeTiff } from '../../../src/import/pptx/picture/tiff';
import { playWmf } from '../../../src/import/pptx/picture/wmf';
import {
  be16, be32, buildBmp, buildDib, buildEmf, buildEmfPlus, buildPict, buildTiff, buildWmf, emfFont, emfStretchDib,
  emfText, emr, f32, i16, i32, join, JPEGS, pictOp, plus, plusObject, utf16, V2, wmr,
} from './__fixtures__/build-pictures';

const RED = [255, 0, 0];
const BLUE = [0, 0, 255];
const WHITE = [255, 255, 255];
const BLACK = [0, 0, 0];

const seen = async (drawing: Promise<Drawing | undefined>): Promise<Drawing> => (await drawing) ?? { svg: '', unsupported: -1 };
const play = (records: Uint8Array[]) => seen(playEmf(buildEmf(200, 100, records)));
const playPlus = (records: Uint8Array[]) => seen(playEmf(buildEmfPlus(200, 100, records)));
const rect = emr(43, i32(0, 0, 9, 9));
const brush = (index: number, color: number) => emr(39, i32(index, 0, color, 0));
const select = (index: number) => emr(37, i32(index));

describe('raster operations', () => {
  /** What `multiply` and `difference` do, in turn. */
  const blend = (layers: Array<{ color: number; mode: string }>, below: number): number =>
    layers.reduce(
      (d, { color: c, mode }) =>
        mode === '' ? c : mode === 'multiply' ? (c * d) / 255 : mode === 'screen' ? 255 - ((255 - c) * (255 - d)) / 255 : Math.abs(c - d),
      below,
    );

  it('come out of layers for every truth table', () => {
    const hex = (v: number) => `#${v.toString(16).padStart(2, '0').repeat(3)}`;
    for (let rop = 1; rop <= 16; rop++) {
      for (const p of [0, 255]) {
        for (const d of [0, 255]) {
          const layers = rop2Passes(rop, hex(p)).map((l) => ({ color: parseInt(l.color.slice(1, 3), 16), mode: l.blend }));
          const bit = ((rop - 1) >> ((p ? 2 : 0) + (d ? 1 : 0))) & 1;
          expect([rop, p, d, blend(layers, d)]).toEqual([rop, p, d, bit * 255]);
        }
      }
    }
    for (let code = 0; code < 256; code++) {
      for (const p of [0, 255]) {
        const source: Bitmap = createBitmap(2, 1);
        source.data.set([...BLACK, 255, ...WHITE, 255]);
        const layers = applyRop3(source, code, hex(p));
        [0, 255].forEach((s, x) => {
          for (const d of [0, 255]) {
            const shown = layers
              .filter(({ bitmap }) => bitmap.data[x * 4 + 3])
              .map(({ bitmap, mode }) => ({ color: bitmap.data[x * 4], mode }));
            const bit = (code >> ((p ? 4 : 0) + (s ? 2 : 0) + (d ? 1 : 0))) & 1;
            expect([code, p, s, d, blend(shown, d)]).toEqual([code, p, s, d, bit * 255]);
          }
        });
      }
    }
    expect(rop2OfRop3(0xf0)).toBe(13); // PATCOPY is R2_COPYPEN
    expect(rop2OfRop3(0x55)).toBe(6); // DSTINVERT is R2_NOT
  });

  it('mix the pen and the brush under a clip', async () => {
    const { svg, unsupported } = await play([emr(30, i32(0, 0, 5, 5)), brush(1, 0xffffff), select(1), emr(20, i32(7)), rect]);
    // The clip on the element that blends: a group around it would isolate it.
    expect(svg).toMatch(/<g clip-path="url\(#c\d+\)" style="mix-blend-mode:difference"><path [^>]*fill="#ffffff"/);
    expect(unsupported).toBe(0);
  });
});

describe('EMF records', () => {
  it('fills, frames and inverts regions', async () => {
    const region = [i32(32, 1, 2, 32, 0, 0, 30, 10), i32(0, 0, 10, 10, 20, 0, 30, 10)];
    const head = i32(0, 0, 30, 10, 64);
    const { svg, unsupported } = await play([
      brush(1, 0x0000ff),
      emr(71, head, i32(1), ...region),
      emr(73, head, ...region),
      emr(72, i32(0, 0, 30, 10, 48, 1, 2, 2), i32(32, 1, 1, 16, 0, 0, 30, 10), i32(0, 0, 30, 10)),
    ]);
    expect(svg).toContain('d="M20 0L30 0L30 10L20 10Z" fill="#ff0000"');
    expect(svg).toContain('mix-blend-mode:difference');
    expect(svg).toContain('d="M0 0L30 0L30 10L0 10ZM2 2L28 2L28 8L2 8Z" fill="#ff0000" fill-rule="evenodd"');
    expect(unsupported).toBe(0);
  });

  it('combines clips every way', async () => {
    const clip = (mode: number, x: number) =>
      emr(75, i32(48, mode), i32(32, 1, 1, 16, x, 0, x + 10, 10), i32(x, 0, x + 10, 10));
    for (const mode of [1, 2, 3, 4, 5]) {
      const { svg, unsupported } = await play([clip(5, 0), clip(mode, 5), emr(26, i32(3, 4)), rect]);
      expect([mode, unsupported]).toEqual([mode, 0]);
      expect(svg).toContain('translate(3 4)');
    }
    const { svg } = await play([clip(5, 0), clip(3, 5), rect]);
    expect(svg).toContain('d="M0 0H10V10H0ZM5 0H15V10H5Z" clip-rule="evenodd"');
  });

  it('shades triangles with a color at each corner', async () => {
    const vertex = (x: number, y: number, r: number, g: number, b: number) => join([i32(x, y), i16(r << 8, g << 8, b << 8, 0)]);
    const { svg, unsupported } = await play([
      emr(118, i32(0, 0, 0, 0, 3, 1, 2), vertex(0, 0, 255, 0, 0), vertex(40, 0, 0, 255, 0), vertex(0, 40, 0, 0, 255), i32(0, 1, 2)),
    ]);
    expect(svg).toMatch(/clip-path="url\(#c\d+\)"><image x="0" y="0" width="40" height="40"/);
    expect(unsupported).toBe(0);
  });

  it('spaces, clips, drops and turns text', async () => {
    const { svg, unsupported } = await play([
      emfFont(1, -20, 'Arial'), select(1), emr(18, i32(1)), emr(22, i32(24)),
      emr(120, i32(6, 2)),
      emfText('a b', 10, 50),
      emr(35, f32(0, 1, -1, 0, 0, 0)),
      emfText('up', 10, 50, [9, 9]),
    ]);
    expect(svg).toContain('word-spacing="3"');
    expect(svg).toContain('translate(-50 10) matrix(0 1 -1 0 0 0)');
    expect(unsupported).toBe(0);
  });

  it('writes a symbol font in Unicode, and counts what needs a font a picture cannot have', async () => {
    const { svg, unsupported } = await play([emfFont(1, -20, 'Wingdings'), select(1), emfText('\u00fc', 10, 50, [9])]);
    expect(svg).toContain('\u2714');
    expect(svg).not.toContain('Wingdings');
    expect(unsupported).toBe(1);
    const square = await play([emfFont(1, -20, 'Wingdings'), select(1), emfText('n', 10, 50, [9])]);
    expect([square.svg.includes('\u25A0'), square.unsupported]).toEqual([true, 0]);
  });

  it('takes text into a path, to paint or to clip', async () => {
    const bracket = [emr(59), emfText('A', 0, 20, [9]), emr(60)];
    const painted = await play([brush(1, 0x0000ff), select(1), ...bracket, emr(62, i32(0, 0, 0, 0))]);
    expect(painted.svg).toMatch(/<text [^>]*fill="#ff0000"/);
    const clipped = await play([...bracket, emr(67, i32(1)), rect]);
    expect(clipped.svg).toMatch(/<clipPath [^>]*><text /);
    expect([painted.unsupported, clipped.unsupported]).toEqual([0, 0]);
  });

  it('fills a widened path as a stroke with the brush', async () => {
    const { svg } = await play([
      brush(1, 0x0000ff), select(1), emr(38, i32(2, 0, 4, 0, 0)), select(2),
      emr(59), emr(27, i32(0, 0)), emr(54, i32(30, 0)), emr(60), emr(66), emr(62, i32(0, 0, 0, 0)),
    ]);
    expect(svg).toMatch(/d="M0 0L30 0" fill="none" stroke="#ff0000" stroke-width="4"/);
  });

  it('keeps a JPEG inside a DIB as it is, and shows a part of it', async () => {
    const bits = JPEGS[0];
    const header = join([i32(40, 16, 8), i16(1, 0), i32(4, bits.length, 0, 0, 0, 0)]);
    const { svg, unsupported } = await play([
      emr(81, i32(0, 0, 0, 0, 0, 0, 8, 0, 8, 8, 80, 40, 120, bits.length, 0, 0xcc0020, 40, 40), header, bits),
    ]);
    expect(svg).toContain('viewBox="8 0 8 8"');
    expect(svg).toContain('data:image/jpeg;base64,');
    expect(unsupported).toBe(0);
  });

  it('draws through a mask, a color key and onto a parallelogram', async () => {
    const color = buildDib([[RED, BLUE]]);
    const mask = { header: join([i32(40, 2, 1), i16(1, 1), i32(0, 4, 0, 0, 0, 2), i32(0, 0xffffff)]), bits: Uint8Array.of(0x80, 0, 0, 0) };
    const world = f32(1, 0, 0, 1, 0, 0);
    const masked = await play([
      emr(
        78, i32(0, 0, 0, 0, 0, 0, 2, 1, 0xaacc0020, 0, 0), world, i32(0, 0, 128, 40, 168, 8, 0, 0, 0, 176, 48, 224, 4),
        color.header, color.bits, mask.header, mask.bits,
      ),
    ]);
    const keyed = await play([
      emr(116, i32(0, 0, 0, 0, 0, 0, 2, 1, 0x0000ff, 0, 0), world, i32(0, 0, 108, 40, 148, 8, 2, 1), color.header, color.bits),
    ]);
    const skewed = await play([
      emr(79, i32(0, 0, 0, 0, 10, 0, 30, 0, 0, 20, 0, 0, 2, 1), world, i32(0, 0, 140, 40, 180, 8, 0, 0, 0, 0, 0, 0, 0), color.header, color.bits),
    ]);
    expect(skewed.svg).toContain('matrix(10 0 -10 20 10 0)');
    for (const { svg, unsupported } of [masked, keyed]) {
      expect(unsupported).toBe(0);
      // Half of it is clear, so the PNG has alpha: color type 6.
      const png = Buffer.from(/base64,([^"]+)/.exec(svg)![1], 'base64');
      expect(png[25]).toBe(6);
    }
  });
});

describe('EMF+ records', () => {
  const RED_BRUSH = i32(0xffff0000);
  const box = f32(10, 20, 30, 40);
  const fillBox = (id: number) => plus(0x400a, 0, i32(id, 1), box);

  it('fills shapes through the transforms of world and page', async () => {
    const { svg, unsupported } = await playPlus([
      plus(0x4030, 2, f32(2)),
      plus(0x402d, 0, f32(5, 6)),
      plus(0x400a, 0x8000 | 0x4000, RED_BRUSH, i32(1), i16(1, 2, 3, 4)),
      plus(0x400e, 0x8000, i32(0x80ff0000), box),
    ]);
    expect(svg).toContain('<path transform="matrix(2 0 0 2 10 12)" d="M1 2L4 2L4 6L1 6Z" fill="#ff0000" fill-rule="evenodd"/>');
    expect(svg).toContain('fill-opacity="0.502"');
    expect(svg.match(/C/g)!.length).toBeGreaterThanOrEqual(4);
    expect(unsupported).toBe(0);
  });

  it('paints gradients, hatches and textures', async () => {
    const { svg, unsupported } = await playPlus([
      plusObject('brush', 1, i32(4, 4, 0), box, i32(0xffff0000, 0xff0000ff, 0, 0), i32(3), f32(0, 0.5, 1), i32(0xffff0000, 0xff00ff00, 0xff0000ff)),
      plusObject('brush', 2, i32(1, 4, 0xff112233, 0xff445566)),
      plusObject('brush', 3, i32(2, 0, 0), V2, i32(1, 0, 0, 0, 0, 1), JPEGS[0]),
      plusObject(
        'brush', 4, i32(3, 1, 0, 0xffffffff), f32(25, 40), i32(1, 0xff000000),
        i32(12 + 7 * 8 + 8), V2, i32(7, 0), f32(40, 40, 40, 60, 10, 60, 10, 40, 10, 20, 40, 20, 40, 40), Uint8Array.of(0, 3, 3, 3, 3, 3, 3, 0),
      ),
      ...[1, 2, 3, 4].map(fillBox),
    ]);
    expect(svg).toMatch(/<linearGradient [^>]*x1="10" y1="40" x2="40" y2="40"/);
    expect(svg).toContain('stop-color="#00ff00"');
    expect(svg).toContain('patternTransform="matrix(1 0 0 1 0 0)"');
    expect(svg).toContain('data:image/jpeg');
    expect(svg).toMatch(/<radialGradient [^>]*gradientTransform="matrix\(15 0 0 20 25 40\)"/);
    expect(unsupported).toBe(0);
  });

  it('strokes paths with a dashed pen', async () => {
    const { svg, unsupported } = await playPlus([
      plusObject('pen', 1, i32(0, 0x28, 0), f32(3), i32(2, 1), V2, i32(0), RED_BRUSH),
      plusObject('path', 2, i32(3, 0x4000), i16(0, 0, 10, 0, 10, 10), Uint8Array.of(0, 1, 0x81)),
      plus(0x4015, 2, i32(1)),
      plus(0x4012, 1, f32(0, 90), box),
      plus(0x4018, 1, f32(0.5), i32(0, 2, 3), f32(0, 0, 10, 10, 20, 0)),
    ]);
    expect(svg).toMatch(/d="M0 0L10 0L10 10Z" fill="none" stroke="#ff0000" stroke-width="3"[^>]*stroke-linejoin="round"[^>]*stroke-dasharray="9 3"/);
    expect(unsupported).toBe(0);
  });

  it('places pictures and text', async () => {
    const { svg, unsupported } = await playPlus([
      plusObject('image', 1, i32(1, 0, 0, 0, 0, 1), JPEGS[1]),
      plus(0x401a, 1, i32(0, 2), f32(0, 0, 16, 8), box),
      plusObject('font', 2, f32(12), i32(3, 1, 0, 5), utf16('Arial')),
      plusObject('format', 3, i32(0, 0, 1, 0), new Uint8Array(44)),
      plus(0x401c, 0x8002, RED_BRUSH, i32(3, 2), f32(0, 0, 100, 50), utf16('Hi')),
      plus(0x4036, 0x8002, RED_BRUSH, i32(1, 0, 2), utf16('ab'), f32(1, 20, 9, 20)),
    ]);
    expect(svg).toContain('matrix(1.875 0 0 5 10 20)');
    // 12 points are 16 pixels.
    expect(svg).toMatch(/x="50"[^>]*text-anchor="middle"[^>]*font-size="16" font-family="'Arial', sans-serif" font-weight="bold">Hi</);
    expect(svg).toMatch(/x="1 9" y="20 20"[^>]*>ab</);
    expect(unsupported).toBe(0);
  });

  it('clips to regions and goes back to what was saved', async () => {
    const { svg, unsupported } = await playPlus([
      plusObject('region', 1, i32(2), i32(4), i32(0x10000000), box, i32(0x10000000), f32(20, 30, 5, 5)),
      plus(0x4025, 0, i32(7)),
      plus(0x4034, 1),
      plus(0x4009, 0, i32(0xff00ff00)),
      plus(0x4026, 0, i32(7)),
      plus(0x4009, 0, i32(0xff0000ff)),
    ]);
    expect(svg).toMatch(/<g clip-path="url\(#c\d+\)"><path [^>]*fill="#00ff00"/);
    expect(svg).toMatch(/[^>"]*<\/g><path [^>]*fill="#0000ff"/);
    expect(unsupported).toBe(0);
  });

  it('puts objects together that come in pieces', async () => {
    const whole = join([V2, i32(0, 0xffff0000)]);
    const { svg } = await playPlus([
      plus(0x4008, 0x8101, i32(whole.length), whole.subarray(0, 8)),
      plus(0x4008, 0x8101, i32(whole.length), whole.subarray(8)),
      fillBox(1),
    ]);
    expect(svg).toContain('fill="#ff0000"');
  });

  it('leaves a file with plain records beside them to those', async () => {
    const both = emr(70, i32(32, 0x2b464d45), plus(0x4001, 1, V2, i32(0, 96, 96)), new Uint8Array(0));
    const { svg } = await play([both, rect]);
    expect(svg).toContain('M0 0L9 0');
  });

  it('plays them after all when the plain records draw nothing', async () => {
    const records = join([plus(0x4001, 1, V2, i32(0, 96, 96)), plus(0x400a, 0x8000, RED_BRUSH, i32(1), box)]);
    const { svg } = await play([emr(70, i32(4 + records.length, 0x2b464d45), records)]);
    expect(svg).toContain('fill="#ff0000"');
  });
});

describe('WMF records', () => {
  it('fills regions and draws bitmaps of the device', async () => {
    const { svg, unsupported } = await seen(
      playWmf(
        buildWmf([
          wmr(0x20c, i16(50, 100)),
          wmr(0x2fc, i16(0), i32(0x0000ff), i16(0)),
          wmr(0x6ff, i16(0, 6), i32(0), i16(0, 1, 2, 0, 0, 20, 10), i16(2, 0, 10, 5, 15, 2)),
          wmr(0x228, i16(1, 0)),
          wmr(0x108, i16(2)),
          wmr(0x922, i32(0xcc0020), i16(0, 0, 1, 2, 0, 0), i16(0, 2, 1, 2), Uint8Array.of(1, 1), Uint8Array.of(0x80, 0)),
        ]),
      ),
    );
    expect(svg).toContain('d="M50 0L150 0L150 100L50 100Z" fill="#ff0000"');
    expect(svg).toContain('data:image/png');
    expect(unsupported).toBe(0);
  });
});

describe('PICT', () => {
  const pict = (ops: Uint8Array[]) => seen(playPict(buildPict(100, 50, ops)));

  it('draws shapes with pen, patterns and colors', async () => {
    const { svg, unsupported } = await pict([
      pictOp(0x1a, be16(0xffff, 0, 0)),
      pictOp(0x07, be16(2, 2)),
      pictOp(0x30, be16(0, 0, 20, 30)),
      pictOp(0x59),
      pictOp(0x0a, Uint8Array.of(0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55, 0xaa, 0x55)),
      pictOp(0x74, be16(22, 0, 0, 9, 9, 0, 0, 0, 9, 9, 9)),
      pictOp(0x22, be16(5, 5), Uint8Array.of(10, 0)),
      pictOp(0x81, be16(28, 0, 0, 10, 30, 0, 0, 10, 0x7fff, 10, 0, 10, 0x7fff, 0x7fff)),
    ]);
    expect(svg).toContain('d="M1 1L29 1L29 19L1 19Z" fill="none" stroke="#ff0000" stroke-width="2"');
    expect(svg).toContain('<pattern ');
    expect(svg).toContain('d="M6 6L16 6"');
    expect(svg).toContain('d="M0 0L10 0L10 10L0 10Z" fill="#ff0000"');
    expect(unsupported).toBe(0);
  });

  it('writes text in the fonts it names', async () => {
    const { svg, unsupported } = await pict([
      pictOp(0x2c, be16(8, 300), Uint8Array.of(5), new TextEncoder().encode('Arial')),
      pictOp(0x03, be16(300)), pictOp(0x04, Uint8Array.of(1)), pictOp(0x0d, be16(18)),
      pictOp(0x28, be16(20, 10), Uint8Array.of(2, 0x8a, 0x62)),
      pictOp(0x29, Uint8Array.of(30, 1, 0x63)),
    ]);
    expect(svg).toMatch(/translate\(10 20\)[^>]*font-size="18" font-family="'Arial', sans-serif" font-weight="bold">\u00e4b</);
    expect(svg).toMatch(/translate\(40 20\)[^>]*>c</);
    expect(unsupported).toBe(0);
  });

  it('reads packed bitmaps, plain, indexed and direct, and a JPEG', async () => {
    const frame = be16(0, 0, 1, 16);
    const mono = pictOp(0x98, be16(8), be16(0, 0, 1, 16), frame, frame, be16(0), Uint8Array.of(3, 1, 0xf0, 0x0f, 0));
    const map = (rowBytes: number, pack: number, depth: number, parts: number) =>
      join([be16(0x8000 | rowBytes, 0, 0, 1, 16, 0, pack), be32(0, 72 << 16, 72 << 16), be16(depth > 8 ? 16 : 0, depth, parts, 8), be32(0, 0, 0)]);
    const indexed = pictOp(
      0x98, map(16, 0, 8, 1), be32(0), be16(0, 1), be16(0, 0, 0, 0, 1, 0, 0xffff, 0), frame, frame, be16(0),
      Uint8Array.of(2, 0xf1, 1),
    );
    const direct = pictOp(
      0x9a, be32(0xff), map(64, 4, 32, 3), frame, frame, be16(0), Uint8Array.of(6, 0xf1, 1, 0xf1, 2, 0xf1, 3),
    );
    const jpeg = JPEGS[0];
    const matrix = [1 << 16, 0, 0, 0, 2 << 16, 0, 5 << 16, 6 << 16, 1 << 30];
    const quickTime = [
      be16(0), be32(...matrix, 0), be16(0, 0, 0, 0, 0, 0, 0, 8, 16), be32(0, 0),
      be32(86), new Uint8Array(82), jpeg,
    ];
    const { svg, unsupported } = await pict([
      mono, indexed, direct, pictOp(0x8200, be32(join(quickTime).length), ...quickTime),
      pictOp(0x31, be16(1, 1, 3, 3)),
    ]);
    expect(unsupported).toBe(0);
    expect(svg.match(/data:image\/png/g)).toHaveLength(3);
    expect(svg).toMatch(/matrix\(1 0 0 2 5 6\)[^>]*data:image\/jpeg/);
    expect(svg).toContain('d="M1 1L3 1L3 3L1 3Z"');
  });

  it('is told from other files, with and without the bytes before it', async () => {
    for (const header of [0, 512]) {
      const file = buildPict(10, 10, [pictOp(0x31, be16(1, 1, 3, 3))], header);
      expect(sniffForeign(file)).toBe('pict');
      expect(await convertPicture(file, 'pict')).toMatchObject({ kind: 'svg', partial: false });
    }
    expect(sniffForeign(new Uint8Array(600))).toBeUndefined();
  });
});

describe('TIFF and BMP kinds', () => {
  /** Fax strips of one picture, packed by libtiff. */
  const G3 = 'ABHBoHBcAE1GODQOIACagk8MQfABNRA1WKACalriDABNXXl2ACanVl2ACanVl2ACalriDABNUOMjrFABNRR3PDhxQATUMDg0DoA=';
  const G4 = 'I4NBHBdEY4kh8SczhiCCyIHNYsEoPC3v/71lDg8FiiO8h3EMjg0KACAC';
  const bytes = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const black = (x: number, y: number) =>
    ((x - 24) ** 2 + (y * 4 - 24) ** 2 < 400 && !(x > 20 && x < 23)) || (x * 7 + y * 13) % 31 === 0;

  it('unpacks fax compression', async () => {
    const reversed = bytes(G4).map((v) => parseInt(v.toString(2).padStart(8, '0').split('').reverse().join(''), 2));
    const files = [
      buildTiff({ w: 48, h: 12, bits: 1, compression: 3, data: [bytes(G3)] }),
      buildTiff({ w: 48, h: 12, bits: 1, compression: 4, data: [bytes(G4)] }),
      buildTiff({ w: 48, h: 12, bits: 1, compression: 4, tags: [[266, 3, [2]]], data: [reversed] }),
    ];
    for (const file of files) {
      const { data } = (await decodeTiff(file)) as Bitmap;
      const wrong = Array.from({ length: 48 * 12 }, (_, i) => i).filter(
        (i) => (data[i * 4] === 0) !== black(i % 48, Math.floor(i / 48)),
      );
      expect(wrong).toEqual([]);
    }
  });

  it('puts JPEG strips together', async () => {
    const file = buildTiff({ w: 16, h: 16, samples: 3, photometric: 6, compression: 7, data: JPEGS });
    const converted = await convertPicture(file, 'tiff');
    expect(new TextDecoder().decode(converted!.bytes)).toMatch(/<image x="0" y="8" width="16" height="8" href="data:image\/jpeg/);
    const one = await convertPicture(buildTiff({ w: 16, h: 8, samples: 3, photometric: 2, compression: 7, data: [JPEGS[0]] }), 'tiff');
    expect(one).toMatchObject({ kind: 'bitmap', mime: 'image/jpeg' });
    // Said to be RGB, which a JPEG alone does not tell.
    expect([...one!.bytes.subarray(2, 4)]).toEqual([0xff, 0xee]);
  });

  it('passes on a picture inside a BMP, and reads 24-bit runs', async () => {
    const jpeg = join([i16(0x4d42), i32(54 + JPEGS[0].length, 0, 54), i32(40, 16, 8), i16(1, 0), i32(4, JPEGS[0].length, 0, 0, 0, 0), JPEGS[0]]);
    expect(await convertPicture(jpeg, 'bmp')).toMatchObject({ kind: 'bitmap', mime: 'image/jpeg', bytes: JPEGS[0] });
    // OS/2 2.x: a header of 64 bytes, whose 4 is a run length.
    const os2 = join([
      i16(0x4d42), i32(78 + 6, 0, 78), i32(64, 3, 1), i16(1, 24), i32(4, 6, 0, 0, 0, 0), new Uint8Array(24),
      Uint8Array.of(3, 0, 0, 255, 0, 1),
    ]);
    const { data } = decodeBmp(os2) as Bitmap;
    expect([...data]).toEqual([255, 0, 0, 255, 255, 0, 0, 255, 255, 0, 0, 255]);
  });
});

describe('broken and hostile files', () => {
  const region = join([i32(2), i32(4), i32(0x10000000), f32(1, 2, 3, 4), i32(0x10000002)]);
  const files: Array<[string, Uint8Array]> = [
    ['emf', buildEmf(50, 50, [brush(1, 255), select(1), rect, emfStretchDib([[RED, BLUE]], [0, 0, 9, 9], 0x123456), emfText('abc', 1, 2, [3, 4, 5]), emr(59), rect, emr(60), emr(67, i32(3)), rect])],
    ['emf', buildEmfPlus(50, 50, [
      plusObject('image', 1, i32(1, 0, 0, 0, 0, 1), JPEGS[1]), plus(0x401a, 1, i32(0, 2), f32(0, 0, 16, 8), f32(1, 2, 3, 4)),
      plusObject('region', 2, region), plus(0x4034, 2), plus(0x400a, 0x8000, i32(-1, 1), f32(1, 2, 3, 4)),
      plus(0x4018, 0x8000, f32(1), i32(0, 2, 3), f32(0, 0, 1, 1, 2, 2)),
    ])],
    ['wmf', buildWmf([wmr(0x20c, i16(50, 100)), wmr(0x6ff, i16(0, 6), i32(0), i16(0, 1, 2, 0, 0, 20, 10), i16(2, 0, 10, 5, 15, 2)), wmr(0x12b, i16(0))])],
    ['pict', buildPict(50, 50, [pictOp(0x31, be16(1, 1, 30, 30)), pictOp(0x98, be16(8), be16(0, 0, 1, 16), be16(0, 0, 1, 16), be16(0, 0, 1, 16), be16(0), Uint8Array.of(3, 1, 0xf0, 0x0f, 0)), pictOp(0x28, be16(20, 10), Uint8Array.of(2, 65, 66))])],
    ['tiff', buildTiff({ w: 48, h: 12, bits: 1, compression: 4, data: [Uint8Array.of(0x23, 0x83, 0x41, 0x1c)] })],
    ['bmp', buildBmp([[RED, BLUE], [BLUE, RED]])],
  ];

  it('never throw anything but an error, hang or write what is no number', async () => {
    let seed = 7;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const start = performance.now();
    for (const [format, file] of files) {
      for (let round = 0; round < 250; round++) {
        const copy = file.slice(0, round % 3 ? file.length : random(file.length));
        for (let k = 0; round > 0 && k < 1 + random(6) && copy.length; k++) {
          copy[random(copy.length)] = [0, 255, 127, 128, random(256)][random(5)];
        }
        try {
          const out = await convertPicture(copy, format as 'emf');
          if (out?.kind === 'svg') expect(new TextDecoder().decode(out.bytes)).not.toMatch(/NaN|Infinity|undefined/);
        } catch (error) {
          if (!(error instanceof Error) || /toMatch/.test(error.message)) throw error;
        }
      }
    }
    expect(performance.now() - start).toBeLessThan(50_000);
  }, 60_000);

  it('bounds what a few bytes can ask for', async () => {
    const start = performance.now();
    // Regions, points and characters by the billion.
    const { unsupported } = await playPlus([
      plus(0x400a, 0x8000, i32(-1, 0x7fffffff), f32(0, 0, 1, 1)),
      plus(0x400c, 0x8000, i32(-1, 0x7fffffff)),
      plus(0x4018, 0x8000, f32(1), i32(0, 0x7fffffff, 2), f32(0, 0, 1, 1)),
      plusObject('image', 1, i32(1, 30000, 30000, 120000, 0x26200a, 0)),
      plus(0x4009, 0, i32(-1)),
    ]);
    expect(unsupported).toBe(4);
    const deep = join([i32(1), ...Array<Uint8Array>(5000).fill(i32(1))]);
    expect((await playPlus([plusObject('region', 1, deep), plus(0x4009, 0, i32(-1))])).unsupported).toBe(1);
    // A picture inside a picture inside a picture.
    let nested = buildEmfPlus(9, 9, [plus(0x4009, 0, i32(-1))]);
    for (let i = 0; i < 6; i++) {
      nested = buildEmfPlus(9, 9, [plusObject('image', 1, i32(2, 3, nested.length), nested), plus(0x401a, 1, i32(0, 2), f32(0, 0, 9, 9, 0, 0, 9, 9))]);
    }
    await playEmf(nested);
    await expect(playPict(buildPict(10, 10, [pictOp(0x98, be16(8191), be16(0, 0, 30000, 30000))]))).resolves.toBeUndefined();
    expect(performance.now() - start).toBeLessThan(10_000);
  });
});

describe('a small file that asks for much', () => {
  it('is told once, and stops, when text in a path outgrows a drawing', async () => {
    const [entries, chars] = [400, 200_000];
    // EMR_POLYTEXTOUTW, every entry of which names the same characters.
    const text = emr(
      97,
      i32(0, 0, 0, 0, 1),
      f32(1, 1),
      i32(entries),
      join(Array.from({ length: entries }, () => i32(0, 0, chars, 40 + entries * 40, 0, 0, 0, 0, 0, 0))),
      new Uint8Array(chars * 2).fill(48),
    );
    const { svg, unsupported } = await play([rect, emr(59), text, text, text]);
    expect(svg.length).toBeLessThan(10_000);
    expect(unsupported).toBeGreaterThan(0);
  });

  it('is told once, and stops, when one path is filled again and again', async () => {
    const points = 100_000;
    const types = new Uint8Array(points).fill(1);
    types[0] = 0;
    const path = plusObject('path', 0, i32(points, 0), new Uint8Array(points * 8).fill(70), types);
    const fill = plus(0x4014, 0x8000, i32(0xff000000));
    const { unsupported } = await playPlus([path, ...Array<Uint8Array>(40).fill(fill)]);
    expect(unsupported).toBeLessThan(4);
    expect(unsupported).toBeGreaterThan(0);
  });
});
