import { describe, it, expect } from 'vitest';
import {
  createTableBlock, DEFAULT_BLOCK_STYLE, DEFAULT_CELL_STYLE, DEFAULT_PAGE_SETUP, getEffectiveDimensions, type Block, type TableData,
} from '../../src/model/types.js';
import { computeLayout } from '../../src/view/layout.js';
import { bodyHeight, getPageYOffset, paginatedPixelToPosition, paginateLayout, type PaginatedLayout } from '../../src/view/pagination.js';
import { repeatedRowTarget } from '../../src/view/table-paging.js';
import { capIndents } from '../../src/view/reflow.js';
import { stubMeasurer } from './_stub-measurer.js';

const { margins } = DEFAULT_PAGE_SETUP;
const page = getEffectiveDimensions(DEFAULT_PAGE_SETUP);
/** Height of the text area of a page. */
const ROOM = page.height - margins.top - margins.bottom;

/** `lines` paragraphs of one 20 px line each. */
const paras = (lines: number): Block[] => Array.from({ length: lines }, (_, i) => ({
  id: `p${Math.random()}-${i}`,
  type: 'paragraph',
  inlines: [{ text: 'x', style: {} }],
  style: { ...DEFAULT_BLOCK_STYLE, lineHeightPt: 15, marginTop: 0, marginBottom: 0 },
}));

/** A one-column Word table whose rows are at least `heights` px high. */
function table(heights: number[], change: (data: TableData) => void = () => {}): Block {
  const block = createTableBlock(heights.length, 1);
  const data = block.tableData!;
  data.cellLayout = 'word';
  data.rowHeights = [...heights];
  for (const { cells } of data.rows) {
    cells[0].blocks = paras(1);
    cells[0].style = { padding: 0, paddingY: 0 };
  }
  change(data);
  return block;
}

function paginate(...blocks: Block[]): PaginatedLayout {
  const { layout } = computeLayout(blocks, stubMeasurer(7), page.width - margins.left - margins.right);
  return paginateLayout(layout, DEFAULT_PAGE_SETUP);
}

/** The rows on every page. */
const rows = ({ pages }: PaginatedLayout) =>
  pages.map(({ lines }) => lines.map((line) => line.lineIndex));
const header = (count: number) => (data: TableData) => {
  for (let r = 0; r < count; r++) data.rows[r].repeatHeader = true;
};

describe('rows repeated on every page', () => {
  it('shows the header rows above the rows of the next pages', () => {
    const result = paginate(table([40, 60, ...Array(5).fill(300)], header(2)));
    expect(rows(result)).toEqual([[0, 1, 2, 3], [4, 5], [6]]);
    expect(result.pages[0].repeatedRows).toBeUndefined();
    for (const { repeatedRows, lines } of result.pages.slice(1)) {
      expect(repeatedRows).toEqual([{ blockIndex: 0, count: 2, y: margins.top, height: 100 }]);
      expect(lines[0].y).toBe(margins.top + 100);
    }
  });

  it('repeats them above the rest of a split row too', () => {
    const result = paginate(table([40, 20], (data) => {
      header(1)(data);
      data.rows[1].cells[0].blocks = paras(60);
    }));
    expect(result.pages).toHaveLength(2);
    const [rest] = result.pages[1].lines;
    expect(rest).toMatchObject({ lineIndex: 1, y: margins.top + 40 });
    expect(rest.rowSplitOffset).toBeGreaterThan(0);
    expect(result.pages[0].lines[1].rowSplitHeight! + rest.rowSplitHeight!).toBeCloseTo(1200);
  });

  it('counts only rows from the first one, and never all of them', () => {
    const later = paginate(table([40, 500, 500], (data) => { data.rows[1].repeatHeader = true; }));
    expect(later.pages[1].repeatedRows).toBeUndefined();
    const all = paginate(table([500, 500], header(2)));
    expect(rows(all)).toEqual([[0], [1]]);
    expect(all.pages[1].repeatedRows).toBeUndefined();
  });

  it('leaves them out where a row would not fit below', () => {
    const whole = (data: TableData) => { header(1)(data); data.rows[2].cantSplit = true; };
    const result = paginate(table([ROOM / 2, 300, ROOM / 2 + 10, 20], whole));
    expect(rows(result)).toEqual([[0, 1], [2, 3]]);
    expect(result.pages[1].repeatedRows).toBeUndefined();
    // A header as high as the page leaves room for nothing.
    const high = paginate(table([ROOM, 20, 20], header(1)));
    expect(rows(high)).toEqual([[0], [1, 2]]);
    expect(high.pages[1].repeatedRows).toBeUndefined();
  });

  it('takes a click on a repeat to the row itself', () => {
    const result = paginate(table([40, 60, ...Array(3).fill(400)], header(2)));
    const second = getPageYOffset(result, 1);
    const first = getPageYOffset(result, 0) + margins.top;
    expect(repeatedRowTarget(result, second + margins.top + 10)).toBe(first + 10);
    expect(repeatedRowTarget(result, second + margins.top + 70)).toBe(first + 70);
    // Below the repeat, and on the first page, a y is what it is.
    for (const y of [second + margins.top + 100, first + 10]) expect(repeatedRowTarget(result, y)).toBe(y);
  });
});

describe('rows of an exact height', () => {
  const exact = (data: TableData) => {
    data.rows[1].exactHeight = true;
    data.rows[1].cells[0].blocks = paras(10);
  };

  it('does not grow with the content, nor split', () => {
    const result = paginate(table([ROOM - 30, 50, 20], exact));
    expect(rows(result)).toEqual([[0], [1, 2]]);
    expect(result.pages[1].lines[0]).toMatchObject({ y: margins.top });
    expect(result.pages[1].lines[0].line.height).toBe(50);
    expect(result.pages[1].lines[0].rowSplitHeight).toBeUndefined();
  });

  it('means nothing without a stored height', () => {
    const result = paginate(table([20, 20], (data) => { exact(data); data.rowHeights = undefined; }));
    expect(result.pages[0].lines[1].line.height).toBe(200);
  });

  it('gives the rest of a merged cell to a row that may grow', () => {
    const merged = (data: TableData) => {
      data.rows[0].cells[0] = { ...data.rows[0].cells[0], blocks: paras(10), rowSpan: 2 };
      data.rows[1].cells[0].colSpan = 0;
      data.rows[1].exactHeight = true;
    };
    const { layout } = computeLayout([table([20, 30], merged)], stubMeasurer(7), 400);
    expect(layout.blocks[0].layoutTable!.rowHeights).toEqual([170, 30]);
  });

  it('is let go in the reflow view, where text wraps more', () => {
    const block = table([20, 30], exact);
    const inner = table([30], (data) => { data.rows[0].exactHeight = true; });
    block.tableData!.rows[0].cells[0].blocks = [inner];
    const [out] = capIndents([block], 200);
    expect(out.tableData!.rows[1].exactHeight).toBeUndefined();
    expect(out.tableData!.rows[0].cells[0].blocks[0].tableData!.rows[0].exactHeight).toBeUndefined();
    // The document itself keeps them.
    expect(block.tableData!.rows[1].exactHeight).toBe(true);
    expect(inner.tableData!.rows[0].exactHeight).toBe(true);
  });
});

describe('rows of a Word table', () => {
  const keep = (...kept: number[]) => (data: TableData) => {
    for (const r of kept) data.rows[r].cells[0].blocks[0].style.keepNext = true;
  };

  it('keeps a row with the next one when its first paragraph asks for it', () => {
    const heights = [ROOM - 100, 40, 40, 40];
    expect(rows(paginate(table(heights)))).toEqual([[0, 1, 2], [3]]);
    expect(rows(paginate(table(heights, keep(1, 2))))).toEqual([[0], [1, 2, 3]]);
    // Only Word's tables do.
    expect(rows(paginate(table(heights, (data) => {
      keep(1, 2)(data);
      data.cellLayout = undefined;
    })))[0].slice(0, 3)).toEqual([0, 1, 2]);
  });

  it('keeps the last row with what follows the table', () => {
    const result = paginate(table([ROOM - 60, 50], keep(1)), ...paras(1));
    expect(result.pages[0].lines).toHaveLength(1);
    expect(result.pages[1].lines.map((line) => line.blockIndex)).toEqual([0, 1]);
  });

  it('follows a chain no page can hold only so far', () => {
    const count = 3000;
    const data = table(Array(count).fill(1), keep(...Array(count).keys()));
    for (const { cells } of data.tableData!.rows) cells[0].blocks[0].style.lineHeightPt = 0.75;
    let reads = 0;
    const { layout } = computeLayout([data], stubMeasurer(7), 400);
    const { rowHeights } = layout.blocks[0].layoutTable!;
    layout.blocks[0].layoutTable!.rowHeights = new Proxy(rowHeights, {
      get: (target, key) => { reads++; return Reflect.get(target, key); },
    });
    paginateLayout(layout, DEFAULT_PAGE_SETUP);
    // Followed to its end from every row it would be read 4.5 million times.
    expect(reads).toBeLessThan(count * 700);
  });

  it('moves a row whole when only its blank rest does not fit', () => {
    const heights = [ROOM - 50, 80];
    expect(rows(paginate(table(heights)))).toEqual([[0], [1]]);
    const other = paginate(table(heights, (data) => { data.cellLayout = undefined; }));
    expect(rows(other)).toEqual([[0, 1], [1]]);
    // Text that does not fit still splits it.
    const split = paginate(table(heights, (data) => { data.rows[1].cells[0].blocks = paras(4); }));
    expect(rows(split)).toEqual([[0, 1], [1]]);
  });

  it('runs the text of a merged cell through its rows', () => {
    const { layout } = computeLayout([table([30, 30, 30], (data) => {
      data.rows[0].cells[0] = { ...data.rows[0].cells[0], blocks: paras(4), rowSpan: 3 };
      data.rows[1].cells[0].colSpan = 0;
      data.rows[2].cells[0].colSpan = 0;
    })], stubMeasurer(7), 400);
    // Four lines of 20 px fit in three rows of 30.
    expect(layout.blocks[0].layoutTable!.rowHeights).toEqual([30, 30, 30]);
  });
});

describe('room for the borders of a Word table', () => {
  const heights = (change: (data: TableData) => void) => {
    const { layout } = computeLayout([table([0, 0], change)], stubMeasurer(7), 400);
    const { rowHeights, cells } = layout.blocks[0].layoutTable!;
    return { rowHeights, tops: cells.map(([cell]) => cell.lines[0].y) };
  };
  const line = (width: number, style: 'solid' | 'double' | 'none' = 'solid') => ({ width, style, color: '#000000' });

  it('starts the text of a row below the line over it', () => {
    const { rowHeights, tops } = heights((data) => {
      data.rows[0].cells[0].style.borderTop = line(0.75);
      data.rows[0].cells[0].style.borderBottom = line(1.5);
      data.rows[1].cells[0].style.borderTop = line(0.75);
    });
    expect(tops).toEqual([1, 2]);
    expect(rowHeights).toEqual([21, 22]);
  });

  it('counts both lines of a double one, none for no line, and no more than Word can draw', () => {
    const top = (border: ReturnType<typeof line>) =>
      heights((data) => { data.rows[0].cells[0].style.borderTop = border; }).tops[0];
    expect(top(line(0.75, 'double'))).toBe(3);
    expect(top(line(3, 'none'))).toBe(0);
    for (const width of [1e9, Infinity]) expect(top(line(width))).toBe(16);
    for (const width of [NaN, -3]) {
      expect(top(line(width))).toBe(0);
      // Nor does it hide the line of the row above.
      const { tops } = heights((data) => {
        data.rows[0].cells[0].style.borderBottom = line(0.75);
        data.rows[1].cells[0].style.borderTop = line(width);
      });
      expect(tops[1]).toBe(1);
    }
  });

  it('takes none in any other table', () => {
    const { tops } = heights((data) => {
      data.cellLayout = undefined;
      data.rows[0].cells[0].style.borderTop = line(3);
    });
    expect(tops[0]).toBe(0);
  });

  it('is part of a least height, not on top of it', () => {
    const { rowHeights } = heights((data) => {
      data.rows[0].cells[0].style.borderTop = line(3);
      data.rowHeights = [40, 22];
    });
    expect(rowHeights).toEqual([40, 22]);
  });
});

describe('the caret line after a Hangul table', () => {
  const hangul = (height: number) => table([height], (data) => { data.cellLayout = 'hwp'; });
  const after = (text = ''): Block => ({
    id: 'after', type: 'paragraph', inlines: [{ text, style: {} }], style: { ...DEFAULT_BLOCK_STYLE },
  });
  const pagesOf = (...blocks: Block[]) =>
    paginate(...blocks).pages.map(({ lines }) => lines.map((line) => line.blockIndex));

  it('hangs below a table that fills the page while it is empty', () => {
    const blocks = [hangul(ROOM), after()];
    const result = paginate(...blocks);
    expect(result.pages).toHaveLength(1);
    const line = result.pages[0].lines[1];
    expect(line).toMatchObject({ blockIndex: 1, pageIndex: 1, hangs: true });
    expect(line.y).toBeGreaterThanOrEqual(margins.top + ROOM);
    expect(line.y).toBeLessThan(page.height);
  });

  it('comes up over the end of the table when the margin has no room for it', () => {
    const line = after();
    Object.assign(line.style, { marginTop: 0, marginBottom: 0 });
    for (const bottom of [0, 5]) {
      const setup = { ...DEFAULT_PAGE_SETUP, margins: { ...margins, bottom } };
      const { layout } = computeLayout(
        [hangul(page.height - margins.top - bottom), line], stubMeasurer(7), page.width - margins.left - margins.right);
      const result = paginateLayout(layout, setup);
      expect(result.pages).toHaveLength(1);
      const [, caret] = result.pages[0].lines;
      expect(caret.y + caret.line.height).toBeCloseTo(page.height);
      // A click there is still one in the table.
      const click = paginatedPixelToPosition(result, layout, margins.left + 5, getPageYOffset(result, 0) + caret.y + 2, page.width);
      expect(click?.blockId).toBe(layout.blocks[0].block.id);
    }
  });

  it('stays on the paper below a table that ends in the margin', () => {
    const tall = table([ROOM + margins.bottom / 2], (data) => { data.cellLayout = 'hwp'; data.keepTogether = true; });
    const line = after();
    line.style.marginTop = margins.bottom / 2;
    const result = paginate(tall, line);
    expect(result.pages).toHaveLength(1);
    const [, caret] = result.pages[0].lines;
    expect(caret.y + caret.line.height).toBeCloseTo(page.height);
  });

  it('hangs whatever it is kept with', () => {
    for (const keep of [{ keepLines: true }, { keepNext: true }, { widowControl: true }]) {
      const line = after();
      Object.assign(line.style, keep);
      expect(pagesOf(hangul(ROOM), line)).toEqual([[0, 1]]);
    }
  });

  it('is where a click below the table lands', () => {
    const blocks = [hangul(ROOM), after()];
    const { layout } = computeLayout(blocks, stubMeasurer(7), page.width - margins.left - margins.right);
    const result = paginateLayout(layout, DEFAULT_PAGE_SETUP);
    const y = getPageYOffset(result, 0) + margins.top + ROOM + 20;
    expect(paginatedPixelToPosition(result, layout, margins.left + 5, y, page.width))
      .toMatchObject({ blockId: 'after', offset: 0 });
  });

  it('moves to the next page once it has text, composed text included', () => {
    expect(pagesOf(hangul(ROOM), after('x'))).toEqual([[0], [1]]);
    const { layout } = computeLayout(
      [hangul(ROOM), after()], stubMeasurer(7), page.width - margins.left - margins.right,
      undefined, undefined, { blockId: 'after', offset: 0, text: '가' },
    );
    expect(paginateLayout(layout, DEFAULT_PAGE_SETUP).pages).toHaveLength(2);
  });

  it('opens a page anywhere else', () => {
    const word = table([ROOM]);
    const plain = table([ROOM], (data) => { delete data.cellLayout; });
    for (const block of [word, plain, ...paras(1)]) {
      const filler = block.type === 'table' ? [] : [hangul(ROOM - 20)];
      expect(paginate(...filler, block, after()).pages).toHaveLength(2);
    }
    // An empty line between a table and more content is content.
    expect(pagesOf(hangul(ROOM), after(), after('x'))).toEqual([[0], [1, 2]]);
  });
});

describe('a Hangul row at the end of a page', () => {
  const hangul = (heights: number[], change: (data: TableData) => void = () => {}) =>
    table(heights, (data) => { data.cellLayout = 'hwp'; change(data); });

  it('moves whole when all that is left to split is blank', () => {
    // Its line ends 10 px above the page's end; the row itself does not fit.
    expect(rows(paginate(hangul([ROOM - 20, 30, 30])))).toEqual([[0], [1, 2]]);
    // A higher one stays, but not with a cell merged over it.
    expect(rows(paginate(hangul([ROOM - 30, 40, 40])))).toEqual([[0, 1], [2]]);
    const merged = hangul([ROOM - 30, 40, 40], ({ rows: [, { cells: [from] }, { cells: [under] }] }) => {
      from.rowSpan = 2;
      under.colSpan = 0;
    });
    expect(rows(paginate(merged))).toEqual([[0], [1, 2]]);
  });

  it('stays when it is the last one and less than a line of blank does not fit', () => {
    const end = (over: number, change?: (data: TableData) => void) =>
      paginate(hangul([ROOM - 40, 40 + over], change)).pages.map(({ lines }) => lines.map((line) => line.rowSplitHeight));
    expect(end(16)).toEqual([[undefined, 40]]);
    expect(end(16.5)).toEqual([[undefined], [undefined]]);
    // What is at the bottom or centred is there of what is left.
    const at = (verticalAlign: 'middle' | 'bottom') =>
      paginate(hangul([ROOM - 40, 46], (data) => { data.rows[1].cells[0].style.verticalAlign = verticalAlign; }))
        .pages.map(({ lines }) => lines.map((line) => line.rowSplitOffset))[0][1];
    expect(at('bottom')).toBeCloseTo(6);
    expect(at('middle')).toBe(0);
    // All its text has to fit, also that of a cell merged down to it.
    const block = createTableBlock(2, 2);
    Object.assign(block.tableData!, { cellLayout: 'hwp', rowHeights: [ROOM - 40, 43] });
    const [[merged, side], [covered, last]] = block.tableData!.rows.map((row) => row.cells);
    for (const c of [merged, side, covered, last]) Object.assign(c, { blocks: paras(1), style: { padding: 0, paddingY: 0 } });
    Object.assign(merged, { rowSpan: 2 });
    covered.colSpan = 0;
    expect(paginate(block).pages).toHaveLength(1);
    merged.style.verticalAlign = 'bottom';
    expect(paginate(block).pages).toHaveLength(2);
    // Its box, drawn with the rows above, would not move up with a row that does.
    const pages = (rowSpan: number) => {
      const two = createTableBlock(3, 2);
      Object.assign(two.tableData!, { cellLayout: 'hwp', rowHeights: [ROOM - 70, 20, 60] });
      const [, [first], [under, low]] = two.tableData!.rows.map((row) => row.cells);
      for (const { cells } of two.tableData!.rows) {
        for (const c of cells) Object.assign(c, { blocks: paras(1), style: { padding: 0, paddingY: 0 } });
      }
      first.rowSpan = rowSpan;
      first.style.verticalAlign = 'middle';
      if (rowSpan > 1) under.colSpan = 0;
      for (const c of [under, low]) c.style.verticalAlign = 'bottom';
      return paginate(two).pages.length;
    };
    expect(pages(1)).toBe(1);
    expect(pages(2)).toBe(2);
  });

  it('takes the heading above it along', () => {
    const [heading] = paras(1);
    heading.style.keepNext = true;
    // The heading and the text of the row fit, the row does not.
    const result = paginate(table([ROOM - 50]), heading, hangul([40, 40]));
    expect(result.pages.map(({ lines }) => lines.map((line) => line.blockIndex))).toEqual([[0], [1, 2, 2]]);
  });

  it('takes it along when only blank would be left below its lines', () => {
    const [heading] = paras(1);
    heading.style.keepNext = true;
    const row = hangul([100], (data) => { data.rows[0].cells[0].blocks = paras(2); });
    const pages = (above: number) => paginate(table([above]), heading, row).pages
      .map(({ lines }) => lines.map((line) => line.blockIndex));
    expect(pages(ROOM - 80)).toEqual([[0], [1, 2]]);
    // Its second line does not fit: the row is split, as without a heading.
    expect(pages(ROOM - 50)).toEqual([[0, 1, 2], [2]]);
    // A heading before a Word table stays, as it always has.
    row.tableData!.cellLayout = 'word';
    expect(pages(ROOM - 80)).toEqual([[0, 1], [2]]);
  });

  it('is split between its lines', () => {
    const { pages } = paginate(hangul([ROOM - 50, 80], (data) => { data.rows[1].cells[0].blocks = paras(4); }));
    expect(pages.map(({ lines }) => lines.map((line) => line.rowSplitHeight))).toEqual([[undefined, 40], [40]]);
  });
});

describe('a Hangul table a little taller than the page', () => {
  const hangul = (heights: number[], keepTogether = true) =>
    table(heights, (data) => { data.cellLayout = 'hwp'; if (keepTogether) data.keepTogether = true; });
  const slack = margins.bottom;

  it('stays on one page, its end in the bottom margin', () => {
    expect(rows(paginate(hangul([ROOM - 40, 40 + slack])))).toEqual([[0, 1]]);
    expect(rows(paginate(...paras(1), hangul([ROOM - 40, 40 + slack])))).toEqual([[0], [0, 1]]);
    expect(rows(paginate(hangul([ROOM - 40, 40 + slack]), ...paras(1)))).toEqual([[0, 1], [0]]);
  });

  it('is painted to its end', () => {
    const [first] = paginate(hangul([ROOM - 40, 40 + slack])).pages;
    expect(first.lines.map((line) => line.hangs)).toEqual([undefined, true]);
    expect(bodyHeight(first, margins)).toBeCloseTo(ROOM + slack);
    expect(bodyHeight(paginate(hangul([ROOM])).pages[0], margins)).toBe(ROOM);
  });

  it('does not run into a footer', () => {
    const { layout } = computeLayout(
      [hangul([ROOM - 40, 45])], stubMeasurer(7), page.width - margins.left - margins.right);
    const pages = (footer: number) =>
      paginateLayout(layout, { ...DEFAULT_PAGE_SETUP, footerAt: () => footer }).pages.length;
    expect(pages(margins.bottom - 5)).toBe(1);
    expect(pages(margins.bottom - 4)).toBe(2);
  });

  it('may lose the blank end of its last row past the paper', () => {
    const padded = (over: number) => {
      const block = hangul([ROOM - 40, 40 + slack + over]);
      block.tableData!.rows[1].cells[0].style.paddingY = 2;
      return paginate(block).pages.length;
    };
    expect(padded(2)).toBe(1);
    expect(padded(2.5)).toBe(2);
    // A cell merged down to the last row ends there too, and has no blank end.
    const block = createTableBlock(2, 2);
    Object.assign(block.tableData!, { cellLayout: 'hwp', keepTogether: true, rowHeights: [ROOM - 40, 42 + slack] });
    const [[merged, side], [covered, last]] = block.tableData!.rows.map((row) => row.cells);
    for (const c of [merged, side, covered, last]) Object.assign(c, { blocks: paras(1), style: { padding: 0, paddingY: 2 } });
    expect(paginate(block).pages).toHaveLength(1);
    Object.assign(merged, { rowSpan: 2, style: { padding: 0, paddingY: 0 } });
    covered.colSpan = 0;
    expect(paginate(block).pages).toHaveLength(2);
  });

  it('is split when it would run further, or may be', () => {
    expect(paginate(hangul([ROOM - 40, 40 + slack + DEFAULT_CELL_STYLE.padding! + 1])).pages).toHaveLength(2);
    expect(paginate(hangul([ROOM - 40, 60], false)).pages).toHaveLength(2);
    expect(paginate(table([ROOM - 40, 45], (data) => { data.keepTogether = true; })).pages).toHaveLength(2);
  });
});

describe('a Hangul table that is one character', () => {
  it('takes what is kept with it to the page it is whole on', () => {
    const pages = (cellLayout: 'hwp' | 'word') => {
      const [heading] = paras(1);
      heading.style.keepNext = true;
      // Room for the heading and the first row, not for the second.
      const kept = table([20, ROOM / 2], (data) => { data.keepTogether = true; data.cellLayout = cellLayout; });
      return paginate(table([ROOM - 100]), heading, kept).pages.map(({ lines }) => lines.map((line) => line.blockIndex));
    };
    expect(pages('hwp')).toEqual([[0], [1, 2, 2]]);
    expect(pages('word')).toEqual([[0, 1], [2, 2]]);
  });
});

describe('the room above a Hangul table', () => {
  const spaced = (heights: number[], change: (data: TableData) => void = () => {}) => {
    const block = table(heights, (data) => { data.cellLayout = 'hwp'; change(data); });
    Object.assign(block.style, { marginTop: 5, authoredMarginTop: true });
    return block;
  };
  const together = (data: TableData) => { data.keepTogether = true; };
  const tops = ({ pages }: PaginatedLayout) => pages.map(({ lines }) => lines[0].y - margins.top);

  it('is kept at the top of a page, where a paragraph loses its own', () => {
    expect(tops(paginate(spaced([40])))).toEqual([5]);
    const word = spaced([40]);
    word.tableData!.cellLayout = 'word';
    expect(tops(paginate(word))).toEqual([0]);
  });

  it('goes to the next page with the table, and not to those it continues on', () => {
    expect(tops(paginate(...paras(1), spaced([ROOM - 20], together)))).toEqual([0, 5]);
    expect(tops(paginate(...paras(1), spaced([ROOM - 8])))).toEqual([0, 5]);
    expect(tops(paginate(spaced([ROOM - 20, 40])))).toEqual([5, 0]);
  });

  it('counts when the table is taller than the page with it only', () => {
    const { pages } = paginate(spaced([ROOM - 42, 40], together));
    expect(pages).toHaveLength(1);
    expect(pages[0].lines.map((line) => line.hangs)).toEqual([undefined, true]);
    // A row as high as the page stays on it.
    expect(tops(paginate(...paras(1), spaced([ROOM])))).toEqual([0, 0]);
  });

  it('is that of the page the table is on, not of a lower next one', () => {
    const pages = (end: number) => {
      const { layout } = computeLayout(
        [spaced([ROOM - 40, end], together)], stubMeasurer(7), page.width - margins.left - margins.right);
      // The first row leaves no room above it on the pages after the first.
      const marginsAt = (index: number) => (index > 0 ? { ...margins, top: margins.top + 40 } : margins);
      return paginateLayout(layout, { ...DEFAULT_PAGE_SETUP, marginsAt }).pages.length;
    };
    expect(pages(40 + margins.bottom - 5)).toBe(1);
    expect(pages(40 + margins.bottom - 4)).toBe(2);
  });
});
