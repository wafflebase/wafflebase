import type JSZip from 'jszip';
import { inRange, parseRef, toSref } from '../model/core/coordinates';
import type { Cell, Range, Ref, Sref } from '../model/core/types';
import {
  isLinkTarget,
  parseHyperlinkFormula,
  toHyperlinkFormula,
} from '../model/worksheet/hyperlink';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { getWorksheetEntries } from '../model/workbook/worksheet-grid';
import { wholeTextLink } from '../view/cell-links';
import { parsePartRelationships, relationshipsPathFor } from './xlsx-drawings';
import { parseSqref } from './xlsx-sqref';
import { directChildren, firstDirectChild } from './xlsx-xml';

const R_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

/** Cells looked at for links over a range; a file can repeat a huge one. */
const MaxRangeCells = 2_000_000;

/**
 * Gives a cell its link, and says whether it has one now. A cell has no field
 * for a link: text that is the address is one already, and any other constant
 * becomes the label of a `HYPERLINK`. A formula has no room for it.
 */
function linkCell(cell: Cell, url: string): boolean {
  const own = cell.f
    ? parseHyperlinkFormula(cell.f)?.url
    : wholeTextLink(cell.v ?? '');
  if (own && new URL(own).href === new URL(url).href) return true;
  if (cell.f || cell.spillAnchor || !cell.v) return false;
  cell.f = toHyperlinkFormula(url, cell.v);
  return true;
}

/**
 * Reads `<hyperlinks>` into the cells they cover. Returns how many were left
 * out: links inside the workbook, unsafe targets, and links on a formula or an
 * empty cell.
 */
export async function importWorksheetHyperlinks(params: {
  zip: JSZip;
  worksheetPath: string;
  worksheetDoc: Document;
  worksheet: Worksheet;
}): Promise<number> {
  const { zip, worksheetPath, worksheetDoc, worksheet } = params;
  const list = firstDirectChild(worksheetDoc.documentElement, 'hyperlinks');
  const links = list ? directChildren(list, 'hyperlink') : [];
  if (links.length === 0) return 0;

  const rels = parsePartRelationships(
    await zip.file(relationshipsPathFor(worksheetPath))?.async('string'),
  );
  const cells = new Map<Sref, { ref: Ref; cell: Cell }>();
  for (const [sref, cell] of getWorksheetEntries(worksheet)) {
    if (cell.v || cell.f) cells.set(sref, { ref: parseRef(sref), cell });
  }
  let budget = MaxRangeCells;
  const covered = (range: Range): Cell[] => {
    const [from, to] = range;
    const area = (to.r - from.r + 1) * (to.c - from.c + 1);
    if (area === 1) {
      const found = cells.get(toSref(from));
      return found ? [found.cell] : [];
    }
    budget -= Math.min(area, cells.size);
    if (budget < 0) return [];
    const out: Cell[] = [];
    if (area > cells.size) {
      for (const { ref, cell } of cells.values()) {
        if (inRange(ref, range)) out.push(cell);
      }
      return out;
    }
    for (let r = from.r; r <= to.r; r++) {
      for (let c = from.c; c <= to.c; c++) {
        const found = cells.get(toSref({ r, c }));
        if (found) out.push(found.cell);
      }
    }
    return out;
  };

  let skipped = 0;
  for (const link of links) {
    const rel = rels.get(
      link.getAttributeNS(R_NS, 'id') ?? link.getAttribute('r:id') ?? '',
    );
    // Excel keeps the part after `#` on the cell.
    const location = link.getAttribute('location');
    const url = rel?.external
      ? rel.target + (location ? `#${location}` : '')
      : '';
    const ranges = parseSqref(link.getAttribute('ref') ?? '');
    const targets =
      ranges && isLinkTarget(url) ? ranges.flatMap(covered) : [];
    const linked = targets.map((cell) => linkCell(cell, url));
    if (linked.length === 0 || linked.includes(false)) skipped += 1;
  }
  return skipped;
}
