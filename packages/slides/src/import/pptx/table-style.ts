import type { CellBorder } from '../../model/element';
import type { PaintedColor, ThemeColor } from '../../model/theme';
import type { ThreeD } from '../../model/three-d';
import { parseColorFromContainer } from './color';
import { parseCellThreeD } from './effects';
import { emuToStrokePx } from './geometry';
import type { ImageParseContext } from './image';
import {
  COMPOUND_LINES,
  imageContext,
  parseCellFill,
  parseDash,
  parsePaintedColor,
  styleLineWidthEmu,
  type SlideParseContext,
} from './shape';
import { styledFill } from './style-matrix';
import { attr, attrBool, attrInt, child, children, NS, parseXml } from './xml';

/**
 * PPTX table styles, resolved per cell so `table.ts` can bake them.
 *
 * A style is a set of parts (whole table, bands, first/last row and column,
 * corners) switched on by `<a:tblPr>` flags and layered over each other.
 * Definitions come from `ppt/tableStyles.xml`; PowerPoint leaves its built-in
 * ones out of that file, so the common families are generated here.
 */

export type CellSide = 'left' | 'right' | 'top' | 'bottom';
export type CellDiagonal = 'tlToBr' | 'blToTr';
/** Every border a cell can have. */
export type BorderSlot = CellSide | CellDiagonal;

/** `<a:tblStyle>` elements by upper-case style id. */
export type TableStyleMap = ReadonlyMap<string, Element>;

/** What the table style gives one cell, before its own `tcPr` / `rPr`. */
export interface TableStyleCell {
  fill?: PaintedColor;
  border: Partial<Record<BorderSlot, CellBorder>>;
  color?: ThemeColor;
  bold?: boolean;
  italic?: boolean;
  threeD?: ThreeD;
}

/** One `<a:tc>` as the style layering sees it. */
export interface TableStyleSlot {
  /** Extent of the cell; 1 when unmerged. */
  gridSpan: number;
  rowSpan: number;
  /** Swallowed by another cell's span. */
  covered: boolean;
  /** Borders the cell's own `tcPr` decides, `noFill` included. */
  explicitSides: ReadonlySet<BorderSlot>;
}

type BorderKey = BorderSlot | 'insideH' | 'insideV';

/** `null` = the part turns it off; absent = the part says nothing. */
interface StylePart {
  fill?: PaintedColor | null;
  borders: Partial<Record<BorderKey, CellBorder | null>>;
  color?: ThemeColor;
  bold?: boolean;
  italic?: boolean;
  threeD?: ThreeD;
}

/** A part that applies to a cell, with the grid range it covers. */
interface Layer {
  part: StylePart;
  rank: number;
  r0: number;
  r1: number;
  c0: number;
  c1: number;
}

export function parseTableStyleList(xml: string): TableStyleMap {
  const out = new Map<string, Element>();
  for (const style of children(parseXml(xml).documentElement, 'tblStyle')) {
    const id = attr(style, 'styleId');
    if (id) out.set(id.trim().toUpperCase(), style);
  }
  return out;
}

/**
 * Resolve the table's style for every cell, or `undefined` when it names no
 * style we have a definition for.
 */
export async function resolveTableStyle(
  tblPr: Element | undefined,
  slots: ReadonlyArray<ReadonlyArray<TableStyleSlot>>,
  ctx: SlideParseContext,
): Promise<TableStyleCell[][] | undefined> {
  const style = tblPr && findStyle(tblPr, ctx);
  if (!style) return undefined;

  const flag = (name: string): boolean => attrBool(tblPr, name) === true;
  // The pictures of an inline style are the slide's.
  const images =
    style.parentNode === tblPr
      ? imageContext(ctx)
      : (ctx.tableStyleImages ?? { ...imageContext(ctx), rels: new Map() });
  const parts = new Map<string, StylePart>();
  for (const name of PART_ORDER) {
    const el = SWITCHES[name]?.every(flag) === false ? undefined : child(style, name);
    if (el) parts.set(name, await parsePart(el, ctx, images));
  }

  const lastR = slots.length - 1;
  const lastC = slots.reduce((max, row) => Math.max(max, row.length), 0) - 1;
  const firstRow = flag('firstRow');
  const lastRow = flag('lastRow');
  const firstCol = flag('firstCol');
  const lastCol = flag('lastCol');
  const bandRow = flag('bandRow');
  const bandCol = flag('bandCol');
  const tblBg = child(style, 'tblBg');
  const background = tblBg && (await parseFill(tblBg, ctx, images));

  /** Applicable parts, weakest first. */
  const layersAt = (r: number, c: number): Layer[] => {
    const out: Layer[] = [];
    const add = (name: string, r0: number, r1: number, c0: number, c1: number): void => {
      const part = parts.get(name);
      if (part) out.push({ part, rank: PART_ORDER.indexOf(name), r0, r1, c0, c1 });
    };
    const inFirstRow = firstRow && r === 0;
    const inLastRow = lastRow && r === lastR;
    const inFirstCol = firstCol && c === 0;
    const inLastCol = lastCol && c === lastC;
    add('wholeTbl', 0, lastR, 0, lastC);
    if (bandCol && !inFirstCol && !inLastCol) {
      add((c - (firstCol ? 1 : 0)) % 2 === 0 ? 'band1V' : 'band2V', 0, lastR, c, c);
    }
    if (bandRow && !inFirstRow && !inLastRow) {
      add((r - (firstRow ? 1 : 0)) % 2 === 0 ? 'band1H' : 'band2H', r, r, 0, lastC);
    }
    if (inFirstCol) add('firstCol', 0, lastR, c, c);
    if (inLastCol) add('lastCol', 0, lastR, c, c);
    if (inFirstRow) add('firstRow', r, r, 0, lastC);
    if (inLastRow) add('lastRow', r, r, 0, lastC);
    if (inFirstRow && inFirstCol) add('nwCell', r, r, c, c);
    if (inFirstRow && inLastCol) add('neCell', r, r, c, c);
    if (inLastRow && inFirstCol) add('swCell', r, r, c, c);
    if (inLastRow && inLastCol) add('seCell', r, r, c, c);
    return out;
  };

  const layers = slots.map((row, r) => row.map((_, c) => layersAt(r, c)));
  const owner = ownerGrid(slots);

  /** The strongest border the style puts on one side of a cell. */
  const sideOf = (r: number, c: number, side: CellSide) => {
    const slot = slots[r][c];
    for (const l of [...layers[r][c]].reverse()) {
      const outer =
        side === 'top' ? r <= l.r0
        : side === 'bottom' ? r + slot.rowSpan - 1 >= l.r1
        : side === 'left' ? c <= l.c0
        : c + slot.gridSpan - 1 >= l.c1;
      const key = outer ? side : side === 'top' || side === 'bottom' ? 'insideH' : 'insideV';
      const line = l.part.borders[key];
      if (line !== undefined) return { line, rank: l.rank };
    }
    return undefined;
  };

  return slots.map((row, r) =>
    row.map((slot, c) => {
      const cell: TableStyleCell = { border: {} };
      if (slot.covered) return cell;

      let fill: PaintedColor | null | undefined = background;
      for (const { part } of layers[r][c]) {
        if (part.fill !== undefined) fill = part.fill;
        if (part.color) cell.color = part.color;
        if (part.bold !== undefined) cell.bold = part.bold;
        if (part.italic !== undefined) cell.italic = part.italic;
        if (part.threeD) cell.threeD = part.threeD;
      }
      if (fill) cell.fill = fill;
      // Unset text already follows the theme's text colour.
      if (cell.color && isPlainTextRole(cell.color)) delete cell.color;

      // Two cells meet at an inner edge and the renderer paints the heavier
      // of their borders, so both must agree on it: an explicit border on
      // either side drops the style's, otherwise the stronger part wins.
      for (const side of ['left', 'right', 'top', 'bottom'] as const) {
        if (slot.explicitSides.has(side)) continue;
        const facing = owner(
          side === 'top' ? r - 1 : side === 'bottom' ? r + slot.rowSpan : r,
          side === 'left' ? c - 1 : side === 'right' ? c + slot.gridSpan : c,
        );
        let edge = sideOf(r, c, side);
        if (facing) {
          const back = OPPOSITE[side];
          if (slots[facing.r][facing.c].explicitSides.has(back)) continue;
          const other = sideOf(facing.r, facing.c, back);
          if (other && (!edge || other.rank > edge.rank)) edge = other;
        }
        if (edge?.line) cell.border[side] = { ...edge.line };
      }
      // A diagonal belongs to its cell alone: the strongest part that has one.
      for (const key of ['tlToBr', 'blToTr'] as const) {
        if (slot.explicitSides.has(key)) continue;
        const lines = layers[r][c].map((l) => l.part.borders[key]).filter((l) => l !== undefined);
        const line = lines[lines.length - 1];
        if (line) cell.border[key] = { ...line };
      }
      return cell;
    }),
  );
}

/** Style parts, weakest first: one scale, so two cells can compare theirs. */
const PART_ORDER = [
  'wholeTbl', 'band1V', 'band2V', 'band1H', 'band2H', 'firstCol', 'lastCol',
  'firstRow', 'lastRow', 'nwCell', 'neCell', 'swCell', 'seCell',
];

/** The `<a:tblPr>` flags a part needs, so that an unused one loads nothing. */
const SWITCHES: Record<string, readonly string[]> = {
  band1V: ['bandCol'], band2V: ['bandCol'], band1H: ['bandRow'], band2H: ['bandRow'],
  firstCol: ['firstCol'], lastCol: ['lastCol'], firstRow: ['firstRow'], lastRow: ['lastRow'],
  nwCell: ['firstRow', 'firstCol'], neCell: ['firstRow', 'lastCol'],
  swCell: ['lastRow', 'firstCol'], seCell: ['lastRow', 'lastCol'],
};

const OPPOSITE: Record<CellSide, CellSide> = {
  left: 'right',
  right: 'left',
  top: 'bottom',
  bottom: 'top',
};

/** Maps a grid position to the cell that occupies it, through merges. */
function ownerGrid(slots: ReadonlyArray<ReadonlyArray<TableStyleSlot>>) {
  const grid = new Map<string, { r: number; c: number }>();
  slots.forEach((row, r) =>
    row.forEach((slot, c) => {
      if (slot.covered) return;
      const rEnd = Math.min(r + slot.rowSpan, slots.length);
      const cEnd = Math.min(c + slot.gridSpan, row.length);
      for (let i = r; i < rEnd; i++) {
        for (let j = c; j < cEnd; j++) grid.set(`${i}:${j}`, { r, c });
      }
    }),
  );
  return (r: number, c: number) => grid.get(`${r}:${c}`);
}

function isPlainTextRole(color: ThemeColor): boolean {
  return color.kind === 'role' && color.role === 'text' && Object.keys(color).length === 2;
}

function findStyle(tblPr: Element, ctx: SlideParseContext): Element | undefined {
  const inline = child(tblPr, 'tableStyle');
  if (inline) return inline;
  const id = child(tblPr, 'tableStyleId')?.textContent?.trim().toUpperCase();
  if (!id) return undefined;
  return ctx.tableStyles?.get(id) ?? builtInStyle(id);
}

/** `<a:tcBdr>` children; the diagonals are named by their corners. */
const BORDER_ELEMENTS: ReadonlyArray<readonly [BorderKey, string]> = [
  ['left', 'left'], ['right', 'right'], ['top', 'top'], ['bottom', 'bottom'],
  ['insideH', 'insideH'], ['insideV', 'insideV'],
  ['tlToBr', 'tl2br'], ['blToTr', 'tr2bl'],
];

async function parsePart(
  el: Element,
  ctx: SlideParseContext,
  images: ImageParseContext,
): Promise<StylePart> {
  const part: StylePart = { borders: {} };

  const tx = child(el, 'tcTxStyle');
  if (tx) {
    part.bold = parseOnOff(attr(tx, 'b'));
    part.italic = parseOnOff(attr(tx, 'i'));
    const fontRef = child(tx, 'fontRef');
    part.color =
      parseColorFromContainer(tx, ctx.clrMap) ??
      (fontRef && parseColorFromContainer(fontRef, ctx.clrMap));
  }

  const tcStyle = child(el, 'tcStyle');
  if (!tcStyle) return part;
  part.threeD = parseCellThreeD(tcStyle, ctx.scale);
  part.fill = await parseFill(tcStyle, ctx, images);
  const tcBdr = child(tcStyle, 'tcBdr');
  if (tcBdr) {
    for (const [key, name] of BORDER_ELEMENTS) {
      const side = child(tcBdr, name);
      if (side) part.borders[key] = parseBorder(side, ctx);
    }
  }
  return part;
}

/** `ST_OnOffStyleType`; `def` leaves the choice to the weaker part. */
function parseOnOff(v: string | undefined): boolean | undefined {
  return v === 'on' ? true : v === 'off' ? false : undefined;
}

/** `<a:fill>`, or `<a:fillRef>` into the theme's fill styles. */
async function parseFill(
  host: Element,
  ctx: SlideParseContext,
  images: ImageParseContext,
): Promise<PaintedColor | null | undefined> {
  const fill = child(host, 'fill');
  if (fill) return child(fill, 'noFill') ? null : parseCellFill(fill, ctx, images);
  const ref = child(host, 'fillRef');
  if (!ref) return undefined;
  if (attrInt(ref, 'idx') === 0) return null;
  const color = parseColorFromContainer(ref, ctx.clrMap);
  const styled = styledFill(ref, ctx.fillStyles);
  return styled && child(styled, 'blipFill') && ctx.fillStyles
    ? parseCellFill(styled, ctx, ctx.fillStyles.imageCtx, undefined, color)
    : color;
}

function parseBorder(side: Element, ctx: SlideParseContext): CellBorder | null | undefined {
  const ln = child(side, 'ln');
  if (ln) {
    if (child(ln, 'noFill')) return null;
    const color = parsePaintedColor(ln, ctx);
    if (!color) return undefined;
    const compound = COMPOUND_LINES.get(attr(ln, 'cmpd') ?? '');
    const width = emuToStrokePx(attrInt(ln, 'w') ?? 9525, ctx.scale);
    return { color, width, ...parseDash(ln), ...(compound && { compound }) };
  }
  const ref = child(side, 'lnRef');
  if (!ref) return undefined;
  const idx = attrInt(ref, 'idx') ?? 0;
  if (idx < 1) return null;
  const color = parseColorFromContainer(ref, ctx.clrMap);
  return color && { color, width: emuToStrokePx(styleLineWidthEmu(idx, ctx), ctx.scale) };
}

// --- Built-in styles --------------------------------------------------------

type Family = 'noGrid' | 'grid' | 'light1' | 'light2' | 'medium1' | 'medium2';

/** Style ids per family: the neutral variant first, then accents 1 to 6. */
const BUILT_IN_IDS: Record<Family, readonly string[]> = {
  noGrid: ['2D5ABB26-0587-4C30-8999-92F81FD0307C'],
  grid: ['5940675A-B579-460E-94D1-54222C63F5DA'],
  light1: [
    '9D7B26C5-4107-4FEC-AEDC-1716B250A1EF',
    '3B4B98B0-60AC-42C2-AFA5-B58CD77FA1E5',
    '0E3FDE45-AF77-4B5C-9715-49D594BDF05E',
    'C083E6E3-FA7D-4D7B-A595-EF9225AFEA82',
    'D27102A9-8310-4765-A935-A1911B00CA55',
    '5FD0F851-EC5A-4D38-B0AD-8093EC10F338',
    '68D230F3-CF80-4859-8CE7-A43EE81993B5',
  ],
  light2: [
    '7E9639D4-E3E2-4D34-9284-5A2195B3D0D7',
    '69012ECD-51FC-41F1-AA8D-1B2483CD663E',
    '72833802-FEF1-4C79-8D5D-14CF1EAF98D9',
    'F2DE63D5-997A-4646-A377-4702673A728D',
    '17292A2E-F333-43FB-9621-5CBBE7FDCDCB',
    '5A111915-BE36-4E01-A7E5-04B1672EAD32',
    '912C8C85-51F0-491E-9774-3900AFEF0FD7',
  ],
  medium1: [
    '793D81CF-94F2-401A-BA57-92F5A7B2D0C5',
    'B301B821-A1FF-4177-AEE7-76D212191A09',
    '9DCAF9ED-07DC-4A11-8D7F-57B35C25682E',
    '1FECB4D8-DB02-4DC6-A0A2-4F2EBAE1DC90',
    '1E171933-4619-4E11-9A3F-F7608DF75F80',
    'FABFCF23-3B69-468F-B69F-88F6DE6A72F2',
    '10A1B5D5-9B99-4C35-A422-299274C87663',
  ],
  medium2: [
    '073A0DAA-6AF3-43AB-8588-CEC1D06C72B9',
    '5C22544A-7EE6-4342-B048-85BDC9FD1C3A',
    '21E4AEA4-8DFA-4A89-87EB-49C32662AFE0',
    'F5AB1C69-6EDB-4FF4-983F-18BD219EF322',
    '00A15C55-8517-42AA-B614-E9B94910E393',
    '7DF18680-E054-41AD-8BC1-D1AEF772440D',
    '93296810-A885-4BE3-A3E7-6D5BEEA58F35',
  ],
};

const builtInCache = new Map<string, Element | undefined>();

function builtInStyle(id: string): Element | undefined {
  if (!builtInCache.has(id)) {
    const guid = id.replace(/[{}]/g, '');
    let style: Element | undefined;
    for (const [family, ids] of Object.entries(BUILT_IN_IDS) as [Family, readonly string[]][]) {
      const variant = ids.indexOf(guid);
      if (variant < 0) continue;
      const base = variant === 0 ? 'dk1' : `accent${variant}`;
      style = parseXml(
        `<a:tblStyle xmlns:a="${NS.A}">${builtInParts(family, base)}</a:tblStyle>`,
      ).documentElement;
    }
    if (!style) return undefined;
    builtInCache.set(id, style);
  }
  return builtInCache.get(id);
}

const solidXml = (color: string, mod = ''): string =>
  `<a:solidFill><a:schemeClr val="${color}">${mod}</a:schemeClr></a:solidFill>`;
const tintXml = (percent: number): string => `<a:tint val="${percent * 1000}"/>`;
const alphaXml = (percent: number): string => `<a:alpha val="${percent * 1000}"/>`;
const linesXml = (sides: readonly BorderKey[], color: string, w = 12700): string =>
  sides.map((s) => `<a:${s}><a:ln w="${w}">${solidXml(color)}</a:ln></a:${s}>`).join('');

function partXml(
  names: readonly string[],
  opts: { text?: string; bold?: boolean; lines?: string; fill?: string },
): string {
  const text =
    opts.text || opts.bold
      ? `<a:tcTxStyle${opts.bold ? ' b="on"' : ''}>${opts.text ? `<a:schemeClr val="${opts.text}"/>` : ''}</a:tcTxStyle>`
      : '';
  const fill = opts.fill ? `<a:fill>${opts.fill}</a:fill>` : '';
  return names
    .map((n) => `<a:${n}>${text}<a:tcStyle><a:tcBdr>${opts.lines ?? ''}</a:tcBdr>${fill}</a:tcStyle></a:${n}>`)
    .join('');
}

const OUTER: readonly BorderKey[] = ['left', 'right', 'top', 'bottom'];
const ALL: readonly BorderKey[] = [...OUTER, 'insideH', 'insideV'];
const BANDS = ['band1H', 'band1V'];
const COLS = ['firstCol', 'lastCol'];

/**
 * The parts of a built-in family in its base colour. PowerPoint rules off a
 * light or medium total row with a double line; a cell border is single here.
 */
function builtInParts(family: Family, base: string): string {
  switch (family) {
    case 'noGrid':
      return partXml(['wholeTbl'], { text: 'tx1' });
    case 'grid':
      return partXml(['wholeTbl'], { text: 'tx1', lines: linesXml(ALL, 'tx1') });
    case 'light1':
      return (
        partXml(['wholeTbl'], { text: 'tx1', lines: linesXml(['top', 'bottom'], base) }) +
        partXml(BANDS, { fill: solidXml(base, alphaXml(20)) }) +
        partXml(COLS, { bold: true }) +
        partXml(['firstRow'], { bold: true, lines: linesXml(['bottom'], base) }) +
        partXml(['lastRow'], { bold: true, lines: linesXml(['top'], base) })
      );
    case 'light2':
      return (
        partXml(['wholeTbl'], { text: 'tx1', lines: linesXml(OUTER, base) }) +
        partXml(['band1H'], { lines: linesXml(['top', 'bottom'], base) }) +
        partXml(['band1V', 'band2V'], { lines: linesXml(['left', 'right'], base) }) +
        partXml(COLS, { bold: true }) +
        partXml(['firstRow'], { bold: true, text: 'bg1', fill: solidXml(base) }) +
        partXml(['lastRow'], { bold: true, lines: linesXml(['top'], base) })
      );
    case 'medium1':
      return (
        partXml(['wholeTbl'], {
          text: 'dk1',
          lines: linesXml([...OUTER, 'insideH'], base),
          fill: solidXml('lt1'),
        }) +
        partXml(BANDS, { fill: solidXml(base, tintXml(20)) }) +
        partXml(COLS, { bold: true }) +
        partXml(['firstRow'], { bold: true, text: 'lt1', fill: solidXml(base) }) +
        partXml(['lastRow'], { bold: true, lines: linesXml(['top'], base), fill: solidXml('lt1') })
      );
    case 'medium2':
      return (
        partXml(['wholeTbl'], {
          text: 'dk1',
          lines: linesXml(ALL, 'lt1'),
          fill: solidXml(base, tintXml(20)),
        }) +
        partXml(BANDS, { fill: solidXml(base, tintXml(40)) }) +
        partXml(COLS, { bold: true, text: 'lt1', fill: solidXml(base) }) +
        partXml(['firstRow'], {
          bold: true,
          text: 'lt1',
          lines: linesXml(['bottom'], 'lt1', 38100),
          fill: solidXml(base),
        }) +
        partXml(['lastRow'], {
          bold: true,
          text: 'lt1',
          lines: linesXml(['top'], 'lt1', 38100),
          fill: solidXml(base),
        })
      );
  }
}
