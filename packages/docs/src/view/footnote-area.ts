/** The notes at the bottom of each page: how much of it they take, and what of them it shows. */
import { footnoteLabels, FOOTNOTE_SPACING, shownFootnotes } from '../model/footnotes.js';
import { besideStyle, type Block, type Document, type FootnoteFormat } from '../model/types.js';
import { measureDrawnText } from './drawn-text.js';
import { DOCS_LAYOUT_OPTIONS, resolveInlineFont, type DocumentLayout, type LayoutLine, type LayoutOptions, type LayoutRun } from './layout.js';
import type { TextMeasurer } from './measurer.js';
import { MIN_BODY_SHARE } from './section-setup.js';
import { computeCellLineLayouts } from './table-geometry.js';
import type { LayoutTable } from './table-layout.js';
import type { TableData } from '../model/types.js';

/** px: the line above the notes, some 5 cm as in Hangul. */
export const SEPARATOR_WIDTH = 189;

/** Between the number of a note and its text, in ems of the text: a space, which in Hangul is half of one. */
const LABEL_GAP = { word: 0.3, hangul: 0.5 };

/** `DOCS_LAYOUT_OPTIONS` with the numbers of the footnotes `doc` refers to. */
export function docsLayoutOptions(doc: Pick<Document, 'blocks' | 'footnotes'>): LayoutOptions {
  const noteLabels = footnoteLabels(doc);
  return noteLabels.size > 0 ? { ...DOCS_LAYOUT_OPTIONS, noteLabels } : DOCS_LAYOUT_OPTIONS;
}

export interface FootnoteLayout {
  layout: DocumentLayout;
  /** Its number, on the first line. */
  label: LayoutRun;
  cuts: readonly Cut[];
}

/** Where a note may be cut: below a line or a row. */
interface Cut {
  /** px of its layout. */
  end: number;
  /** What stands above it: the block, and in that the run and character, or the row. The same at every width. */
  starts: readonly number[];
}

export interface FootnoteLayouts {
  /** The note as wide as the text of its page. */
  at(id: string, width: number): FootnoteLayout | undefined;
  spacing: Required<Pick<FootnoteFormat, 'spaceAbove' | 'spaceBelow' | 'spaceBetween'>>;
}

/** Lays notes out when a page asks for them; `undefined` for a document that refers to none. */
export function layoutFootnotes(
  doc: Pick<Document, 'blocks' | 'footnotes'>, measurer: TextMeasurer, lay: (blocks: Block[], width: number) => DocumentLayout,
): FootnoteLayouts | undefined {
  const notes = new Map(shownFootnotes(doc).map((note) => [note.id, note.blocks]));
  if (notes.size === 0) return undefined;
  const labels = footnoteLabels(doc);
  const layouts = new Map<string, FootnoteLayout>();
  const { spaceAbove, spaceBelow, spaceBetween } = { ...FOOTNOTE_SPACING, ...doc.footnotes };
  return {
    spacing: { spaceAbove, spaceBelow, spaceBetween },
    at(id, width) {
      const blocks = notes.get(id);
      if (!blocks) return undefined;
      const key = `${width}|${id}`;
      let laid = layouts.get(key);
      if (!laid) {
        const text = labels.get(id) ?? '';
        const [first] = blocks;
        // As in Hangul, which writes `1)`; a bare number is raised.
        const style = { ...besideStyle(first.inlines[0]?.style ?? {}), superscript: !doc.footnotes?.suffix };
        const font = resolveInlineFont(style);
        const labelWidth = measureDrawnText(measurer, text, font);
        const room = labelWidth + resolveInlineFont({ ...style, superscript: false }).size * (doc.footnotes?.suffix ? LABEL_GAP.hangul : LABEL_GAP.word);
        const { marginLeft = 0, textIndent = 0 } = first.style;
        const indented = { ...first, style: { ...first.style, textIndent: textIndent + room } };
        const layout = lay([indented, ...blocks.slice(1)], width);
        // Before the text, wherever that is aligned to.
        const textX = layout.blocks[0]?.lines[0]?.runs[0]?.x ?? marginLeft + textIndent + room;
        laid = {
          layout,
          cuts: cutsOf(layout),
          label: {
            inline: { text, style }, text, x: textX - room, width: labelWidth,
            inlineIndex: 0, charStart: 0, charEnd: 0, charOffsets: [],
          },
        };
        layouts.set(key, laid);
      }
      return laid;
    },
  };
}

/** A note on a page, or the part of it from `from` to `to` (px of its layout). */
export interface PageNote extends FootnoteLayout {
  id: string;
  /** Page-local top of its layout, above what is shown of it where it goes on from the page before. */
  y: number;
  from: number;
  to: number;
}

export interface PageNotes {
  /** Page-local y of the line above them. */
  lineY: number;
  notes: PageNote[];
}

function cutsOf({ blocks }: DocumentLayout): Cut[] {
  return blocks.flatMap((lb, b) => {
    const { layoutTable } = lb;
    if (layoutTable) {
      return layoutTable.rowHeights.map((height, r) => ({ end: lb.y + layoutTable.rowYOffsets[r] + height, starts: [b, r, 0] }));
    }
    return lb.lines.map((line, l) => {
      const run = line.runs[0];
      return { end: lb.y + line.y + line.height, starts: [b, run?.inlineIndex ?? l, run?.charStart ?? 0] };
    });
  });
}

const EPS = 0.01;

/** Least px a page shows of a row or picture it cuts through. */
const MIN_CUT = 20;

const noteHeight = ({ cuts }: FootnoteLayout) => cuts[cuts.length - 1]?.end ?? 0;

/** Where `from` px of one layout of a note is in another: above the line its first character left is on. */
function sameCut(old: FootnoteLayout, from: number, laid: FootnoteLayout): number {
  const left = old.cuts.find(({ end }) => end > from + EPS)?.starts;
  if (from === 0 || !left) return from === 0 ? 0 : noteHeight(laid);
  const after = laid.cuts.findIndex(({ starts }) => {
    const i = starts.findIndex((n, k) => n !== left[k]);
    return i >= 0 && starts[i] > left[i];
  });
  const line = after < 0 ? laid.cuts.length - 1 : after - 1;
  return line > 0 ? laid.cuts[line - 1].end : 0;
}

/** The notes of the page being filled, and those that go on to the next one. */
export class FootnoteArea {
  /** Height they take, with the line above them. */
  used = 0;
  private notes: (Omit<PageNote, 'y'> & { top: number })[] = [];
  /** What the page before had no room for, and what this one has none for. */
  private carried: { id: string; from: number }[] = [];
  private waiting: { id: string; from: number }[] = [];
  private seen = new Set<string>();
  /** The notes that begin on this page, with how many lines it had then and where they ended. */
  private placed: { ids: string[]; textEnd: number; lines: number }[] = [];
  private full = 0;
  private width = 0;
  /** Of the page the notes carried come from. */
  private widthBefore = 0;

  constructor(private layouts: FootnoteLayouts) {}

  /** Start a page whose body is `full` high without notes. May be called again for the same page. */
  begin(full: number, width: number): void {
    this.full = full;
    this.width = width;
    this.used = 0;
    this.notes = [];
    this.waiting = [];
    this.placed = [];
    this.carried.some(({ id, from }, i) => {
      const start = from === 0 || width === this.widthBefore
        ? from : sameCut(this.layouts.at(id, this.widthBefore)!, from, this.layouts.at(id, width)!);
      this.add(id, start, this.limit, i === 0);
      // Those behind one that waits do too, and there may be many.
      if (this.pending) this.waiting = this.waiting.concat(this.carried.slice(i + 1));
      return this.pending;
    });
  }

  /** Go on to the next page. */
  next(): void {
    this.carried = this.waiting;
    this.widthBefore = this.width;
  }

  get pending(): boolean {
    return this.waiting.length > 0;
  }

  /** Height the notes left over will take of the next page. */
  get carriedHeight(): number {
    const { spaceAbove, spaceBelow, spaceBetween } = this.layouts.spacing;
    if (!this.pending) return 0;
    let height = spaceAbove + spaceBelow - spaceBetween;
    for (const { id, from } of this.waiting) {
      height += spaceBetween + this.heightOf(id) - from;
      if (height >= this.limit) return this.limit;
    }
    return height;
  }

  /**
   * What the notes `ids` need of this page to go with `height` px of text that
   * would otherwise begin a page `empty` px high: all of them, or their first
   * line when no page could hold them.
   */
  need(ids: readonly string[], height: number, empty: number): number {
    // Behind others that wait they wait too.
    if (this.pending || !Number.isFinite(this.full)) return 0;
    const added = [...new Set(ids)].filter((id) => !this.seen.has(id) && this.layouts.at(id, this.width));
    if (added.length === 0) return 0;
    let whole = 0;
    let alone = 0;
    added.forEach((id, i) => {
      whole += this.gap(this.notes.length + i) + this.heightOf(id);
      alone += this.gap(i) + this.heightOf(id);
    });
    if (alone + height <= empty && alone <= this.limit) return whole;
    return this.gap(this.notes.length) + (this.layouts.at(added[0], this.width)!.cuts[0]?.end ?? 0);
  }

  /** Put notes on this page, whose `lines` lines of text now end at `textEnd`. */
  place(ids: readonly string[], textEnd: number, lines: number): void {
    const added = [...new Set(ids)].filter((id) => !this.seen.has(id) && this.layouts.at(id, this.width));
    if (added.length === 0) return;
    this.placed.push({ ids: added, textEnd, lines });
    for (const id of added) {
      this.seen.add(id);
      this.add(id, 0, Math.min(this.limit, this.full - textEnd), false);
    }
  }

  /** Take back the notes that came with the lines after the first `lines`: those go to the next page. */
  retract(lines: number): void {
    const { placed } = this;
    if (placed.every((entry) => entry.lines <= lines)) return;
    for (const { ids } of placed) for (const id of ids) this.seen.delete(id);
    this.begin(this.full, this.width);
    for (const entry of placed) if (entry.lines <= lines) this.place(entry.ids, entry.textEnd, entry.lines);
  }

  /** What the page shows, at its bottom; below the text at `textEnd` when it has no end. */
  finish(top: number, textEnd: number): PageNotes | undefined {
    if (this.notes.length === 0) return undefined;
    const start = top + (Number.isFinite(this.full) ? this.full - this.used : textEnd);
    return {
      lineY: start + this.layouts.spacing.spaceAbove,
      notes: this.notes.map(({ top: own, ...note }) => ({ ...note, y: start + own - note.from })),
    };
  }

  private get limit(): number {
    return this.full * (1 - MIN_BODY_SHARE);
  }

  private gap(index: number): number {
    const { spaceAbove, spaceBelow, spaceBetween } = this.layouts.spacing;
    return index === 0 ? spaceAbove + spaceBelow : spaceBetween;
  }

  private heightOf(id: string): number {
    const laid = this.layouts.at(id, this.width);
    return laid ? noteHeight(laid) : 0;
  }

  /** Add a note as far as `room` for all of them goes; `always` one line of it. */
  private add(id: string, from: number, room: number, always: boolean): void {
    if (this.pending) {
      this.waiting.push({ id, from });
      return;
    }
    const laid = this.layouts.at(id, this.width);
    if (!laid) return;
    const top = this.used + this.gap(this.notes.length);
    let to = from;
    for (const { end } of laid.cuts) {
      if (end <= from + EPS) continue;
      if (top + end - from > room + EPS) {
        // A row or picture no page can hold is cut through.
        const page = this.full - top;
        if (always && to === from) to = page > MIN_CUT && end - from > page ? from + page : end;
        break;
      }
      to = end;
    }
    if (to > from) {
      this.notes.push({ ...laid, id, from, to, top });
      this.used = top + to - from;
    }
    if (to < noteHeight(laid) - EPS) this.waiting.push({ id, from: to });
  }
}

/** The notes the runs of a line refer to. */
export function lineNotes(line: LayoutLine): string[] {
  return line.runs.flatMap(({ inline, label }) => (inline.style.footnote && label !== undefined ? [inline.style.footnote] : []));
}

/** The notes the lines of row `row` refer to that begin between `from` and `to` px of it. */
export function rowNotes(table: LayoutTable, data: TableData | undefined, row: number, from = 0, to = Infinity): string[] {
  return (table.cells[row] ?? []).flatMap((cell, c) => {
    const own = data?.rows[row]?.cells[c];
    if (cell.merged || !own || !cell.lines.some(hasNotes)) return [];
    const places = computeCellLineLayouts(cell.lines, own, row, table.rowYOffsets, table.rowHeights);
    return cell.lines.flatMap((line, li) => {
      const y = places[li].runLineY - table.rowYOffsets[row] + line.height / 2;
      // Of a merged cell, all below its first row is taken along there.
      return y < to && (y >= from || (from === 0 && y < 0)) ? notesIn(line) : [];
    });
  });
}

function notesIn(line: LayoutLine): string[] {
  const nested = line.nestedTable;
  return nested ? nested.cells.flatMap((row) => row.flatMap((cell) => cell.lines.flatMap(notesIn))) : lineNotes(line);
}

const hasNotes = (line: LayoutLine) => notesIn(line).length > 0;
