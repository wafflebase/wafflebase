import { describe, it, expect } from 'vitest';
import { computeLayout, computeListCounters, DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { createBlock } from '../../src/model/types.js';
import { ptToPx } from '../../src/view/theme.js';
import { StubMeasurer, stubMeasurer } from './_stub-measurer.js';
import { advanceWidth, type ResolvedFont } from '../../src/view/measurer.js';
import { docsSingleLineMetrics } from '../../src/view/font-metrics.js';

/** Arial's single line in em; the docs host multiplies line spacing by it. */
const ARIAL_LINE = (() => {
  const m = docsSingleLineMetrics('Arial');
  return m.above + m.below;
})();

describe('heading layout', () => {
  it('should apply heading default styles to layout runs', () => {
    const block = createBlock('heading', { headingLevel: 1 });
    block.inlines = [{ text: 'Title', style: {} }];
    const { layout } = computeLayout([block], stubMeasurer(), 600);
    const run = layout.blocks[0].lines[0].runs[0];
    // The run's inline should have the Google Docs H1 default (20pt, non-bold)
    expect(run.inline.style.fontSize).toBe(20);
    expect(run.inline.style.bold).toBeUndefined();
  });

  it('should let explicit inline styles override heading defaults', () => {
    const block = createBlock('heading', { headingLevel: 1 });
    block.inlines = [{ text: 'Custom', style: { fontSize: 30, bold: true } }];
    const { layout } = computeLayout([block], stubMeasurer(), 600);
    const run = layout.blocks[0].lines[0].runs[0];
    expect(run.inline.style.fontSize).toBe(30); // explicit size wins
    expect(run.inline.style.bold).toBe(true); // explicit bold wins
  });

  it('should apply a document style override over the built-in default', () => {
    const block = createBlock('heading', { headingLevel: 1 });
    block.inlines = [{ text: 'Title', style: {} }];
    const { layout } = computeLayout(
      [block], stubMeasurer(), 600, undefined, undefined, undefined,
      { 'heading-1': { inline: { fontSize: 32, bold: true } } },
    );
    const run = layout.blocks[0].lines[0].runs[0];
    expect(run.inline.style.fontSize).toBe(32);
    expect(run.inline.style.bold).toBe(true);
  });

  it('should produce larger line height for H1 than paragraph', () => {
    const h1 = createBlock('heading', { headingLevel: 1 });
    h1.inlines = [{ text: 'Heading', style: {} }];
    const para = createBlock('paragraph');
    para.inlines = [{ text: 'Paragraph', style: {} }];
    const { layout } = computeLayout([h1, para], stubMeasurer(), 600,
      undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
    expect(layout.blocks[0].height).toBeGreaterThan(layout.blocks[1].height);
    // Exact, not merely "greater": leading is Google's uniform 1.15 single
    // lines, so the hierarchy here is carried by size alone (H1 20pt vs body
    // 11pt). A future edit that narrowed it should fail loudly rather than
    // quietly.
    expect(layout.blocks[0].height).toBeCloseTo(ptToPx(20) * 1.15 * ARIAL_LINE, 5);
    expect(layout.blocks[1].height).toBeCloseTo(ptToPx(11) * 1.15 * ARIAL_LINE, 5);
  });

  it('leads a heading from its named style, not from the block sentinel', () => {
    // Every block ever written carries `lineHeight: 1.5`; a heading that never
    // went through the store's materialize seam must still be leaded at 1.15.
    const h1 = createBlock('heading', { headingLevel: 1 });
    h1.inlines = [{ text: 'Heading', style: {} }];
    expect(h1.style.lineHeight).toBe(1.5);
    const { layout } = computeLayout([h1], stubMeasurer(), 600,
      undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
    expect(layout.blocks[0].lines[0].height).toBeCloseTo(ptToPx(20) * 1.15 * ARIAL_LINE, 5);
  });

  it('honours a document style override of the leading', () => {
    const h1 = createBlock('heading', { headingLevel: 1 });
    h1.inlines = [{ text: 'Heading', style: {} }];
    const { layout } = computeLayout(
      [h1], stubMeasurer(), 600, undefined, undefined, undefined,
      { 'heading-1': { block: { lineHeight: 2 } } }, DOCS_LAYOUT_OPTIONS,
    );
    expect(layout.blocks[0].lines[0].height).toBeCloseTo(ptToPx(20) * 2 * ARIAL_LINE, 5);
  });
});

describe('block spacing resolution', () => {
  const para = () => {
    const b = createBlock('paragraph');
    b.inlines = [{ text: 'Paragraph', style: {} }];
    return b;
  };
  const h1 = () => {
    const b = createBlock('heading', { headingLevel: 1 });
    b.inlines = [{ text: 'Heading', style: {} }];
    return b;
  };

  it('applies the named style space-before to a block that never went through materialize', () => {
    const [p, h] = [para(), h1()];
    const { layout } = computeLayout([p, h], stubMeasurer(), 600,
      undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
    expect(layout.blocks[1].spacing).toEqual({ marginTop: 27, marginBottom: 8, lineHeight: 1.15 });
    // The heading's top sits its own marginTop(27) below the paragraph's
    // bottom — Google's Normal has no space-after, so the whole gap above a
    // heading is the heading's, which is the asymmetry that makes it read as
    // belonging to the content beneath it.
    const paraBottom = layout.blocks[0].y + layout.blocks[0].height;
    expect(layout.blocks[1].y - paraBottom).toBeCloseTo(27, 5);
  });

  it('honours a document style override of the spacing', () => {
    const { layout } = computeLayout(
      [para(), h1()], stubMeasurer(), 600, undefined, undefined, undefined,
      { 'heading-1': { block: { marginTop: 50 } } }, DOCS_LAYOUT_OPTIONS,
    );
    expect(layout.blocks[1].spacing!.marginTop).toBe(50);
  });

  it('keeps an authored spacing value', () => {
    const h = h1();
    h.style.marginTop = 3;
    const { layout } = computeLayout([para(), h], stubMeasurer(), 600);
    expect(layout.blocks[1].spacing!.marginTop).toBe(3);
  });

  it('leaves a run of paragraphs exactly where it was (regression floor)', () => {
    const blocks = [para(), para(), para()];
    const { layout } = computeLayout(blocks, stubMeasurer(), 600);
    for (const lb of layout.blocks) {
      expect(lb.spacing).toEqual({ marginTop: 0, marginBottom: 8, lineHeight: 1.5 });
    }
    expect(layout.blocks[1].y).toBe(layout.blocks[0].height + 8);
  });

  it('closes the gap inside a list run and keeps it around the run', () => {
    // Space belongs around a list, not between every bullet: the run reads as
    // one block of content the way Word's <w:contextualSpacing/> makes it.
    const mk = (text: string) => {
      const b = createBlock('list-item');
      b.inlines = [{ text, style: {} }];
      return b;
    };
    const blocks = [mk('one'), mk('two'), mk('three'), para()];
    // `normal` is redefined here on purpose. The shipped catalog matches
    // Google, whose Normal has NO space after, so every list item's gap is
    // already 0 and the contextual rule has nothing to close — it is dormant
    // by default and only observable once a document gives `normal` a
    // space-after, which is exactly what this override does.
    const styles = { normal: { block: { marginBottom: 8 } } };
    const { layout } = computeLayout(
      blocks, stubMeasurer(), 600, undefined, undefined, undefined, styles,
      DOCS_LAYOUT_OPTIONS,
    );
    const lineH = layout.blocks[0].height;
    expect(layout.blocks[0].y).toBe(0);
    expect(layout.blocks[1].y).toBe(lineH);
    expect(layout.blocks[2].y).toBe(lineH * 2);
    // The last item keeps its 8px, so the paragraph after the list is not
    // glued to it.
    expect(layout.blocks[3].y).toBe(lineH * 3 + 8);
  });

  it('leaves a one-item list and two lists split by a paragraph alone', () => {
    const item = () => {
      const b = createBlock('list-item');
      b.inlines = [{ text: 'x', style: {} }];
      return b;
    };
    const blocks = [item(), para(), item()];
    // Same reason as above: give `normal` a space-after so "the rule did not
    // fire" is distinguishable from "there was no gap to begin with".
    const styles = { normal: { block: { marginBottom: 8 } } };
    const { layout } = computeLayout(
      blocks, stubMeasurer(), 600, undefined, undefined, undefined, styles,
      DOCS_LAYOUT_OPTIONS,
    );
    for (const lb of layout.blocks) expect(lb.spacing!.marginBottom).toBe(8);
  });

  it('reproduces today\u2019s spacing exactly with the flag off (slides guard)', () => {
    // Slides/board text bodies run through this same `computeLayout` and pass
    // no options; a bulleted slide must not move.
    const item = () => {
      const b = createBlock('list-item');
      b.inlines = [{ text: 'x', style: {} }];
      return b;
    };
    const blocks = [item(), item(), item()];
    const { layout } = computeLayout(blocks, stubMeasurer(), 600);
    const lineH = layout.blocks[0].height;
    expect(layout.blocks[1].y).toBe(lineH + 8);
    expect(layout.blocks[2].y).toBe((lineH + 8) * 2);
  });

  it('is a no-op for registry-less callers (slides / board parity)', () => {
    // Slides normalises to `DEFAULT_BLOCK_STYLE` on mount but the PPTX
    // importer writes 0/0; both must lay out exactly as they do today, since
    // slides passes no `DocStyles`.
    const imported = para();
    imported.style.marginTop = 0;
    imported.style.marginBottom = 0;
    const normalised = para();
    const { layout } = computeLayout([imported, normalised], stubMeasurer(), 600);
    expect(layout.blocks[0].spacing).toEqual({ marginTop: 0, marginBottom: 0, lineHeight: 1.5 });
    expect(layout.blocks[1].spacing).toEqual({ marginTop: 0, marginBottom: 8, lineHeight: 1.5 });
    expect(layout.blocks[1].y).toBe(layout.blocks[0].height);
  });
});

describe('empty block height', () => {
  it('should give empty title block the same line height as a title with text', () => {
    const emptyTitle = createBlock('title');
    emptyTitle.inlines = [{ text: '', style: {} }];
    const fullTitle = createBlock('title');
    fullTitle.inlines = [{ text: 'Hello', style: {} }];
    const { layout } = computeLayout([emptyTitle, fullTitle], stubMeasurer(), 600);
    expect(layout.blocks[0].height).toBe(layout.blocks[1].height);
  });

  it('should give empty heading block the same line height as a heading with text', () => {
    const emptyH1 = createBlock('heading', { headingLevel: 1 });
    emptyH1.inlines = [{ text: '', style: {} }];
    const fullH1 = createBlock('heading', { headingLevel: 1 });
    fullH1.inlines = [{ text: 'Hello', style: {} }];
    const { layout } = computeLayout([emptyH1, fullH1], stubMeasurer(), 600);
    expect(layout.blocks[0].height).toBe(layout.blocks[1].height);
  });

  it('should give empty subtitle block the same line height as a subtitle with text', () => {
    const emptySub = createBlock('subtitle');
    emptySub.inlines = [{ text: '', style: {} }];
    const fullSub = createBlock('subtitle');
    fullSub.inlines = [{ text: 'Hello', style: {} }];
    const { layout } = computeLayout([emptySub, fullSub], stubMeasurer(), 600);
    expect(layout.blocks[0].height).toBe(layout.blocks[1].height);
  });
});

describe('list-item layout', () => {
  it('should offset text by list indent', () => {
    const block = createBlock('list-item', { listKind: 'unordered', listLevel: 0 });
    block.inlines = [{ text: 'Item', style: {} }];
    const { layout } = computeLayout([block], stubMeasurer(), 600);
    const firstRun = layout.blocks[0].lines[0].runs[0];
    expect(firstRun.x).toBeGreaterThanOrEqual(36); // LIST_INDENT_PX
  });

  it('should increase indent for nested list levels', () => {
    const l0 = createBlock('list-item', { listKind: 'unordered', listLevel: 0 });
    l0.inlines = [{ text: 'Level 0', style: {} }];
    const l1 = createBlock('list-item', { listKind: 'unordered', listLevel: 1 });
    l1.inlines = [{ text: 'Level 1', style: {} }];
    const { layout } = computeLayout([l0, l1], stubMeasurer(), 600);
    const x0 = layout.blocks[0].lines[0].runs[0].x;
    const x1 = layout.blocks[1].lines[0].runs[0].x;
    expect(x1).toBeGreaterThan(x0);
  });
});

describe('horizontal-rule layout', () => {
  it('should have fixed height with no text runs', () => {
    const block = createBlock('horizontal-rule');
    const { layout } = computeLayout([block], stubMeasurer(), 600);
    const hrBlock = layout.blocks[0];
    expect(hrBlock.lines).toHaveLength(1);
    expect(hrBlock.lines[0].runs).toHaveLength(0);
    expect(hrBlock.height).toBe(20);
  });
});

describe('page-break layout', () => {
  it('should have fixed height with no text runs', () => {
    const block = createBlock('page-break');
    const { layout } = computeLayout([block], stubMeasurer(), 600);
    const pbBlock = layout.blocks[0];
    expect(pbBlock.lines).toHaveLength(1);
    expect(pbBlock.lines[0].runs).toHaveLength(0);
    expect(pbBlock.lines[0].height).toBe(20);
  });
});

describe('superscript/subscript layout', () => {
  it('should use reduced font size for width measurement', () => {
    // Use a measurer whose width scales with font.size so we can detect
    // the sup/sub size adjustment without depending on a real Canvas.
    const measurer = new StubMeasurer(8, { respectFontSize: true });

    const block = createBlock('paragraph');
    block.inlines = [
      { text: 'E=mc', style: {} },
      { text: '2', style: { superscript: true } },
    ];
    const { layout } = computeLayout([block], measurer, 500);
    const normalRun = layout.blocks[0].lines[0].runs[0];
    const superRun = layout.blocks[0].lines[0].runs[1];
    expect(superRun).toBeDefined();
    // Superscript uses 60% font size, so width-per-char should be ~60% of normal
    const normalWidthPerChar = normalRun.width / normalRun.text.length;
    const superWidthPerChar = superRun.width / superRun.text.length;
    expect(superWidthPerChar).toBeLessThan(normalWidthPerChar);
    expect(superWidthPerChar / normalWidthPerChar).toBeCloseTo(0.6, 1);
  });

  it('should preserve original font size for line height with superscript', () => {
    const measurer = stubMeasurer();
    const block = createBlock('paragraph');
    block.inlines = [
      { text: '2', style: { superscript: true, fontSize: 11 } },
    ];
    const { layout } = computeLayout([block], measurer, 500);

    const normalBlock = createBlock('paragraph');
    normalBlock.inlines = [{ text: 'X', style: { fontSize: 11 } }];
    const normalResult = computeLayout([normalBlock], measurer, 500);

    // Line height should be the same — superscript preserves original font size for height
    expect(layout.blocks[0].lines[0].height).toBeGreaterThanOrEqual(
      normalResult.layout.blocks[0].lines[0].height,
    );
  });

  it('should use reduced font size for subscript width measurement', () => {
    const measurer = new StubMeasurer(8, { respectFontSize: true });

    const block = createBlock('paragraph');
    block.inlines = [
      { text: 'H', style: {} },
      { text: '2', style: { subscript: true } },
      { text: 'O', style: {} },
    ];
    const { layout } = computeLayout([block], measurer, 500);
    const normalRun = layout.blocks[0].lines[0].runs[0];
    const subRun = layout.blocks[0].lines[0].runs[1];
    expect(subRun).toBeDefined();
    const normalWidthPerChar = normalRun.width / normalRun.text.length;
    const subWidthPerChar = subRun.width / subRun.text.length;
    expect(subWidthPerChar / normalWidthPerChar).toBeCloseTo(0.6, 1);
  });
});

describe('line baseline metrics', () => {
  it('should record the tallest run size as maxFontSizePx for a mixed-size line', () => {
    const block = createBlock('paragraph');
    block.inlines = [
      { text: 'Big', style: { fontSize: 36 } },
      { text: 'small', style: { fontSize: 11 } },
    ];
    const { layout } = computeLayout([block], stubMeasurer(), 600);
    const line = layout.blocks[0].lines[0];
    // Both runs share one line; the line-common baseline derives from the
    // tallest run, so maxFontSizePx must equal the 36pt run in px.
    expect(line.runs.length).toBe(2);
    expect(line.maxFontSizePx).toBe(ptToPx(36));
  });

  it('should pick the max independent of run order', () => {
    const block = createBlock('paragraph');
    block.inlines = [
      { text: 'small', style: { fontSize: 11 } },
      { text: 'Big', style: { fontSize: 36 } },
    ];
    const { layout } = computeLayout([block], stubMeasurer(), 600);
    expect(layout.blocks[0].lines[0].maxFontSizePx).toBe(ptToPx(36));
  });

  it('should equal the run size on a uniform-size line', () => {
    const block = createBlock('paragraph');
    block.inlines = [{ text: 'Hello', style: { fontSize: 11 } }];
    const { layout } = computeLayout([block], stubMeasurer(), 600);
    expect(layout.blocks[0].lines[0].maxFontSizePx).toBe(ptToPx(11));
  });
});

describe('computeListCounters', () => {
  it('should number consecutive ordered items', () => {
    const blocks = [
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
    ];
    const counters = computeListCounters(blocks);
    expect(counters.get(blocks[0].id)).toBe('1.');
    expect(counters.get(blocks[1].id)).toBe('2.');
    expect(counters.get(blocks[2].id)).toBe('3.');
  });

  it('should reset counter after a non-list block', () => {
    const blocks = [
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
      createBlock('paragraph'),
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
    ];
    const counters = computeListCounters(blocks);
    expect(counters.get(blocks[0].id)).toBe('1.');
    expect(counters.get(blocks[2].id)).toBe('1.');
  });

  it('should use level-based formatting (a. for level 1, i. for level 2)', () => {
    const blocks = [
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 1 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 2 }),
    ];
    const counters = computeListCounters(blocks);
    expect(counters.get(blocks[0].id)).toBe('1.');
    expect(counters.get(blocks[1].id)).toBe('a.');
    expect(counters.get(blocks[2].id)).toBe('i.');
  });

  it('should not include unordered list items', () => {
    const blocks = [
      createBlock('list-item', { listKind: 'unordered', listLevel: 0 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
    ];
    const counters = computeListCounters(blocks);
    expect(counters.has(blocks[0].id)).toBe(false);
    expect(counters.get(blocks[1].id)).toBe('1.');
  });

  it('should reset deeper levels when a shallower level appears', () => {
    const blocks = [
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 1 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 1 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 0 }),
      createBlock('list-item', { listKind: 'ordered', listLevel: 1 }),
    ];
    const counters = computeListCounters(blocks);
    expect(counters.get(blocks[0].id)).toBe('1.');
    expect(counters.get(blocks[1].id)).toBe('a.');
    expect(counters.get(blocks[2].id)).toBe('b.');
    expect(counters.get(blocks[3].id)).toBe('2.');
    expect(counters.get(blocks[4].id)).toBe('a.'); // reset back to 'a' after level 0 appeared
  });
});

describe('soft line break (`\\n`) layout', () => {
  // Build a paragraph from inlines so multi-inline tests can interleave
  // `\n`-only inlines (matching what the PPTX importer emits for `<a:br/>`).
  const para = (inlines: Array<{ text: string; style?: Record<string, unknown> }>) => {
    const block = createBlock('paragraph');
    block.inlines = inlines.map((inl) => ({ text: inl.text, style: inl.style ?? {} }));
    return block;
  };

  it('flushes a line at a single `\\n` inside one inline', () => {
    const block = para([{ text: 'abc\ndef' }]);
    const { layout } = computeLayout([block], stubMeasurer(), 1000);
    const lines = layout.blocks[0].lines;
    expect(lines).toHaveLength(2);
    // Line 1: "abc" + zero-width \n run.
    expect(lines[0].runs.map((r) => r.text)).toEqual(['abc', '\n']);
    expect(lines[0].runs[1].width).toBe(0);
    // Line 2: "def".
    expect(lines[1].runs.map((r) => r.text)).toEqual(['def']);
  });

  it('produces an empty visual line between two consecutive `\\n`s — slide 5 case', () => {
    // Mirrors PPTX `<a:r>Tier 3</a:r><a:br/><a:br/><a:r>원본 ...</a:r>`.
    const block = para([
      { text: 'Tier 3' },
      { text: '\n' },
      { text: '\n' },
      { text: '원본' },
    ]);
    const { layout } = computeLayout([block], stubMeasurer(), 1000);
    const lines = layout.blocks[0].lines;
    expect(lines).toHaveLength(3);
    // Line 1: "Tier " + "3" + \n (splitWords keeps the trailing space with "Tier").
    expect(lines[0].runs.map((r) => r.text).join('')).toBe('Tier 3\n');
    // Line 2: pure empty visual line — only the `\n` run sits on it.
    expect(lines[1].runs.map((r) => r.text)).toEqual(['\n']);
    expect(lines[1].width).toBe(0);
    // Line 3: "원본".
    expect(lines[2].runs.map((r) => r.text)).toEqual(['원본']);
  });

  it('adds a trailing empty line when the block ends with `\\n`', () => {
    const block = para([{ text: 'abc\n' }]);
    const { layout } = computeLayout([block], stubMeasurer(), 1000);
    const lines = layout.blocks[0].lines;
    // Two lines: "abc\n" and an empty trailing line for the cursor to sit on.
    expect(lines).toHaveLength(2);
    expect(lines[0].runs.map((r) => r.text)).toEqual(['abc', '\n']);
    expect(lines[1].runs).toHaveLength(0);
  });

  it('keeps cursor offsets continuous across a soft break', () => {
    // The `\n` run carries charStart/charEnd so a click at end-of-line 1
    // (or arrow-up from line 2 → line 1) resolves to an inline offset.
    const block = para([{ text: 'abc\ndef' }]);
    const { layout } = computeLayout([block], stubMeasurer(), 1000);
    const line1 = layout.blocks[0].lines[0];
    const brRun = line1.runs[1];
    expect(brRun.text).toBe('\n');
    expect(brRun.inlineIndex).toBe(0);
    expect(brRun.charStart).toBe(3); // right after "abc"
    expect(brRun.charEnd).toBe(4);
    // Next line picks up exactly where the `\n` left off in the same inline.
    const nextRun = layout.blocks[0].lines[1].runs[0];
    expect(nextRun.inlineIndex).toBe(0);
    expect(nextRun.charStart).toBe(4);
  });

  it('drops the first-line `textIndent` after a soft break', () => {
    // Mirrors the bullet hang-indent layout: textIndent applies to the
    // first line only. The wrapped line that follows a `\n` must start
    // at `marginLeft`, not `marginLeft + textIndent`.
    const block = para([{ text: 'a\nb' }]);
    block.style = { ...block.style, marginLeft: 40, textIndent: -20 };
    const { layout } = computeLayout([block], stubMeasurer(), 1000);
    const lines = layout.blocks[0].lines;
    // Line 1: first run starts at marginLeft + textIndent (= 20).
    expect(lines[0].runs[0].x).toBe(20);
    // Line 2: first run starts at marginLeft (40), no textIndent.
    expect(lines[1].runs[0].x).toBe(40);
  });

  it('composes with word-wrap — `\\n` flushes regardless of line width', () => {
    // 8 px/char × "aaaa" = 32 px fits in 100 px. The `\n` forces a wrap
    // even though "aaaa" alone would have stayed on the same visual line.
    const block = para([{ text: 'aaaa\nbbbb' }]);
    const { layout } = computeLayout([block], stubMeasurer(), 100);
    const lines = layout.blocks[0].lines;
    expect(lines).toHaveLength(2);
    expect(lines[0].runs[0].text).toBe('aaaa');
    expect(lines[1].runs[0].text).toBe('bbbb');
  });
});

describe('charScale in layout', () => {
  it('narrows widths and caret offsets, without sharing cached widths', () => {
    const measurer = {
      measureWidth: (text: string, font: ResolvedFont) => advanceWidth(text.length * 10, text, font),
    };
    const widthAt = (charScale?: number) => {
      const block = createBlock('paragraph');
      block.inlines = [{ text: 'word', style: charScale ? { charScale } : {} }];
      const run = computeLayout([block], measurer, 500).layout.blocks[0].lines[0].runs[0];
      return { width: run.width, offsets: [...run.charOffsets] };
    };
    const full = widthAt();
    const narrow = widthAt(0.8);
    expect(narrow.width).toBeCloseTo(full.width * 0.8, 6);
    full.offsets.forEach((x, i) => expect(narrow.offsets[i]).toBeCloseTo(x * 0.8, 6));
    expect(widthAt().width).toBe(full.width);
  });
});

describe("wrap: 'none'", () => {
  it('breaks only at soft breaks and aligns against the content width', () => {
    const block = createBlock('paragraph');
    block.inlines = [{ text: 'aaaa bbbb cccc\ndd', style: {} }];
    block.style = { ...block.style, alignment: 'right' };
    const { layout } = computeLayout(
      [block], stubMeasurer(), 60, undefined, undefined, undefined, undefined, { wrap: 'none' },
    );
    const { lines } = layout.blocks[0];
    expect(lines).toHaveLength(2);
    // 14 characters at 8 px end at 60 and start left of the box.
    expect(lines[0].runs[0].x).toBe(60 - 14 * 8);
    expect(lines[1].runs[0].x).toBe(60 - 2 * 8);
  });
});
