/** Geometry a header or footer gives the page around it, and each page gives them. */
import { getEffectiveDimensions, type Block, type Document, type HeaderFooter, type PageSetup, type TableData } from '../model/types.js';
import { measureDrawnText } from './drawn-text.js';
import { computeLayout, MIRRORED_ALIGN, resolveInlineFont, type DocumentLayout, type LayoutLine, type LayoutOptions } from './layout.js';
import type { TextMeasurer } from './measurer.js';
import type { LayoutTable } from './table-layout.js';

/** Share of the page height a header and footer together must leave the body. */
const MIN_BODY_SHARE = 0.25;

type Placed = Pick<HeaderFooter, 'marginFromEdge'>;

/**
 * The page setup to paginate with: a header or footer taller than its margin
 * pushes the body away from it, as in Word. Returns `setup` itself when both
 * fit. For layout only, never to be stored: the authored margin stays what it
 * was, and applies again once the header shrinks.
 *
 * The push is capped so the body keeps `MIN_BODY_SHARE` of the page. Heights
 * come from untrusted documents, and a page without room for a line would
 * make as many pages as there are lines. Painters clip what is over the cap.
 */
export function pushBodyMargins(
  setup: PageSetup,
  header: Placed | undefined,
  headerLayout: Pick<DocumentLayout, 'totalHeight'> | null | undefined,
  footer: Placed | undefined,
  footerLayout: Pick<DocumentLayout, 'totalHeight'> | null | undefined,
): PageSetup {
  const { margins } = setup;
  const push = (margin: number, region: Placed | undefined, layout: Pick<DocumentLayout, 'totalHeight'> | null | undefined) => {
    const needed = region && layout ? region.marginFromEdge + layout.totalHeight - margin : 0;
    return needed > 0 ? needed : 0; // NaN gives 0
  };
  const top = push(margins.top, header, headerLayout);
  const bottom = push(margins.bottom, footer, footerLayout);
  if (top === 0 && bottom === 0) return setup;

  const { height } = getEffectiveDimensions(setup);
  const room = Math.max(0, height * (1 - MIN_BODY_SHARE) - margins.top - margins.bottom);
  // Shared evenly; what one side does not need goes to the other.
  const pushedTop = Math.min(top, Math.max(room / 2, room - bottom));
  const pushedBottom = Math.min(bottom, room - pushedTop);
  return {
    ...setup,
    margins: { ...margins, top: margins.top + pushedTop, bottom: margins.bottom + pushedBottom },
  };
}

/** `pushBodyMargins` for a caller that has no use for the header and footer layouts. */
export function bodyPageSetup(
  doc: Pick<Document, 'header' | 'footer' | 'styles'>,
  setup: PageSetup,
  measurer: TextMeasurer,
  options: LayoutOptions,
): PageSetup {
  const width = getEffectiveDimensions(setup).width - setup.margins.left - setup.margins.right;
  const lay = (region: HeaderFooter | undefined) => region?.blocks?.length
    ? computeLayout(region.blocks, measurer, width, undefined, undefined, undefined, doc.styles, options).layout
    : null;
  return pushBodyMargins(setup, doc.header, lay(doc.header), doc.footer, lay(doc.footer));
}

/**
 * A header or footer layout as it falls on one page. The layout measured the
 * `#` placeholder of a page number; here the run gets the width of the number
 * it shows, and the rest of its line moves along, keeping its alignment.
 * Lines do not wrap again, so heights hold for every page. The run's text
 * stays `#`: carets and offsets count that one character, painters draw the
 * number. Returns `layout` itself when it has no page number.
 */
export function layoutForPage(layout: DocumentLayout, pageNumber: number, measurer: TextMeasurer): DocumentLayout {
  const text = String(pageNumber);
  let changed = false;

  const lineForPage = (line: LayoutLine, block: Block | undefined): LayoutLine => {
    if (!line.runs.some((run) => run.inline.style.pageNumber)) return line;
    changed = true;
    let shift = 0;
    const moved = new Map<LayoutLine['runs'][number], LayoutLine['runs'][number]>();
    // By position, which in right-to-left text is not the reading order.
    for (const run of [...line.runs].sort((a, b) => a.x - b.x)) {
      const x = run.x + shift;
      let { width } = run;
      if (run.inline.style.pageNumber) {
        width = measureDrawnText(measurer, text, resolveInlineFont(run.inline.style, run.vertical));
      } else if (run.tab) {
        // The gap before a tab stop takes the change up.
        width = Math.max(0, width - shift);
      }
      shift += width - run.width;
      moved.set(run, width === run.width ? { ...run, x } : { ...run, x, width, charOffsets: [width] });
    }
    const { alignment, rtl } = block?.style ?? {};
    const drawn = rtl && alignment ? MIRRORED_ALIGN[alignment] : alignment;
    const back = drawn === 'right' ? shift : drawn === 'center' ? shift / 2 : 0;
    const runs = line.runs.map((run) => {
      const m = moved.get(run)!;
      return { ...m, x: m.x - back };
    });
    return { ...line, runs, width: line.width + shift };
  };

  const tableForPage = (table: LayoutTable, data: TableData | undefined): LayoutTable => ({
    ...table,
    cells: table.cells.map((row, r) => row.map((cell, c) => {
      const blocks = data?.rows[r]?.cells[c]?.blocks;
      let bi = 0;
      return {
        ...cell,
        lines: cell.lines.map((line, li) => {
          while (cell.blockBoundaries[bi + 1] <= li) bi++;
          const block = blocks?.[bi];
          return line.nestedTable
            ? { ...line, nestedTable: tableForPage(line.nestedTable, block?.tableData) }
            : lineForPage(line, block);
        }),
      };
    })),
  });

  const blocks = layout.blocks.map((lb) => lb.layoutTable
    ? { ...lb, layoutTable: tableForPage(lb.layoutTable, lb.block.tableData) }
    : { ...lb, lines: lb.lines.map((line) => lineForPage(line, lb.block)) });
  return changed ? { ...layout, blocks } : layout;
}
