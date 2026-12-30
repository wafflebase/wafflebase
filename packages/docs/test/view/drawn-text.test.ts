// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest';
import { drawnPieces, HANGUL_DOT_FACE, uprightPlacement } from '../../src/view/drawn-text.js';
import { computeLayout, SLIDES_LAYOUT_OPTIONS, type LayoutOptions } from '../../src/view/layout.js';
import { findPositionAtPixel } from '../../src/view/find-position-at-pixel.js';
import { canBreakBefore } from '../../src/view/line-break.js';
import { fillSpacedText } from '../../src/view/paint-layout.js';
import { ptToPx } from '../../src/view/theme.js';
import { isUprightInVertical } from '../../src/view/vertical-orientation.js';
import { createBlock, type InlineStyle } from '../../src/model/types.js';
import { StubMeasurer } from './_stub-measurer.js';

const EM = 40;
const PT = 30; // 40 px
/** One em per character, scaled by size. */
const measurer = new StubMeasurer(0, { respectFontSize: true });

function lines(text: string, style: InlineStyle, width = 10_000, opts?: LayoutOptions) {
  const block = createBlock('paragraph');
  block.inlines = [{ text, style: { fontSize: PT, ...style } }];
  return computeLayout(
    [block], measurer, width, undefined, undefined, undefined, undefined, opts,
  ).layout.blocks[0].lines;
}

describe('capitals', () => {
  it('keeps the stored text and its offsets, measuring what is drawn', () => {
    const [run] = lines('straße', { caps: 'all' })[0].runs;
    expect(run.text).toBe('straße');
    // One offset per stored character; `ß` is drawn as two letters.
    expect(run.charOffsets.map((x) => x / EM)).toEqual([1, 2, 3, 4, 6, 7]);
    expect(run.width).toBe(7 * EM);
    expect(run.charEnd).toBe(6);
  });

  it('draws typed lower case smaller in small capitals', () => {
    const [run] = lines('Ab1c', { caps: 'small' })[0].runs;
    const want = [1, 1.8, 2.8, 3.6];
    run.charOffsets.forEach((x, i) => expect(x / EM).toBeCloseTo(want[i]));
  });

  it('wraps by the drawn width', () => {
    const texts = (caps?: 'all') =>
      lines('aß bß', { caps }, 5 * EM).map((l) => l.runs.map((r) => r.text).join(''));
    expect(texts()).toEqual(['aß bß']);
    expect(texts('all')).toEqual(['aß ', 'bß']);
  });

  it('leaves text without the attribute on the plain path', () => {
    expect(drawnPieces('abc', {})).toBeUndefined();
    expect(lines('abc', {})[0].runs[0]).not.toHaveProperty('vertical');
  });
});

describe('vertical orientation', () => {
  it('stands East-Asian characters up and leaves Latin and brackets turned', () => {
    for (const c of ['가', '漢', 'か', 'カ', '、', '！', '①', '㎏', '😀', '𠮷', 'Ａ']) {
      expect(isUprightInVertical(c), c).toBe(true);
    }
    for (const c of ['A', '1', ' ', '「', '）', 'ー', '〜', '…', '—', 'é']) {
      expect(isUprightInVertical(c), c).toBe(false);
    }
  });

  it('keeps marks, jamo and joined emoji with their character', () => {
    const texts = (s: string) => drawnPieces(s, {}, 'mixed')!.map((p) => p.text);
    expect(texts('か\u3099き')).toEqual(['か\u3099', 'き']);
    expect(texts('\u1112\u1161\u11AB글')).toEqual(['\u1112\u1161\u11AB', '글']);
    expect(texts('👩\u200D💻🇰🇷')).toEqual(['👩\u200D💻', '🇰🇷']);
  });

  const VERTICAL: LayoutOptions = { ...SLIDES_LAYOUT_OPTIONS, vertical: 'mixed' };

  it('gives an upright glyph one em, whatever its own width', () => {
    const narrow = new StubMeasurer(10);
    const block = createBlock('paragraph');
    block.inlines = [{ text: '한ab글', style: { fontSize: PT } }];
    const [line] = computeLayout(
      [block], narrow, 1000, undefined, undefined, undefined, undefined, VERTICAL,
    ).layout.blocks[0].lines;
    const offsets = line.runs.flatMap((r) => r.charOffsets.map((x) => x + r.x));
    expect(offsets).toEqual([40, 50, 60, 100]);
    expect(line.runs.every((r) => r.vertical === 'mixed')).toBe(true);
  });

  it('stacks every letter of stacked text', () => {
    const stacked: LayoutOptions = { ...VERTICAL, vertical: 'upright' };
    expect(drawnPieces('Hi 1', {}, 'upright')!.map((p) => [p.text, p.upright]))
      .toEqual([['H', true], ['i', true], [' ', false], ['1', true]]);
    expect(lines('Hi', {}, 1000, stacked)[0].runs[0].width).toBe(2 * EM);
  });

  it('moves ideographic stops to the far corner of their cell', () => {
    const plain = uprightPlacement('字', 100, 50, EM);
    const stop = uprightPlacement('。', 100, 50, EM);
    expect(plain).toEqual({ cx: 120, cy: 50 - 0.38 * EM, dx: 0, dy: 0.38 * EM });
    expect(stop.dx).toBeGreaterThan(plain.dx);
    expect(stop.dy).toBeLessThan(plain.dy);
  });
});

describe('painting drawn text', () => {
  function spyCtx() {
    const drawn: Array<{ text: string; x: number; y: number; font: string; turned: boolean }> = [];
    let turned = false;
    let font = '';
    const ctx = {
      font: '',
      measureText: (t: string) => ({ width: t.length * parseFloat(/([\d.]+)px/.exec(ctx.font)![1]) }),
      fillText: (text: string, x: number, y: number) =>
        drawn.push({ text, x, y, font: /[\d.]+px/.exec(ctx.font)![0], turned }),
      save: () => { font = ctx.font; }, restore: () => { turned = false; ctx.font = font; },
      translate: vi.fn(), scale: vi.fn(), strokeText: vi.fn(), strokeRect: vi.fn(),
      rotate: (a: number) => { turned = a === -Math.PI / 2; },
    };
    ctx.font = `${EM}px Arial`;
    return { ctx, drawn, asCtx: ctx as unknown as CanvasRenderingContext2D };
  }

  it('paints capitals, small ones at 80 %, and restores the font', () => {
    const { ctx, drawn, asCtx } = spyCtx();
    fillSpacedText(asCtx, 'Aß', 5, 9, { fontSize: PT, caps: 'small' });
    expect(drawn.map(({ text, x, font }) => [text, x, font])).toEqual([
      ['A', 5, '40px'], ['SS', 45, '32px'],
    ]);
    expect(ctx.font).toContain('40px');
    drawn.length = 0;
    fillSpacedText(asCtx, 'straße', 5, 9, { fontSize: PT, caps: 'all' });
    expect(drawn.map((d) => d.text)).toEqual(['STRASSE']);
  });

  it('turns only the upright glyphs back', () => {
    const { drawn, asCtx } = spyCtx();
    fillSpacedText(asCtx, '한ab', 0, 50, { fontSize: PT }, 'mixed');
    expect(drawn.map((d) => [d.text, d.turned])).toEqual([['한', true], ['ab', false]]);
    expect(drawn[1].x).toBe(ptToPx(PT));
  });

  it('draws a boxed number in one em, digits at 70 % in the square', () => {
    const { ctx, drawn, asCtx } = spyCtx();
    fillSpacedText(asCtx, 'a1\u20DEb', 0, 50, { fontSize: PT });
    expect(drawn.map((d) => [d.text, d.font])).toEqual([['a', '40px'], ['1', '28px'], ['b', '40px']]);
    expect(drawn[2].x).toBe(2 * EM);
    const [x, y, w, h] = ctx.strokeRect.mock.calls[0];
    expect(x + w / 2).toBeCloseTo(1.5 * EM);
    expect(y + h).toBeCloseTo(50 + 0.03 * EM);
    const [run] = lines('a1\u20DEb', {})[0].runs;
    expect(run.text).toBe('a1\u20DEb');
    expect(run.width).toBe(3 * EM);
  });

  it('draws a number in a circle as one in a square', () => {
    const { ctx, drawn, asCtx } = spyCtx();
    const ellipse = vi.fn();
    Object.assign(ctx, { ellipse, beginPath: vi.fn(), stroke: vi.fn() });
    fillSpacedText(asCtx, 'a51\u20DDb', 0, 50, { fontSize: PT });
    expect(drawn.map((d) => d.text)).toEqual(['a', '51', 'b']);
    expect(drawn[2].x).toBe(2 * EM);
    expect(ctx.strokeRect).not.toHaveBeenCalled();
    const [x, y, rx, ry] = ellipse.mock.calls[0];
    expect(x).toBeCloseTo(1.5 * EM);
    expect(y).toBeCloseTo(50 - 0.36 * EM);
    expect([rx, ry]).toEqual([expect.closeTo(0.45 * EM), expect.closeTo(0.45 * EM)]);
    expect(lines('a51\u20DDb', {})[0].runs[0].charOffsets).toEqual([EM, 2 * EM, 2 * EM, 2 * EM, 3 * EM]);
    expect(canBreakBefore('51\u20DD', 1, 'hangul', false, true)).toBe(false);
  });

  it('has no caret place inside a boxed number', () => {
    const [run] = lines('a12\u20DEb', {})[0].runs;
    expect(run.charOffsets).toEqual([EM, 2 * EM, 2 * EM, 2 * EM, 3 * EM]);
    // Nor does a click put it there: before or after the number.
    const { layout } = computeLayout([{ ...createBlock('paragraph'), inlines: [{ text: 'a12\u20DEb', style: { fontSize: PT } }] }], measurer, 1000);
    const at = (em: number) => findPositionAtPixel(layout, em * EM, 1)?.offset;
    expect([0.9, 1.2, 1.4, 1.6, 1.9, 2.4, 2.6].map(at)).toEqual([1, 1, 1, 4, 4, 4, 5]);
  });

  it('never breaks a line inside a boxed number', () => {
    const breaks = (text: string) => [...text].map((_, i) => i).filter((i) => i > 0 && canBreakBefore(text, i, 'hangul', false, true));
    expect(breaks('12\u20DE')).toEqual([]);
    expect(breaks('123\u20DE4')).toEqual([1, 4]);
  });

  it('outlines a boxed number in the stroke colour', () => {
    const { ctx, asCtx } = spyCtx();
    const colour: unknown[] = [];
    ctx.strokeRect.mockImplementation(() => colour.push(asCtx.strokeStyle));
    asCtx.fillStyle = '#ff0000';
    asCtx.strokeStyle = '#0000ff';
    fillSpacedText(asCtx, '1\u20DE', 0, 50, { fontSize: PT });
    asCtx.strokeStyle = '#0000ff';
    fillSpacedText(asCtx, '1\u20DE', 0, 50, { fontSize: PT }, undefined, 'stroke');
    expect(colour).toEqual(['#ff0000', '#0000ff']);
  });

  it('draws the middle dot of a Hangul import as the one of its size', () => {
    const { drawn, asCtx } = spyCtx();
    fillSpacedText(asCtx, 'ㆍ', 0, 50, { fontSize: PT, eaFontFamily: HANGUL_DOT_FACE });
    fillSpacedText(asCtx, 'ㆍ', 0, 50, { fontSize: PT, eaFontFamily: 'Noto Serif KR' });
    expect(drawn.map((d) => d.text)).toEqual(['・', 'ㆍ']);
  });
});
