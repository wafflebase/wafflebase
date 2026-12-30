import { noteAt } from './footnote-edit.js';
import type { Block, PageMargins, PageSetup, TableData } from '../model/types.js';
import { getEffectiveDimensions, PAPER_SIZES } from '../model/types.js';
import type { EditContext } from '../model/document.js';
import type { DocumentLayout, LayoutBlock, LayoutLine, LayoutRun } from './layout.js';
import { canSplitAfter, findRowSplitHeight, lineContentHeight, rowContentSpan } from './table-layout.js';
import { footerFromEdge, hangulPaging, type BodyPageSetup } from './header-footer-layout.js';
import { nextSetup, sectionSetup } from './section-setup.js';
import { fitsBelowHeader, headerRowCount, rowsKeptHeight, staysWhole, type RepeatedRows } from './table-paging.js';
import { cellPaddingY } from './table-geometry.js';
import { findPositionAtPixel } from './find-position-at-pixel.js';
import { columnAt } from './flow-lines.js';
import { Theme } from './theme.js';
import { FootnoteArea, lineNotes, rowNotes, type PageNotes } from './footnote-area.js';

/**
 * Most blank (px) a row of a Hangul table loses at the end of a page:
 * less than a line. The rows of the corpus that Hangul left on their page were
 * 2.5 to 14.8 px too high.
 */
const MAX_LOST_BLANK = 16;
/**
 * A row lower than this (px) with more rows below moves whole instead. Of ten
 * in the corpus the seven that moved were 18 to 25 px high, the others 35 up.
 */
const MIN_CUT_ROW = 2 * MAX_LOST_BLANK;

export interface PageLine {
  blockIndex: number;
  lineIndex: number;
  line: LayoutLine;
  x: number;
  y: number;

  /**
   * 1-based page number this line is laid out on. Surfaced here (rather
   * than only on the enclosing `LayoutPage`) so consumers walking blocks
   * — Markdown serialization, page slicing, the CLI — can read the page
   * for a line without having to keep the parent page in scope.
   *
   * 1-based to match user-facing page-range syntax (`--pages 1-3`); the
   * `LayoutPage.pageIndex` field stays 0-based for renderer math.
   */
  pageIndex: number;

  /** For split table rows: vertical offset into the row where this
      page fragment starts (0 for the first fragment). */
  rowSplitOffset?: number;

  /** For split table rows: height of this fragment on this page.
      When undefined the full row height is used. */
  rowSplitHeight?: number;

  /** Kept on a page that has no room for it: its end is in the bottom margin. */
  hangs?: true;
}

export interface LayoutPage {
  pageIndex: number;
  lines: PageLine[];
  width: number;
  height: number;
  /** Set where pages differ; read it through `pageMargins`. */
  margins?: PageMargins;
  /** Header rows of a table that began on an earlier page, painted above its rows. */
  repeatedRows?: RepeatedRows[];
  /** Its footnotes. A page of notes that go on from the one before may have no `lines`. */
  notes?: PageNotes;
}

export interface PaginatedLayout {
  pages: LayoutPage[];
  pageSetup: BodyPageSetup;
  /** One page as tall as its content, with no gap around it (`reflow.ts`). */
  continuous?: true;
}

/**
 * The margins the page at `pageIndex` is laid out with. They go by its section,
 * top and bottom also by its header and footer.
 */
export function pageMargins({ pages, pageSetup }: PaginatedLayout, pageIndex: number): PageMargins {
  return pages[pageIndex]?.margins ?? pageSetup.margins;
}

/**
 * Most pages one table row may be split across.
 *
 * The row-split loop below emits one page per iteration, and the height it
 * consumes is `LayoutTable.rowHeights[r]` — which is *not* only the minimum
 * the user dragged to (banded at the CRDT read boundaries by
 * `normalizeRowHeight`). Steps 3–4 of `computeTableLayout` also derive it
 * from the cell's content, summing line heights that come from a font size,
 * an inline image and a paragraph's line spacing — each its own untrusted
 * Tree attribute, and each banded on read (`model/numeric-attrs.ts`) but
 * through a different code path. The loop therefore bounds itself rather than
 * trusting its input: whatever produced the height, no single row can hang
 * the tab or allocate a `PageLine` per page for a million pages.
 *
 * 200 pages is far past any real row — a letter page holds ~50 lines, so this
 * is a ~10,000-line table cell — while a `1e9` px height would ask for 1.1
 * million.
 *
 * The bound is on the number of *fragments*, not on the height: the last
 * fragment takes whatever is left, so the fragments of a row still sum to
 * `LayoutTable.rowHeights[r]`. Clamping the height here instead would leave
 * this loop and the geometry the renderers, hit-tests and selection math read
 * from the layout disagreeing about how tall the row is. The height itself is
 * made usable in the one place it becomes geometry, `computeTableLayout` step
 * 5d.
 */
const MAX_ROW_PAGE_SPAN = 200;

/** Most lines a `keepNext` paragraph moves whole; a longer one splits instead. */
const MAX_KEPT_LINES = 3;

/** Most paragraphs a `keepNext` chain is followed for: it is walked once per block of it. */
const MAX_KEPT_BLOCKS = 200;

/** What of a line has to be on the page; see `BlockStyle.spacingOverflow`. */
function fitHeight(block: LayoutBlock['block'], line: LayoutLine, hangulEnd: number): number {
  const { style } = block;
  const { height, textHeight = height } = line;
  // In Hangul the line is as high as its text, however close or far the next one is.
  if (hangulPaging(block)) return (lineContentHeight(line) || height) + (hasPicture(line) ? 0 : hangulEnd);
  // One stored before that keeps its pages, with the gap under a picture in the margin.
  if (style.hangulWidths && hasPicture(line)) return Math.min(height, textHeight);
  const spaced = style.spacingOverflow && !((style.lineHeightPt ?? 0) > 0 || (style.minLineHeightPt ?? 0) > 0);
  return spaced ? Math.min(height, textHeight) : height;
}

/**
 * What a line of a Hangul document must leave free (px) of a page this high.
 * In Hangul a line that fits to the unit (1/75 px) goes to the next page, and
 * its A4 is 84188 by 59528 units, where ours is rounded up to whole px. Not for
 * a line with a picture: that may be an object Hangul moved up onto the page.
 */
function hangulPageEnd(pageHeight: number): number {
  const { width, height } = PAPER_SIZES.A4;
  const exact = pageHeight === height ? 84188 / 75 : pageHeight === width ? 59528 / 75 : pageHeight;
  return pageHeight - exact + 0.04;
}

function hasPicture({ runs }: LayoutLine): boolean {
  return runs.some((run) => run.imageHeight !== undefined);
}

/** How many lines `startHeight` counts. */
function startLines({ block, lines }: LayoutBlock): number {
  let count = 1;
  while (count < lines.length && !canSplitAfter(block, count, lines.length)) count++;
  return count;
}

/** The footnotes a page has to have room for along with `startHeight`. */
function startNotes(lb: LayoutBlock): string[] {
  const { block, lines, layoutTable } = lb;
  return layoutTable ? rowNotes(layoutTable, block.tableData, 0) : lines.slice(0, startLines(lb)).flatMap(lineNotes);
}

/** Least height of a block's start: what of it a page may not end within. */
function startHeight(lb: LayoutBlock, hangulEnd: number): number {
  const { block, lines, layoutTable } = lb;
  // A Hangul table that is one character does not start without its end.
  if (layoutTable && block.tableData?.keepTogether && block.tableData.cellLayout === 'hwp') return layoutTable.totalHeight;
  if (layoutTable) return layoutTable.rowHeights.length > 0 ? rowsKeptHeight(lb, 0, () => 0) : 0;
  const count = startLines(lb);
  return lines.slice(0, count).reduce((sum, line, i) => sum + (i < count - 1 ? line.height : fitHeight(block, line, hangulEnd)), 0);
}

/**
 * How many of its last lines a `keepNext` paragraph too long to move whole
 * takes along to the page of the block after it; 0 when it need not.
 */
function keptTail({ block, lines }: LayoutBlock): number {
  if (!block.style.keepNext || lines.length <= MAX_KEPT_LINES || block.type === 'table') return 0;
  let count = 1;
  while (count < lines.length && !canSplitAfter(block, lines.length - count, lines.length)) count++;
  return count;
}

/** Whether all the text of a Hangul table's first row fits in `room`, and only blank would be cut off it. */
function endsBlank({ block, layoutTable }: LayoutBlock, room: number): boolean {
  return !!layoutTable && room > 0 && block.tableData?.cellLayout === 'hwp'
    && findRowSplitHeight(layoutTable, 0, room, block.tableData) === room;
}

/**
 * Height from the top of block `index` that has to share a page: the lines its
 * paragraph may not split after and, for `keepNext`, the start of what follows.
 * 0 when nothing is asked for, or when no page could hold it. `room` is what
 * this page has left, `needOf` what the footnotes take that such a height
 * refers to.
 */
function heightKeptWith(blocks: LayoutBlock[], index: number, pageHeight: number, room: number, hangulEnd: number, opensPage: (block: Block) => boolean, needOf?: (ids: string[], height: number) => number): number {
  const { style, type } = blocks[index].block;
  // One endless page keeps everything together.
  if (!Number.isFinite(pageHeight)) return 0;
  if (type === 'page-break' || !(style.keepNext || style.keepLines || style.widowControl)) return 0;

  let height = 0;
  const notes: string[] = [];
  const withNotes = (px: number, ids: string[]) => px + (needOf?.(ids, px) ?? 0);
  const end = Math.min(blocks.length, index + MAX_KEPT_BLOCKS);
  for (let i = index; i < end && height <= pageHeight; i++) {
    const { block, lines, spacing } = blocks[i];
    const next = blocks[i + 1];
    const whole = block.style.keepNext && lines.length <= MAX_KEPT_LINES
      && next && !opensPage(next.block) && block.type !== 'table';
    if (!whole) {
      const row = blocks[i].layoutTable?.rowHeights[0] ?? 0;
      const whole = i > index && row <= pageHeight && row > room - height && endsBlank(blocks[i], room - height);
      height += whole ? row : startHeight(blocks[i], hangulEnd);
      if (needOf) notes.push(...startNotes(blocks[i]));
      break;
    }
    if (needOf) notes.push(...lines.flatMap(lineNotes));
    height += lines.reduce((sum, line) => sum + line.height, 0)
      + (spacing?.marginBottom ?? block.style.marginBottom)
      + (next.spacing?.marginTop ?? next.block.style.marginTop);
  }
  if (height <= pageHeight) return withNotes(height, notes);
  const own = startHeight(blocks[index], hangulEnd);
  return own <= pageHeight ? withNotes(own, needOf ? startNotes(blocks[index]) : []) : 0;
}

/**
 * Whether block `index` is only the caret's place after a table that ends a
 * Hangul document. There the table is a character of its paragraph and nothing
 * follows it, so the empty paragraph kept for the caret must not cost a page.
 */
function isCaretLineAfterTable(blocks: LayoutBlock[], index: number): boolean {
  return index === blocks.length - 1 && isEmptyLine(blocks[index])
    && blocks[index - 1]?.block.tableData?.cellLayout === 'hwp';
}

/** Whether a block is a paragraph of one line with nothing on it. */
function isEmptyLine({ block, lines }: LayoutBlock): boolean {
  // The laid-out text, not the block's: that includes what an IME composes.
  return block.type === 'paragraph' && lines.length === 1 && lines[0].runs.every((run) => run.text === '');
}

/**
 * How far past the text area a table may run rather than be split. Hangul
 * never splits a table that is a character of its line, and the heights of
 * its forms are a few px off in our fonts. It keeps to the paper, and off the
 * footer, which reaches `footer` px up; only the blank end of the cells it ends
 * with may go further.
 */
function tableOverhang(
  td: TableData | undefined, tableHeight: number, pageHeight: number, bottom: number, footer = 0,
): number {
  const over = tableHeight - pageHeight;
  if (!td?.keepTogether || td.cellLayout !== 'hwp' || over <= 0) return 0;
  // Cells merged down from rows above end there as well.
  const ending = td.rows.flatMap(({ cells }, r) =>
    cells.filter((cell) => cell.colSpan !== 0 && r + (cell.rowSpan ?? 1) >= td.rows.length));
  const blank = ending.length ? Math.min(...ending.map(cellPaddingY)) : 0;
  return over <= bottom - footer + blank ? over : 0;
}

export function paginateLayout(
  layout: DocumentLayout,
  pageSetup: BodyPageSetup,
  /**
   * `continuous` puts everything on one page that grows with its content;
   * the page setup's height is then only the least it may be.
   */
  { continuous = false }: { continuous?: boolean } = {},
): PaginatedLayout {
  let { width: effectiveWidth, height: effectiveHeight } =
    getEffectiveDimensions(pageSetup);
  /** From the last block with a page setup of its own. */
  let own: PageSetup | undefined;
  const authored = pageSetup.authored ?? pageSetup;
  const sections = !continuous && !!pageSetup.marginsAt;
  /** Whether nothing before `block` can be on its page. */
  const opensPage = (block: Block) => block.type === 'page-break' || (sections && !!sectionSetup(block, authored));
  const marginsOf = (pageIndex: number) => pageSetup.marginsAt?.(pageIndex, own) ?? pageSetup.margins;
  const heightOf = (pageIndex: number) => {
    if (continuous) return Infinity;
    const { top, bottom } = marginsOf(pageIndex);
    return effectiveHeight - top - bottom;
  };
  /** Of the page being filled, and the height of the one after it. */
  let margins = marginsOf(0);
  let contentHeight = heightOf(0);
  let nextHeight = heightOf(1);
  let availableWidth = effectiveWidth - margins.left - margins.right;
  /** `contentHeight` is without what the notes on the page take of it. */
  const area = pageSetup.notes && new FootnoteArea(pageSetup.notes);
  let hangulEnd = hangulPageEnd(effectiveHeight);

  const pages: LayoutPage[] = [];
  let currentLines: PageLine[] = [];
  let currentY = 0;
  let isPageTop = true;

  let repeatedRows: RepeatedRows[] = [];
  /** Empty paragraphs hidden at the end of this page; see `BlockStyle.hideAtPageTop`. */
  let hidden = 0;

  /** Take the height of the page being filled, and of the next, from its margins. */
  const measurePage = () => {
    margins = marginsOf(pages.length);
    contentHeight = heightOf(pages.length);
    if (area) {
      area.begin(contentHeight, availableWidth);
      contentHeight -= area.used;
    }
    measureNext();
  };
  const measureNext = () => {
    nextHeight = heightOf(pages.length + 1) - (area?.carriedHeight ?? 0);
  };
  measurePage();
  /** Of the page below its text: the margin, unless notes are in between. */
  const below = () => (area?.used ? 0 : margins.bottom);
  /** Height the notes `ids` ask of this page along with `height` px of text. */
  const notesNeed = (ids: string[], height: number) => (area && ids.length > 0 ? area.need(ids, height, nextHeight) : 0);
  const placeNotes = (ids: string[], textEnd: number) => {
    if (!area || ids.length === 0) return;
    const { used } = area;
    area.place(ids, textEnd, currentLines.length);
    contentHeight -= area.used - used;
    measureNext();
  };
  /** Take the last `count` lines off this page, and their notes. */
  const takeLines = (count: number): PageLine[] => {
    const taken = currentLines.splice(currentLines.length - count);
    area?.retract(currentLines.length);
    return taken;
  };

  const startNewPage = () => {
    const notes = area?.finish(margins.top, currentY);
    area?.next();
    pages.push({
      pageIndex: pages.length,
      lines: currentLines,
      width: effectiveWidth,
      height: effectiveHeight,
      ...(pageSetup.marginsAt && { margins }),
      ...(repeatedRows.length > 0 && { repeatedRows }),
      ...(notes && { notes }),
    });
    measurePage();
    repeatedRows = [];
    currentLines = [];
    currentY = 0;
    isPageTop = true;
    hidden = 0;
  };
  /** Leave the page to the notes that go on from the one before when something `height` high has no room beside them. */
  const passNotes = (height: number) => {
    while (area && isPageTop && area.used > 0 && height > contentHeight && height <= contentHeight + area.used) startNewPage();
  };

  for (let bi = 0; bi < layout.blocks.length; bi++) {
    const lb = layout.blocks[bi];
    const block = lb.block;

    // Spacing comes off the `LayoutBlock`, not off `block.style`: it is the
    // named-style-resolved value `computeLayout` already accumulated with, and
    // this loop must not disagree with it. The `??` fallback covers only the
    // hand-built `LayoutBlock` literals in tests — `computeLayout` always
    // publishes `spacing`.
    const marginTop = lb.spacing?.marginTop ?? block.style.marginTop;
    const marginBottom = lb.spacing?.marginBottom ?? block.style.marginBottom;

    const section = sections ? sectionSetup(block, authored) : undefined;
    if (section) {
      if (currentLines.length > 0) startNewPage();
      own = section;
      ({ width: effectiveWidth, height: effectiveHeight } = getEffectiveDimensions(section));
      margins = marginsOf(pages.length);
      availableWidth = effectiveWidth - margins.left - margins.right;
      measurePage();
      hangulEnd = hangulPageEnd(effectiveHeight);
    }

    if (block.style.hideAtPageTop && !isPageTop && hidden < 2 && isEmptyLine(lb)
      && (hidden > 0 || currentY + marginTop + fitHeight(block, lb.lines[0], hangulEnd) > contentHeight)) {
      const line = lb.lines[0];
      currentLines.push({
        blockIndex: bi, lineIndex: 0, line,
        // On the paper, for the caret; it takes none of the room below.
        x: margins.left, y: margins.top + Math.max(0, Math.min(currentY, contentHeight + margins.bottom - line.height)),
        pageIndex: pages.length + 1, hangs: true,
      });
      hidden++;
      continue;
    }
    // What follows is what the page break is before.
    if (hidden > 0 && block.type !== 'page-break') startNewPage();

    const caretLine = isCaretLineAfterTable(layout.blocks, bi);
    const kept = isPageTop || caretLine ? 0 : heightKeptWith(
      layout.blocks, bi, nextHeight, contentHeight - currentY - marginTop, hangulEnd, opensPage, area && notesNeed);
    const tail = isPageTop || caretLine || bi === 0 || block.type === 'page-break' ? 0 : keptTail(layout.blocks[bi - 1]);
    const needed = tail > 0 ? Math.max(kept, startHeight(lb, hangulEnd) + (area ? notesNeed(startNotes(lb), startHeight(lb, hangulEnd)) : 0)) : kept;
    if (needed > 0 && currentY + marginTop + needed > contentHeight) {
      const moved = tail > 0 && currentLines.length > tail ? currentLines.slice(-tail) : [];
      const height = moved.reduce((sum, { line }) => sum + line.height, 0);
      const gap = layout.blocks[bi - 1]?.spacing?.marginBottom ?? layout.blocks[bi - 1]?.block.style.marginBottom ?? 0;
      const fits = moved.length > 0 && moved.every((line) => line.blockIndex === bi - 1)
        && height + gap + marginTop + needed <= nextHeight;
      if (fits) takeLines(tail);
      if (fits || kept > 0) startNewPage();
      if (fits) {
        for (const entry of moved) {
          currentLines.push({ ...entry, y: margins.top + currentY, pageIndex: pages.length + 1 });
          currentY += entry.line.height;
          placeNotes(lineNotes(entry.line), currentY);
        }
        currentY += gap;
        isPageTop = false;
      }
    }

    const asked = nextSetup(block, authored, own ?? authored);
    if (sections && !section && asked !== (own ?? authored)) {
      own = asked;
      if (isPageTop) measurePage();
      else measureNext();
    }

    // Apply marginTop (skip at page top, but not in Hangul)
    if (!isPageTop || (hangulPaging(block) && block.type !== 'table')) {
      currentY += marginTop;
    }

    if (lb.block.type === 'table' && lb.layoutTable) {
      const tl = lb.layoutTable;
      const td = lb.block.tableData;
      // Hangul's outer margin is part of the line the table is on, so it is
      // kept at the top of a page, unless the first row needs the room.
      const topRoomIn = (height: number) => (td?.cellLayout === 'hwp'
        ? Math.max(0, Math.min(marginTop, height - (tl.rowHeights[0] ?? 0))) : 0);
      const topRoom = topRoomIn(nextHeight);
      if (isPageTop) currentY += topRoomIn(contentHeight);
      // Keep-together: a table that does not fit in what is left of this page
      // but fits on an empty one starts on the next page, so the row loop
      // below then places every row whole. A table taller than a page falls
      // through to ordinary row splitting.
      let rowsHeight = 0;
      if (td?.keepTogether) for (const h of tl.rowHeights) rowsHeight += h;
      passNotes(rowsHeight);
      const tableNotes = area && td?.keepTogether ? tl.rowHeights.flatMap((_, r) => rowNotes(tl, td, r)) : [];
      const tableNeed = notesNeed(tableNotes, rowsHeight);
      // A box that need not stay in the text area is where its line is, on the paper.
      const hangs = td?.keepTogether && td.anchorHeight !== undefined && !isPageTop
        && currentY + rowsHeight > contentHeight && currentY - marginTop + td.anchorHeight <= contentHeight
        && currentY - marginTop + rowsHeight <= contentHeight + below();
      if (hangs) currentY = Math.min(currentY, contentHeight + below() - rowsHeight);
      if (td?.keepTogether && !isPageTop && !hangs) {
        const { bottom } = marginsOf(pages.length + 1);
        const overhang = tableOverhang(td, topRoom + rowsHeight, nextHeight, bottom, pageSetup.footerAt?.(pages.length + 1, bottom, own));
        if (currentY + rowsHeight + tableNeed > contentHeight && topRoom + rowsHeight <= nextHeight + overhang) {
          startNewPage();
          passNotes(rowsHeight);
          currentY += topRoom;
        }
      }
      const overhang = hangs ? rowsHeight : isPageTop && !area?.used
        ? tableOverhang(td, topRoomIn(contentHeight) + rowsHeight, contentHeight, margins.bottom, pageSetup.footerAt?.(pages.length, margins.bottom, own)) : 0;
      const headerRows = headerRowCount(td);
      let headerHeight = 0;
      for (let r = 0; r < headerRows; r++) headerHeight += tl.rowHeights[r];
      // The header rows come first on the new page, unless the row would not
      // fit below them.
      const continueOnNewPage = (row: number, consumed: number) => {
        startNewPage();
        if (row === 0 && consumed === 0) currentY += topRoom;
        if (headerRows === 0 || row < headerRows) return;
        if (!fitsBelowHeader(tl, td, row, consumed, contentHeight - headerHeight)) return;
        repeatedRows.push({ blockIndex: bi, count: headerRows, y: margins.top, height: headerHeight });
        currentY = headerHeight;
      };
      // The notes of a table that stays in one piece get what all of it leaves.
      const inOnePiece = overhang > 0 || (tableNotes.length > 0 && currentY + rowsHeight <= contentHeight);
      const last: string[] = [];
      for (let ri = 0; ri < tl.rowHeights.length; ri++) {
        const rowHeight = tl.rowHeights[ri];
        const ids = area ? rowNotes(tl, td, ri) : [];
        if (inOnePiece) last.push(...ids.splice(0));
        if (!isPageTop && overhang === 0) {
          const keptHeight = rowsKeptHeight(lb, ri, () => {
            const next = layout.blocks[bi + 1];
            if (!next || opensPage(next.block)) return 0;
            return marginBottom + (next.spacing?.marginTop ?? next.block.style.marginTop) + startHeight(next, hangulEnd);
          });
          if (currentY + keptHeight + notesNeed(ids, keptHeight) > contentHeight && keptHeight <= nextHeight
            && keptHeight > rowHeight) continueOnNewPage(ri, 0);
        }
        const rowLine = { runs: [] as LayoutRun[], y: tl.rowYOffsets[ri], height: rowHeight, width: availableWidth };

        // Row fits on current page — place whole row
        // A row that may be split needs no page that holds all of it and its notes.
        // One that may not be goes before its notes when no page has room for both.
        const rowNeed = isPageTop && staysWhole(td, ri) && rowHeight <= contentHeight ? 0 : notesNeed(ids, staysWhole(td, ri) ? rowHeight : 0);
        if (currentY + rowHeight + rowNeed <= contentHeight || overhang > 0) {
          currentLines.push({
            blockIndex: bi, lineIndex: ri, line: rowLine,
            x: margins.left, y: margins.top + currentY,
            pageIndex: pages.length + 1,
            ...(currentY + rowHeight > contentHeight && { hangs: true as const }),
          });
          currentY += rowHeight;
          isPageTop = false;
          placeNotes(ids, currentY);
          continue;
        }

        /** Room for the row from `from` on, and where to split it so that its notes fit too. */
        const splitRow = (from: number, half?: boolean) => {
          const page = contentHeight - currentY;
          let room = page;
          for (let tries = 0; ; tries++) {
            const at = room > 0 ? findRowSplitHeight(tl, ri, from + room, td ?? undefined, half ? from + room / 2 : undefined) : 0;
            if (ids.length === 0 || tries === 4) return { room, at };
            if (at <= from) {
              // Nothing to split there with its notes: on an empty page they are split instead.
              return tries > 0 && isPageTop ? { room: page, at: findRowSplitHeight(tl, ri, from + page, td ?? undefined) } : { room, at };
            }
            const left = page - notesNeed(rowNotes(tl, td, ri, from, at), 0);
            if (at - from <= left) return { room, at };
            room = Math.min(left, room - 1);
          }
        };
        const { room: availableForRow, at: splitHeight } = splitRow(0);
        // Word and Hangul split a row between its lines only, not in the blank
        // rest of the least height the row asks for.
        const blankSplit = td?.cellLayout !== undefined && splitHeight === availableForRow;

        // Less than a line of blank does not take a row of a table to another page in Hangul.
        const isLast = ri === tl.rowHeights.length - 1;
        if (availableForRow > 0 && td?.cellLayout === 'hwp' && !td.keepTogether && !staysWhole(td, ri)
          && (isLast || rowHeight >= MIN_CUT_ROW) && rowHeight - availableForRow <= MAX_LOST_BLANK
          // With notes only what they leave counts, which is not blank to lose.
          && rowNeed === 0) {
          // What is centred or at the bottom moves up by what is cut off.
          const [start, end] = rowContentSpan(tl, ri, td);
          const cut = Math.max(0, end - availableForRow);
          // The box of a cell merged over this row is drawn with the other rows, which do not move.
          const merged = td.rows.some(({ cells }, r) => r <= ri
            && cells.some(({ colSpan, rowSpan = 1 }) => colSpan !== 0 && rowSpan > 1 && r + rowSpan > ri));
          if (start >= cut && !(merged && (cut > 0 || !isLast))) {
            currentLines.push({
              blockIndex: bi, lineIndex: ri, line: rowLine,
              x: margins.left, y: margins.top + currentY,
              pageIndex: pages.length + 1, rowSplitOffset: cut, rowSplitHeight: availableForRow,
            });
            currentY = contentHeight;
            isPageTop = false;
            placeNotes(ids, currentY);
            continue;
          }
        }

        // Can't-split row that fits on an empty page — move it there whole.
        if ((staysWhole(td, ri) || blankSplit) && !isPageTop && rowHeight <= nextHeight) {
          continueOnNewPage(ri, 0);
          currentLines.push({
            blockIndex: bi, lineIndex: ri, line: rowLine,
            x: margins.left, y: margins.top + currentY,
            pageIndex: pages.length + 1,
          });
          currentY += rowHeight;
          isPageTop = false;
          placeNotes(ids, currentY);
          continue;
        }

        // Row doesn't fit — try to split
        if (splitHeight <= 0 && !isPageTop) {
          // No safe split point on this page — push to next page
          continueOnNewPage(ri, 0);
        }

        // Emit fragments across pages
        let consumed = 0;
        let fragments = 0;
        while (consumed < rowHeight) {
          if (consumed > 0) continueOnNewPage(ri, consumed);
          const remaining = rowHeight - consumed;
          const pageAvail = contentHeight - currentY;

          let fragHeight = remaining;
          const rest = area && ids.length > 0 ? notesNeed(rowNotes(tl, td, ri, consumed), 0) : 0;
          if (remaining + rest > pageAvail && pageAvail > 0) {
            // Only a row no page can hold may be cut through a line, and only
            // when a clean split would leave more than half the page empty.
            const { at: sh } = splitRow(consumed, rowHeight > Math.max(contentHeight, nextHeight));
            fragHeight = sh > consumed ? sh - consumed : Math.min(remaining, pageAvail);
          }
          if (fragHeight <= 0) fragHeight = Math.min(remaining, contentHeight);
          // A belt-and-braces floor, not the thing that terminates the loop:
          // `remaining` is > 0 by the `while` condition and neither branch
          // above can return a non-positive fragment for it, so this line is
          // unreachable today (verified by making it throw against the whole
          // suite). It stays because a future branch that *could* produce one
          // would otherwise leave `consumed` standing still.
          if (!(fragHeight > 0)) fragHeight = remaining;
          // {@link MAX_ROW_PAGE_SPAN} is what bounds the loop: the last
          // fragment a row is allowed takes everything left, so this
          // terminates for any height (`Infinity` included, and a
          // `contentHeight` too small to make progress) without the fragments
          // disagreeing with `LayoutTable.rowHeights[ri]` about the total. It
          // overflows its page, which is the honest rendering of a row no
          // number of pages can hold.
          if (++fragments >= MAX_ROW_PAGE_SPAN) fragHeight = remaining;

          const needsSplit = consumed > 0 || fragHeight < rowHeight;
          currentLines.push({
            blockIndex: bi, lineIndex: ri, line: rowLine,
            x: margins.left, y: margins.top + currentY,
            pageIndex: pages.length + 1,
            ...(needsSplit ? { rowSplitOffset: consumed, rowSplitHeight: fragHeight } : {}),
          });
          // Not the sum for the last fragment: that can round to just under
          // `rowHeight` and open a page for the remainder.
          const noted = ids.length > 0 ? rowNotes(tl, td, ri, consumed, fragHeight < remaining ? consumed + fragHeight : undefined) : [];
          consumed = fragHeight < remaining ? consumed + fragHeight : rowHeight;
          currentY += fragHeight;
          isPageTop = false;
          placeNotes(noted, currentY);
        }
      }

      placeNotes(last, currentY);
      if (tl.rowHeights.length > 0) {
        currentY += marginBottom;
      }
    } else {
      // A page break is a marker with no content of its own, so it never opens
      // a page: that one would hold nothing but the marker.
      for (let li = 0; li < lb.lines.length; li++) {
        let line = lb.lines[li];
        // The table may end far down in the margin itself, or the margin be too
        // low for a line: it then comes up over the table, not past the paper.
        if (caretLine) currentY = Math.max(0, Math.min(currentY, contentHeight + below() - line.height));
        passNotes(fitHeight(block, line, hangulEnd));

        // Check if line fits on current page.
        if (
          currentY + fitHeight(block, line, hangulEnd) + (area ? notesNeed(lineNotes(line), fitHeight(block, line, hangulEnd)) : 0) > contentHeight
          && !isPageTop
          && block.type !== 'page-break' && !caretLine
        ) {
          // Take along the lines this one may not be parted from. The first
          // line of the block never moves: `heightKeptWith` saw to it.
          let from = li;
          while (from > 1 && !canSplitAfter(block, from, lb.lines.length)) from--;
          const own = currentLines.length - (li - from);
          if (from < li && canSplitAfter(block, from, lb.lines.length) && currentLines[own - 1]?.blockIndex === bi) {
            takeLines(currentLines.length - own);
            li = from;
            line = lb.lines[li];
          }
          startNewPage();
          passNotes(fitHeight(block, line, hangulEnd));
          if (li === 0 && hangulPaging(block)) currentY += marginTop;
        }

        currentLines.push({
          blockIndex: bi,
          lineIndex: li,
          line,
          x: margins.left,
          y: margins.top + currentY,
          pageIndex: pages.length + 1,
          ...(caretLine && currentY + line.height > contentHeight && { hangs: true as const }),
        });

        if (area) placeNotes(lineNotes(line), currentY + Math.min(line.height, fitHeight(block, line, hangulEnd)));
        currentY += line.height;
        isPageTop = false;
      }

      // Page-break: force next content onto a new page
      if (block.type === 'page-break' && !continuous) {
        startNewPage();
      }

      // Apply marginBottom after the block's last line.
      // When a block splits across pages, startNewPage() resets currentY,
      // so marginBottom is naturally applied only on the final page.
      if (lb.lines.length > 0 && block.type !== 'page-break') {
        currentY += marginBottom;
      }
    }
  }

  // Push final page (guarantee at least 1), after those the notes go on for.
  while (area?.pending) startNewPage();
  const notes = area?.finish(margins.top, currentY);
  pages.push({
    pageIndex: pages.length,
    lines: currentLines,
    width: effectiveWidth,
    height: continuous
      ? Math.max(effectiveHeight, margins.top + currentY + (area?.used ?? 0) + margins.bottom)
      : effectiveHeight,
    ...(pageSetup.marginsAt && { margins }),
    ...(repeatedRows.length > 0 && { repeatedRows }),
    ...(notes && { notes }),
  });

  return { pages, pageSetup, ...(continuous && { continuous }) };
}

/**
 * Get the absolute Y offset of a page's top edge on the canvas.
 */
export function getPageYOffset(
  paginatedLayout: PaginatedLayout,
  pageIndex: number,
): number {
  if (paginatedLayout.continuous) return 0;
  const { pages } = paginatedLayout;
  let tops = pageTops.get(pages);
  // A layout that grew since is measured again.
  if (tops?.length !== pages.length + 1) {
    tops = [Theme.pageGap];
    for (const { height } of pages) tops.push(tops[tops.length - 1] + height + Theme.pageGap);
    pageTops.set(pages, tops);
  }
  if (pageIndex < tops.length) return tops[pageIndex];
  const last = pages[pages.length - 1]?.height ?? 0;
  return tops[pages.length] + (pageIndex - pages.length) * (last + Theme.pageGap);
}

/** Where each page begins, and the one after the last would. */
const pageTops = new WeakMap<readonly LayoutPage[], number[]>();

/**
 * Reconstruct the canvas Y where the table's logical row 0 would sit
 * for rendering or hit-testing on the page that contains `pl`.
 *
 * For a non-split row the math is just `pageY + pl.y - rowYOffsets[lineIndex]`;
 * for a split-fragment continuation we additionally subtract
 * `rowSplitOffset` so the fragment lines up with where the row was
 * already drawn on the previous page. Renderer and resolver share this
 * helper so they cannot drift apart on split fragments.
 */
export function getTableOriginYForPageLine(
  pageY: number,
  pl: PageLine,
  rowYOffsets: number[],
): number {
  if (pl.lineIndex < 0 || pl.lineIndex >= rowYOffsets.length) {
    // An out-of-bounds lineIndex would silently yield NaN and corrupt
    // every downstream coordinate (renderer + hit-test). Fail loudly
    // so a future split-rendering bug surfaces immediately instead of
    // turning into invisible widgets or off-by-N misclicks.
    throw new RangeError(
      `getTableOriginYForPageLine: lineIndex ${pl.lineIndex} out of bounds (rowYOffsets length ${rowYOffsets.length})`,
    );
  }
  const splitOffset = pl.rowSplitOffset ?? 0;
  return pageY + pl.y - rowYOffsets[pl.lineIndex] - splitOffset;
}

/**
 * Get the total scrollable height of the paginated document.
 */
export function getTotalHeight(paginatedLayout: PaginatedLayout): number {
  const { pages } = paginatedLayout;
  if (pages.length === 0) return 0;
  if (paginatedLayout.continuous) return pages[0].height;
  return getPageYOffset(paginatedLayout, pages.length);
}

/** Width of the widest page: what the canvas has to hold. */
export function widestPage({ pages }: PaginatedLayout): number {
  return pages.reduce((width, page) => Math.max(width, page.width), 0);
}

/**
 * Get horizontal offset for centering the page on canvas.
 */
export function getPageXOffset(
  paginatedLayout: PaginatedLayout,
  canvasWidth: number,
  pageIndex: number,
): number {
  const pageWidth = (paginatedLayout.pages[pageIndex] ?? paginatedLayout.pages[0])?.width ?? 0;
  return Math.max(0, (canvasWidth - pageWidth) / 2);
}

/** Index of the page at `y` on the canvas, or above the gap that is there. */
export function pageAtY(paginatedLayout: PaginatedLayout, y: number): number {
  let index = paginatedLayout.pages.length - 1;
  while (index > 0 && getPageYOffset(paginatedLayout, index) > y) index--;
  return Math.max(0, index);
}

/** Left edge of the text on a page, on the canvas. */
export function getTextLeft(paginatedLayout: PaginatedLayout, canvasWidth: number, pageIndex: number): number {
  return getPageXOffset(paginatedLayout, canvasWidth, pageIndex) + pageMargins(paginatedLayout, pageIndex).left;
}

/**
 * Get the absolute Y start position for the header on a given page.
 */
export function getHeaderYStart(
  paginatedLayout: PaginatedLayout,
  pageIndex: number,
  marginFromEdge: number,
): number {
  const pageY = getPageYOffset(paginatedLayout, pageIndex);
  return pageY + marginFromEdge;
}

/**
 * Get the absolute Y start position for the footer on a given page.
 */
export function getFooterYStart(
  paginatedLayout: PaginatedLayout,
  pageIndex: number,
  footer: Pick<DocumentLayout, 'blocks' | 'totalHeight'>,
  marginFromEdge: number,
): number {
  const pageY = getPageYOffset(paginatedLayout, pageIndex);
  const page = paginatedLayout.pages[pageIndex];
  const { bottom } = page?.margins ?? paginatedLayout.pageSetup.margins;
  return pageY + (page?.height ?? 0) - footerFromEdge(footer, marginFromEdge, bottom) - footer.totalHeight;
}

// ---------------------------------------------------------------------------
// Memoized layout indexes
//
// Typing runs a full render() that recomputes decoration rects for every peer
// selection / search match / comment marker / spell error in the document.
// Each rect lookup used to `findIndex` over all blocks (O(blocks)) and scan
// every page × line (O(pages·lines)). These indexes turn those scans into map
// lookups. They are keyed on the layout / paginatedLayout objects, which
// `computeLayout` / `paginateLayout` return fresh on every recompute, so a new
// object automatically invalidates the cache while paint-only cursor renders
// (which reuse the same objects) hit the warm cache. See #444 follow-up.
// ---------------------------------------------------------------------------

const blockIndexCache = new WeakMap<DocumentLayout, Map<string, number>>();

/** Block id → document-order block index. Memoized per layout object. */
export function getBlockIndex(layout: DocumentLayout, blockId: string): number {
  let map = blockIndexCache.get(layout);
  if (!map) {
    map = new Map();
    for (let i = 0; i < layout.blocks.length; i++) {
      map.set(layout.blocks[i].block.id, i);
    }
    blockIndexCache.set(layout, map);
  }
  return map.get(blockId) ?? -1;
}

export interface BlockPageLine {
  pageIndex: number;
  pageLine: PageLine;
}

const blockPageLinesCache = new WeakMap<
  PaginatedLayout,
  Map<number, BlockPageLine[]>
>();

/**
 * Block index → its PageLine occurrences in page order. A block spans multiple
 * entries when it wraps across lines or a table row splits across pages.
 * Memoized per paginatedLayout object.
 */
export function getBlockPageLines(
  paginatedLayout: PaginatedLayout,
): Map<number, BlockPageLine[]> {
  let map = blockPageLinesCache.get(paginatedLayout);
  if (!map) {
    map = new Map();
    for (const page of paginatedLayout.pages) {
      for (const pl of page.lines) {
        let arr = map.get(pl.blockIndex);
        if (!arr) {
          arr = [];
          map.set(pl.blockIndex, arr);
        }
        arr.push({ pageIndex: page.pageIndex, pageLine: pl });
      }
    }
    blockPageLinesCache.set(paginatedLayout, map);
  }
  return map;
}

/** Left edge of the text on the pages of a block; they are all of one section. */
export function blockTextLeft(paginatedLayout: PaginatedLayout, canvasWidth: number, blockIndex: number): number {
  const page = getBlockPageLines(paginatedLayout).get(blockIndex)?.[0].pageIndex ?? 0;
  return getTextLeft(paginatedLayout, canvasWidth, page);
}

const blockYExtentCache = new WeakMap<
  PaginatedLayout,
  Map<number, { top: number; bottom: number }>
>();

/**
 * Block index → absolute [top, bottom] canvas Y bounds. Used to viewport-cull
 * decorations before computing their rects. Memoized per paginatedLayout.
 */
export function getBlockYExtent(
  paginatedLayout: PaginatedLayout,
): Map<number, { top: number; bottom: number }> {
  let map = blockYExtentCache.get(paginatedLayout);
  if (!map) {
    map = new Map();
    // Reuse the memoized block → page-line grouping rather than making a
    // second independent pass over pages × lines.
    for (const [blockIndex, occurrences] of getBlockPageLines(paginatedLayout)) {
      for (const { pageIndex, pageLine } of occurrences) {
        const pageY = getPageYOffset(paginatedLayout, pageIndex);
        const top = pageY + pageLine.y;
        const bottom = top + (pageLine.rowSplitHeight ?? pageLine.line.height);
        const cur = map.get(blockIndex);
        if (!cur) {
          map.set(blockIndex, { top, bottom });
        } else {
          if (top < cur.top) cur.top = top;
          if (bottom > cur.bottom) cur.bottom = bottom;
        }
      }
    }
    blockYExtentCache.set(paginatedLayout, map);
  }
  return map;
}

/**
 * Find which page a given blockId + offset falls on.
 */
export function findPageForPosition(
  paginatedLayout: PaginatedLayout,
  blockId: string,
  offset: number,
  layout: DocumentLayout,
  lineAffinity: 'forward' | 'backward' = 'backward',
): { pageIndex: number; pageLine: PageLine } | undefined {
  const blockIndex = getBlockIndex(layout, blockId);
  if (blockIndex === -1) return undefined;

  const lb = layout.blocks[blockIndex];
  let charCount = 0;
  let targetLineIndex = 0;
  for (let li = 0; li < lb.lines.length; li++) {
    const lineChars = lb.lines[li].runs.reduce(
      (sum, r) => sum + (r.charEnd - r.charStart),
      0,
    );
    if (charCount + lineChars >= offset) {
      // At a line boundary, 'forward' affinity means the cursor
      // belongs to the next visual line (e.g., after moveRight).
      if (lineAffinity === 'forward'
          && charCount + lineChars === offset
          && li < lb.lines.length - 1) {
        // Skip this line — the next iteration will pick it up
        charCount += lineChars;
        targetLineIndex = li;
        continue;
      }
      targetLineIndex = li;
      break;
    }
    charCount += lineChars;
    targetLineIndex = li;
  }

  // For non-table blocks, return the first matching PageLine.
  // For table rows that split across pages, multiple PageLines share the same
  // blockIndex + lineIndex; return the last fragment so the cursor lands on the
  // most-recently-visible portion of the row (continuation pages).
  const isTableBlock = lb.block.type === 'table';
  let result: { pageIndex: number; pageLine: PageLine } | undefined;

  const occurrences = getBlockPageLines(paginatedLayout).get(blockIndex);
  if (occurrences) {
    for (const { pageIndex, pageLine } of occurrences) {
      if (pageLine.lineIndex === targetLineIndex) {
        if (!isTableBlock) {
          return { pageIndex, pageLine };
        }
        // For table blocks, keep scanning to find the last fragment.
        result = { pageIndex, pageLine };
      }
    }
  }

  return result;
}

/**
 * Convert absolute canvas pixel coordinates to a document position.
 *
 * The page-shaped wrapper around `findPositionAtPixel`. Splits the
 * translation into:
 *   1. Page-finding: clamp `py` to the nearest page (gap snapping,
 *      last-page clamping). Page-aware — stays here.
 *   2. Per-page line-finding: scan `targetPage.lines` to find which
 *      `PageLine` the click lands on. Uses `pl.rowSplitHeight` so a
 *      tiny first-fragment of a split table row doesn't claim space
 *      belonging to the next line. Page-aware — stays here.
 *   3. Per-line hit-test: translate page-local `(px, py)` into
 *      layout-local coords inside the chosen line and delegate to
 *      `findPositionAtPixel`. Layout-shaped — moved into the helper so
 *      slides text-boxes can hit-test their own non-paginated layouts
 *      without going through this wrapper.
 *
 * `findPositionAtPixel` is strict (returns `null` outside any block),
 * but our translated `(layoutX, layoutY)` always lands inside the
 * chosen line by construction (`layoutY = lb.y + line.y + line.height/2`)
 * so the helper is guaranteed to return a position here.
 */
export function paginatedPixelToPosition(
  paginatedLayout: PaginatedLayout,
  layout: DocumentLayout,
  px: number,
  py: number,
  canvasWidth: number,
  /**
   * `strict` refuses a point that is not ON text, instead of returning the
   * nearest position.
   *
   * The default is the CARET behaviour and must stay: clicking past the end of
   * a line, or in the margin below the last one, has to place a caret
   * somewhere, and the two "nearest so far" fallbacks below are what does that.
   *
   * A caller that NAMES the point needs the opposite. A defect report resolved
   * from page whitespace to the nearest paragraph says "this paragraph" about
   * text the reporter never pointed at — the same failure the DOM path's
   * viewport-fraction guard and the canvas path's no-container-fallback rule
   * already refuse.
   */
  options: { strict?: boolean } = {},
): { blockId: string; offset: number; lineAffinity: 'forward' | 'backward' } | undefined {
  if (paginatedLayout.pages.length === 0) return undefined;


  // Find which page was clicked
  let targetPage = paginatedLayout.pages[0];
  let onPage = false;
  for (const page of paginatedLayout.pages) {
    const pageTop = getPageYOffset(paginatedLayout, page.pageIndex);
    if (py >= pageTop && py < pageTop + page.height) {
      targetPage = page;
      onPage = true;
      break;
    }
    if (py >= pageTop) targetPage = page;
  }
  // The gap BETWEEN pages is not on any page.
  if (options.strict && !onPage) return undefined;

  if (targetPage.lines.length === 0) {
    if (layout.blocks.length === 0) return undefined;
    // Only the rest of a note is here: the end of the text before it.
    const before = paginatedLayout.pages.slice(0, targetPage.pageIndex).filter(({ lines }) => lines.length > 0).pop();
    if (before) {
      return paginatedPixelToPosition(
        paginatedLayout, layout, px, getPageYOffset(paginatedLayout, before.pageIndex) + before.height - 1, canvasWidth, options,
      );
    }
    return { blockId: layout.blocks[0].block.id, offset: 0, lineAffinity: 'backward' };
  }

  const pageTop = getPageYOffset(paginatedLayout, targetPage.pageIndex);
  const localY = py - pageTop;
  const localX = px - getPageXOffset(paginatedLayout, canvasWidth, targetPage.pageIndex)
    - pageMargins(paginatedLayout, targetPage.pageIndex).left;

  // Find the target line on this page by Y.
  // For split table rows, use rowSplitHeight so a tiny first-fragment
  // doesn't claim the space that belongs to the next line below it.
  let targetPL = targetPage.lines[0];
  let onLine = false;
  const column = layout.columns && columnAt(layout.columns, localX);
  const candidates = column === undefined
    ? targetPage.lines
    : targetPage.lines.filter((pl) => pl.line.column === column);
  // A column the text does not reach leaves the end of the text.
  if (column !== undefined) targetPL = candidates[0] ?? targetPage.lines[targetPage.lines.length - 1];
  for (const pl of candidates) {
    const visibleHeight = pl.rowSplitHeight ?? pl.line.height;
    if (localY >= pl.y && localY < pl.y + visibleHeight) {
      targetPL = pl;
      onLine = true;
      break;
    }
    if (localY >= pl.y) {
      targetPL = pl;
    }
  }
  if (options.strict) {
    // Past the last line, above the first, or beyond the line's own width —
    // margins and the space after a short line are not text.
    if (!onLine) return undefined;
    if (localX < 0 || localX > targetPL.line.width) return undefined;
  }

  // Translate page-local pointer into layout-local coords inside the
  // chosen line. Body blocks have `lb.x === 0`, so `localX` already is
  // layout-local. For y, we land at the line's vertical midpoint in
  // the layout — guarantees the helper re-finds this same line even if
  // `localY` was beyond `visibleHeight` (the wrapper's "past last line"
  // case, where the fallback assignment lets `targetPL` end up as the
  // last line on the page).
  const lb = layout.blocks[targetPL.blockIndex];
  // Use `targetPL.line` rather than `lb.lines[targetPL.lineIndex]`. For
  // table blocks `lb.lines` holds a single synthetic wrapper line
  // (whole-table height) and `targetPL.line` is the per-row `rowLine`
  // built during pagination. Indexing `lb.lines[ri]` for any row past 0
  // returns `undefined` and crashes when reading `.y` — repros on any
  // click into a multi-row table.
  const line = targetPL.line;
  // An empty column was clicked: the far edge of the one the text ends in.
  const layoutX = layout.columns && line.column !== undefined && line.column !== column
    ? layout.columns.lefts[line.column] + layout.columns.width
    : localX;
  const layoutY = lb.y + line.y + line.height / 2;

  const result = findPositionAtPixel(layout, layoutX, layoutY);
  if (result) return result;

  // Defensive fallback: the helper is strict-y, but our translated
  // coordinates are guaranteed in-bounds for the chosen line. If a
  // future layout invariant breaks (e.g., zero-height lines), fall back
  // to the start of the targeted block so the caret still lands
  // somewhere sensible.
  return { blockId: lb.block.id, offset: 0, lineAffinity: 'backward' };
}

/**
 * Determine whether a click at absolute (px, py) targets the header, footer, or body.
 */
export function resolveClickTarget(
  paginatedLayout: PaginatedLayout,
  px: number,
  py: number,
  canvasWidth: number,
  hasHeader: boolean,
  hasFooter: boolean,
): EditContext {
  if (noteAt(paginatedLayout, canvasWidth, px, py) !== undefined) return 'footnote';
  // No header or footer is on screen, so its margins are plain padding.
  if (paginatedLayout.continuous) return 'body';

  for (const page of paginatedLayout.pages) {
    const pageX = getPageXOffset(paginatedLayout, canvasWidth, page.pageIndex);
    const pageY = getPageYOffset(paginatedLayout, page.pageIndex);
    if (py < pageY || py > pageY + page.height) continue;
    if (px < pageX || px > pageX + page.width) continue;

    const localY = py - pageY;
    const margins = pageMargins(paginatedLayout, page.pageIndex);

    if (hasHeader && localY < margins.top) {
      return 'header';
    }
    if (hasFooter && localY > page.height - margins.bottom) {
      return 'footer';
    }
    return 'body';
  }
  return 'body';
}

/** Height of what a page's body is painted in: the text area, and what hangs below it. */
export function bodyHeight(page: LayoutPage, margins: PageMargins): number {
  const textBottom = page.height - margins.bottom;
  const bottom = page.lines.reduce(
    (max, { hangs, y, line }) => (hangs ? Math.max(max, y + line.height) : max), textBottom);
  return Math.min(bottom, page.height) - margins.top;
}

/** Whether an absolute y in a page's bottom margin is on what hangs there. */
export function isOnHangingLine(paginatedLayout: PaginatedLayout, pageIndex: number, py: number): boolean {
  const last = paginatedLayout.pages[pageIndex]?.lines.at(-1);
  return !!last?.hangs && py < getPageYOffset(paginatedLayout, pageIndex) + last.y + last.line.height;
}

/**
 * Find the first PageLine matching a given blockIndex and lineIndex.
 * Returns the PageLine together with its pageIndex and absolute pageY,
 * or undefined if no match is found.
 */
export function findPageLine(
  paginatedLayout: PaginatedLayout,
  blockIndex: number,
  lineIndex: number,
): { pageLine: PageLine; pageIndex: number; pageY: number } | undefined {
  for (const page of paginatedLayout.pages) {
    for (const pl of page.lines) {
      if (pl.blockIndex === blockIndex && pl.lineIndex === lineIndex) {
        return {
          pageLine: pl,
          pageIndex: page.pageIndex,
          pageY: getPageYOffset(paginatedLayout, page.pageIndex),
        };
      }
    }
  }
  return undefined;
}
