import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../src/view/canvas/test-canvas-env';
import { multiply, type Affine } from '../../../src/model/effects';
import type { ConnectorElement } from '../../../src/model/connector';
import type { Effects, GroupElement, ShapeElement, Stroke, TextElement } from '../../../src/model/element';
import { MemSlidesStore } from '../../../src/store/memory';
import { defaultLight } from '../../../src/themes/default-light';
import { drawConnector } from '../../../src/view/canvas/connector-renderer';
import { drawElement } from '../../../src/view/canvas/element-renderer';
import { drawShape } from '../../../src/view/canvas/shape-renderer';
import { drawText } from '../../../src/view/canvas/text-renderer';
import { paintWithEffects } from '../../../src/view/canvas/silhouette-effects';
import { strokeShapePath } from '../../../src/view/canvas/stroke-renderer';

/** One drawing call, with what the state of its canvas was. */
type Op = { op: string; canvas: string; m: Affine; state: Record<string, unknown>; args: unknown[] };

let ops: Op[];
let made: number;

/** A canvas that keeps its transform and state, and records what is drawn. */
function fakeCanvas(name: string, width = 0, height = 0): HTMLCanvasElement {
  type S = { m: Affine } & Record<string, unknown>;
  let s: S = { m: { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 } };
  const stack: S[] = [];
  const move = (n: Partial<Affine>) => {
    s.m = multiply(s.m, { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0, ...n });
  };
  const methods: Record<string, (...args: never[]) => unknown> = {
    save: () => void stack.push({ ...s }),
    restore: () => void (s = stack.pop() ?? s),
    getTransform: () => ({ ...s.m }),
    setTransform: (a: number, b: number, c: number, d: number, e: number, f: number) => {
      s.m = { a, b, c, d, e, f };
    },
    translate: (e: number, f: number) => move({ e, f }),
    scale: (a: number, d: number) => move({ a, d }),
    rotate: (r: number) => move({ a: Math.cos(r), b: Math.sin(r), c: -Math.sin(r), d: Math.cos(r) }),
    setLineDash: (dash: number[]) => void (s.dash = dash),
    transform: (a: number, b: number, c: number, d: number, e: number, f: number) => move({ a, b, c, d, e, f }),
    createLinearGradient: () => ({ addColorStop: () => undefined }),
    measureText: (text: string) => ({
      width: 10 * text.length, actualBoundingBoxLeft: 0, actualBoundingBoxRight: 10 * text.length,
      actualBoundingBoxAscent: 10, actualBoundingBoxDescent: 0,
    }),
  };
  const canvas = { name, width, height } as unknown as HTMLCanvasElement;
  const ctx = new Proxy({}, {
    get: (_, prop: string) => {
      if (prop in methods) return methods[prop];
      if (prop === 'canvas') return canvas;
      if (['fill', 'stroke', 'fillRect', 'fillText', 'drawImage', 'clip'].includes(prop)) {
        return (...args: unknown[]) => {
          const { m, ...state } = s;
          ops.push({ op: prop, canvas: name, m, state, args });
        };
      }
      return prop in s ? s[prop] : () => undefined;
    },
    set: (_, prop: string, value) => ((s[prop] = value), true),
  });
  canvas.getContext = (() => ctx) as never;
  return canvas;
}

beforeEach(() => {
  ops = [];
  made = 0;
  vi.stubGlobal('document', { createElement: () => fakeCanvas(`layer${made++}`) });
});
afterEach(() => vi.unstubAllGlobals());

const BLACK = { kind: 'srgb', value: '#000000' } as const;
const shadow = { color: BLACK, opacity: 0.5, angle: 0, distance: 10, blur: 4, rotWithShape: true };
const screen = () => fakeCanvas('screen').getContext('2d')!;
const SIZE = { w: 100, h: 50 };
const paint = (ctx: CanvasRenderingContext2D, effects: Effects, options = {}) =>
  paintWithEffects(ctx, SIZE, effects, defaultLight, (t) => t.fillRect(0, 0, 100, 50), options);

describe('paintWithEffects', () => {
  it('leaves a shadow made in the app alone', () => {
    const { rotWithShape: _, ...own } = shadow;
    expect(paint(screen(), { shadow: own })).toBe(false);
    expect(ops).toEqual([]);
  });

  it('gives up without a canvas to work on', () => {
    vi.stubGlobal('document', undefined);
    expect(paint(screen(), { glow: { color: BLACK, opacity: 1, radius: 5 } })).toBe(false);
  });

  it('scales and turns a plain shadow with the canvas', () => {
    const ctx = screen();
    ctx.scale(2, 2);
    ctx.rotate(Math.PI / 2);
    expect(paint(ctx, { shadow }, { single: true })).toBe(true);
    expect(ops).toHaveLength(1);
    const { shadowBlur, shadowOffsetX, shadowOffsetY } = ops[0].state as Record<string, number>;
    expect([shadowBlur, Math.round(shadowOffsetX), Math.round(shadowOffsetY)]).toEqual([8, 0, 20]);
  });

  it('casts one shadow for a body of several calls, then paints the body on it', () => {
    expect(paint(screen(), { shadow })).toBe(true);
    expect(ops.map((o) => `${o.canvas}.${o.op}`)).toEqual(['layer0.fillRect', 'screen.drawImage', 'screen.fillRect']);
    expect(ops[2].state.shadowBlur).toBeUndefined();
  });

  it('cuts a soft edge into the layer, not into the slide', () => {
    expect(paint(screen(), { softEdge: { radius: 6 } })).toBe(true);
    const cut = ops.filter((o) => o.state.globalCompositeOperation === 'destination-out');
    expect(cut.length).toBeGreaterThan(0);
    expect(cut.every((o) => o.canvas !== 'screen')).toBe(true);
    expect(ops.filter((o) => o.canvas === 'screen').map((o) => o.op)).toEqual(['drawImage']);
  });

  it('fades a small soft edge on a finer layer, as in a thumbnail', () => {
    const widthOf = (zoom: number, effects: Effects) => {
      ops = [];
      const ctx = screen();
      ctx.scale(zoom, zoom);
      paint(ctx, effects);
      return (ops.find((o) => o.canvas === 'screen')!.args[0] as HTMLCanvasElement).width;
    };
    // Layers of 200 slide pixels either way, instead of a quarter of them.
    expect(widthOf(0.25, { softEdge: { radius: 8 } })).toBe(widthOf(1, { softEdge: { radius: 8 } }));
    expect(widthOf(0.01, { softEdge: { radius: 8 } })).toBeLessThan(20);
  });

  it('keeps layers within bounds, whatever the size and zoom', () => {
    const ctx = screen();
    ctx.scale(1e4, 1e4);
    const sizes: number[] = [];
    vi.stubGlobal('document', {
      createElement: () => {
        const c = fakeCanvas('layer');
        let [w, h] = [0, 0];
        Object.defineProperty(c, 'width', { get: () => w, set: (v) => (w = v) });
        Object.defineProperty(c, 'height', { get: () => h, set: (v) => ((h = v), sizes.push(w * h)) });
        return c;
      },
    });
    paint(ctx, { glow: { color: BLACK, opacity: 1, radius: 1e9 }, softEdge: { radius: 5 } });
    expect(Math.max(...sizes)).toBeLessThanOrEqual(4096 * 4096 * 1.01);
  });
});

const shape = (data: Partial<ShapeElement['data']>, id = 's'): ShapeElement => ({
  id, type: 'shape', frame: { x: 0, y: 0, ...SIZE, rotation: 0 }, data: { kind: 'rect', fill: BLACK, ...data },
});

describe('effects on elements', () => {
  const doc = new MemSlidesStore().read();
  const draw = (el: ShapeElement | GroupElement) => drawElement(screen(), el, doc, defaultLight, () => {});

  it('casts one shadow for a whole group', () => {
    draw({
      id: 'g', type: 'group', frame: { x: 0, y: 0, ...SIZE, rotation: 0 },
      data: { children: [shape({}, 'a'), shape({}, 'b')], refSize: { ...SIZE }, effects: { shadow } },
    });
    const shaded = ops.filter((o) => o.canvas === 'screen' && o.state.shadowBlur);
    expect(shaded.map((o) => o.op)).toEqual(['drawImage']);
  });

  it('paints nested groups a bounded number of times', () => {
    let el: ShapeElement | GroupElement = shape({});
    for (let i = 0; i < 12; i++) {
      el = {
        id: `g${i}`, type: 'group', frame: { x: 0, y: 0, ...SIZE, rotation: 0 },
        data: { children: [el], refSize: { ...SIZE }, effects: { shadow } },
      };
    }
    draw(el);
    expect(ops.filter((o) => o.op === 'fill').length).toBeLessThan(40);
  });
});

describe('lines and freeforms', () => {
  const stroke: Stroke = { color: BLACK, width: 6 };
  const box = SIZE;
  const path = new Path2D();

  it('strokes a plain line as before and a double one with a gap', () => {
    strokeShapePath(screen(), stroke, path, defaultLight, box);
    expect(ops.map((o) => `${o.canvas}.${o.op}`)).toEqual(['screen.stroke']);
    ops = [];
    strokeShapePath(screen(), { ...stroke, compound: 'double' }, path, defaultLight, box);
    expect(ops.map((o) => [o.canvas, o.op, o.state.lineWidth, o.state.globalCompositeOperation])).toEqual([
      ['layer0', 'stroke', 6, undefined],
      ['layer0', 'stroke', expect.closeTo(2), 'destination-out'],
      ['screen', 'drawImage', undefined, undefined],
    ]);
  });

  it('clips a line inside a closed outline', () => {
    strokeShapePath(screen(), { ...stroke, align: 'inside' }, path, defaultLight, box, { rule: 'evenodd' });
    expect(ops[0]).toMatchObject({ op: 'clip', args: [path, 'evenodd'] });
    expect(ops[1].state.lineWidth).toBe(12);
  });

  it('has room for the tail of a callout', () => {
    const width = (kind?: 'wedgeRectCallout') => {
      strokeShapePath(screen(), { ...stroke, align: 'inside' }, path, defaultLight, box, { kind });
      return (ops.at(-1)!.args[0] as HTMLCanvasElement).width;
    };
    expect(width('wedgeRectCallout')).toBeGreaterThanOrEqual(width() + 2 * Math.max(SIZE.w, SIZE.h));
  });

  it('dashes in line widths', () => {
    strokeShapePath(screen(), { ...stroke, dash: 'custom', dashes: [8, 3] }, path, defaultLight, box);
    expect(ops[0].state.dash).toEqual([48, 18]);
  });

  it('fills and strokes each part of a freeform its own way', () => {
    const line = [{ c: 'M', x: 0, y: 0 }, { c: 'L', x: 1, y: 1 }] as const;
    drawShape(screen(), SIZE, {
      kind: 'freeform', fill: { kind: 'srgb', value: '#808080' }, stroke,
      path: {
        commands: [...line, ...line, ...line], rule: 'evenodd',
        parts: [{ count: 2, stroke: false }, { count: 2, fill: 'none' }, { count: 2, fill: 'darken', stroke: false }],
      },
    }, defaultLight);
    expect(ops.map((o) => o.op)).toEqual(['fill', 'stroke', 'fill']);
    expect(ops[0].args[1]).toBe('evenodd');
    expect(ops[2].state.fillStyle).not.toBe(ops[0].state.fillStyle);
  });
});

describe('connectors', () => {
  const connector = (extra: Partial<ConnectorElement>): ConnectorElement => ({
    id: 'c', type: 'connector', frame: { x: 0, y: 0, w: 0, h: 0, rotation: 0 }, routing: 'straight',
    start: { kind: 'free', x: 100, y: 50 }, end: { kind: 'free', x: 300, y: 50 }, arrowheads: {},
    stroke: { color: BLACK, width: 12 }, ...extra,
  });
  const draw = (extra: Partial<ConnectorElement>) => {
    drawConnector(screen(), connector(extra), new Map(), defaultLight);
    return ops.map((o) => [o.op, o.canvas]);
  };

  it('clears the gaps of a compound line on a layer around it', () => {
    expect(draw({ stroke: { color: BLACK, width: 12, compound: 'triple' }, arrowheads: { end: { kind: 'triangle', size: 'md', width: 'md' } } })).toEqual([
      ['clip', 'screen'], ['stroke', 'layer0'], ['stroke', 'layer0'], ['stroke', 'layer0'], ['drawImage', 'screen'],
      // The head stays whole.
      ['fill', 'screen'],
    ]);
    expect(ops[2].state).toMatchObject({ globalCompositeOperation: 'destination-out', lineWidth: 2 });
    expect((ops[4].args[0] as HTMLCanvasElement).width).toBe(200 + 4 * 12);
  });

  it('has room for a curve that reaches past its ends', () => {
    // From side to side of two boxes above each other: the ends share an x.
    const rect = (id: string, y: number) =>
      [id, { id, type: 'shape', frame: { x: 100, y, w: 200, h: 100, rotation: 0 }, data: { kind: 'rect' } } as ShapeElement] as const;
    const end = (elementId: string) => ({ kind: 'attached', elementId, siteIndex: 1 }) as const;
    const curve = connector({ routing: 'curved', start: end('a'), end: end('b'), stroke: { color: BLACK, width: 6, compound: 'double' } });
    drawConnector(screen(), curve, new Map([rect('a', 0), rect('b', 400)]), defaultLight);
    const [image] = ops.filter((o) => o.op === 'drawImage');
    expect((image.args[0] as HTMLCanvasElement).width).toBeGreaterThan(60);
  });

  it('casts the shadow and glow of a level line, which has no height', () => {
    draw({ effects: { shadow, glow: { color: BLACK, opacity: 1, radius: 8 } } });
    const casts = ops.filter((o) => o.canvas === 'screen' && o.op === 'drawImage');
    expect(casts).toHaveLength(2);
    // The line itself is drawn where it stands.
    expect(ops.at(-1)).toMatchObject({ op: 'stroke', canvas: 'screen', m: { a: 1, d: 1, e: 0, f: 0 } });
  });

  it('mirrors one below itself', () => {
    draw({ effects: { reflection: { opacity: 0.5, distance: 3, size: 1 } } });
    const mirror = ops.filter((o) => o.canvas === 'screen' && o.op === 'drawImage');
    expect(mirror).toHaveLength(1);
    // From the lower edge of the line, 6 px below its middle.
    expect(mirror[0].m).toMatchObject({ d: -1, f: 44 + 12 + 3 + 12 });
  });

  it('draws the line whatever a peer stored as its effects', () => {
    for (const junk of ['x', 7, {}, { shadow: 'x', glow: [], reflection: 1 }, { reflection: { size: NaN } }]) {
      ops = [];
      expect(draw({ effects: junk as never })).toContainEqual(['stroke', 'screen']);
    }
  });
});

describe('effects on text', () => {
  const RED = { kind: 'srgb', value: '#ff0000' } as const;
  const INNER = { color: BLACK, blur: 1, dx: 1, dy: 1 };
  const text = (style: object, body: object = {}): TextElement['data'] => ({
    blocks: [{ id: 'b', type: 'paragraph', inlines: [{ text: 'word', style: { color: RED, ...style } }], style: {} } as never],
    inset: { left: 0, top: 0, right: 0, bottom: 0 },
    ...body,
  });
  const draw = (data: TextElement['data']) => drawText(screen(), SIZE, data, defaultLight);
  const on = (canvas: string, op: string) => ops.filter((o) => o.canvas === canvas && o.op === op);

  it('mirrors a reflected run below its ink', () => {
    draw(text({ textEffects: { reflection: { opacity: 0.5, size: 1, distance: 0 } } }));
    const [image] = on('screen', 'drawImage');
    expect(on('screen', 'fillText')).toHaveLength(1);
    expect(image.m.d).toBeLessThan(0);
    expect(ops.indexOf(image)).toBeLessThan(ops.indexOf(on('screen', 'fillText')[0]));
  });

  it('shades a run inside its glyphs', () => {
    draw(text({ textEffects: { innerShadow: INNER } }));
    expect(on('screen', 'drawImage').length).toBeGreaterThan(0);
    expect(ops.filter((o) => o.op === 'fillText' && o.canvas !== 'screen').length).toBeGreaterThan(0);
  });

  it('bends text over a mesh once, and keeps the picture', () => {
    const data = text({}, { warp: { preset: 'textWave1' } });
    draw(data);
    expect(on('screen', 'fillText')).toEqual([]);
    expect(on('screen', 'drawImage')).toHaveLength(1);
    expect(ops.filter((o) => o.op === 'clip').length).toBeGreaterThan(100);
    ops = [];
    draw(data);
    expect(ops.map((o) => `${o.canvas}.${o.op}`)).toEqual(['screen.drawImage']);
    // Another text is another picture.
    draw(text({ bold: true }, { warp: { preset: 'textWave1' } }));
    expect(ops.some((o) => o.op === 'clip')).toBe(true);
  });

  it('turns the glyphs of text on a path one by one', () => {
    draw(text({}, { warp: { preset: 'textArchUp' } }));
    const glyphs = on('screen', 'fillText');
    expect(glyphs.map((o) => o.args[0]).join('')).toBe('word');
    expect(new Set(glyphs.map((o) => o.m.b.toFixed(3))).size).toBe(4);
  });

  it('casts the shadow of the bent text, not of the flat one', () => {
    draw(text({ textEffects: { shadow: INNER } }, { warp: { preset: 'textChevron' } }));
    expect(ops.filter((o) => o.op === 'fillText').every((o) => !o.state.shadowBlur)).toBe(true);
    expect(ops.some((o) => o.op === 'drawImage' && o.state.shadowBlur)).toBe(true);
  });

  it('paints text as it is when the warp makes no sense, or there is no canvas for it', () => {
    draw(text({}, { warp: { preset: 'nonsense' } }));
    expect(on('screen', 'fillText')).toHaveLength(1);
    ops = [];
    vi.stubGlobal('document', undefined);
    draw(text({ italic: true }, { warp: { preset: 'textWave2' } }));
    expect(on('screen', 'fillText')).toHaveLength(1);
  });
});
