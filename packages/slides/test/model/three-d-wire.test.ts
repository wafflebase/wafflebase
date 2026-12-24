import { describe, expect, it } from 'vitest';
import { readThreeD } from '../../src/model/three-d';
import { bakeSolid, type SolidOutline } from '../../src/model/three-d-bake';
import { wireLines } from '../../src/model/three-d-wire';
import { distanceAt, polygonField } from '../../src/model/distance-field';
import { lineOutline, solidOutline } from '../../src/view/canvas/shapes/outline';

const size = { w: 200, h: 100 };
const box = { loops: [[{ x: 0, y: 0 }, { x: 200, y: 0 }, { x: 200, y: 100 }, { x: 0, y: 100 }]] };
const wire = (camera: string, depth?: number) =>
  readThreeD({ scene: { camera: { preset: camera }, light: { rig: 'threePt', dir: 't' } }, shape: { material: 'legacyWireframe', depth } })!;

describe('wireframes', () => {
  it('join front and back at the corners', () => {
    const lines = wireLines(box, wire('obliqueTopRight', 40), size, 96);
    expect(lines).toHaveLength(2 + 4);
    expect(lines.slice(0, 2).every((l) => l.length === 5)).toBe(true);
    // The back lies away from the front.
    expect(Math.hypot(lines[0][0].x - lines[1][0].x, lines[0][0].y - lines[1][0].y)).toBeGreaterThan(10);
    expect(wireLines(box, wire('orthographicFront'), size, 96)).toHaveLength(1);
  });

  it('show few facets of a curve, and end whatever the outline', () => {
    const outline = solidOutline({ kind: 'ellipse', fill: { kind: 'srgb', value: '#000000' } }, size) as SolidOutline;
    const joins = wireLines(outline, wire('isometricLeftDown', 40), size, 96).length - 2;
    expect(joins).toBeGreaterThan(24);
    expect(joins).toBeLessThan(40);
    const zigzag = Array.from({ length: 9000 }, (_, i) => ({ x: i, y: i % 2 }));
    expect(wireLines({ loops: [zigzag] }, wire('isometricLeftDown', 40), size, 96).length).toBeLessThanOrEqual(2002);
    expect(wireLines({ loops: [] }, wire('isometricLeftDown', 40), size, 96)).toEqual([]);
  });
});

describe('the outline of a line', () => {
  it('is as wide as the line, with solid heads', () => {
    const ends = { start: { x: 0, y: 0, angle: Math.PI }, end: { x: 100, y: 0, angle: 0 } };
    const outline = lineOutline([{ x: 0, y: 0 }, { x: 100, y: 0 }], ends, { end: { kind: 'triangle', size: 'lg' } }, 6)!;
    if (!('loops' in outline)) throw new Error();
    const field = polygonField(outline.loops, { ...outline, cell: 0.5, reach: 20, margin: 4, maxCells: 1e5 })!;
    expect(distanceAt(field, 50, 0)).toBeCloseTo(3, 0);
    expect(distanceAt(field, 50, 5)).toBeLessThan(0);
    // Broader at the head.
    expect(distanceAt(field, 88, 5)).toBeGreaterThan(-0.6);
    const bevel = readThreeD({ shape: { bevelTop: { w: 2, h: 2, preset: 'circle' } } })!;
    expect(bakeSolid(outline, bevel, { size: { w: 100, h: 14 }, pxPerInch: 96, scale: 1 })).toBeDefined();
    expect(lineOutline([], {}, undefined, 6)).toBeUndefined();
  });
});
