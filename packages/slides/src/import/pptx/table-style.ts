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
 * Definitions come from `ppt/tableStyles.xml`; PowerPoint may leave its
 * built-in ones out of that file, so they are generated here.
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
  const style = findStyle(tblPr, ctx);
  if (!style) return undefined;

  const flag = (name: string): boolean =>
    tblPr !== undefined && attrBool(tblPr, name) === true;
  // The pictures of an inline style are the slide's.
  const images =
    tblPr && style.parentNode === tblPr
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
        // Without a fill the cell shows the table's background behind it.
        if (part.fill !== undefined) fill = part.fill ?? background;
        if (part.color) cell.color = part.color;
        if (part.bold !== undefined) cell.bold = part.bold;
        if (part.italic !== undefined) cell.italic = part.italic;
        if (part.threeD) cell.threeD = part.threeD;
      }
      if (fill) cell.fill = fill;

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

function findStyle(tblPr: Element | undefined, ctx: SlideParseContext): Element | undefined {
  const inline = tblPr && child(tblPr, 'tableStyle');
  if (inline) return inline;
  // PowerPoint draws a table that names no style as "No Style, Table Grid".
  const named = tblPr && child(tblPr, 'tableStyleId')?.textContent?.trim();
  if (!named && ctx.ownExport) return undefined;
  const id = named ? named.toUpperCase() : TABLE_GRID;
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

type Family =
  | 'noGrid' | 'grid' | 'themed1' | 'themed2'
  | 'light1' | 'light2' | 'light3'
  | 'medium1' | 'medium2' | 'medium3' | 'medium4' | 'dark2';

/** "No Style, Table Grid". */
const TABLE_GRID = '5940675A-B579-460E-94D1-54222C63F5DA';

/**
 * Style ids per family: the neutral variant first, then accents 1 to 6. The
 * themed styles have no neutral one, and Dark Style 2 pairs its accents. Dark
 * Style 1 is missing: we have no file that spells it out.
 */
const BUILT_IN_IDS: Record<Family, readonly string[]> = {
  noGrid: ['2D5ABB26-0587-4C30-8999-92F81FD0307C'],
  grid: [TABLE_GRID],
  themed1: [
    '',
    '3C2FFA5D-87B4-456A-9821-1D502468CF0F',
    '284E427A-3D55-4303-BF80-6455036E1DE7',
    '69C7853C-536D-4A76-A0AE-DD22124D55A5',
    '775DCB02-9BB8-47FD-8907-85C794F793BA',
    '35758FB7-9AC5-4552-8A53-C91805E547FA',
    '08FB837D-C827-4EFA-A057-4D05807E0F7C',
  ],
  themed2: [
    '',
    'D113A9D2-9D6B-4929-AA2D-F23B5EE8CBE7',
    '18603FDC-E32A-4AB5-989C-0864C3EAD2B8',
    '306799F8-075E-4A3A-A7F6-7FBC6576F1A4',
    'E269D01E-BC32-4049-B463-5C60D7B0CCD2',
    '327F97BB-C833-4FB7-BDE5-3F7075034690',
    '638B1855-1B75-4FBE-930C-398BA8C253C6',
  ],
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
  light3: [
    '616DA210-FB5B-4158-B5E0-FEB733F419BA',
    'BC89EF96-8CEA-46FF-86C4-4CE0E7609802',
    '5DA37D80-6434-44D0-A028-1B22A696006F',
    '8799B23B-EC83-4686-B30A-512413B5E67A',
    'ED083AE6-46FA-4A59-8FB0-9F97EB10719F',
    'BDBED569-4797-4DF1-A0F4-6AAB3CD982D8',
    'E8B1032C-EA38-4F05-BA0D-38AFFFC7BED3',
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
  medium3: [
    '8EC20E35-A176-4012-BC5E-935CFFF8708E',
    '6E25E649-3F16-4E02-A733-19D2CDBF48F0',
    '85BE263C-DBD7-4A20-BB59-AAB30ACAA65A',
    'EB344D84-9AFB-497E-A393-DC336BA19D2E',
    'EB9631B5-78F2-41C9-869B-9F39066F8104',
    '74C1A8A3-306A-4EB7-A6B1-4F7E0EB9C5D6',
    '2A488322-F2BA-4B5B-9748-0D474271808F',
  ],
  medium4: [
    'D7AC3CCA-C797-4891-BE02-D94E43425B78',
    '69CF1AB2-1976-4502-BF36-3FF5EA218861',
    '8A107856-5554-42FB-B03E-39F5DBC370BA',
    '0505E3EF-67EA-436B-97B2-0124C06EBD24',
    'C4B1156A-380E-4F78-BDF5-A606A8083BF9',
    '22838BEF-8BB2-4498-84A7-C5851F593DF1',
    '16D9F66E-5EB9-4882-86FB-DCBF35E3C3E4',
  ],
  dark2: [
    '5202B0CA-FC54-4496-8BCA-5EF66A818D29',
    '0660B408-B3CF-4A94-85FC-2B1E0A45F4A2',
    '',
    '91EBBBCC-DAD2-459C-BE2E-F6DE35CF9A28',
    '',
    '46F890A9-2807-4EBB-B81D-B2AA78EC7F39',
  ],
};

const builtInCache = new Map<string, Element | undefined>();

function builtInStyle(id: string): Element | undefined {
  if (!builtInCache.has(id)) {
    const guid = id.replace(/[{}]/g, '');
    let style: Element | undefined;
    for (const [family, ids] of Object.entries(BUILT_IN_IDS) as [Family, readonly string[]][]) {
      const variant = guid ? ids.indexOf(guid) : -1;
      if (variant < 0) continue;
      const base = variant === 0 ? 'dk1' : `accent${variant}`;
      const second = variant === 0 ? 'dk1' : `accent${variant + 1}`;
      style = parseXml(
        `<a:tblStyle xmlns:a="${NS.A}">${builtInParts(family, base, second)}</a:tblStyle>`,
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
/** The double rule above a total row. */
const totalXml = (color: string): string =>
  `<a:top><a:ln w="50800" cmpd="dbl">${solidXml(color)}</a:ln></a:top>`;
/** Lines in the theme's own widths. */
const themeLinesXml = (sides: readonly BorderKey[], idx: number, color: string, mod = ''): string =>
  sides
    .map((s) => `<a:${s}><a:lnRef idx="${idx}"><a:schemeClr val="${color}">${mod}</a:schemeClr></a:lnRef></a:${s}>`)
    .join('');
const noLinesXml = (sides: readonly BorderKey[]): string =>
  sides.map((s) => `<a:${s}><a:ln><a:noFill/></a:ln></a:${s}>`).join('');
const backgroundXml = (idx: number, color: string): string =>
  `<a:tblBg><a:fillRef idx="${idx}"><a:schemeClr val="${color}"/></a:fillRef></a:tblBg>`;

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

/** The parts of a built-in family, as PowerPoint writes them into a file. */
function builtInParts(family: Family, base: string, second: string): string {
  switch (family) {
    case 'themed1':
      return (
        backgroundXml(2, base) +
        partXml(['wholeTbl'], { text: 'dk1', lines: themeLinesXml(ALL, 1, base) }) +
        partXml(['band1H'], { fill: solidXml(base, alphaXml(40)) }) +
        partXml(['band1V'], {
          lines: themeLinesXml(['top', 'bottom'], 1, base),
          fill: solidXml(base, alphaXml(40)),
        }) +
        partXml(['lastCol'], {
          bold: true,
          lines:
            themeLinesXml(['left'], 2, base) +
            themeLinesXml(['right', 'top', 'bottom', 'insideH'], 1, base) +
            noLinesXml(['insideV']),
        }) +
        partXml(['firstCol'], {
          bold: true,
          lines:
            themeLinesXml(['right'], 2, base) +
            themeLinesXml(['left', 'top', 'bottom', 'insideH'], 1, base) +
            noLinesXml(['insideV']),
        }) +
        partXml(['lastRow'], {
          bold: true,
          lines:
            themeLinesXml(['left', 'right'], 1, base) +
            themeLinesXml(['top', 'bottom'], 2, base) +
            noLinesXml(['insideH', 'insideV']),
          fill: '<a:noFill/>',
        }) +
        partXml(['firstRow'], {
          bold: true,
          text: 'lt1',
          lines:
            themeLinesXml(['left', 'right', 'top'], 1, base) +
            themeLinesXml(['bottom'], 2, 'lt1') +
            noLinesXml(['insideH', 'insideV']),
          fill: solidXml(base),
        })
      );
    case 'themed2':
      return (
        backgroundXml(3, base) +
        partXml(['wholeTbl'], { text: 'lt1', lines: themeLinesXml(OUTER, 1, base, tintXml(50)) }) +
        partXml(BANDS, { fill: solidXml('lt1', alphaXml(20)) }) +
        partXml(['lastCol'], { bold: true, lines: themeLinesXml(['left'], 2, 'lt1') }) +
        partXml(['firstCol'], { bold: true, lines: themeLinesXml(['right'], 2, 'lt1') }) +
        partXml(['lastRow'], { bold: true, lines: themeLinesXml(['top'], 2, 'lt1'), fill: '<a:noFill/>' }) +
        partXml(['seCell'], { lines: noLinesXml(['left', 'top']) }) +
        partXml(['swCell'], { lines: noLinesXml(['right', 'top']) }) +
        partXml(['firstRow'], { bold: true, lines: themeLinesXml(['bottom'], 3, 'lt1'), fill: '<a:noFill/>' }) +
        partXml(['neCell'], { lines: noLinesXml(['bottom']) })
      );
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
        partXml(['wholeTbl'], { text: 'tx1', lines: themeLinesXml(OUTER, 1, base) }) +
        partXml(['band1H'], { lines: themeLinesXml(['top', 'bottom'], 1, base) }) +
        partXml(['band1V', 'band2V'], { lines: themeLinesXml(['left', 'right'], 1, base) }) +
        partXml(COLS, { bold: true }) +
        partXml(['firstRow'], { bold: true, text: 'bg1', fill: solidXml(base) }) +
        partXml(['lastRow'], { bold: true, lines: totalXml(base) })
      );
    case 'light3':
      return (
        partXml(['wholeTbl'], { text: 'tx1', lines: linesXml(ALL, base) }) +
        partXml(BANDS, { fill: solidXml(base, alphaXml(20)) }) +
        partXml(COLS, { bold: true }) +
        partXml(['firstRow'], { bold: true, lines: linesXml(['bottom'], base, 25400), fill: '<a:noFill/>' }) +
        partXml(['lastRow'], { bold: true, lines: totalXml(base), fill: '<a:noFill/>' })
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
        partXml(['lastRow'], { bold: true, lines: totalXml(base), fill: solidXml('lt1') })
      );
    case 'medium3':
      return (
        partXml(['wholeTbl'], {
          text: 'dk1',
          lines: linesXml(['top', 'bottom'], 'dk1', 25400),
          fill: solidXml('lt1'),
        }) +
        partXml(BANDS, { fill: solidXml('dk1', tintXml(20)) }) +
        partXml(COLS, { bold: true, text: 'lt1', fill: solidXml(base) }) +
        partXml(['lastRow'], { bold: true, lines: totalXml('dk1'), fill: solidXml('lt1') }) +
        partXml(['seCell', 'swCell'], { bold: true, text: 'dk1' }) +
        partXml(['firstRow'], {
          bold: true,
          text: 'lt1',
          lines: linesXml(['bottom'], 'dk1', 25400),
          fill: solidXml(base),
        })
      );
    case 'medium4':
      return (
        partXml(['wholeTbl'], {
          text: 'dk1',
          lines: linesXml(ALL, base),
          fill: solidXml(base, tintXml(20)),
        }) +
        partXml(BANDS, { fill: solidXml(base, tintXml(40)) }) +
        partXml(COLS, { bold: true }) +
        partXml(['lastRow'], {
          bold: true,
          lines: linesXml(['top'], base, 25400),
          fill: solidXml(base, tintXml(20)),
        }) +
        partXml(['firstRow'], { bold: true, fill: solidXml(base, tintXml(20)) })
      );
    case 'dark2':
      return (
        partXml(['wholeTbl'], { text: 'dk1', fill: solidXml(base, tintXml(20)) }) +
        partXml(BANDS, { fill: solidXml(base, tintXml(40)) }) +
        partXml(COLS, { bold: true }) +
        partXml(['lastRow'], {
          bold: true,
          lines: totalXml('dk1'),
          fill: solidXml(base, tintXml(20)),
        }) +
        partXml(['firstRow'], { bold: true, text: 'lt1', fill: solidXml(second) })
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
