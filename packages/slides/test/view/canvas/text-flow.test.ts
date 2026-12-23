// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import type { Block } from '@wafflebase/docs';
import type { TableElement, TextBody } from '../../../src/model/element';
import { flowRectToBox, textFlowFrame } from '../../../src/model/text-flow';
import { defaultLight } from '../../../src/themes/default-light';
import { asCtx, createCtxSpy, type CtxSpy } from '../../../src/view/canvas/ctx-spy';
import '../../../src/view/canvas/test-canvas-env';

const { drawText, paintTextBody } = await import('../../../src/view/canvas/text-renderer');
const { computeTableLayout } = await import('../../../src/view/canvas/table-renderer');

// The shim measures 8 px per character.
const para = (text: string, alignment = 'left'): Block =>
  ({ id: text.slice(0, 6), type: 'paragraph', inlines: [{ text, style: {} }], style: { alignment } }) as Block;

/** Ink of every painted word: `[text, x, y]` after the recorded transforms. */
function painted(ctx: CtxSpy): Array<{ text: string; x: number; y: number }> {
  type Op = [number, (m: number[]) => number[]];
  const ops: Op[] = [];
  const mul = (m: number[], n: number[]) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
  ctx.translate.mock.calls.forEach(([x, y], i) =>
    ops.push([ctx.translate.mock.invocationCallOrder[i], (m) => mul(m, [1, 0, 0, 1, x, y])]));
  ctx.rotate.mock.calls.forEach(([a], i) =>
    ops.push([ctx.rotate.mock.invocationCallOrder[i], (m) => mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0])]));
  return ctx.fillText.mock.calls.map(([text, x, y], i) => {
    const at = ctx.fillText.mock.invocationCallOrder[i];
    const m = ops.filter(([o]) => o < at).sort((a, b) => a[0] - b[0]).reduce((acc, [, f]) => f(acc), [1, 0, 0, 1, 0, 0]);
    return { text, x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] };
  });
}

function paint(body: Omit<TextBody, 'blocks'>, blocks: Block[], size = { w: 60, h: 300 }) {
  const ctx = createCtxSpy();
  drawText(asCtx(ctx), size, { blocks, ...body }, defaultLight);
  return painted(ctx);
}

describe('turned text', () => {
  it('vert runs down from the top right, wrapping at the box height', () => {
    const [first, second] = paint({ direction: 'vert' }, [para('one two')]);
    expect(first.x).toBeGreaterThan(40);
    expect(first.y).toBeCloseTo(0, 6);
    expect(second.x).toBeCloseTo(first.x, 6); // same line, though 60 px wide
    expect(second.y).toBeGreaterThan(first.y);
  });

  it('vert270 runs up from the bottom left', () => {
    const [first, second] = paint({ direction: 'vert270' }, [para('one two')]);
    expect(first.x).toBeLessThan(20);
    expect(first.y).toBeCloseTo(300, 6);
    expect(second.y).toBeLessThan(first.y);
  });

  it('anchors across the width and keeps insets on the box sides', () => {
    const inset = { left: 10, top: 20, right: 0, bottom: 0 };
    const [word] = paint({ direction: 'vert', verticalAnchor: 'bottom', inset }, [para('one')]);
    expect(word.y).toBeCloseTo(20, 6);
    expect(word.x).toBeGreaterThan(10);
    expect(word.x).toBeLessThan(30);
  });

  it('does not grow a table row', () => {
    const cell = (body: TextBody) => ({ body, style: {} });
    const data = (direction?: 'vert'): TableElement['data'] => ({
      columnWidths: [40],
      rows: [{ height: 50, cells: [cell({ blocks: [para('many words that wrap a lot here')], direction })] }],
    });
    expect(computeTableLayout(data()).rowH[0]).toBeGreaterThan(50);
    expect(computeTableLayout(data('vert')).rowH[0]).toBe(50);
  });
});

describe('wrap none', () => {
  const xs = (alignment: string, wrap?: 'none') => {
    const words = paint({ wrap }, [para('aaaaa bbbbb ccccc', alignment)]);
    return { left: words[0].x, lines: new Set(words.map((w) => w.y)).size };
  };

  it('keeps one line, running out opposite the aligned side', () => {
    expect(xs('left').lines).toBeGreaterThan(1);
    const textWidth = 17 * 8;
    expect(xs('left', 'none')).toEqual({ left: 0, lines: 1 });
    expect(xs('center', 'none')).toEqual({ left: (60 - textWidth) / 2, lines: 1 });
    expect(xs('right', 'none')).toEqual({ left: 60 - textWidth, lines: 1 });
  });

  it('shrinks to the height of the unwrapped lines only', () => {
    const ctx = createCtxSpy();
    paintTextBody(asCtx(ctx), { w: 60, h: 30 }, { blocks: [para('aaaaa bbbbb ccccc')], wrap: 'none', autofit: 'shrink' }, defaultLight);
    const full = createCtxSpy();
    paintTextBody(asCtx(full), { w: 60, h: 30 }, { blocks: [para('aaaaa bbbbb ccccc')], wrap: 'none' }, defaultLight);
    expect(ctx.font).toBe(full.font);
  });
});

describe('text flow geometry', () => {
  it('covers the box exactly and maps rects back into it', () => {
    const box = { x: 10, y: 20, w: 60, h: 300, rotation: 0 };
    const flow = textFlowFrame(box, 'vert');
    expect(flow).toMatchObject({ w: 300, h: 60, rotation: Math.PI / 2 });
    expect([flow.x + flow.w / 2, flow.y + flow.h / 2]).toEqual([40, 170]);
    expect(flowRectToBox({ x: 0, y: 0, w: 300, h: 60 }, box, 'vert')).toEqual({ x: 10, y: 20, w: 60, h: 300 });
    expect(flowRectToBox({ x: 0, y: 0, w: 50, h: 10 }, box, 'vert')).toEqual({ x: 60, y: 20, w: 10, h: 50 });
    expect(flowRectToBox({ x: 0, y: 0, w: 50, h: 10 }, box, 'vert270')).toEqual({ x: 10, y: 270, w: 10, h: 50 });
  });
});
