import { describe, expect, it } from 'vitest';
import { alphaField, distanceAt, polygonField } from '../../src/model/distance-field';
import { readThreeD, type ThreeD } from '../../src/model/three-d';
import { bakeSolid, isSolid, isTurned, MAX_LIGHT, projection, type SolidOutline } from '../../src/model/three-d-bake';
import { CAMERAS, MATERIALS, PROFILES, RIGS } from '../../src/model/three-d-presets';

const size = { w: 200, h: 100 };
const box = (w = size.w, h = size.h) => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const outline: SolidOutline = { loops: [box()] };
const solid = (threeD: object): ThreeD => readThreeD(threeD)!;
const front = { camera: { preset: 'orthographicFront' }, light: { rig: 'threePt', dir: 't' } };
const bevel = { bevelTop: { w: 20, h: 20, preset: 'circle' } };
const bake = (threeD: object, extra = {}) =>
  bakeSolid(outline, solid(threeD), { size, pxPerInch: 96, scale: 1, ...extra });
/** Red light, 1 = as bright as painted. */
const lightAt = (b: NonNullable<ReturnType<typeof bake>>, x: number, y: number): number => {
  const [c, r] = [((x - b.x) / b.w) * b.cols, ((y - b.y) / b.h) * b.rows].map(Math.floor);
  return (b.light[4 * (r * b.cols + c)] / 255) * MAX_LIGHT;
};

describe('distance fields', () => {
  it('measure from the outline, inside and out', () => {
    const f = polygonField([box()], { cell: 1, reach: 60, margin: 20, maxCells: 1e5 })!;
    expect(distanceAt(f, 100, 30)).toBeCloseTo(30, 0);
    expect(distanceAt(f, 190, 50)).toBeCloseTo(10, 0);
    expect(distanceAt(f, 100, -10)).toBeLessThan(0);
  });

  it('see the pixels of text the same way', () => {
    const [cols, rows] = [40, 20];
    const inside = (i: number) => i % cols >= 5 && i % cols < 35 && i >= 4 * cols && i < 16 * cols;
    const f = alphaField((i) => (inside(i) ? 255 : 0), { x: 0, y: 0, cell: 1, cols, rows });
    expect(distanceAt(f, 20, 10)).toBeGreaterThan(4);
    expect(distanceAt(f, 1, 1)).toBeLessThanOrEqual(0);
  });
});

describe('baking solids', () => {
  it('knows what shows', () => {
    expect(isSolid(solid({ scene: front }))).toBe(false);
    expect(isSolid(solid({ scene: front, shape: bevel }))).toBe(true);
    expect(isTurned(front as never)).toBe(false);
    expect(isTurned({ ...front, camera: { preset: 'isometricLeftDown' } } as never)).toBe(true);
  });

  it('lights a bevel from above, and leaves the front level', () => {
    const b = bake({ scene: front, shape: bevel })!;
    expect(b.fronts).toBeUndefined();
    const middle = lightAt(b, 100, 50);
    expect(lightAt(b, 100, 5)).toBeGreaterThan(lightAt(b, 100, 95));
    expect(lightAt(b, 100, 95)).toBeLessThan(middle);
    expect(lightAt(b, 60, 50)).toBeCloseTo(middle, 1);
  });

  it('turns the lights the same way by a rotation as by a direction', () => {
    // The camera pictures of ECMA-376 fit 50 degrees, which light the top left.
    const at = (light: object) => {
      const b = bake({ scene: { ...front, light: { rig: 'harsh', dir: 't', ...light } }, shape: bevel })!;
      return [lightAt(b, 100, 5), lightAt(b, 195, 50), lightAt(b, 100, 95), lightAt(b, 5, 50)];
    };
    const turned = at({ rot: { lat: 0, lon: 0, rev: Math.PI / 4 } });
    at({ dir: 'tr' }).forEach((v, i) => expect(turned[i]).toBeCloseTo(v, 1));
    expect(turned[0]).toBeGreaterThan(turned[2] + 0.5);
  });

  it('shows the sides of a turned solid', () => {
    const b = bake({ scene: { ...front, camera: { preset: 'isometricLeftDown' } }, shape: { depth: 40 } })!;
    expect(b.wall!.some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
    expect(b.fronts!.length).toBeGreaterThan(0);
  });

  it('bakes every preset to finite numbers', () => {
    const cases = [
      ...[...CAMERAS.keys()].map((preset) => ({ scene: { ...front, camera: { preset } }, shape: { ...bevel, depth: 10 } })),
      ...[...RIGS.keys()].map((rig) => ({ scene: { ...front, light: { rig, dir: 'tl' } }, shape: bevel })),
      ...[...MATERIALS.keys()].map((material) => ({ scene: front, shape: { ...bevel, material } })),
      ...[...PROFILES.keys()].map((preset) => ({ scene: front, shape: { bevelTop: { w: 9, h: 9, preset } } })),
    ];
    // 62 cameras, 27 rigs, 15 materials but the wireframe, 12 bevels.
    expect(cases.length).toBeGreaterThanOrEqual(115);
    for (const threeD of cases) {
      const b = bake(threeD, { maxCells: 600 });
      expect(b, JSON.stringify(threeD)).toBeDefined();
      expect([b!.x, b!.y, b!.w, b!.h, b!.face, b!.textLight].every(Number.isFinite), JSON.stringify(threeD)).toBe(true);
    }
  });

  it('stays within its cells whatever is stored', () => {
    const huge = { bevelTop: { w: 1e9, h: 1e9, preset: 'circle' }, depth: 1e9, contour: 1e9, z: -1e9 };
    const rot = { lat: 1.57, lon: 1.57, rev: 9 };
    for (const camera of [{ preset: 'orthographicFront' }, { preset: 'perspectiveRelaxed', fov: 3.1, zoom: 100, rot }, { preset: 'obliqueTop', rot }]) {
      const b = bake({ scene: { ...front, camera }, shape: huge }, { maxCells: 2000 });
      if (b) expect(b.cols * b.rows).toBeLessThan(2600);
    }
    expect(bakeSolid({ loops: [] }, solid({ scene: front, shape: bevel }), { size, pxPerInch: 96, scale: 1 })).toBeUndefined();
  });

  it('puts the front where the camera sees it', () => {
    const flat = projection(front as never, size, 96);
    expect(flat.project(10, 20, 5)).toMatchObject({ x: 10, y: 20 });
    const turned = projection({ ...front, camera: { preset: 'perspectiveRelaxed' } } as never, size, 96);
    const width = (y: number) => turned.project(200, y, 0).x - turned.project(0, y, 0).x;
    // Leaning back, the upper edge is further away.
    expect(width(0)).toBeLessThan(width(100));
    // What is seen at a point of the picture is what was put there.
    const p = turned.project(30, 70, 0);
    const { at, along } = turned.sight(p.x, p.y);
    const t = -at[2] / along[2];
    expect(at[0] + along[0] * t).toBeCloseTo(30);
    expect(at[1] + along[1] * t).toBeCloseTo(70);
  });
});
