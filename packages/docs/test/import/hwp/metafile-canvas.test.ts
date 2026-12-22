import { describe, it, expect } from 'vitest';
import { paintDisplayList, type PaintOptions } from '../../../src/import/hwp/metafile/canvas.js';
import type {
  DisplayCommand,
  DisplayList,
  ImageCommand,
  PathCommand,
  RasterImage,
  StrokeStyle,
  TextCommand,
  ViewBox,
} from '../../../src/import/hwp/metafile/display-list.js';

type Entry = [string, ...unknown[]];

/**
 * A fake 2D context that logs every method call as `[name, ...args]` and
 * every property assignment as `['=prop', value]`. `measureText` reports
 * 10px per character; `createPattern` returns a tagged token.
 */
function recorder() {
  const log: Entry[] = [];
  const props: Record<string, unknown> = {};
  const methods: Record<string, (...a: unknown[]) => unknown> = {
    measureText: (t) => ({ width: String(t).length * 10 }),
    createPattern: (src) => ({ pattern: src }),
    createImageData: (w, h) => ({ data: new Uint8ClampedArray((w as number) * (h as number) * 4) }),
  };
  const ctx = new Proxy(props, {
    get(_t, key: string) {
      if (key in props) return props[key];
      return (...args: unknown[]) => {
        log.push([key, ...args]);
        return methods[key]?.(...args);
      };
    },
    set(_t, key: string, value) {
      props[key] = value;
      log.push([`=${key}`, value]);
      return true;
    },
  });
  return { ctx: ctx as unknown as CanvasRenderingContext2D, log };
}

function setup(pixelScale = 1) {
  const main = recorder();
  const scratch: { width: number; height: number; log: Entry[] }[] = [];
  const opts: PaintOptions = {
    pixelScale,
    createCanvas: (width, height) => {
      const r = recorder();
      scratch.push({ width, height, log: r.log });
      return { width, height, getContext: () => r.ctx } as unknown as OffscreenCanvas;
    },
  };
  return { ...main, scratch, opts };
}

function list(commands: DisplayCommand[], viewBox: ViewBox = { left: 0, top: 0, right: 100, bottom: 100 }): DisplayList {
  return { format: 'emf', viewBox, commands, stats: { records: 0, unknown: {}, truncated: false } };
}

const calls = (log: Entry[], name: string) => log.filter((e) => e[0] === name).map((e) => e.slice(1));
const lastSet = (log: Entry[], prop: string) => {
  const sets = calls(log, `=${prop}`);
  return sets[sets.length - 1]?.[0];
};

const pen = (over: Partial<StrokeStyle> = {}): StrokeStyle => ({
  color: '#ff0000',
  width: 1,
  cosmetic: false,
  cap: 'round',
  join: 'miter',
  ...over,
});

const text = (over: Partial<TextCommand> = {}, font: Partial<TextCommand['font']> = {}): TextCommand => ({
  kind: 'text',
  x: 10,
  y: 20,
  text: 'Hi',
  font: { family: 'Arial', size: 10, weight: 400, italic: false, underline: false, strikeout: false, ...font },
  color: '#123456',
  align: 'left',
  baseline: 'alphabetic',
  angle: 0,
  ...over,
});

const image = (over: Partial<ImageCommand> = {}): ImageCommand => {
  const img: RasterImage = { width: 2, height: 2, data: new Uint8ClampedArray(16).fill(7) };
  return {
    kind: 'image',
    image: img,
    sx: 0,
    sy: 0,
    sw: 2,
    sh: 2,
    origin: [10, 10],
    ex: [20, 0],
    ey: [0, 30],
    composite: 'multiply',
    ...over,
  };
};

/** Every save() is matched by a restore(), and the depth never goes negative. */
function expectBalanced(log: Entry[]) {
  let depth = 0;
  for (const [name] of log) {
    if (name === 'save') depth++;
    if (name === 'restore') depth--;
    expect(depth).toBeGreaterThanOrEqual(0);
  }
  expect(depth).toBe(0);
}

describe('paintDisplayList', () => {
  it('maps the viewBox onto the canvas pixels', () => {
    const { ctx, log, opts } = setup();
    const path: PathCommand = {
      kind: 'path',
      path: [['M', 100, 200], ['L', 300, 400], ['C', 100, 200, 200, 300, 300, 400], ['Z']],
      stroke: pen(),
    };
    paintDisplayList(ctx, list([path], { left: 100, top: 200, right: 300, bottom: 400 }), 400, 100, opts);
    expect(calls(log, 'moveTo')).toEqual([[0, 0]]);
    expect(calls(log, 'lineTo')).toEqual([[400, 100]]);
    expect(calls(log, 'bezierCurveTo')).toEqual([[0, 0, 200, 50, 400, 100]]);
    expect(calls(log, 'closePath')).toHaveLength(1);
  });

  it('flips y when the viewBox bottom is above its top', () => {
    const { ctx, log, opts } = setup();
    const path: PathCommand = { kind: 'path', path: [['M', 0, 100], ['L', 50, 0]], stroke: pen() };
    paintDisplayList(ctx, list([path], { left: 0, top: 100, right: 100, bottom: 0 }), 200, 200, opts);
    // Page y=100 is the top edge (-0 is still the top), y=0 the bottom edge.
    expect(calls(log, 'moveTo')).toEqual([[0, -0]]);
    expect(calls(log, 'lineTo')).toEqual([[100, 200]]);
  });

  it('paints nothing for a zero-size viewBox', () => {
    for (const viewBox of [
      { left: 5, top: 0, right: 5, bottom: 100 },
      { left: 0, top: 7, right: 100, bottom: 7 },
    ]) {
      const { ctx, log, opts } = setup();
      paintDisplayList(ctx, list([{ kind: 'path', path: [['M', 0, 0], ['L', 1, 1]], stroke: pen() }, text()], viewBox), 100, 100, opts);
      expect(log).toEqual([]);
    }
  });

  it('fills with the fill rule before stroking', () => {
    const { ctx, log, opts } = setup();
    paintDisplayList(
      ctx,
      list([
        { kind: 'path', path: [['M', 0, 0]], fill: { color: '#00ff00', rule: 'evenodd' }, stroke: pen() },
        { kind: 'path', path: [['M', 0, 0]], fill: { color: '#0000ff', rule: 'nonzero' } },
      ]),
      100,
      100,
      opts,
    );
    const names = log.map((e) => e[0]).filter((n) => n === 'fill' || n === 'stroke' || n === '=fillStyle');
    expect(names).toEqual(['=fillStyle', 'fill', 'stroke', '=fillStyle', 'fill']);
    expect(calls(log, 'fill')).toEqual([['evenodd'], ['nonzero']]);
    expect(calls(log, '=fillStyle')).toEqual([['#00ff00'], ['#0000ff']]);
    expect(lastSet(log, 'strokeStyle')).toBe('#ff0000');
    expect(lastSet(log, 'lineCap')).toBe('round');
    expect(lastSet(log, 'lineJoin')).toBe('miter');
  });

  it('scales a geometric pen and keeps a cosmetic pen at pixelScale', () => {
    // 4x scale in both axes.
    const { ctx, log, opts } = setup(2);
    paintDisplayList(
      ctx,
      list([
        { kind: 'path', path: [['M', 0, 0]], stroke: pen({ width: 3 }) },
        { kind: 'path', path: [['M', 0, 0]], stroke: pen({ width: 50, cosmetic: true }) },
        { kind: 'path', path: [['M', 0, 0]], stroke: pen({ width: 0.1 }) },
      ]),
      400,
      400,
      opts,
    );
    // 3 * 4 = 12; cosmetic = pixelScale; tiny pens never thinner than pixelScale.
    expect(calls(log, '=lineWidth')).toEqual([[12], [2], [2]]);
  });

  it('never draws a cosmetic pen thinner than one pixel', () => {
    const { ctx, log, opts } = setup(0.5);
    paintDisplayList(ctx, list([{ kind: 'path', path: [['M', 0, 0]], stroke: pen({ cosmetic: true }) }]), 100, 100, opts);
    expect(calls(log, '=lineWidth')).toEqual([[1]]);
  });

  it('scales dash patterns by the rendered line width', () => {
    const { ctx, log, opts } = setup(0.5);
    paintDisplayList(
      ctx,
      list([
        { kind: 'path', path: [['M', 0, 0]], stroke: pen({ width: 2, dash: [3, 1] }) },
        { kind: 'path', path: [['M', 0, 0]], stroke: pen({ cosmetic: true, dash: [3, 1] }) },
        { kind: 'path', path: [['M', 0, 0]], stroke: pen() },
      ]),
      200,
      200,
      opts,
    );
    // Geometric: width 2*2 = 4. Cosmetic: 1px line (pixelScale 0.5 clamps to 1).
    expect(calls(log, 'setLineDash')).toEqual([[[12, 4]], [[3, 1]], [[]]]);
  });

  it('fills a hatch brush with a cached pattern tile', () => {
    const { ctx, log, scratch, opts } = setup(2);
    const hatched = (hatch: number): PathCommand => ({
      kind: 'path',
      path: [['M', 0, 0]],
      fill: { color: '#336699', rule: 'nonzero', hatch, hatchBackground: '#ffffff' },
    });
    paintDisplayList(ctx, list([hatched(4), hatched(4), hatched(2)]), 100, 100, opts);

    // One tile per distinct hatch, sized by pixelScale.
    expect(scratch.map((s) => [s.width, s.height])).toEqual([
      [16, 16],
      [16, 16],
    ]);
    const cross = scratch[0].log;
    expect(calls(cross, 'fillRect')).toEqual([[0, 0, 16, 16]]);
    expect(calls(cross, '=fillStyle')).toEqual([['#ffffff']]);
    expect(lastSet(cross, 'strokeStyle')).toBe('#336699');
    // HS_CROSS: one horizontal and one vertical line.
    expect(calls(cross, 'moveTo')).toEqual([
      [0, 8],
      [8, 0],
    ]);
    expect(calls(cross, 'lineTo')).toEqual([
      [16, 8],
      [8, 16],
    ]);
    // HS_FDIAGONAL: top-left to bottom-right.
    expect(calls(scratch[1].log, 'moveTo')).toEqual([[0, 0]]);
    expect(calls(scratch[1].log, 'lineTo')).toEqual([[16, 16]]);

    expect(calls(log, 'createPattern').map((c) => c[1])).toEqual(['repeat', 'repeat']);
    const styles = calls(log, '=fillStyle').map((c) => c[0] as { pattern: { width: number } });
    expect(styles).toHaveLength(3);
    expect(styles[0]).toBe(styles[1]);
    expect(styles[0]).not.toBe(styles[2]);
    expect(styles[0].pattern.width).toBe(16);
  });

  it('builds the font string from family, weight, italic and size', () => {
    const cases: [Partial<TextCommand['font']>, string][] = [
      [{ family: 'Arial' }, '400 20.00px "Arial", sans-serif'],
      [{ family: '바탕', weight: 700 }, '700 20.00px "바탕", serif'],
      [{ family: 'Courier New', italic: true }, 'italic 400 20.00px "Courier New", monospace'],
      [{ family: '' }, '400 20.00px sans-serif'],
      [{ family: 'Evil"\\Font' }, '400 20.00px "EvilFont", sans-serif'],
    ];
    for (const [font, expected] of cases) {
      const { ctx, log, opts } = setup();
      // 2x scale: a 10-unit em is 20px.
      paintDisplayList(ctx, list([text({}, font)]), 200, 200, opts);
      expect(lastSet(log, 'font')).toBe(expected);
    }
  });

  it('places text at the mapped point with its alignment and baseline', () => {
    const { ctx, log, opts } = setup();
    paintDisplayList(ctx, list([text({ align: 'right', baseline: 'top' })]), 200, 200, opts);
    expect(lastSet(log, 'fillStyle')).toBe('#123456');
    expect(lastSet(log, 'textAlign')).toBe('right');
    expect(lastSet(log, 'textBaseline')).toBe('top');
    expect(calls(log, 'translate')).toEqual([[20, 40]]);
    expect(calls(log, 'rotate')).toEqual([]);
    expect(calls(log, 'fillText')).toEqual([['Hi', 0, 0]]);
    expectBalanced(log);
  });

  it('draws dx-array glyphs left-aligned at each point', () => {
    const { ctx, log, opts } = setup();
    paintDisplayList(
      ctx,
      list([
        text({
          align: 'center',
          glyphs: [
            { text: 'A', x: 0, y: 10 },
            { text: 'B', x: 5, y: 10 },
          ],
        }),
      ]),
      100,
      100,
      opts,
    );
    expect(lastSet(log, 'textAlign')).toBe('left');
    expect(calls(log, 'translate')).toEqual([
      [0, 10],
      [5, 10],
    ]);
    expect(calls(log, 'fillText').map((c) => c[0])).toEqual(['A', 'B']);
    expectBalanced(log);
  });

  it('rotates by the escapement, mirrored under a flipped viewBox', () => {
    const angle = Math.PI / 6;
    const up = setup();
    paintDisplayList(up.ctx, list([text({ angle })]), 100, 100, up.opts);
    expect(calls(up.log, 'rotate')[0][0]).toBeCloseTo(angle);

    const flipped = setup();
    paintDisplayList(flipped.ctx, list([text({ angle })], { left: 0, top: 100, right: 100, bottom: 0 }), 100, 100, flipped.opts);
    expect(calls(flipped.log, 'rotate')[0][0]).toBeCloseTo(-angle);
    // Text stays upright: the size uses |sy|, no negative scale is applied.
    expect(lastSet(flipped.log, 'font')).toBe('400 10.00px "Arial", sans-serif');
    expect(calls(flipped.log, 'scale')).toEqual([]);
  });

  it('draws underline and strikeout bars under the measured width', () => {
    const { ctx, log, opts } = setup();
    // 1:1 scale, 16px em -> bar thickness 1; "Hi" measures 20px.
    paintDisplayList(ctx, list([text({ align: 'center' }, { size: 16, underline: true, strikeout: true })]), 100, 100, opts);
    expect(calls(log, 'fillRect')).toEqual([
      [-10, 1.6, 20, 1],
      [-10, -4.8, 20, 1],
    ]);
    // The bars are drawn inside the per-run save/restore, after the text.
    const order = log.map((e) => e[0]).filter((n) => ['save', 'fillText', 'fillRect', 'restore'].includes(n));
    expect(order).toEqual(['save', 'fillText', 'fillRect', 'fillRect', 'restore']);
  });

  it('skips text too small or too large to render', () => {
    const { ctx, log, opts } = setup();
    paintDisplayList(ctx, list([text({}, { size: 0.1 }), text({}, { size: 1e6 })]), 100, 100, opts);
    expect(calls(log, 'fillText')).toEqual([]);
  });

  it('draws an image through the destination parallelogram', () => {
    const { ctx, log, scratch, opts } = setup();
    const cmd = image();
    paintDisplayList(ctx, list([cmd, image({ image: cmd.image })]), 200, 200, opts);
    // The bitmap is uploaded once and reused.
    expect(scratch).toHaveLength(1);
    expect(scratch[0]).toMatchObject({ width: 2, height: 2 });
    const put = calls(scratch[0].log, 'putImageData');
    expect(put).toHaveLength(1);
    expect((put[0][0] as { data: Uint8ClampedArray }).data[0]).toBe(7);

    // 2x scale: origin (20,20), width edge 40px across, height edge 60px down.
    expect(calls(log, 'setTransform')[0]).toEqual([20, 0, 0, 30, 20, 20]);
    expect(calls(log, '=globalCompositeOperation')[0]).toEqual(['multiply']);
    expect(calls(log, 'drawImage')[0].slice(1)).toEqual([0, 0, 2, 2, 0, 0, 2, 2]);
    expectBalanced(log);
  });

  it('mirrors an image whose height edge points up, or under a flipped viewBox', () => {
    const own = setup();
    paintDisplayList(own.ctx, list([image({ origin: [0, 50], ey: [0, -50] })]), 100, 100, own.opts);
    expect(calls(own.log, 'setTransform')[0]).toEqual([10, 0, 0, -25, 0, 50]);

    const flipped = setup();
    paintDisplayList(flipped.ctx, list([image()], { left: 0, top: 100, right: 100, bottom: 0 }), 100, 100, flipped.opts);
    expect(calls(flipped.log, 'setTransform')[0]).toEqual([10, -0, 0, -15, 10, 90]);
  });

  it('wraps clipped commands in a balanced save/restore', () => {
    const { ctx, log, opts } = setup();
    const clip = [
      [['M', 0, 0], ['L', 50, 0], ['L', 50, 50], ['Z']],
      [['M', 10, 10], ['L', 60, 10], ['L', 60, 60], ['Z']],
    ] as const;
    paintDisplayList(
      ctx,
      list([
        { kind: 'path', path: [['M', 0, 0]], fill: { color: '#000000', rule: 'nonzero' }, clip: clip as never },
        text({ clip: clip as never }),
        // Skipped text must still release its clip.
        text({ clip: clip as never }, { size: 0 }),
        image({ clip: clip as never }),
        { kind: 'path', path: [['M', 0, 0]], stroke: pen(), clip: [] },
      ]),
      100,
      100,
      opts,
    );
    // Two clip paths per clipped command, intersected with nonzero.
    expect(calls(log, 'clip')).toEqual(Array(8).fill(['nonzero']));
    expectBalanced(log);
    // The fill happens inside the clip, before its restore.
    const order = log.map((e) => e[0]).filter((n) => ['save', 'clip', 'fill', 'restore'].includes(n));
    expect(order.slice(0, 5)).toEqual(['save', 'clip', 'clip', 'fill', 'restore']);
  });
});
