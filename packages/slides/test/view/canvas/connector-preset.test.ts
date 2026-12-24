import { describe, expect, it } from 'vitest';
import type { ConnectorElement, ConnectorPreset } from '../../../src/model/connector';
import { mapConnectorPreset, readConnectorPreset } from '../../../src/model/connector-preset';
import type { Element } from '../../../src/model/element';
import { buildElementWorldLookup, bakeGroupScale } from '../../../src/model/group';
import { bendHandles, dragBend } from '../../../src/view/canvas/connector-bend';
import { buildConnectorPath, computeConnectorFrame } from '../../../src/view/canvas/connector-frame';
import { pathMidpoint } from '../../../src/view/canvas/connector-label-layout';
import { connectorEnds, pathCurves } from '../../../src/view/canvas/routing';
import { hitTestElement } from '../../../src/view/editor/element-hit';

const NONE = new Map<string, Element>();
const Q = Math.PI / 2;
type P = [number, number];

/** A connector as a file stores it: `preset.span` is the box it came in. */
function conn(
  a: P,
  b: P,
  preset: Partial<ConnectorPreset> & { bends: ConnectorPreset['bends'] },
  routing: 'elbow' | 'curved' = 'elbow',
): ConnectorElement {
  return {
    id: 'c',
    type: 'connector',
    routing,
    start: { kind: 'free', x: a[0], y: a[1] },
    end: { kind: 'free', x: b[0], y: b[1] },
    arrowheads: {},
    frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 },
    preset: { span: { x: b[0] - a[0], y: b[1] - a[1] }, ...preset },
  };
}
const move = (c: ConnectorElement, side: 'start' | 'end', p: P): ConnectorElement => ({
  ...c,
  [side]: { kind: 'free', x: p[0], y: p[1] },
});
const points = (c: ConnectorElement, lookup: ReadonlyMap<string, Element> = NONE): P[] => {
  const path = buildConnectorPath(c, lookup);
  if (!('points' in path)) throw new Error('not a polyline');
  return path.points.map((p) => [Math.round(p.x * 100) / 100 + 0, Math.round(p.y * 100) / 100 + 0]);
};
const box = (id: string, x: number, y: number): Element =>
  ({ id, type: 'shape', frame: { x, y, w: 100, h: 100, rotation: 0 }, data: { kind: 'rect' } }) as Element;

describe('elbow presets (presetShapeDefinitions)', () => {
  it.each<[string, ConnectorPreset['bends'], number[] | undefined, P[]]>([
    ['bent 2', 2, undefined, [[0, 0], [200, 0], [200, 100]]],
    ['bent 3', 3, undefined, [[0, 0], [100, 0], [100, 100], [200, 100]]],
    ['bent 3, 25%', 3, [25000], [[0, 0], [50, 0], [50, 100], [200, 100]]],
    ['bent 3, negative', 3, [-10000], [[0, 0], [-20, 0], [-20, 100], [200, 100]]],
    ['bent 4', 4, [25000, 120000], [[0, 0], [50, 0], [50, 120], [200, 120], [200, 100]]],
    ['bent 5', 5, [-10000, 30000, 110000], [[0, 0], [-20, 0], [-20, 30], [220, 30], [220, 100], [200, 100]]],
  ])('%s', (_n, bends, adj, expected) => {
    expect(points(conn([0, 0], [200, 100], { bends, adj }))).toEqual(expected);
  });

  it('a mirrored box needs nothing but its end points', () => {
    expect(points(conn([200, 100], [0, 0], { bends: 3, adj: [25000] }))).toEqual([
      [200, 100], [150, 100], [150, 0], [0, 0],
    ]);
  });

  it('a quarter turn leaves along y', () => {
    expect(points(conn([0, 0], [100, 200], { bends: 2, angle: Q }))).toEqual([[0, 0], [0, 200], [100, 200]]);
    expect(points(conn([0, 0], [100, 200], { bends: 3, adj: [25000], angle: 3 * Q }))).toEqual([
      [0, 0], [0, 50], [100, 50], [100, 200],
    ]);
  });

  it('follows moved ends, keeping a loop its distance and side', () => {
    // PowerPoint's U-turn: a box 2 px wide and an adjustment of 1800%.
    const u = conn([100, 0], [102, 100], { bends: 3, adj: [1800000] });
    expect(points(u)[1]).toEqual([136, 0]);
    expect(points(move(u, 'end', [300, 100]))[1]).toEqual([334, 0]);
    expect(points(move(u, 'end', [40, 100]))[1]).toEqual([134, 0]);
    expect(points(move(u, 'end', [100, 100]))[1]).toEqual([134, 0]);
  });
});

describe('curved presets', () => {
  it('curved 2 and 3 use the control points of the definitions', () => {
    const two = pathCurves(buildConnectorPath(conn([0, 0], [200, 100], { bends: 2 }, 'curved'), NONE))!;
    expect(two).toEqual([{ p0: { x: 0, y: 0 }, c1: { x: 100, y: 0 }, c2: { x: 200, y: 50 }, p1: { x: 200, y: 100 } }]);
    const three = pathCurves(buildConnectorPath(conn([0, 0], [200, 100], { bends: 3, adj: [25000] }, 'curved'), NONE))!;
    expect(three).toEqual([
      { p0: { x: 0, y: 0 }, c1: { x: 25, y: 0 }, c2: { x: 50, y: 25 }, p1: { x: 50, y: 50 } },
      { p0: { x: 50, y: 50 }, c1: { x: 50, y: 75 }, c2: { x: 125, y: 100 }, p1: { x: 200, y: 100 } },
    ]);
  });

  it.each([[4, 3], [5, 4]] as const)('curved %i has %i pieces that join', (bends, n) => {
    const curves = pathCurves(buildConnectorPath(conn([0, 0], [200, 100], { bends, adj: [-10000, 140000, 120000] }, 'curved'), NONE))!;
    expect(curves).toHaveLength(n);
    for (let i = 1; i < n; i++) expect(curves[i].p0).toEqual(curves[i - 1].p1);
  });

  it('frame, hit test, label and arrowheads read every piece', () => {
    const c = conn([0, 0], [200, 100], { bends: 3, adj: [150000] }, 'curved');
    const f = computeConnectorFrame(c, NONE);
    expect(f.x + f.w).toBeCloseTo(300.5, 1);
    expect(hitTestElement(c, 300, 50, undefined as never, { elements: NONE })).toBe(true);
    expect(hitTestElement(c, 100, 50, undefined as never, { elements: NONE })).toBe(false);
    expect(pathMidpoint(buildConnectorPath(c, NONE)).x).toBeGreaterThan(200);
    const ends = connectorEnds(buildConnectorPath(c, NONE));
    expect(Math.cos(ends.start.angle)).toBeCloseTo(-1); // leaves to the right
    expect(Math.cos(ends.end.angle)).toBeCloseTo(-1); // comes back to the left
  });

  it('heads keep a direction when the first leg has no length', () => {
    const c = conn([0, 0], [200, 100], { bends: 3, adj: [0] }, 'curved');
    expect(Math.sin(connectorEnds(buildConnectorPath(c, NONE)).start.angle)).toBeCloseTo(-1);
  });
});

describe('attached presets', () => {
  const c: ConnectorElement = {
    ...conn([100, 50], [300, 250], { bends: 3, adj: [30000] }),
    start: { kind: 'attached', elementId: 'a', siteIndex: 1 },
    end: { kind: 'attached', elementId: 'b', siteIndex: 3 },
  };
  const at = (bx: number, by: number) => new Map([['a', box('a', 0, 0)], ['b', box('b', bx, by)]]);

  it('is drawn as stored and follows its shapes', () => {
    expect(points(c, at(300, 200))[1]).toEqual([160, 50]);
    expect(points(c, at(500, 400))[1]).toEqual([220, 50]);
  });

  it('is routed again while an end would run into its shape', () => {
    const { preset: _p, ...auto } = c;
    expect(points(c, at(-400, 200))).toEqual(points(auto, at(-400, 200)));
    expect(points(c, at(300, 200))[1]).toEqual([160, 50]);
  });

  it('keeps what the file drew even when it runs into the shape', () => {
    const odd = { ...c, preset: { bends: 3, adj: [-10000], span: { x: 200, y: 200 } } } as ConnectorElement;
    expect(points(odd, at(300, 200))[1]).toEqual([80, 50]);
  });
});

describe('handles', () => {
  it('one per adjustment, at the definition’s position', () => {
    const at = (bends: ConnectorPreset['bends'], adj: number[]) =>
      bendHandles(conn([0, 0], [200, 100], { bends, adj }), NONE);
    expect(at(2, [])).toEqual([]);
    expect(at(3, [25000])).toEqual([{ x: 50, y: 50 }]);
    expect(at(4, [25000, 120000])).toEqual([{ x: 50, y: 60 }, { x: 125, y: 120 }]);
    expect(at(5, [25000, 50000, 75000])).toEqual([{ x: 50, y: 25 }, { x: 100, y: 50 }, { x: 150, y: 75 }]);
  });

  it('a drag moves its own leg only, outside the box too', () => {
    const c = conn([0, 0], [200, 100], { bends: 4, adj: [25000, 50000] });
    const patch = dragBend(c, 1, { x: 999, y: 130 }, NONE)!;
    expect(patch.preset?.adj).toEqual([25000, 130000]);
    expect(points({ ...c, ...patch })[2]).toEqual([50, 130]);
  });

  it('can pull a loop out of ends that line up', () => {
    const c = conn([100, 0], [100, 100], { bends: 3 });
    const patch = dragBend(c, 0, { x: 140, y: 0 }, NONE)!;
    expect(points({ ...c, ...patch })[1]).toEqual([140, 0]);
  });

  it('auto-routed connectors keep their single bend', () => {
    const { preset: _p, ...auto } = conn([0, 0], [200, 100], { bends: 3 });
    expect(bendHandles(auto, NONE)).toEqual([{ x: 100, y: 50 }]);
    expect(dragBend(auto, 0, { x: 50, y: 50 }, NONE)).toEqual({ elbowBend: 0.25 });
  });
});

describe('reading peer-written presets', () => {
  const read = (preset: unknown, over: object = {}) =>
    readConnectorPreset({ ...conn([0, 0], [1, 1], { bends: 3 }), preset, ...over } as ConnectorElement);
  const span = { x: 10, y: 10 };
  it('ignores malformed ones', () => {
    for (const bad of [null, 'x', { bends: 6, span }, { bends: '3', span }, { bends: 3 }, { bends: 3, span: { x: NaN, y: 0 } },
      { bends: 3, span, angle: Infinity }]) {
      expect(read(bad)).toBeUndefined();
    }
  });
  it('replaces bad adjustments and bounds how far a loop reaches', () => {
    expect(read({ bends: 5, span, adj: [NaN, 7, '9'] })?.adj).toEqual([50000, 7, 50000]);
    const far = points(conn([0, 0], [200, 100], { bends: 3, adj: [1e300] }));
    expect(far[1][0]).toBeLessThan(20000);
  });
  it('gives way to a bend an older client wrote, and to straight routing', () => {
    expect(read({ bends: 3, span }, { elbowBend: 0.2 })).toBeUndefined();
    expect(read({ bends: 3, span }, { routing: 'straight' })).toBeUndefined();
  });
});

describe('groups', () => {
  it('scales, turns and mirrors with its group', () => {
    const c = conn([0, 0], [100, 100], { bends: 3, adj: [150000] });
    const lift = (f: (p: { x: number; y: number }) => { x: number; y: number }) => {
      const e = f({ x: 100, y: 100 });
      const s = f({ x: 0, y: 0 });
      return points({ ...move(move(c, 'start', [s.x, s.y]), 'end', [e.x, e.y]), ...mapConnectorPreset(c, f) });
    };
    expect(lift((p) => ({ x: p.x * 2 + 5, y: p.y }))[1]).toEqual([305, 0]);
    expect(lift((p) => ({ x: -p.y, y: p.x }))[1]).toEqual([0, 150]);
    expect(lift((p) => ({ x: -p.x, y: p.y }))[1]).toEqual([-150, 0]);
  });

  it('through the world lookup and a baked resize', () => {
    const child = conn([0, 0], [100, 100], { bends: 3, adj: [150000] });
    const group = {
      id: 'g', type: 'group', frame: { x: 0, y: 0, w: 400, h: 100, rotation: 0 },
      data: { children: [child], refSize: { w: 200, h: 100 } },
    } as Element;
    const world = buildElementWorldLookup([group]).get('c') as ConnectorElement;
    expect(points(world)[1]).toEqual([300, 0]);
    const baked = bakeGroupScale(group as never).children[0] as ConnectorElement;
    expect(points(baked)[1]).toEqual([300, 0]);
  });
});

describe('app-made curves with two free ends', () => {
  it('bend along the longer axis instead of drawing the chord', () => {
    const { preset: _p, ...c } = conn([0, 0], [300, 100], { bends: 3 }, 'curved');
    const [curve] = pathCurves(buildConnectorPath(c, NONE))!;
    expect(curve.c1.y).toBeCloseTo(0);
    expect(curve.c2.y).toBeCloseTo(100);
    const [tall] = pathCurves(buildConnectorPath(move(c, 'end', [100, -300]), NONE))!;
    expect(tall.c1.x).toBeCloseTo(0);
    expect(tall.c1.y).toBeLessThan(0);
  });
});
