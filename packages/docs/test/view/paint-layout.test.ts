// @vitest-environment jsdom
import { describe, expect, it } from 'vitest';
import { paintLayout, renderRun } from '../../src/view/paint-layout';
import { computeLayout } from '../../src/view/layout';
import type { LayoutLine, LayoutRun } from '../../src/view/layout';
import { createBlock } from '../../src/model/types';
import type { Block, BlockMarker, Inline, InlineStyle } from '../../src/model/types';
import { listMarkerFont } from '../../src/view/list-marker';
import { ptToPx, Theme } from '../../src/view/theme';
import { stubMeasurer } from './_stub-measurer';

/**
 * Stand-in for `CanvasRenderingContext2D` that records the y-coordinate
 * (the alphabetic baseline) each `fillText` lands on. Avoids jsdom's
 * partial Canvas (no `fillText`) and keeps the surface to just the
 * baseline we assert on. Includes the no-op stroke/path/save methods
 * `renderRun` may touch for underline / strikethrough / background so
 * the function runs end-to-end regardless of style.
 */
function makeBaselineCtx(): {
  ctx: CanvasRenderingContext2D;
  baselines: number[];
} {
  const baselines: number[] = [];
  const noop = () => {};
  const ctx = {
    font: '',
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    fillText(_text: string, _x: number, y: number) {
      baselines.push(y);
    },
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    setLineDash: noop,
    fillRect: noop,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, baselines };
}

/** Render one line's runs and return the baseline y for each run. */
function baselinesForLine(line: LayoutLine): number[] {
  const out: number[] = [];
  for (const run of line.runs) {
    const { ctx, baselines } = makeBaselineCtx();
    renderRun(ctx, run, 0, 0, line.height, line.maxFontSizePx, {});
    // A plain text run emits exactly one fillText (the glyphs).
    out.push(baselines[0]);
  }
  return out;
}

function singleLine(inlines: Array<{ text: string; fontSize: number }>): LayoutLine {
  const block = createBlock('paragraph');
  block.inlines = inlines.map((i) => ({ text: i.text, style: { fontSize: i.fontSize } }));
  const { layout } = computeLayout([block], stubMeasurer(), 600);
  return layout.blocks[0].lines[0];
}

/**
 * Records each stroked line segment so composing-underline geometry can be
 * asserted. Captures the current `strokeStyle` / `lineWidth` at `stroke()`
 * time along with the last `moveTo` → `lineTo` pair.
 */
function makeStrokeCtx(): {
  ctx: CanvasRenderingContext2D;
  strokes: Array<{ x0: number; y0: number; x1: number; y1: number; color: string; width: number }>;
} {
  const strokes: Array<{ x0: number; y0: number; x1: number; y1: number; color: string; width: number }> = [];
  let from = { x: 0, y: 0 };
  let to = { x: 0, y: 0 };
  let strokeStyle = '';
  let lineWidth = 1;
  const noop = () => {};
  const ctx = {
    font: '',
    fillStyle: '',
    get strokeStyle() { return strokeStyle; },
    set strokeStyle(v: string) { strokeStyle = v; },
    get lineWidth() { return lineWidth; },
    set lineWidth(v: number) { lineWidth = v; },
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    fillText: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo(x: number, y: number) {
      from = { x, y };
    },
    lineTo(x: number, y: number) {
      to = { x, y };
    },
    stroke() {
      strokes.push({ x0: from.x, y0: from.y, x1: to.x, y1: to.y, color: strokeStyle, width: lineWidth });
    },
    setLineDash: noop,
    fillRect: noop,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, strokes };
}

/** Lay out a single composing run (IME preview) and its plain neighbour. */
function composingLine(): LayoutLine {
  const block = createBlock('paragraph');
  block.id = 'a';
  block.inlines = [{ text: 'ABCD', style: {} }];
  const { layout } = computeLayout(
    [block], stubMeasurer(), 600, undefined, undefined,
    { blockId: 'a', offset: 2, text: 'oo' },
  );
  return layout.blocks[0].lines[0];
}

describe('renderRun composing underline', () => {
  it('strokes a 2px solid underline in the text color under a composing run', () => {
    const line = composingLine();
    const run = line.runs.find((r) => r.composing);
    expect(run).toBeDefined();

    const { ctx, strokes } = makeStrokeCtx();
    renderRun(ctx, run!, 0, 0, line.height, line.maxFontSizePx, {});

    // Exactly one underline stroke, spanning the run width, 2px solid.
    expect(strokes.length).toBe(1);
    const s = strokes[0];
    expect(s.width).toBe(2);
    expect(s.y0).toBe(s.y1); // horizontal
    expect(s.x0).toBe(Math.round(run!.x));
    expect(s.x1).toBe(Math.round(run!.x) + run!.width);
    // Default theme text color (no explicit color on the run).
    expect(s.color).toBe(Theme.defaultColor);
  });

  it('does not stroke an underline under a plain (non-composing) run', () => {
    const line = composingLine();
    const plain = line.runs.find((r) => !r.composing && r.text !== '\n');
    expect(plain).toBeDefined();

    const { ctx, strokes } = makeStrokeCtx();
    renderRun(ctx, plain!, 0, 0, line.height, line.maxFontSizePx, {});
    expect(strokes.length).toBe(0);
  });
});

/**
 * Records the `fillStyle` in effect at each `fillText` call. Assignments
 * are stored verbatim (a real canvas ignores invalid colors and keeps the
 * previous value — the very failure mode issue #728 exposed), so the test
 * pre-loads a marker color and asserts the run overwrote it.
 */
function makeFillStyleCtx(preset: string): {
  ctx: CanvasRenderingContext2D;
  fills: string[];
} {
  const fills: string[] = [];
  const noop = () => {};
  let fillStyle = preset;
  const ctx = {
    font: '',
    get fillStyle() { return fillStyle; },
    set fillStyle(v: string) { fillStyle = v; },
    strokeStyle: '',
    lineWidth: 1,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    fillText() {
      fills.push(fillStyle);
    },
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    setLineDash: noop,
    fillRect: noop,
  } as unknown as CanvasRenderingContext2D;
  return { ctx, fills };
}

function runWithColor(color: string | undefined): { run: LayoutRun; line: LayoutLine } {
  const block = createBlock('paragraph');
  block.inlines = [{ text: 'Hello', style: { fontSize: 11, color } }];
  const { layout } = computeLayout([block], stubMeasurer(), 600);
  const line = layout.blocks[0].lines[0];
  return { run: line.runs[0], line };
}

describe('renderRun cleared text color (issue #728)', () => {
  it('paints an empty-string color with the theme default, not the previous fillStyle', () => {
    const { run, line } = runWithColor('');
    // The selection layer fills its rects right before the run pass, so
    // this is the color a leaked empty string used to inherit.
    const { ctx, fills } = makeFillStyleCtx(Theme.selectionColor);
    renderRun(ctx, run, 0, 0, line.height, line.maxFontSizePx, {});
    expect(fills[0]).toBe(Theme.defaultColor);
  });

  it('still honours an explicit color', () => {
    const { run, line } = runWithColor('#ff0000');
    const { ctx, fills } = makeFillStyleCtx(Theme.selectionColor);
    renderRun(ctx, run, 0, 0, line.height, line.maxFontSizePx, {});
    expect(fills[0]).toBe('#ff0000');
  });
});

function underlinedRun(
  style: { underlineColor?: string; color?: string },
): { run: LayoutRun; line: LayoutLine } {
  const block = createBlock('paragraph');
  block.inlines = [{ text: 'Hello', style: { fontSize: 11, underline: true, ...style } }];
  const { layout } = computeLayout([block], stubMeasurer(), 600);
  const line = layout.blocks[0].lines[0];
  return { run: line.runs[0], line };
}

describe('renderRun cleared underline color (issue #728)', () => {
  it('strokes an empty-string underlineColor in the run\'s text color', () => {
    // Pre-fix this assigned '' to strokeStyle. A real canvas ignores the
    // invalid assignment and keeps whatever the previous pass left, so
    // the underline was painted in an unrelated color.
    const { run, line } = underlinedRun({ underlineColor: '', color: '#ff0000' });
    const { ctx, strokes } = makeStrokeCtx();
    renderRun(ctx, run, 0, 0, line.height, line.maxFontSizePx, {});
    expect(strokes.length).toBe(1);
    expect(strokes[0].color).toBe('#ff0000');
  });

  it('falls back to the theme default when the run has no color either', () => {
    const { run, line } = underlinedRun({ underlineColor: '' });
    const { ctx, strokes } = makeStrokeCtx();
    renderRun(ctx, run, 0, 0, line.height, line.maxFontSizePx, {});
    expect(strokes[0].color).toBe(Theme.defaultColor);
  });

  it('still honours an explicit underlineColor', () => {
    const { run, line } = underlinedRun({ underlineColor: '#00ff00', color: '#ff0000' });
    const { ctx, strokes } = makeStrokeCtx();
    renderRun(ctx, run, 0, 0, line.height, line.maxFontSizePx, {});
    expect(strokes[0].color).toBe('#00ff00');
  });
});

describe('renderRun shared baseline', () => {
  it('places different-size runs on one common baseline', () => {
    const line = singleLine([
      { text: 'Big', fontSize: 36 },
      { text: 'small', fontSize: 11 },
    ]);
    expect(line.runs.length).toBe(2);
    const [bigY, smallY] = baselinesForLine(line);
    expect(smallY).toBe(bigY);
  });

  it('does not move the tallest run when a smaller run joins the line', () => {
    const tallOnly = singleLine([{ text: 'Big', fontSize: 36 }]);
    const mixed = singleLine([
      { text: 'Big', fontSize: 36 },
      { text: 'small', fontSize: 11 },
    ]);
    const tallBaseline = baselinesForLine(tallOnly)[0];
    const mixedBigBaseline = baselinesForLine(mixed)[0];
    expect(mixedBigBaseline).toBe(tallBaseline);
  });

  it('drops the smaller run down to the shared baseline (vs. floating on its own)', () => {
    const mixed = singleLine([
      { text: 'Big', fontSize: 36 },
      { text: 'small', fontSize: 11 },
    ]);
    const smallOnly = singleLine([{ text: 'small', fontSize: 11 }]);
    const smallMixedBaseline = baselinesForLine(mixed)[1];
    const smallAloneBaseline = baselinesForLine(smallOnly)[0];
    // On the mixed line the small run sits lower (larger y) than it would
    // on a line of its own size — i.e. it dropped to the shared baseline.
    expect(smallMixedBaseline).toBeGreaterThan(smallAloneBaseline);
  });

  it('is a no-op for a uniform-size line (regression guard)', () => {
    const line = singleLine([
      { text: 'Hello ', fontSize: 16 },
      { text: 'world', fontSize: 16 },
    ]);
    const [a, b] = baselinesForLine(line);
    expect(a).toBe(b);
  });

  it('falls back to the run\'s own size when the line max is undefined', () => {
    const mixed = singleLine([
      { text: 'Big', fontSize: 36 },
      { text: 'small', fontSize: 11 },
    ]);
    const smallRun = mixed.runs[1];

    // Line max supplied → shared (lower) baseline.
    const withMax = makeBaselineCtx();
    renderRun(withMax.ctx, smallRun, 0, 0, mixed.height, mixed.maxFontSizePx, {});
    const shared = withMax.baselines[0];

    // undefined → fallback uses the run's OWN font size, reproducing the
    // pre-fix per-run baseline (floats up above the shared one).
    const withoutMax = makeBaselineCtx();
    renderRun(withoutMax.ctx, smallRun, 0, 0, mixed.height, undefined, {});
    const fallback = withoutMax.baselines[0];

    // lineY = 0, no super/subscript → baseline = round((height + ownAscent) / 2).
    const expectedOwn = Math.round((mixed.height + ptToPx(11) * 0.8) / 2);
    expect(fallback).toBe(expectedOwn);
    expect(fallback).toBeLessThan(shared);
  });
});

/**
 * Records every `fillRect` with the `fillStyle` in force at the time, so
 * the inline-highlight bands can be told apart from the caret / selection
 * fills `paintLayout` also emits.
 */
function makeRectCtx(): {
  ctx: CanvasRenderingContext2D;
  rects: Array<{ x: number; y: number; w: number; h: number; color: string }>;
} {
  const rects: Array<{ x: number; y: number; w: number; h: number; color: string }> = [];
  let fillStyle = '';
  const noop = () => {};
  const ctx = {
    font: '',
    get fillStyle() { return fillStyle; },
    set fillStyle(v: string) { fillStyle = v; },
    strokeStyle: '',
    lineWidth: 1,
    textBaseline: 'alphabetic' as CanvasTextBaseline,
    fillText: noop,
    save: noop,
    restore: noop,
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    setLineDash: noop,
    fillRect(x: number, y: number, w: number, h: number) {
      rects.push({ x, y, w, h, color: fillStyle });
    },
  } as unknown as CanvasRenderingContext2D;
  return { ctx, rects };
}

const HIGHLIGHT = '#ffff00';

/**
 * Lay out `inlines` and paint them, returning only the highlight bands.
 * A fractional char width is what produces the sub-pixel run boundaries
 * the seam used to open up on (issue #1036).
 */
function highlightRects(
  inlines: Array<Inline>,
  opts: { alignment?: 'left' | 'justify'; width?: number } = {},
): { rects: Array<{ x: number; w: number }>; lines: LayoutLine[] } {
  const block = createBlock('paragraph');
  block.inlines = inlines;
  if (opts.alignment) block.style.alignment = opts.alignment;
  const { layout } = computeLayout([block], stubMeasurer(7.3), opts.width ?? 600);
  const { ctx, rects } = makeRectCtx();
  paintLayout(ctx, layout, 0, 0);
  return {
    rects: rects.filter((r) => r.color === HIGHLIGHT || r.color === '#00ffff')
      .map((r) => ({ x: r.x, w: r.w })),
    lines: layout.blocks[0].lines,
  };
}

describe('inline highlight bands (issue #1036)', () => {
  it('paints one continuous band across every word of a highlighted run', () => {
    const { rects, lines } = highlightRects([
      { text: 'the quick brown fox jumps over', style: { backgroundColor: HIGHLIGHT } },
    ]);
    expect(lines.length).toBe(1);
    // Layout splits the inline into one run per word; the painter must
    // still emit a single rect covering all of them.
    expect(lines[0].runs.length).toBeGreaterThan(1);
    expect(rects.length).toBe(1);

    const last = lines[0].runs[lines[0].runs.length - 1];
    expect(rects[0].x).toBe(Math.round(lines[0].runs[0].x));
    expect(rects[0].x + rects[0].w).toBe(Math.round(last.x + last.width));
  });

  it('leaves no gap where two differently coloured highlights meet', () => {
    const { rects } = highlightRects([
      { text: 'the quick ', style: { backgroundColor: HIGHLIGHT } },
      { text: 'brown fox', style: { backgroundColor: '#00ffff' } },
    ]);
    expect(rects.length).toBe(2);
    for (let i = 1; i < rects.length; i++) {
      expect(rects[i - 1].x + rects[i - 1].w).toBe(rects[i].x);
    }
  });

  it('bridges the inter-word slack of a justified line', () => {
    // Narrow enough to wrap, so the first line is justified (the last
    // line of a block never is).
    const { rects, lines } = highlightRects(
      [{ text: 'the quick brown fox jumps over the lazy dog', style: { backgroundColor: HIGHLIGHT } }],
      { alignment: 'justify', width: 120 },
    );
    expect(lines.length).toBeGreaterThan(1);
    // Justify shifts run.x without growing run.width — the per-run
    // painter used to leave those gaps unpainted.
    const first = lines[0];
    expect(first.runs[1].x).toBeGreaterThan(first.runs[0].x + first.runs[0].width);

    expect(rects.length).toBe(lines.length);
    for (let i = 0; i < lines.length; i++) {
      const runs = lines[i].runs;
      const last = runs[runs.length - 1];
      expect(rects[i].x).toBe(Math.round(runs[0].x));
      expect(rects[i].x + rects[i].w).toBe(Math.round(last.x + last.width));
    }
  });

  it('does not split a band at a zero-width soft line break', () => {
    // `\n` runs carry no glyphs; they must neither extend nor break the
    // band around them.
    const { rects, lines } = highlightRects([
      { text: 'alpha\nbeta gamma', style: { backgroundColor: HIGHLIGHT } },
    ]);
    // One band per laid-out line, never one per side of the break.
    expect(rects.length).toBe(lines.length);
  });

  it('breaks the band at an un-highlighted run', () => {
    const { rects } = highlightRects([
      { text: 'the quick ', style: { backgroundColor: HIGHLIGHT } },
      { text: 'brown ', style: {} },
      { text: 'fox jumps', style: { backgroundColor: HIGHLIGHT } },
    ]);
    expect(rects.length).toBe(2);
    expect(rects[0].x + rects[0].w).toBeLessThan(rects[1].x);
  });
});

describe('renderRun tab leader', () => {
  it('draws the leader of a tab and no glyph for the tab itself', () => {
    const painted: Array<[string, number]> = [];
    const ctx = {
      ...makeBaselineCtx().ctx,
      measureText: () => ({ width: 5 }),
      fillText: (text: string, x: number) => painted.push([text, x]),
    } as unknown as CanvasRenderingContext2D;
    const tab = (leader?: 'dot') => ({
      inline: { text: '\t', style: {} }, text: '\t', x: 12, width: 30, inlineIndex: 0, charStart: 0, charEnd: 1,
      charOffsets: [30], tab: true as const, tabStop: { align: 'right' as const, leader },
    });
    renderRun(ctx, tab(), 100, 0, 20, 15);
    renderRun(ctx, tab('dot'), 100, 0, 20, 15);
    expect(painted).toEqual([['.....', 115]]);
  });
});

describe('paintLayout marker font', () => {
  const fontOf = (marker: BlockMarker, over: Partial<Block>, style: InlineStyle = {}) => {
    const block: Block = {
      ...createBlock('list-item'), listLevel: 0, marker, inlines: [{ text: 'word', style }], ...over,
    };
    const { layout } = computeLayout([block], stubMeasurer(), 400);
    const { ctx } = makeBaselineCtx();
    const fonts: Record<string, string> = {};
    ctx.fillText = (text: string) => void (fonts[text] = ctx.font);
    paintLayout(ctx, layout, 0, 0, {});
    return Object.entries(fonts).find(([text]) => !text.startsWith('word'))![1];
  };

  it('is bold and italic for the number of such text, never for a bullet', () => {
    const style = { bold: true, italic: true };
    expect(fontOf({ numbering: 'arabicPeriod' }, { listKind: 'ordered' }, style)).toMatch(/italic.*bold/);
    expect(fontOf({ char: '-' }, { listKind: 'unordered' }, style)).not.toMatch(/italic|bold/);
  });

  it('has its own family and size, and a Latin stand-in before the Korean one', () => {
    const bullet = fontOf({ char: '\u25cf', fontFamily: 'Verdana', fontSize: 30 }, { listKind: 'unordered' });
    expect(bullet).toContain('40px');
    expect(bullet).toMatch(/Verdana.*,.*Noto Sans KR/);
    expect(bullet).toContain(listMarkerFont({
      ...createBlock('list-item'), listKind: 'unordered', marker: { char: '\u25cf', fontFamily: 'Verdana' },
    }).family);
  });
});

describe('paintLayout markers of empty paragraphs', () => {
  const list = (texts: string[]) =>
    texts.map((text) => ({
      ...createBlock('list-item'),
      listKind: 'ordered' as const,
      listLevel: 0,
      marker: { numbering: 'arabicPeriod' as const },
      inlines: [{ text, style: {} }],
    }));
  const markers = (texts: string[], caretAt?: number, fontBaseline = true) => {
    const blocks = list(texts);
    const { layout } = computeLayout(
      blocks, stubMeasurer(), 400, undefined, undefined, undefined, undefined, { fontBaseline },
    );
    const drawn: string[] = [];
    const { ctx } = makeBaselineCtx();
    ctx.fillText = (text: string) => void drawn.push(text);
    paintLayout(ctx, layout, 0, 0, caretAt === undefined ? {} : {
      cursor: { x: 0, y: 0, height: 10, visible: false, blockId: blocks[caretAt].id },
    });
    return drawn.filter((t) => /^\d+\.$/.test(t));
  };

  it('neither draws nor counts them, as PowerPoint does', () => {
    expect(markers(['a', '', 'b'])).toEqual(['1.', '2.']);
  });

  it('keeps them in text that is not from PowerPoint', () => {
    expect(markers(['a', '', 'b'], undefined, false)).toEqual(['1.', '2.', '3.']);
  });

  it('shows the one the caret is in', () => {
    expect(markers(['a', '', 'b'], 1)).toEqual(['1.', '2.', '3.']);
  });
});
