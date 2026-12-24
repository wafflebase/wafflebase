import { describe, it, expect } from 'vitest';
import { computeLayout } from '../../src/view/layout.js';
import { computeTableLayout } from '../../src/view/table-layout.js';
import { createBlock, createTableBlock } from '../../src/model/types.js';
import type { Block, BlockStyle } from '../../src/model/types.js';
import { stubMeasurer } from './_stub-measurer.js';

/**
 * The first line of a paragraph starts at `marginLeft + textIndent` and
 * wraps against the width left from there; every later line starts at
 * `marginLeft`. Alignment must use the same per-line width, or a hanging
 * indent (negative `textIndent`, Hangul's 내어쓰기) leaves its justified
 * first line short of the right margin, and a first-line indent pushes a
 * justified, centred or right-aligned first line past it.
 *
 * 8 px per char; "aaa " words are 32 px, so no line fills its width exactly.
 */
const WIDTH = 200;
const words = (n: number) => Array.from({ length: n }, () => 'aaa').join(' ');

function para(style: Partial<BlockStyle>): Block {
  const block = createBlock('paragraph');
  block.inlines = [{ text: words(16), style: {} }];
  block.style = { ...block.style, ...style };
  return block;
}

/** Right edge of the line's last glyph; trailing spaces hang past the margin. */
function lineEnd(line: { runs: Array<{ x: number; width: number; text: string }> }): number {
  const last = [...line.runs].reverse().find((r) => r.text.trim().length > 0)!;
  return last.x + last.width - (last.text.length - last.text.trimEnd().length) * 8;
}

function lineStart(line: { runs: Array<{ x: number }> }): number {
  return line.runs[0].x;
}

describe('alignment with a first-line text indent', () => {
  it('justifies a hanging-indent first line to the right margin', () => {
    const block = para({ alignment: 'justify', marginLeft: 40, textIndent: -40 });
    const [first, second] = computeLayout([block], stubMeasurer(), WIDTH).layout.blocks[0].lines;
    expect(lineStart(first)).toBe(0);
    expect(lineEnd(first)).toBeCloseTo(WIDTH, 5);
    expect(lineStart(second)).toBe(40);
    expect(lineEnd(second)).toBeCloseTo(WIDTH, 5);
  });

  it('keeps a justified first-line indent inside the right margin', () => {
    const block = para({ alignment: 'justify', marginLeft: 0, textIndent: 40 });
    const [first, second] = computeLayout([block], stubMeasurer(), WIDTH).layout.blocks[0].lines;
    expect(lineStart(first)).toBe(40);
    expect(lineEnd(first)).toBeCloseTo(WIDTH, 5);
    expect(lineEnd(second)).toBeCloseTo(WIDTH, 5);
  });

  it('right-aligns and centres the first line within its own width', () => {
    const right = para({ alignment: 'right', marginLeft: 0, textIndent: 40 });
    const [r1] = computeLayout([right], stubMeasurer(), WIDTH).layout.blocks[0].lines;
    expect(lineEnd(r1)).toBeCloseTo(WIDTH, 5);

    const center = createBlock('paragraph');
    center.inlines = [{ text: 'aaaa', style: {} }];
    center.style = { ...center.style, alignment: 'center', marginLeft: 0, textIndent: 40 };
    const [c1] = computeLayout([center], stubMeasurer(), WIDTH).layout.blocks[0].lines;
    // Centred in the 160 px left after the indent: 40 + (160 - 32) / 2.
    expect(lineStart(c1)).toBeCloseTo(40 + (160 - 32) / 2, 5);
  });

  it('applies the same rule to paragraphs in table cells', () => {
    const table = createTableBlock(1, 1);
    const td = table.tableData!;
    td.columnWidths = [1];
    const cell = td.rows[0].cells[0];
    cell.style = { ...cell.style, padding: 0 };
    cell.blocks = [para({ alignment: 'justify', marginLeft: 40, textIndent: -40 })];
    const lines = computeTableLayout(td, 'tbl', stubMeasurer(), WIDTH).cells[0][0].lines;
    expect(lineStart(lines[0])).toBe(0);
    expect(lineEnd(lines[0])).toBeCloseTo(WIDTH, 5);
  });
});
