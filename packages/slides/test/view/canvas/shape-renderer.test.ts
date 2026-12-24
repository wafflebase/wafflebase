import { describe, it, expect, vi } from 'vitest';
import type { ShapeElement } from '../../../src/model/element';
import type { Theme } from '../../../src/model/theme';
import { asCtx, createCtxSpy } from '../../../src/view/canvas/ctx-spy';
// Install Path2D global before importing the renderer/builders.
import '../../../src/view/canvas/test-canvas-env';
import {
  drawShape,
  shapeTextInset,
  shapeTextFrame,
  SHAPE_TEXT_PADDING,
} from '../../../src/view/canvas/shape-renderer';

const THEME: Theme = {
  id: 't', name: 't',
  colors: {
    text: '#000', background: '#fff', textSecondary: '#444', backgroundAlt: '#f3f3f3',
    accent1: '#abc', accent2: '#bcd', accent3: '#cde', accent4: '#def',
    accent5: '#e0e1e2', accent6: '#f0f1f2',
    hyperlink: '#11c', visitedHyperlink: '#71a',
  },
  fonts: { heading: 'Inter', body: 'Inter' },
};

const size = { w: 100, h: 60 };
const shape = (data: ShapeElement['data']): ShapeElement['data'] => data;
const srgb = (value: string) => ({ kind: 'srgb' as const, value });

describe('drawShape — rect', () => {
  it('fills a rectangle path with the given fill', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({ kind: 'rect', fill: srgb('#abc') }), THEME);
    expect(ctx.fillStyle).toBe('#abc');
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    expect(ctx.fill.mock.calls[0][0]).toBeInstanceOf(Path2D);
  });

  it('strokes a rectangle path when stroke is set', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({
      kind: 'rect', stroke: { color: srgb('#000'), width: 3 },
    }), THEME);
    expect(ctx.strokeStyle).toBe('#000');
    expect(ctx.lineWidth).toBe(3);
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.stroke.mock.calls[0][0]).toBeInstanceOf(Path2D);
  });

  it('skips fill and stroke when neither is set', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({ kind: 'rect' }), THEME);
    expect(ctx.fill).not.toHaveBeenCalled();
    expect(ctx.stroke).not.toHaveBeenCalled();
  });

  it('resolves a role-bound fill through the theme', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({
      kind: 'rect', fill: { kind: 'role', role: 'accent1' },
    }), THEME);
    expect(ctx.fillStyle).toBe('#abc'); // accent1
  });
});

describe('drawShape — ellipse', () => {
  it('fills an ellipse path with the given fill', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({ kind: 'ellipse', fill: srgb('#0a0') }), THEME);
    expect(ctx.fillStyle).toBe('#0a0');
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    // Dispatcher passes a Path2D produced by buildEllipse; the actual
    // ellipse() call lives on Path2D and is opaque to the spy. Assert
    // on the dispatcher-level signal: a single Path2D argument (not the
    // 'evenodd' fill-rule literal that donut/star will use later).
    expect(ctx.fill.mock.calls[0][0]).toBeInstanceOf(Path2D);
  });

  it('resolves a role-bound fill through the theme', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({
      kind: 'ellipse', fill: { kind: 'role', role: 'accent2' },
    }), THEME);
    expect(ctx.fillStyle).toBe('#bcd'); // accent2
  });
});

describe('drawShape — unknown kind fallback', () => {
  it('falls back to a placeholder rect for unregistered ShapeKind values', () => {
    const ctx = createCtxSpy();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    drawShape(
      asCtx(ctx),
      size,
      // Cast: P4's PPTX importer can produce shape kinds that are not in
      // the union (forward-compat for OOXML kinds that ship later). Use a
      // synthetic name that is guaranteed to never be a real ShapeKind so
      // this test stays meaningful even after T10 registers all current
      // union members.
      shape({ kind: '__test_unknown__' as never, fill: srgb('#abc') }),
      THEME,
    );
    expect(ctx.fillRect).toHaveBeenCalledTimes(1);
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 100, 60);
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });
});

describe('drawShape — freeform', () => {
  const triangle = {
    commands: [
      { c: 'M' as const, x: 0, y: 0 },
      { c: 'L' as const, x: 1, y: 1 },
      { c: 'L' as const, x: 0, y: 1 },
      { c: 'Z' as const },
    ],
  };

  it('fills the freeform path with the given fill', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({ kind: 'freeform', path: triangle, fill: srgb('#4b6bf5') }), THEME);
    expect(ctx.fillStyle).toBe('#4b6bf5');
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    expect(ctx.fill.mock.calls[0][0]).toBeInstanceOf(Path2D);
  });

  it('strokes the freeform path when stroke is set', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({
      kind: 'freeform', path: triangle, stroke: { color: srgb('#000'), width: 2 },
    }), THEME);
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.stroke.mock.calls[0][0]).toBeInstanceOf(Path2D);
  });

  it('falls back to a placeholder rect when path is missing', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({ kind: 'freeform', fill: srgb('#abc') }), THEME);
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, 100, 60);
  });

  // Open path along +x so the end tangent is unambiguous: the tip lands on
  // the last anchor (scaled to frame) and the arrowhead is filled with the
  // stroke color.
  const openLine = {
    commands: [
      { c: 'M' as const, x: 0, y: 0.5 },
      { c: 'C' as const, x1: 0.3, y1: 0.5, x2: 0.7, y2: 0.5, x: 1, y: 0.5 },
    ],
  };

  it('draws the end arrowhead tip at the last anchor, filled with stroke color', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({
      kind: 'freeform', path: openLine,
      stroke: { color: srgb('#292929'), width: 1 },
      arrowheads: { end: { kind: 'triangle', size: 'md' } },
    }), THEME);
    // Only the arrowhead uses ctx.fill (freeform body has no fill here);
    // the triangle tip is moveTo'd at the scaled last anchor (100, 30).
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    expect(ctx.fillStyle).toBe('#292929');
    const tip = ctx.moveTo.mock.calls.find(
      (c: number[]) => Math.abs(c[0] - 100) < 1e-6 && Math.abs(c[1] - 30) < 1e-6,
    );
    expect(tip).toBeTruthy();
  });

  it('draws no arrowhead when arrowheads is absent', () => {
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({
      kind: 'freeform', path: openLine, stroke: { color: srgb('#292929'), width: 1 },
    }), THEME);
    expect(ctx.fill).not.toHaveBeenCalled();
  });

  it('uses the true ellipse tangent (not the chord) for an arc endpoint', () => {
    // Quarter arc, isotropic 100x100 frame: start θ=0 at (100,50), end θ=π/2
    // at (50,100). True travel tangent at the end points -x (angle π), so the
    // triangle base extends back toward +x (baseX = 100 - cos(π)*12 = 62).
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), { w: 100, h: 100 }, shape({
      kind: 'freeform',
      path: {
        commands: [
          { c: 'M', x: 1, y: 0.5 },
          { c: 'A', cx: 0.5, cy: 0.5, rx: 0.5, ry: 0.5, start: 0, sweep: Math.PI / 2 },
        ],
      },
      stroke: { color: srgb('#292929'), width: 1 },
      arrowheads: { end: { kind: 'triangle', size: 'md' } },
    }), THEME);
    // Tip on the arc end (50,100).
    const tip = ctx.moveTo.mock.calls.find(
      (c: number[]) => Math.abs(c[0] - 50) < 1e-6 && Math.abs(c[1] - 100) < 1e-6,
    );
    expect(tip).toBeTruthy();
    // A chord approximation would give angle ≈ atan2(50,-50)=135°, base to the
    // lower-right; the true tangent puts both base corners at x≈62 (>50).
    const [c1, c2] = ctx.lineTo.mock.calls as number[][];
    expect(c1[0]).toBeCloseTo(62);
    expect(c2[0]).toBeCloseTo(62);
  });
});

describe('drawShape — donut', () => {
  it('winds its hole the other way, so the nonzero rule leaves it open', () => {
    const winding: boolean[] = [];
    vi.spyOn(Path2D.prototype, 'ellipse').mockImplementation((...a) => void winding.push(!!a[7]));
    const ctx = createCtxSpy();
    drawShape(asCtx(ctx), size, shape({ kind: 'donut', fill: srgb('#abc') }), THEME);
    expect(ctx.fill).toHaveBeenCalledTimes(1);
    expect(ctx.fill.mock.calls[0][0]).toBeInstanceOf(Path2D);
    expect(ctx.fill.mock.calls[0][1]).toBe('nonzero');
    expect(winding.slice(0, 8)).toEqual([...Array(4).fill(false), ...Array(4).fill(true)]);
    vi.restoreAllMocks();
  });
});

describe('shapeTextInset', () => {
  it('defaults to the uniform SHAPE_TEXT_PADDING for a rect (no preset rect)', () => {
    expect(shapeTextInset('rect', 200, 100)).toEqual({
      left: SHAPE_TEXT_PADDING.x,
      top: SHAPE_TEXT_PADDING.y,
      right: SHAPE_TEXT_PADDING.x,
      bottom: SHAPE_TEXT_PADDING.y,
    });
  });

  it('uses a per-side pad override in place of SHAPE_TEXT_PADDING', () => {
    const pad = { left: 20, top: 20, right: 20, bottom: 20 };
    expect(shapeTextInset('rect', 200, 100, pad)).toEqual(pad);
  });

  it('composes the pad override with a shape preset rect', () => {
    // A kind with a preset text rect insets by rect fractions plus the pad.
    const pad = { left: 5, top: 5, right: 5, bottom: 5 };
    const withPad = shapeTextInset('ellipse', 200, 100, pad);
    const withDefault = shapeTextInset('ellipse', 200, 100);
    // The preset-rect portion is identical; only the additive pad differs.
    expect(withPad.left).toBeCloseTo(
      withDefault.left - SHAPE_TEXT_PADDING.x + pad.left,
    );
    expect(withPad.top).toBeCloseTo(
      withDefault.top - SHAPE_TEXT_PADDING.y + pad.top,
    );
  });

  it('shapeTextFrame threads the pad override so edit frame matches paint', () => {
    const frame = { x: 10, y: 20, w: 200, h: 100, rotation: 0 };
    const pad = { left: 30, top: 30, right: 30, bottom: 30 };
    // rect has no preset text rect, so the inner frame is the pad inset.
    expect(shapeTextFrame('rect', frame, pad)).toEqual({
      x: 40,
      y: 50,
      w: 140,
      h: 40,
      rotation: 0,
    });
  });
});

describe('drawShape — presets of several paths', () => {
  it('paints the faces of a can in order, the lid lighter, then its lines', () => {
    const ctx = createCtxSpy();
    const fills: unknown[] = [];
    ctx.fill.mockImplementation(() => void fills.push(ctx.fillStyle));
    const stroke = { color: '#000000', width: 2 };
    drawShape(asCtx(ctx), size, shape({ kind: 'can', fill: srgb('#4472C4'), stroke }), THEME);
    expect(fills).toEqual(['#4472C4', '#8FAADC']);
    expect(ctx.stroke).toHaveBeenCalledTimes(1);
    expect(ctx.stroke.mock.invocationCallOrder[0]).toBeGreaterThan(ctx.fill.mock.invocationCallOrder[1]);
  });

  it('keeps text off the point of a long chevron, whatever its adjustment', () => {
    // The point is half the height long, not half the width.
    const pad = { left: 0, top: 0, right: 0, bottom: 0 };
    expect(shapeTextInset('chevron', 400, 80, pad)).toEqual({ left: 40, top: 0, right: 40, bottom: 0 });
    expect(shapeTextInset('chevron', 400, 80, pad, [100000])).toEqual({ left: 80, top: 0, right: 80, bottom: 0 });
    expect(shapeTextInset('pentagonArrow', 400, 80, pad).right).toBe(20);
  });
});

describe('the text rectangle of a flipped shape', () => {
  const pad = { left: 1, top: 2, right: 3, bottom: 4 };

  it('mirrors with the outline, but not the padding', () => {
    const plain = shapeTextInset('leftArrowCallout', 200, 100, pad);
    expect(plain.left).toBeGreaterThan(50);
    expect(shapeTextInset('leftArrowCallout', 200, 100, pad, undefined, { flipH: true })).toEqual({
      ...plain, left: plain.right - 3 + 1, right: plain.left - 1 + 3,
    });
    const up = shapeTextInset('triangle', 200, 100, pad);
    expect(shapeTextInset('triangle', 200, 100, pad, undefined, { flipV: true })).toEqual({
      ...up, top: up.bottom - 4 + 2, bottom: up.top - 2 + 4,
    });
  });

  it('is where the editor puts its box', () => {
    const frame = { x: 0, y: 0, w: 200, h: 100, rotation: 0 };
    const none = { left: 0, top: 0, right: 0, bottom: 0 };
    const right = shapeTextFrame('rightArrowCallout', frame, none);
    expect(shapeTextFrame('leftArrowCallout', { ...frame, flipH: true }, none)).toEqual(right);
  });
});
