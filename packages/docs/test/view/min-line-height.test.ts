import { describe, expect, it } from 'vitest';
import { createBlock, createTableBlock, type Block, type Inline } from '../../src/model/types.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS, SLIDES_LAYOUT_OPTIONS, type LayoutOptions } from '../../src/view/layout.js';
import { ptToPx } from '../../src/view/theme.js';
import { stubMeasurer } from './_stub-measurer.js';

const run = (text: string, fontSize: number): Inline => ({ text, style: { fontSize, fontFamily: 'Arial' } });

function para(inlines: Inline[], style: Partial<Block['style']>): Block {
  const block = createBlock('paragraph');
  block.inlines = inlines;
  block.style = { ...block.style, ...style };
  return block;
}

function lines(block: Block, opts: LayoutOptions = DOCS_LAYOUT_OPTIONS) {
  return computeLayout([block], stubMeasurer(), 600, undefined, undefined, undefined, undefined, opts)
    .layout.blocks[0].lines;
}

describe('minimum line pitch (minLineHeightPt)', () => {
  const single = { lineHeight: 1, authoredLineHeight: true };

  it('raises short lines to the minimum and leaves taller ones single-spaced', () => {
    const inlines = [run('small\n', 10), run('tall', 40)];
    const natural = lines(para(inlines, single));
    const [small, tall] = lines(para(inlines, { lineHeight: 3, minLineHeightPt: 20 }));
    expect(small.height).toBeCloseTo(ptToPx(20), 6);
    expect(tall.height).toBe(natural[1].height);
    expect(tall.y).toBeCloseTo(ptToPx(20), 6);
    // The text stays where single spacing puts it.
    expect(small.baseline).toBe(natural[0].baseline);
  });

  it('grows for a picture', () => {
    const picture: Inline = { text: '\uFFFC', style: { image: { src: 'x', width: 50, height: 90 } } };
    expect(lines(para([run('a', 10), picture], { minLineHeightPt: 20 }))[0].height).toBe(90);
  });

  it('applies in table cells', () => {
    const table = createTableBlock(1, 1);
    table.tableData!.rows[0].cells[0].blocks = [para([run('a', 10)], { minLineHeightPt: 45 })];
    const { layout } = computeLayout([table], stubMeasurer(), 600, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
    expect(layout.blocks[0].layoutTable!.cells[0][0].lines[0].height).toBeCloseTo(60, 6);
  });

  it('gives way to an exact pitch, and 0 means none', () => {
    expect(lines(para([run('a', 10)], { lineHeightPt: 15, minLineHeightPt: 30 }))[0].height).toBe(20);
    expect(lines(para([run('a', 10)], { ...single, minLineHeightPt: 0 }))).toEqual(lines(para([run('a', 10)], single)));
  });

  it('is not read by slides and boards', () => {
    const inlines = [run('a', 10)];
    expect(lines(para(inlines, { minLineHeightPt: 80 }), SLIDES_LAYOUT_OPTIONS)[0].height)
      .toBe(lines(para(inlines, {}), SLIDES_LAYOUT_OPTIONS)[0].height);
  });
});
