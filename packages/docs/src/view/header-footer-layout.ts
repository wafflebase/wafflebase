/** Geometry a header or footer gives the page around it, and each page gives them. */
import { getEffectiveDimensions, type Block, type Document, type HeaderFooter, type PageMargins, type PageSetup, type TableData } from '../model/types.js';
import { regionKeyAt, regionSide, regionsOf, type RegionKey, type RegionSide } from '../model/page-regions.js';
import { measureDrawnText } from './drawn-text.js';
import { computeLayout, MIRRORED_ALIGN, resolveInlineFont, type DocumentLayout, type LayoutLine, type LayoutOptions } from './layout.js';
import type { TextMeasurer } from './measurer.js';
import { layoutFootnotes, type FootnoteLayouts } from './footnote-area.js';
import { MIN_BODY_SHARE, nextSetup, sectionSetup, textWidth } from './section-setup.js';
import type { LayoutTable } from './table-layout.js';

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

/** Whether a block takes the page as in Hangul: only an import with that rule says so. */
export function hangulPaging({ style }: Block): boolean {
  return style.hangulWidths === true && style.spacingOverflow === true;
}

/** The page setup to paginate with, and the margins of the pages that differ from it. */
export interface BodyPageSetup extends PageSetup {
  /** As the document has it, before a header or footer pushed the margins. */
  authored?: PageSetup;
  /** `own` is the setup the blocks on the page ask for (`section-setup.ts`). */
  marginsAt?: (pageIndex: number, own?: PageSetup) => PageMargins;
  /** How far up from the bottom edge of a page with that bottom margin its footer reaches; absent without footers. */
  footerAt?: (pageIndex: number, bottom: number, own?: PageSetup) => number;
  /** The footnotes the body refers to. */
  notes?: FootnoteLayouts;
}

type Regions = Pick<Document, RegionKey>;
type BodyRegions = Regions & Partial<Pick<Document, 'blocks' | 'footnotes'>>;

/** Layouts of the headers and footers a document has; none for one without blocks. */
export type RegionLayouts = Partial<Record<RegionKey, DocumentLayout>> & {
  /** The same on pages whose text has another width than the document's, by that width. */
  byWidth?: ReadonlyMap<number, Partial<Record<RegionKey, DocumentLayout>>>;
  notes?: FootnoteLayouts;
};

/** Without the gap under a picture that ends it, which Hangul has only between lines. */
function endAtPicture(layout: DocumentLayout): DocumentLayout {
  const last = layout.blocks[layout.blocks.length - 1];
  const line = last?.lines[last.lines.length - 1];
  if (!line || !last.block.style.hangulWidths || !line.runs.some((run) => run.imageHeight !== undefined)) return layout;
  const gap = line.height - (line.textHeight ?? line.height);
  return gap > 0 ? { ...layout, totalHeight: layout.totalHeight - gap } : layout;
}

/** Lays them, and the footnotes, out for the document's page and for every other width a section gives its pages. */
export function layoutRegions(
  doc: BodyRegions, setup: PageSetup, lay: (blocks: Block[], width: number) => DocumentLayout, measurer: TextMeasurer,
): RegionLayouts {
  const layouts: RegionLayouts = layoutRegionsOf(doc, setup, lay);
  const notes = doc.blocks && layoutFootnotes({ blocks: doc.blocks, footnotes: doc.footnotes }, measurer, lay);
  const byWidth = new Map<number, RegionLayouts>();
  if (Object.keys(layouts).length > 0) {
    for (const block of doc.blocks ?? []) {
      const section = sectionSetup(block, setup);
      const width = section && textWidth(section);
      if (section && width !== undefined && width !== textWidth(setup) && !byWidth.has(width)) {
        byWidth.set(width, layoutRegionsOf(doc, section, lay));
      }
    }
  }
  return { ...layouts, ...(byWidth.size > 0 && { byWidth }), ...(notes && { notes }) };
}

function layoutRegionsOf(
  doc: Regions, setup: PageSetup, lay: (blocks: Block[], width: number) => DocumentLayout,
): Partial<Record<RegionKey, DocumentLayout>> {
  const layouts: Partial<Record<RegionKey, DocumentLayout>> = {};
  for (const [key, region] of regionsOf(doc)) {
    if (!region.blocks?.length) continue;
    const layout = layouts[key] = endAtPicture(lay(region.blocks, textWidth(setup)));
    // Placed by its height from the bottom up. Hangul's starts below the body, and one too tall goes down from there.
    if (regionSide(key) === 'footer' && runsOver(layout)) {
      const room = Math.max(0, setup.margins.bottom - region.marginFromEdge);
      if (layout.totalHeight > room) layouts[key] = { ...layout, totalHeight: room };
    }
  }
  return layouts;
}

/** The header or footer a page shows, `undefined` when it shows nothing there. */
export function regionOnPage(
  doc: Regions,
  layouts: RegionLayouts,
  side: RegionSide,
  pageIndex: number,
  /** Between the side margins of the page; the document's when absent. */
  width?: number,
): { layout: DocumentLayout; marginFromEdge: number } | undefined {
  const key = regionKeyAt(doc, side, pageIndex);
  const region = doc[key];
  const layout = ((width !== undefined && layouts.byWidth?.get(width)) || layouts)[key];
  return region && layout ? { layout, marginFromEdge: region.marginFromEdge } : undefined;
}

/** Whether a header or footer taller than its area runs over the end of it, as in Hangul, where the body keeps its place. */
export function runsOver(layout: Pick<DocumentLayout, 'blocks'>): boolean {
  return layout.blocks.some(({ block }) => isHangulText(block));
}

/**
 * How far up from the bottom edge of a page with that `bottom` margin a footer
 * ends. One that does not push the body starts below it, however low that is.
 */
export function footerFromEdge(footer: Pick<DocumentLayout, 'blocks' | 'totalHeight'>, marginFromEdge: number, bottom: number): number {
  return runsOver(footer) ? Math.min(marginFromEdge, bottom - footer.totalHeight) : marginFromEdge;
}

/** `layout` if it pushes the body. */
function pushing(layout: DocumentLayout | undefined): DocumentLayout | undefined {
  return layout && runsOver(layout) ? undefined : layout;
}

/** `hangulPaging`, also of a table by the text in it: a header is often nothing else. */
function isHangulText(block: Block): boolean {
  return hangulPaging(block)
    || !!block.tableData?.rows.some((row) => row.cells.some((cell) => cell.blocks.some(isHangulText)));
}

/**
 * `pushBodyMargins` for every page: each is pushed by the header and footer it
 * shows itself.
 */
export function pushPageMargins(doc: BodyRegions, setup: PageSetup, layouts: RegionLayouts): BodyPageSetup {
  const at = (pageIndex: number, own: PageSetup = setup): PageSetup => {
    const header = regionOnPage(doc, layouts, 'header', pageIndex, textWidth(own));
    const footer = regionOnPage(doc, layouts, 'footer', pageIndex, textWidth(own));
    return pushBodyMargins(own, header, pushing(header?.layout), footer, pushing(footer?.layout));
  };
  const footerAt = (pageIndex: number, bottom: number, own: PageSetup = setup) => {
    const footer = regionOnPage(doc, layouts, 'footer', pageIndex, textWidth(own));
    return footer ? footerFromEdge(footer.layout, footer.marginFromEdge, bottom) + footer.layout.totalHeight : 0;
  };
  const hasFooter = layouts.footer || layouts.firstFooter || layouts.evenFooter;
  const { notes } = layouts;
  const odd: BodyPageSetup = hasFooter || notes ? { ...at(2), ...(hasFooter && { footerAt }), ...(notes && { notes }) } : at(2);
  const varied = doc.blocks?.some((block) => nextSetup(block, setup, setup) !== setup);
  if (!varied && !doc.firstHeader && !doc.firstFooter && !doc.evenHeader && !doc.evenFooter) return odd;
  const [first, even] = [at(0).margins, at(1).margins];
  return { ...odd, authored: setup, marginsAt: (i, own) => (own ? at(i, own).margins : i === 0 ? first : i % 2 === 1 ? even : odd.margins) };
}

/** `pushPageMargins` for a caller that has no use for the header and footer layouts. */
export function bodyPageSetup(
  doc: BodyRegions & Pick<Document, 'styles'>,
  setup: PageSetup,
  measurer: TextMeasurer,
  options: LayoutOptions,
): BodyPageSetup {
  return pushPageMargins(doc, setup, layoutRegions(doc, setup, (blocks, width) =>
    computeLayout(blocks, measurer, width, undefined, undefined, undefined, doc.styles, options).layout, measurer));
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
    const widthOnPage = (run: LayoutLine['runs'][number]) => run.inline.style.pageNumber
      ? measureDrawnText(measurer, text, resolveInlineFont(run.inline.style, run.vertical))
      : run.width;
    // By position, which in right-to-left text is not the reading order.
    const ordered = [...line.runs].sort((a, b) => a.x - b.x);
    for (const [i, run] of ordered.entries()) {
      const x = run.x + shift;
      let { width } = run;
      if (run.inline.style.pageNumber) {
        width = widthOnPage(run);
      } else if (run.tab) {
        // The gap before a tab stop takes the change up, and so does the one
        // before text that ends at its stop or is centred on it.
        const share = { left: 0, decimal: 0, center: 0.5, right: 1 }[run.tabStop?.align ?? 'left'];
        let grown = 0;
        for (let j = i + 1; share > 0 && j < ordered.length && !ordered[j].tab; j++) {
          grown += widthOnPage(ordered[j]) - ordered[j].width;
        }
        width = Math.max(0, width - shift - grown * share);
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
