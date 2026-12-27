// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { unpackMtx } from '../../../src/import/pptx/mtx';
import { inspectSfnt } from '../../../src/model/sfnt';
import { buildCompactFont, packMtx } from './__fixtures__/build-mtx';

const { tables } = buildCompactFont();
const PUSHED = [1, 253, 0xff, 0x00];
const CODE = [0x2e];

function tablesOf(font: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(font.buffer);
  return new Map(
    Array.from({ length: view.getUint16(4) }, (_, i) => {
      const at = 12 + i * 16;
      const offset = view.getUint32(at + 8);
      return [String.fromCharCode(...font.subarray(at, at + 4)), font.subarray(offset, offset + view.getUint32(at + 12))];
    }),
  );
}

describe('unpackMtx', () => {
  it.each([false, true])('rebuilds the TrueType file (runs packed: %s)', (runs) => {
    const font = unpackMtx(packMtx(tables, PUSHED, CODE, runs))!;
    expect(inspectSfnt(font)).toMatchObject({ mime: 'font/ttf', weight: 400 });
    const found = tablesOf(font);
    expect([...found.keys()]).toEqual(['OS/2', 'cvt ', 'glyf', 'head', 'loca', 'maxp']);
    expect([...found.get('cvt ')!]).toEqual([0, 10, 0xff, 0x0a, 0, 0xeb, 0xff, 0xfc]);

    const loca = found.get('loca')!;
    const view = new DataView(loca.buffer, loca.byteOffset, loca.length);
    const at = [0, 1, 2, 3].map((i) => view.getUint32(i * 4));
    expect([at[0], at[1]]).toEqual([0, 0]); // the empty glyph
    const glyf = found.get('glyf')!;
    // Contours, box, end point, program of 6 bytes, flags, x steps, y steps.
    expect([...glyf.subarray(at[1], at[2])]).toEqual([
      0, 1, 0, 0, 0xfd, 0x44, 1, 44, 0, 0, 0, 2,
      0, 6, 0xb0, 1, 0xb8, 0xff, 0x00, 0x2e,
      0x31, 0x20, 0x11, 1, 44, 0xfd, 0x44, 0,
    ]);
    expect([...glyf.subarray(at[2], at[3])].slice(0, 16)).toEqual([0xff, 0xff, 0, 0, 0xfd, 0x44, 1, 44, 0, 0, 0, 2, 0, 1, 5, 6]);

    // The whole file adds up to the constant of the format.
    let sum = 0;
    const words = new DataView(font.buffer);
    for (let i = 0; i < font.length; i += 4) sum = (sum + words.getUint32(i)) >>> 0;
    expect(sum).toBe(0xb1b0afba);
  });

  it('repeats a value through the hop codes', () => {
    const glyph = Uint8Array.from(tables);
    const at = glyph.findIndex((_, i) => [0, 44, 188, 2, 1].every((v, k) => glyph[i + k] === v));
    glyph[at + 3] = 7; // push seven values
    const font = unpackMtx(packMtx(glyph, [9, 1, 252, 2, 3], CODE))!;
    expect([...tablesOf(font).get('glyf')!].slice(14, 22)).toEqual([0xb6, 9, 1, 9, 2, 9, 3, 9]);
  });

  it('reads composites that flag a program and have none', () => {
    const font = unpackMtx(packMtx(buildCompactFont(true).tables, PUSHED, CODE))!;
    const found = tablesOf(font);
    const loca = found.get('loca')!;
    const view = new DataView(loca.buffer, loca.byteOffset, loca.length);
    const glyph = (i: number) => [...found.get('glyf')!.subarray(view.getUint32(i * 4), view.getUint32(i * 4 + 4))];
    // A program of no bytes follows the component.
    const bare = [0xff, 0xff, 0, 0, 0xfd, 0x44, 1, 44, 0, 0, 1, 2, 0, 3, 5, 6, 0, 0, 0, 0];
    expect([glyph(1), glyph(2)]).toEqual([bare, bare]);
    expect(glyph(3).slice(12, 20)).toEqual([0, 6, 0xb0, 1, 0xb8, 0xff, 0x00, 0x2e]);
  });

  it('refuses programs that do not add up, and broken files', () => {
    expect(unpackMtx(packMtx(tables, [1], CODE))).toBeNull();
    expect(unpackMtx(packMtx(tables, [1, 2, 3], CODE))).toBeNull();
    expect(unpackMtx(packMtx(tables, PUSHED, [0x2e, 0x2e]))).toBeNull();
    const good = packMtx(tables, PUSHED, CODE);
    for (let n = 0; n < good.length; n++) expect(unpackMtx(good.subarray(0, n))).toBeNull();
    let seed = 7;
    const random = (n: number): number => (seed = (seed * 48271) % 2147483647) % n;
    for (let round = 0; round < 300; round++) {
      const bad = good.slice();
      for (let k = 0; k < 3; k++) bad[random(bad.length)] = random(256);
      const font = unpackMtx(bad);
      if (font) expect(font.length).toBeLessThan(33 * 1024 * 1024);
    }
  });
});
