import type {
  CellBorder,
  CellStyle,
  Element as SlideElement,
  TableCell,
  TableElement,
  TableRow,
  TextBody,
  VerticalAnchorMode,
} from '../../model/element';
import { generateId } from '../../model/element';
import type { ThemeColor } from '../../model/theme';
import { parseColorFromContainer } from './color';
import { readAltText } from './effects';
import { emuToStrokePx, parseXfrm } from './geometry';
import { hasFillElement, type SlideParseContext } from './shape';
import {
  resolveTableStyle,
  type CellSide,
  type TableStyleCell,
  type TableStyleSlot,
} from './table-style';
import { textInheritance } from './inherit';
import { detectVerticalAnchor, parseTextBody } from './text';
import { mapTextDirection } from './text-flow';
import { attr, attrBool, attrInt, child, children, descendant } from './xml';

/**
 * Parse a `<p:graphicFrame>/<a:tbl>` into a single structured
 * `TableElement`. Returned as a one-item `SlideElement[]` so `parseSpTree`
 * can splice the result into the slide's elements list alongside the
 * other shape kinds.
 *
 * Returns an empty list when the frame holds something other than a
 * table (e.g. `<a:graphicData uri=".../diagram">`) so the parent
 * dispatcher can continue without special-casing.
 *
 * **Encoding contract** (consumed by the renderer and by store ops):
 *  - `gridSpan`/`rowSpan` > 1 lives on the merge anchor.
 *  - PPTX covered cells encoded as `<a:tc hMerge="1">` / `<a:tc vMerge="1">`
 *    map to `gridSpan: 0` / `rowSpan: 0` on the covered cell so renderer
 *    and store ops can short-circuit via `isCovered`.
 *  - The table style is baked into cell fills, borders and runs under
 *    whatever `tcPr` / `rPr` say (see `table-style.ts`). `tableStyleId` is
 *    then dropped: on export it would restyle cells edited since. An id we
 *    have no definition for is kept verbatim.
 */
export function parseTable(
  graphicFrame: Element,
  ctx: SlideParseContext,
): SlideElement[] {
  const xfrm = child(graphicFrame, 'xfrm');
  const xfrmFrame = parseXfrm(xfrm, ctx.scale);

  const tbl = descendant(graphicFrame, 'tbl');
  if (!tbl) return [];

  const tblPr = child(tbl, 'tblPr');
  const tableStyleId = tblPr
    ? child(tblPr, 'tableStyleId')?.textContent ?? undefined
    : undefined;

  const gridCols = children(child(tbl, 'tblGrid') ?? tbl, 'gridCol');
  const columnWidths = gridCols.map(
    (g) => (attrInt(g, 'w') ?? 0) * ctx.scale.sx,
  );

  const trs = children(tbl, 'tr');
  const grid = trs.map((tr) => children(tr, 'tc'));
  const styled = resolveTableStyle(
    tblPr,
    grid.map((tcs) => tcs.map(styleSlot)),
    ctx,
  );
  const rows: TableRow[] = trs.map((tr, r) => {
    const height = (attrInt(tr, 'h') ?? 0) * ctx.scale.sy;
    const cells = grid[r].map((tc, c) => parseCell(tc, ctx, styled?.[r][c]));
    return { height, cells };
  });

  // The renderer's frame-sync invariant requires
  // `frame.w == sum(columnWidths)` and `frame.h == sum(row.height)`,
  // so the grid is canonical even when xfrm.ext disagrees by a few EMU
  // (some authoring tools round). Position still comes from xfrm.off.
  const tableW = columnWidths.reduce((a, b) => a + b, 0);
  const tableH = rows.reduce((a, r) => a + r.height, 0);

  // Tables render as multi-draw grids, so drop shadow / reflection are not
  // imported (they'd shadow every border) — the panel routes only alt text
  // here. Alt comes from `<p:nvGraphicFramePr><p:cNvPr descr>`.
  const alt = readAltText(graphicFrame);

  const table: TableElement = {
    id: generateId(),
    type: 'table',
    frame: {
      ...xfrmFrame,
      w: tableW,
      h: tableH,
    },
    data: {
      columnWidths,
      rows,
      ...(tableStyleId && !styled ? { tableStyleId } : {}),
      ...(alt ? { alt } : {}),
    },
  };

  return [table];
}

/** What `resolveTableStyle` needs to know about a cell. */
function styleSlot(tc: Element): TableStyleSlot {
  const tcPr = child(tc, 'tcPr');
  const explicitSides = new Set<CellSide>();
  for (const [side, name] of BORDER_ELEMENTS) {
    const ln = tcPr && child(tcPr, name);
    if (ln && hasFillElement(ln)) explicitSides.add(side);
  }
  return {
    gridSpan: Math.max(attrInt(tc, 'gridSpan') ?? 1, 1),
    rowSpan: Math.max(attrInt(tc, 'rowSpan') ?? 1, 1),
    covered: attrBool(tc, 'hMerge') === true || attrBool(tc, 'vMerge') === true,
    explicitSides,
  };
}

const BORDER_ELEMENTS: ReadonlyArray<readonly [CellSide, string]> = [
  ['left', 'lnL'],
  ['right', 'lnR'],
  ['top', 'lnT'],
  ['bottom', 'lnB'],
];

function parseCell(
  tc: Element,
  ctx: SlideParseContext,
  tableStyle: TableStyleCell | undefined,
): TableCell {
  const tcPr = child(tc, 'tcPr');
  const txBody = child(tc, 'txBody');

  // OOXML covered-cell markers — see TableCell JSDoc for the contract.
  // `hMerge` / `vMerge` translate to `gridSpan: 0` / `rowSpan: 0` so
  // renderer / store ops can short-circuit via `isCovered`.
  const hMerge = attrBool(tc, 'hMerge') === true;
  const vMerge = attrBool(tc, 'vMerge') === true;
  const gridSpanAttr = attrInt(tc, 'gridSpan');
  const rowSpanAttr = attrInt(tc, 'rowSpan');

  let gridSpan: number | undefined;
  if (hMerge) gridSpan = 0;
  else if (gridSpanAttr !== undefined && gridSpanAttr !== 1) gridSpan = gridSpanAttr;

  let rowSpan: number | undefined;
  if (vMerge) rowSpan = 0;
  else if (rowSpanAttr !== undefined && rowSpanAttr !== 1) rowSpan = rowSpanAttr;

  const direction = tcPr && mapTextDirection(attr(tcPr, 'vert'), txBody, ctx.report);
  const body: TextBody = txBody
    ? {
        ...(direction ? { direction } : {}),
        blocks: parseTextBody(txBody, {
          rels: ctx.rels,
          report: ctx.report,
          clrMap: ctx.clrMap,
          ...textInheritance(ctx),
          tableText: tableStyle,
        }),
      }
    : { blocks: [] };

  // Fold bodyPr's anchor into `style.verticalAlign` when tcPr's anchor
  // is absent. Two sources of vertical anchor on a single cell — body
  // and style — diverge when the toolbar writes only style: the
  // renderer reads `body.verticalAnchor ?? defaultVerticalAnchor`, so
  // a body-set anchor would silently override the toolbar's edit. PPTX
  // gives no semantic to having both, so picking one (style) keeps the
  // toolbar authoritative.
  const style = parseCellStyle(tcPr, ctx, tableStyle);
  if (style.verticalAlign === undefined && txBody) {
    const bodyAnchor = detectVerticalAnchor(txBody);
    if (bodyAnchor !== undefined) {
      style.verticalAlign = bodyAnchor;
    }
  }

  return {
    body,
    style,
    ...(gridSpan !== undefined ? { gridSpan } : {}),
    ...(rowSpan !== undefined ? { rowSpan } : {}),
  };
}

const DEFAULT_MARGIN_EMU = { marL: 91_440, marR: 91_440, marT: 45_720, marB: 45_720 } as const;

function parseCellStyle(
  tcPr: Element | undefined,
  ctx: SlideParseContext,
  tableStyle: TableStyleCell | undefined,
): CellStyle {
  const style: CellStyle = {};
  if (tableStyle?.fill && !(tcPr && hasFillElement(tcPr))) style.fill = tableStyle.fill;
  const border: NonNullable<CellStyle['border']> = { ...tableStyle?.border };

  // Absent margins get the OOXML defaults here, at the deck's scale; the
  // renderer's `DEFAULT_CELL_PADDING` is for tables made in the app.
  const margin = (name: keyof typeof DEFAULT_MARGIN_EMU): number =>
    (tcPr && attrInt(tcPr, name)) ?? DEFAULT_MARGIN_EMU[name];
  style.padding = {
    left: margin('marL') * ctx.scale.sx,
    right: margin('marR') * ctx.scale.sx,
    top: margin('marT') * ctx.scale.sy,
    bottom: margin('marB') * ctx.scale.sy,
  };
  if (!tcPr) {
    if (Object.keys(border).length > 0) style.border = border;
    return style;
  }

  // Fill: <a:solidFill> only in v1; gradient / pattern / blip fills
  // imported as a missing fill (clean fall-back rather than a wrong color).
  const solidFill = child(tcPr, 'solidFill');
  if (solidFill) {
    const color = parseColorFromContainer(solidFill, ctx.clrMap);
    if (color && !isInvisible(color)) {
      style.fill = color;
    }
  }

  // Vertical anchor: <a:tcPr anchor="t|ctr|b">.
  const anchorAttr = attr(tcPr, 'anchor');
  const vAlign = mapAnchor(anchorAttr);
  if (vAlign) style.verticalAlign = vAlign;

  // Per-side borders: lnL/lnR/lnT/lnB. The table style leaves out every
  // side these decide, so the two never compete.
  for (const [side, name] of BORDER_ELEMENTS) {
    const line = parseCellBorder(child(tcPr, name), ctx);
    if (line) border[side] = line;
  }
  if (Object.keys(border).length > 0) style.border = border;

  return style;
}

function parseCellBorder(
  ln: Element | undefined,
  ctx: SlideParseContext,
): CellBorder | undefined {
  if (!ln) return undefined;
  const solid = child(ln, 'solidFill');
  if (!solid) return undefined;
  const color = parseColorFromContainer(solid, ctx.clrMap);
  if (!color) return undefined;
  // `<a:alpha val="0"/>` on a border color means the side is
  // intentionally invisible (PowerPoint writers use this to draw an
  // unstyled-looking table without dropping the four `<a:lnX>`
  // elements). Treat it as no border on that side.
  if (isInvisible(color)) return undefined;
  const wEmu = attrInt(ln, 'w');
  const width = wEmu != null ? emuToStrokePx(wEmu, ctx.scale) : 1;
  return { color, width };
}

function mapAnchor(a: string | undefined): VerticalAnchorMode | undefined {
  if (a === 't') return 'top';
  if (a === 'ctr') return 'middle';
  if (a === 'b') return 'bottom';
  return undefined;
}

function isInvisible(color: ThemeColor): boolean {
  return 'alpha' in color && color.alpha === 0;
}
