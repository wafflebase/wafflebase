import { describe, expect, it } from 'vitest';
import { blipFillBody } from '../../../src/export/pptx/picture';
import type { Picture } from '../../../src/model/picture';

const size = { w: 100, h: 50 };
const tile = { w: 20, h: 10, x: 0, y: 0 };
const body = (p: object) => blipFillBody({ src: 'a.png', ...p } as Picture, 'rId1', size);

// Peers and `PUT .../content` can store any of these.
describe('a malformed crop or tile', () => {
  it.each([
    ['an empty crop', { tile, crop: { x: 0, y: 0, w: 0, h: 0 } }],
    ['a crop without numbers', { crop: {} }],
    ['a crop beyond any picture', { tile, crop: { x: 1e300, y: 0, w: 1, h: 1 } }],
    ['a sliver of a crop', { tile: { ...tile, w: 1e300 }, crop: { x: 0, y: 0, w: 1e-5, h: 1 } }],
    ['a tile beyond any slide', { tile: { w: 1e300, h: 1e300, x: -1e300, y: 1e300 } }],
  ])('%s still exports integers', (_, p) => {
    const values = [...body(p).matchAll(/ (?:l|t|r|b|sx|sy|tx|ty)="([^"]*)"/g)].map((m) => m[1]);
    for (const v of values) {
      expect(v).toMatch(/^-?\d+$/);
      expect(Math.abs(Number(v))).toBeLessThan(2 ** 31);
    }
  });
});
