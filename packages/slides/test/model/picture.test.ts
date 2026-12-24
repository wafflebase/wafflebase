import { describe, expect, it } from 'vitest';
import { picturesOf, readPicture, tileOrigin } from '../../src/model/picture';
import type { Element } from '../../src/model/element';

const base = { kind: 'srgb' as const, value: '#A6A6A6' };
const paint = (p: Record<string, unknown>) => ({ ...base, paint: { kind: 'picture', src: 'a.png', ...p } });
const frame = { x: 0, y: 0, w: 10, h: 10, rotation: 0 };

describe('readPicture', () => {
  it('keeps a well-formed picture whole', () => {
    const tile = { w: 40, h: 20, x: 5, y: -5, flip: 'xy', align: 'ctr' };
    const recolor = { kind: 'duotone', dark: { kind: 'role', role: 'accent1' }, light: { kind: 'srgb', value: '#ffffff' } };
    const all = { crop: { x: 0, y: 0, w: 0.5, h: 1 }, opacity: 0.4, brightness: 0.1, contrast: -0.2, tile, recolor };
    expect(readPicture(paint(all))).toEqual({ kind: 'picture', src: 'a.png', ...all });
    const more = { recolor: { kind: 'biLevel', threshold: 0.5 }, colorChange: { from: base, to: { ...base, alpha: 0 } } };
    expect(readPicture(paint(more))).toEqual({ kind: 'picture', src: 'a.png', ...more });
  });

  it('is undefined for a plain color, another paint or no usable src', () => {
    for (const c of [null, 'red', base, { ...base, paint: { kind: 'pattern', src: 'a' } }, paint({ src: '' }), paint({ src: 3 })]) {
      expect(readPicture(c)).toBeUndefined();
    }
  });

  it('drops the parts a peer wrote wrong and keeps the picture', () => {
    const bad = [
      { crop: { x: 0, y: 0, w: 0, h: 1 } },
      { crop: 'all' },
      { opacity: 'half' },
      { tile: { w: 0, h: 5, x: 0, y: 0 } },
      { tile: { w: Infinity, h: 5 } },
      { tile: [] },
      { recolor: { kind: 'duotone', dark: { kind: 'srgb', value: 'url(#x)' }, light: base } },
      { recolor: { kind: 'duotone', dark: base } },
      { recolor: 'constructor' },
      { recolor: { kind: 'biLevel', threshold: 'x' } },
      { colorChange: { from: base } },
      { colorChange: { from: base, to: { kind: 'srgb', value: 'url(#x)' } } },
      { brightness: NaN },
    ];
    for (const b of bad) expect(readPicture(paint(b)), JSON.stringify(b)).toEqual({ kind: 'picture', src: 'a.png' });
    expect(readPicture(paint({ tile: { w: 4, h: 4, x: 'a', flip: 'z', align: 'toString' } }))!.tile).toEqual({ w: 4, h: 4, x: 0, y: 0 });
    expect(readPicture(paint({ opacity: 7 }))).toEqual({ kind: 'picture', src: 'a.png', opacity: 1 });
  });
});

describe('picturesOf', () => {
  it('finds images and picture fills of shapes, text boxes and cells, inside groups too', () => {
    const cell = (src: string) => ({ body: { blocks: [] }, style: { fill: paint({ src }) } });
    const elements = [
      { id: 'i', type: 'image', frame, data: { src: 'image' } },
      {
        id: 'g', type: 'group', frame,
        data: {
          children: [
            { id: 's', type: 'shape', frame, data: { kind: 'rect', fill: paint({ src: 'shape' }) } },
            { id: 't', type: 'text', frame, data: { blocks: [], fill: paint({ src: 'text' }) } },
          ],
        },
      },
      { id: 'b', type: 'table', frame, data: { columnWidths: [1], rows: [{ height: 1, cells: [cell('cell')] }] } },
      { id: 'x', type: 'shape', frame, data: { kind: 'rect', fill: base } },
    ] as unknown as Element[];
    const found = picturesOf(elements);
    expect(found.map((p) => p.src)).toEqual(['image', 'shape', 'text', 'cell']);
    // The stored objects themselves, so that an exporter can swap a src.
    found[1].src = 'swapped';
    expect(picturesOf(elements)[1].src).toBe('swapped');
  });

  it('survives malformed elements', () => {
    const elements = [null, { type: 'shape' }, { type: 'table', data: { rows: [null, { cells: [null, {}] }] } }, { type: 'group', data: {} }];
    expect(picturesOf(elements as unknown as Element[])).toEqual([]);
  });
});

describe('tileOrigin', () => {
  it('aligns the first tile to the box, then shifts it', () => {
    const at = (align?: string) => tileOrigin({ w: 20, h: 10, x: 3, y: 4, align: align as never }, 100, 50);
    expect(at()).toEqual({ x: 3, y: 4 });
    expect(at('ctr')).toEqual({ x: 43, y: 24 });
    expect(at('br')).toEqual({ x: 83, y: 44 });
    expect(at('r')).toEqual({ x: 83, y: 24 });
    expect(at('b')).toEqual({ x: 43, y: 44 });
  });
});
