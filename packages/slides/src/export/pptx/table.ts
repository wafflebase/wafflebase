/**
 * Serialize a `TableElement` to a PPTX `<p:graphicFrame>` containing a
 * DrawingML `<a:tbl>`.
 *
 * Inverse of `src/import/pptx/table.ts`.
 *
 * Covered-cell encoding contract (confirmed against importer):
 *   - `gridSpan === 0`  → `<a:tc hMerge="1">` (hMerge covered cell)
 *   - `rowSpan === 0`   → `<a:tc vMerge="1">` (vMerge covered cell)
 *   - `gridSpan > 1`    → `gridSpan="N"` on the anchor cell
 *   - `rowSpan > 1`     → `rowSpan="N"` on the anchor cell
 *   - `gridSpan === 1` or absent → omit the attribute
 *   - `rowSpan === 1` or absent → omit the attribute
 *
 * Border ordering in `<a:tcPr>`: lnL → lnR → lnT → lnB → lnTlToBr → lnBlToTr → cell3D → fill.
 * This is the order CT_TableCellProperties declares.
 */
import {
  DEFAULT_CELL_PADDING,
  isCellBorder,
  type CellBorder,
  type TableCell,
  type TableElement,
} from '../../model/element.js';
import { attr, escapeXmlText } from './xml.js';
import { pxToEmuX, pxToEmuY, pxToEmu } from './units.js';
import { textBodyToXml, textDirectionAttr } from './text.js';
import type { HyperlinkRIdResolver } from './link.js';
import { fillXml } from './color.js';
import { areaFillXml, type PictureResolver } from './picture.js';
import { cellThreeDXml } from './effects.js';
import { compoundAttr, dashXml } from './connector.js';

/**
 * "No Style, No Grid". PowerPoint draws a black grid on a table that names no
 * style, and our cells say themselves which borders they have.
 */
const NO_STYLE = '{2D5ABB26-0587-4C30-8999-92F81FD0307C}';

export function tableToXml(
  el: TableElement,
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
): string {
  const { data, frame } = el;

  const grid = data.columnWidths
    .map((w) => `<a:gridCol w="${pxToEmuX(w)}"/>`)
    .join('');

  const rows = data.rows
    .map((row) => rowToXml(row, resolveHyperlinkRId, resolvePicture))
    .join('');

  const styleId = `<a:tableStyleId>${escapeXmlText(el.data.tableStyleId ?? NO_STYLE)}</a:tableStyleId>`;
  const tbl = `<a:tbl><a:tblPr>${styleId}</a:tblPr><a:tblGrid>${grid}</a:tblGrid>${rows}</a:tbl>`;

  const xfrm =
    `<p:xfrm>` +
    `<a:off x="${pxToEmuX(frame.x)}" y="${pxToEmuY(frame.y)}"/>` +
    `<a:ext cx="${pxToEmuX(frame.w)}" cy="${pxToEmuY(frame.h)}"/>` +
    `</p:xfrm>`;

  // Use attr() helper so el.id and data.alt are XML-attribute-escaped.
  const cNvPr = `<p:cNvPr id="0"${attr('name', el.id)}${attr('descr', el.data.alt)}/>`;
  const nv = `<p:nvGraphicFramePr>${cNvPr}<p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>`;

  const graphicData =
    `<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/table">` +
    `${tbl}` +
    `</a:graphicData>`;

  return (
    `<p:graphicFrame>` +
    `${nv}${xfrm}` +
    `<a:graphic>${graphicData}</a:graphic>` +
    `</p:graphicFrame>`
  );
}

function rowToXml(
  row: { height: number; cells: TableCell[] },
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
): string {
  const cells = row.cells
    .map((cell) => cellToXml(cell, resolveHyperlinkRId, resolvePicture))
    .join('');
  return `<a:tr h="${pxToEmuY(row.height)}">${cells}</a:tr>`;
}

function cellToXml(
  cell: TableCell,
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
): string {
  // Covered-cell fast paths — these cells carry no real content.
  // A cell covered in BOTH directions (diagonal merge corner) needs both attributes.
  if (cell.gridSpan === 0 && cell.rowSpan === 0) {
    return `<a:tc hMerge="1" vMerge="1"><a:txBody><a:bodyPr/><a:p/></a:txBody><a:tcPr/></a:tc>`;
  }
  if (cell.gridSpan === 0) {
    return `<a:tc hMerge="1"><a:txBody><a:bodyPr/><a:p/></a:txBody><a:tcPr/></a:tc>`;
  }
  if (cell.rowSpan === 0) {
    return `<a:tc vMerge="1"><a:txBody><a:bodyPr/><a:p/></a:txBody><a:tcPr/></a:tc>`;
  }

  // Anchor / unmerged cells.
  const spanAttr =
    cell.gridSpan !== undefined && cell.gridSpan > 1
      ? ` gridSpan="${cell.gridSpan}"`
      : '';
  const rspanAttr =
    cell.rowSpan !== undefined && cell.rowSpan > 1
      ? ` rowSpan="${cell.rowSpan}"`
      : '';

  // Table cells always use the default <a:txBody> tag (not <p:txBody>).
  // A cell's direction lives on `<a:tcPr>`, not on its `<a:bodyPr>`.
  const txBody = textBodyToXml(
    { ...cell.body, direction: undefined },
    'a:txBody',
    resolveHyperlinkRId,
    resolvePicture,
  );

  return `<a:tc${spanAttr}${rspanAttr}>${txBody}${tcPrXml(cell, resolvePicture)}</a:tc>`;
}

/**
 * Build `<a:tcPr>` with borders (sides, then diagonals) followed by the cell
 * fill, in OOXML CT_TableCellProperties schema order.
 */
function tcPrXml(cell: TableCell, resolvePicture?: PictureResolver): string {
  const b = cell.style.border;

  const ln = (side: 'L' | 'R' | 'T' | 'B' | 'TlToBr' | 'BlToTr', border: CellBorder | undefined): string => {
    if (!border) return '';
    const w = pxToEmu(border.width);
    return `<a:ln${side} w="${w}"${compoundAttr(border.compound)}>${fillXml(border.color)}${dashXml(border.dash, border.dashes)}</a:ln${side}>`;
  };

  const borders = b
    ? ln('L', b.left) + ln('R', b.right) + ln('T', b.top) + ln('B', b.bottom) +
      (isCellBorder(b.tlToBr) ? ln('TlToBr', b.tlToBr) : '') +
      (isCellBorder(b.blToTr) ? ln('BlToTr', b.blToTr) : '')
    : '';

  const fill = cell.style.fill ? areaFillXml(cell.style.fill, resolvePicture) : '';

  return `<a:tcPr${marginAttrs(cell)}${textDirectionAttr(cell.body.direction)}${anchorAttr(cell)}>${borders}${cellThreeDXml(cell.style.threeD)}${fill}</a:tcPr>`;
}

/** Always written: our default padding is not the one OOXML assumes. */
function marginAttrs(cell: TableCell): string {
  const { left, right, top, bottom } = { ...DEFAULT_CELL_PADDING, ...cell.style.padding };
  return (
    ` marL="${pxToEmuX(left)}" marR="${pxToEmuX(right)}"` +
    ` marT="${pxToEmuY(top)}" marB="${pxToEmuY(bottom)}"`
  );
}

/** PowerPoint reads a cell's anchor here, not on the cell's `<a:bodyPr>`. */
function anchorAttr(cell: TableCell): string {
  switch (cell.body.verticalAnchor ?? cell.style.verticalAlign) {
    case 'middle':
      return ' anchor="ctr"';
    case 'bottom':
      return ' anchor="b"';
    default:
      return '';
  }
}
