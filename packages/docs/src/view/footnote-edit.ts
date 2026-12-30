/** Where the notes of a document are on its pages: for the caret, a selection and the pointer. */
import type { DocumentLayout } from './layout.js';
import type { FootnoteLayout, PageNote } from './footnote-area.js';
import { getPageXOffset, getPageYOffset, getTextLeft, type PaginatedLayout } from './pagination.js';

interface Rect { x: number; y: number; width: number; height: number }

/** What one page shows of a note, and the document px its layout starts at there. */
export interface NotePart {
  note: PageNote;
  layout: DocumentLayout;
  left: number;
  top: number;
}

/** The note `id` where it stands, on each page it takes. */
export function noteParts(pages: PaginatedLayout, canvasWidth: number, id: string | undefined): NotePart[] {
  return pages.pages.flatMap((page) => (page.notes?.notes ?? []).filter((note) => note.id === id).map((note) => ({
    note,
    layout: note.layout,
    left: getTextLeft(pages, canvasWidth, page.pageIndex),
    top: getPageYOffset(pages, page.pageIndex) + note.y,
  })));
}

/** The note at a point: from the line above the notes down to the end of the last one. */
export function noteAt(pages: PaginatedLayout, canvasWidth: number, x: number, y: number): string | undefined {
  for (const { pageIndex, width, notes } of pages.pages) {
    const left = getPageXOffset(pages, canvasWidth, pageIndex);
    const local = y - getPageYOffset(pages, pageIndex);
    if (!notes || x < left || x > left + width || local < notes.lineY) continue;
    const hit = notes.notes.find(({ y: top, to }) => local < top + to);
    if (hit) return hit.id;
  }
  return undefined;
}

/** The part of a note nearest to a document y, and that y kept to what it shows. */
export function nearestPart(parts: readonly NotePart[], y: number): { part: NotePart; localY: number } | undefined {
  let best: { part: NotePart; localY: number; away: number } | undefined;
  for (const part of parts) {
    const local = y - part.top;
    const localY = Math.max(part.note.from, Math.min(local, part.note.to - 0.5));
    const away = Math.abs(local - localY);
    if (!best || away < best.away) best = { part, localY, away };
  }
  return best;
}

/** `rect` of a note's layout as it is on the page that shows its middle. */
export function placeInNote<T extends Omit<Rect, 'width'>>(
  parts: readonly NotePart[], rectIn: (layout: FootnoteLayout['layout']) => T | undefined,
): T | undefined {
  for (const { note, layout, left, top } of parts) {
    const rect = rectIn(layout);
    if (!rect) continue;
    const middle = rect.y + rect.height / 2;
    if (middle >= note.from && middle < note.to) return { ...rect, x: left + rect.x, y: top + rect.y };
  }
  return undefined;
}

/** Rects of a note's layout on every page that shows some of them. */
export function placeAllInNote(parts: readonly NotePart[], rectsIn: (layout: DocumentLayout) => Rect[]): Rect[] {
  return parts.flatMap(({ note, layout, left, top }) => rectsIn(layout)
    .filter((rect) => rect.y + rect.height / 2 >= note.from && rect.y + rect.height / 2 < note.to)
    .map((rect) => ({ ...rect, x: left + rect.x, y: top + rect.y })));
}
