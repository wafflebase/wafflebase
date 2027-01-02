import { contentWidths } from '../../src/view/section-setup.js';
import { computeLayout } from '../../src/view/layout.js';
import { docsLayoutOptions } from '../../src/view/footnote-area.js';
import { bodyPageSetup } from '../../src/view/header-footer-layout.js';
import { paginateLayout } from '../../src/view/pagination.js';
import { DOCS_LAYOUT_OPTIONS } from '../../src/view/layout.js';
import { DEFAULT_BLOCK_STYLE, getBlockText, resolvePageSetup } from '../../src/model/types.js';
import type { Block, Document, Inline, InlineStyle, TableCell } from '../../src/model/types.js';
import type { Field, FieldLine, FieldList, LinePart } from '../../src/model/fields.js';
import { advanceWidth } from '../../src/view/measurer.js';
import type { TextMeasurer } from '../../src/view/measurer.js';
import { fillMeasure } from '../../src/fields/fill-measure.js';
import type { FillMeasure } from '../../src/fields/fill-measure.js';

/** A made-up form; nothing here is taken from a published one. */
export function para(id: string, inlines: string | Inline[], style: InlineStyle = { fontSize: 10 }): Block {
  return {
    id,
    type: 'paragraph',
    inlines: typeof inlines === 'string' ? [{ text: inlines, style }] : inlines,
    style: { ...DEFAULT_BLOCK_STYLE, marginTop: 0, marginBottom: 0 },
  };
}

export function cell(...blocks: Block[]): TableCell {
  return { blocks, style: { padding: 2 } };
}

export function table(id: string, rows: TableCell[][], columnWidths?: number[]): Block {
  const count = rows[0].length;
  return {
    id,
    type: 'table',
    inlines: [],
    style: { ...DEFAULT_BLOCK_STYLE },
    tableData: {
      rows: rows.map((cells) => ({ cells })),
      columnWidths: columnWidths ?? Array.from({ length: count }, () => 1 / count),
      cellLayout: 'hwp',
    },
  };
}

export const doc = (...blocks: Block[]): Document => ({ blocks });

export function line(block: string, ...parts: LinePart[]): FieldLine {
  return { block, parts, fontSize: 10 };
}

export const gap = (text = ''): LinePart => ({ gap: text });

export function list(lines: Record<string, FieldLine>, fields: Field[]): FieldList {
  return {
    version: 1,
    source: {
      name: 'Test form',
      law: 'Test rule No. 1',
      revised: '2026-01-02',
      url: 'https://example.com/form',
      checkedAt: '2026-12-31',
    },
    pages: 1,
    lines,
    fields,
  };
}

export const slot = (name: string, index = 0): { line: string; gap: number } => ({ line: name, gap: index });

export function find(document: Document, id: string): Block {
  const walk = (blocks: Block[]): Block | undefined => {
    for (const block of blocks) {
      if (block.id === id) return block;
      const inner = block.tableData?.rows.flatMap((row) => row.cells.flatMap((c) => c.blocks));
      const found = inner && walk(inner);
      if (found) return found;
    }
    return undefined;
  };
  const block = walk(document.blocks);
  if (!block) throw new Error(`no block ${id}`);
  return block;
}

export const textOf = (document: Document, id: string): string => getBlockText(find(document, id));

/**
 * Hangul one em wide, everything else half an em, a space a quarter. Capitals in
 * 굴림체 are wider than its half em, as in the faces that stand in for it.
 */
export const measurer: TextMeasurer = {
  measureWidth: (text, font) =>
    advanceWidth([...text].reduce((sum, c) => sum + (c === ' ' ? (font.family.endsWith('체') ? 0.5 : 0.25) : font.family === '굴림체' && /[A-Z]/.test(c) ? 0.75 : c.charCodeAt(0) < 0x1100 ? 0.5 : 1), 0) * font.size, text, font),
};

/** The real layout, with the number of times it ran. */
export function counter(): { measure: (document: Document, blocks?: ReadonlySet<string>) => FillMeasure; calls: () => number } {
  let calls = 0;
  return {
    calls: () => calls,
    measure: (document, blocks) => {
      calls++;
      const setup = resolvePageSetup(document.pageSetup);
      const { layout } = computeLayout(
        document.blocks, measurer, contentWidths(document.blocks, setup), undefined, undefined, undefined,
        document.styles, docsLayoutOptions(document),
      );
      const { pages } = paginateLayout(layout, bodyPageSetup(document, setup, measurer, DOCS_LAYOUT_OPTIONS));
      return fillMeasure(layout, pages.length, blocks);
    },
  };
}
