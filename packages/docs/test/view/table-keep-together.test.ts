import { describe, it, expect } from 'vitest';
import {
  createTableBlock,
  DEFAULT_BLOCK_STYLE,
  DEFAULT_PAGE_SETUP,
  getEffectiveDimensions,
  type Block,
} from '../../src/model/types.js';
import { treeNodeToBlock, type DocsTreeNode } from '../../src/model/crdt-tree.js';
import { computeLayout } from '../../src/view/layout.js';
import { paginateLayout, type PaginatedLayout } from '../../src/view/pagination.js';
import { stubMeasurer } from './_stub-measurer.js';

const setup = DEFAULT_PAGE_SETUP;
const { width, height: pageHeight } = getEffectiveDimensions(setup);
const contentWidth = width - setup.margins.left - setup.margins.right;
const contentHeight = pageHeight - setup.margins.top - setup.margins.bottom;

function paragraph(id: string): Block {
  return {
    id,
    type: 'paragraph',
    inlines: [{ text: 'filler', style: {} }],
    style: { ...DEFAULT_BLOCK_STYLE, marginTop: 0, marginBottom: 0 },
  };
}

/** A table of `rows` rows, each forced to `rowHeight` px. */
function table(rows: number, rowHeight: number): Block {
  const block = createTableBlock(rows, 1);
  block.tableData!.rowHeights = new Array(rows).fill(rowHeight);
  return block;
}

function paginate(blocks: Block[]): PaginatedLayout {
  const { layout } = computeLayout(blocks, stubMeasurer(7), contentWidth);
  return paginateLayout(layout, setup);
}

/** Page index (0-based) of every row of the table block at `blockIndex`. */
function rowPages(result: PaginatedLayout, blockIndex: number): number[] {
  const pages: number[] = [];
  for (const page of result.pages) {
    for (const pl of page.lines) {
      if (pl.blockIndex === blockIndex) pages[pl.lineIndex] = page.pageIndex;
    }
  }
  return pages;
}

/** Leading paragraphs that fill all but ~`leftover` px of page 1. */
function fillPage(leftover: number): Block[] {
  const probe = paginate([paragraph('probe')]);
  const lineHeight = probe.pages[0].lines[0].line.height;
  const count = Math.floor((contentHeight - leftover) / lineHeight);
  return Array.from({ length: count }, (_, i) => paragraph(`p${i}`));
}

describe('paginateLayout — keep-together tables', () => {
  it('splits an ordinary table between rows at the page boundary', () => {
    const lead = fillPage(150);
    const result = paginate([...lead, table(4, 60)]);
    const pages = rowPages(result, lead.length);
    expect(pages[0]).toBe(0);
    expect(pages[3]).toBe(1);
  });

  it('moves a keep-together table whole to the next page', () => {
    const lead = fillPage(150);
    const t = table(4, 60);
    t.tableData!.keepTogether = true;
    const result = paginate([...lead, t]);
    expect(rowPages(result, lead.length)).toEqual([1, 1, 1, 1]);
    // It starts at the top of the content area.
    const first = result.pages[1].lines.find((pl) => pl.blockIndex === lead.length)!;
    expect(first.y).toBe(setup.margins.top);
  });

  it('hangs a box that has its line on the page into the bottom margin', () => {
    const lead = fillPage(40);
    const placed = (rowHeight: number, anchorHeight: number) => {
      const t = table(1, rowHeight);
      Object.assign(t.tableData!, { keepTogether: true, anchorHeight });
      const result = paginate([...lead, t, paragraph('next')]);
      const row = result.pages.flatMap((p) => p.lines).find((pl) => pl.blockIndex === lead.length)!;
      return { page: rowPages(result, lead.length)[0], next: rowPages(result, lead.length + 1)[0], bottom: row.y + rowHeight, hangs: row.hangs };
    };
    expect(placed(80, 13)).toMatchObject({ page: 0, next: 1, hangs: true });
    // Never past the paper: it moves up to its line at most, or to the next page.
    expect(placed(setup.margins.bottom + 20, 13).bottom).toBeLessThanOrEqual(pageHeight);
    expect(placed(setup.margins.bottom + 200, 13)).toMatchObject({ page: 1, hangs: undefined });
    expect(placed(80, 200).page).toBe(1);
  });

  it('leaves a keep-together table that fits where it is', () => {
    const lead = fillPage(400);
    const t = table(4, 60);
    t.tableData!.keepTogether = true;
    expect(rowPages(paginate([...lead, t]), lead.length)).toEqual([0, 0, 0, 0]);
  });

  it('falls back to splitting a keep-together table taller than a page', () => {
    const lead = fillPage(150);
    const rows = Math.ceil(contentHeight / 60) + 2;
    const t = table(rows, 60);
    t.tableData!.keepTogether = true;
    const pages = rowPages(paginate([...lead, t]), lead.length);
    // The first row stays on page 1: moving would not make it fit anyway.
    expect(pages[0]).toBe(0);
    expect(pages[rows - 1]).toBeGreaterThan(0);
  });
});

describe('paginateLayout — cantSplit rows', () => {
  // A row taller than what is left of page 1 but shorter than a page.
  function tallRowTable(): Block {
    const t = createTableBlock(1, 1);
    const cell = t.tableData!.rows[0].cells[0];
    cell.blocks = Array.from({ length: 12 }, (_, i) => paragraph(`c${i}`));
    return t;
  }

  it('splits an ordinary row mid-row when it does not fit', () => {
    const lead = fillPage(120);
    const result = paginate([...lead, tallRowTable()]);
    const fragments = result.pages.flatMap((p) =>
      p.lines.filter((pl) => pl.blockIndex === lead.length).map(() => p.pageIndex),
    );
    expect(fragments).toEqual([0, 1]);
  });

  it('moves a cantSplit row whole to the next page', () => {
    const lead = fillPage(120);
    const t = tallRowTable();
    t.tableData!.rows[0].cantSplit = true;
    const result = paginate([...lead, t]);
    const lines = result.pages.flatMap((p) =>
      p.lines.filter((pl) => pl.blockIndex === lead.length).map((pl) => ({ page: p.pageIndex, pl })),
    );
    expect(lines).toHaveLength(1);
    expect(lines[0].page).toBe(1);
    expect(lines[0].pl.rowSplitOffset).toBeUndefined();
  });
});

describe('treeNodeToBlock — keep-together attributes', () => {
  const cell: DocsTreeNode = {
    type: 'cell',
    attributes: {},
    children: [{ type: 'block', attributes: { id: 'b', type: 'paragraph' }, children: [] }],
  };

  it('reads keepTogether and cantSplit', () => {
    const block = treeNodeToBlock({
      type: 'block',
      attributes: { id: 't', type: 'table', cols: '1', keepTogether: 'true' },
      children: [
        { type: 'row', attributes: { cantSplit: 'true', repeatHeader: 'true', exactHeight: 'yes' }, children: [cell] },
        { type: 'row', attributes: {}, children: [cell] },
      ],
    });
    expect(block.tableData!.keepTogether).toBe(true);
    expect(block.tableData!.rows[0].cantSplit).toBe(true);
    expect(block.tableData!.rows[0].repeatHeader).toBe(true);
    expect(block.tableData!.rows[0].exactHeight).toBeUndefined();
    expect(block.tableData!.rows[1].cantSplit).toBeUndefined();
  });

  it('omits the flags when absent', () => {
    const block = treeNodeToBlock({
      type: 'block',
      attributes: { id: 't', type: 'table', cols: '1' },
      children: [{ type: 'row', children: [cell] }],
    });
    expect(block.tableData!.keepTogether).toBeUndefined();
    expect('cantSplit' in block.tableData!.rows[0]).toBe(false);
  });
});
