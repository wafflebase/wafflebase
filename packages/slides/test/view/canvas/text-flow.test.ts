// @vitest-environment jsdom
import { savedAutofit } from '../../../src/model/autofit';
import { describe, expect, it } from 'vitest';
import type { Block } from '@wafflebase/docs';
import type { TableElement, TextBody } from '../../../src/model/element';
import { flowRectBounds, growsWithText, textBodyFrame, textFlowFrame, textLayoutOptions } from '../../../src/model/text-flow';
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
  const mul = (m: number[], n: number[]) => [
    m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
    m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
    m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
  ];
  let m = [1, 0, 0, 1, 0, 0];
  const saved: number[][] = [];
  const out: Array<{ text: string; x: number; y: number }> = [];
  const replay = {
    save: () => { saved.push(m); },
    restore: () => { m = saved.pop() ?? m; },
    translate: (x: number, y: number) => { m = mul(m, [1, 0, 0, 1, x, y]); },
    rotate: (a: number) => { m = mul(m, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), 0, 0]); },
    fillText: (text: string, x: number, y: number) => {
      out.push({ text, x: m[0] * x + m[2] * y + m[4], y: m[1] * x + m[3] * y + m[5] });
    },
  };
  (Object.keys(replay) as Array<keyof typeof replay>)
    .flatMap((name) => ctx[name].mock.calls.map((args, i) => ({
      at: ctx[name].mock.invocationCallOrder[i],
      run: () => (replay[name] as (...a: unknown[]) => void)(...args),
    })))
    .sort((a, b) => a.at - b.at)
    .forEach((op) => op.run());
  return out;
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

  it('eaVert keeps the layout of vert and starts at the right', () => {
    const [glyph, latin] = paint({ direction: 'eaVert' }, [para('한a')]);
    expect(glyph.text).toBe('한');
    expect(latin.text).toBe('a');
    expect(glyph.x).toBeGreaterThan(40);
    // The upright glyph takes one em (11 pt) of the column.
    expect(latin.y).toBeCloseTo((11 * 96) / 72, 6);
  });

  it('wordArtVert stacks its letters from the left edge, its Rtl kind from the right', () => {
    const left = paint({ direction: 'wordArtVert' }, [para('ab')]);
    const right = paint({ direction: 'wordArtVertRtl' }, [para('ab')]);
    expect(left.map((g) => g.text)).toEqual(['a', 'b']);
    expect(left[1].y).toBeGreaterThan(left[0].y);
    expect(left[1].x).toBeCloseTo(left[0].x, 6);
    expect(left[0].x).toBeLessThan(20);
    expect(right[0].x).toBeGreaterThan(40);
  });

  it.each(['mongolianVert', 'wordArtVert'] as const)('%s runs its columns left to right', (direction) => {
    const cols = [para('ab'), para('cd'), para('ef')];
    const size = { w: 200, h: 300 };
    const left = paint({ direction }, cols, size);
    const right = paint({ direction: direction === 'wordArtVert' ? 'wordArtVertRtl' : 'eaVert' }, cols, size);
    const xs = (ps: typeof left) => ps.filter((p) => 'ace'.includes(p.text[0])).map((p) => p.x);
    const [a, c, e] = xs(left);
    expect(a).toBeLessThan(c);
    expect(c).toBeLessThan(e);
    expect(e).toBeLessThan(100);
    const [ra, rc] = xs(right);
    expect(rc).toBeLessThan(ra);
    expect(c - a).toBeCloseTo(ra - rc, 6);
  });

  it('wraps into columns on the right', () => {
    const [one, two] = paint({ direction: 'mongolianVert' }, [para('one two')], { w: 200, h: 40 });
    expect(two.x).toBeGreaterThan(one.x);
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

  it('shrinks text on a path by its unwrapped line, which is what is painted', () => {
    const options = (preset: string) => textLayoutOptions({ warp: { preset } }, 30).wrap;
    expect(options('textCircle')).toBe('none');
    expect(options('textWave1')).toBeUndefined();
    expect(textLayoutOptions({ warp: { preset: 'textWave1' }, wrap: 'none' }, 30).wrap).toBe('none');
  });

  it('paints text PowerPoint fitted at its stored size until it is edited', () => {
    const size = { w: 60, h: 10 };
    const blocks = [para('aaaaa bbbbb ccccc')];
    const autofitSaved = savedAutofit(blocks, size, 0.25);
    const font = (body: object) => {
      const ctx = createCtxSpy();
      paintTextBody(asCtx(ctx), size, { blocks, ...body }, defaultLight);
      return ctx.font;
    };
    expect(font({ autofit: 'shrink', autofitSaved })).toBe(font({}));
    expect(font({ autofit: 'shrink' })).not.toBe(font({}));
    const edited = [para('aaaaa bbbbb ccccd')];
    expect(font({ autofit: 'shrink', autofitSaved, blocks: edited })).not.toBe(font({}));
  });
});

describe('text flow geometry', () => {
  it('covers the box exactly and maps rects back into it', () => {
    const box = { x: 10, y: 20, w: 60, h: 300, rotation: 0 };
    const flow = textFlowFrame(box, 'vert');
    expect(flow).toMatchObject({ w: 300, h: 60, rotation: Math.PI / 2 });
    expect([flow.x + flow.w / 2, flow.y + flow.h / 2]).toEqual([40, 170]);
    const back = (direction: 'vert' | 'eaVert' | 'vert270', w: number, h: number) => {
      const { x, y, w: bw, h: bh } = flowRectBounds({ x: 0, y: 0, w, h }, textFlowFrame(box, direction));
      return [x, y, bw, bh].map((v) => Math.round(v * 1e6) / 1e6);
    };
    expect(back('vert', 300, 60)).toEqual([10, 20, 60, 300]);
    expect(back('vert', 50, 10)).toEqual([60, 20, 10, 50]);
    expect(back('eaVert', 50, 10)).toEqual([60, 20, 10, 50]);
    expect(back('vert270', 50, 10)).toEqual([10, 270, 10, 50]);
  });
});

describe('columns, anchorCtr, rot and upright', () => {
  const box = { x: 0, y: 0, w: 200, h: 100, rotation: 0 };
  const paint = (body: TextBody, opts = {}) => {
    const ctx = createCtxSpy();
    paintTextBody(asCtx(ctx), { w: 200, h: 100 }, body, defaultLight, opts);
    return painted(ctx);
  };
  const lines = Array.from({ length: 6 }, (_, i) => para(`line${i}`));

  it('fills the columns to the height of the box', () => {
    const plain = paint({ blocks: lines });
    const inColumns = paint({ blocks: lines, columns: { count: 2, gap: 20 } });
    expect(new Set(plain.map((p) => p.x)).size).toBe(1);
    expect([...new Set(inColumns.map((p) => p.x))]).toEqual([0, 110]);
    expect(inColumns.at(-1)!.y).toBeLessThan(plain.at(-1)!.y);
  });

  it('stands imported text on the baselines PowerPoint has, in every anchor', () => {
    const tight = { ...para('ab'), style: { alignment: 'left', lineHeight: 1.08 } } as Block;
    const at = (body: Omit<TextBody, 'blocks'>) => paint({ blocks: [tight], ...body })[0].y;
    for (const verticalAnchor of ['top', 'middle', 'bottom'] as const) {
      expect(at({ verticalAnchor, fontBaseline: true })).toBeLessThan(at({ verticalAnchor }));
    }
  });

  it('centres the lines as one block', () => {
    const at = paint({ blocks: [para('12345'), para('1234567890')], anchorCenter: true });
    // 80 px of 200 are taken by the longer line, and both start there.
    expect(at.map((p) => p.x)).toEqual([60, 60]);
  });

  it('turns the text about the middle of its box', () => {
    expect(textBodyFrame(box, { rotation: Math.PI / 2 })).toEqual({ ...box, rotation: Math.PI / 2 });
    const [p] = paint({ blocks: [para('ab')], rotation: Math.PI });
    expect(p.x).toBeCloseTo(200);
    expect(p.y).toBeGreaterThan(50);
  });

  it('keeps upright text level, in the box as it then stands', () => {
    expect(textBodyFrame(box, { upright: true }, Math.PI / 6)).toEqual({ ...box, rotation: -Math.PI / 6 });
    expect(textBodyFrame(box, { upright: true }, Math.PI / 2))
      .toEqual({ x: 50, y: -50, w: 100, h: 200, rotation: -Math.PI / 2 });
    expect(textBodyFrame({ ...box, rotation: 1 }, { upright: true }).rotation).toBe(0);
  });

  it('reads nothing into junk from a peer', () => {
    const junk = { rotation: 'x', upright: 'yes', columns: { count: 1e9, gap: NaN }, anchorCenter: 1 };
    expect(textBodyFrame(box, junk as never)).toEqual(box);
    expect(growsWithText({ direction: undefined })).toBe(true);
    expect(growsWithText({ columns: { count: 2, gap: 0 } })).toBe(false);
    expect(() => paint({ blocks: lines, ...junk } as never)).not.toThrow();
  });
});
