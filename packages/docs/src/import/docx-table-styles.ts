/**
 * Conditional formats of a table style (`w:tblStylePr`): what it adds to the
 * header row, the first column, every other row and so on (ECMA-376 §17.7.6).
 * They are resolved cell by cell at import, into plain cell and run styles.
 */
import type { BorderStyle } from '../model/types.js';
import { cellMargins, mapTableBorders, mapTableCellProperties, type CellMargins, type TableLevelBorders } from './docx-style-map.js';
import type { DocxStyles } from './docx-styles.js';
import { childNamed, childVal, intOr, wAttr } from './docx-xml.js';

/** The parts of a table a style can format, each on top of those before it. */
const PARTS = [
  'wholeTable', 'band1Vert', 'band2Vert', 'band1Horz', 'band2Horz',
  'lastCol', 'firstCol', 'lastRow', 'firstRow', 'swCell', 'seCell', 'neCell', 'nwCell',
] as const;
export type TablePart = (typeof PARTS)[number];

/** `w:tblLook` attribute, or bit of its older `w:val`, per option. */
const LOOK_BITS = {
  firstRow: 0x20, lastRow: 0x40, firstColumn: 0x80, lastColumn: 0x100, noHBand: 0x200, noVBand: 0x400,
} as const;
type TableLook = Record<keyof typeof LOOK_BITS, boolean>;

/** Which of its style's parts a table uses. `w:cnfStyle` only repeats the outcome. */
function tableLook(tblPr: Element | null): TableLook {
  const el = childNamed(tblPr, 'tblLook');
  const names = Object.keys(LOOK_BITS) as (keyof TableLook)[];
  const named = names.some((name) => wAttr(el, name) !== null);
  const bits = parseInt(wAttr(el, 'val') ?? '', 16) || 0;
  const isSet = (name: keyof TableLook) =>
    (named ? ['1', 'true', 'on'].includes(wAttr(el, name) ?? '') : (bits & LOOK_BITS[name]) !== 0);
  return Object.fromEntries(names.map((name) => [name, isSet(name)])) as TableLook;
}

/** Where a cell is: its grid place, and whether it opens or closes its row. */
export interface CellPlace {
  row: number;
  col: number;
  first: boolean;
  last: boolean;
}

type Side = 'top' | 'bottom' | 'left' | 'right';

/** What a table style says about one cell, below its direct formatting. */
export interface StyledCell {
  /** Style its paragraphs take as that of their table. */
  styleId: string | undefined;
  backgroundColor?: string;
  verticalAlign?: 'top' | 'middle' | 'bottom';
  margins: CellMargins;
}

/** The part a layer's cells make up, as far as one side of a cell can tell. */
interface Layer {
  part: TablePart;
  tcPrs: Element[];
  borders: TableLevelBorders;
}

export class TableFormats {
  private readonly look: TableLook;
  private readonly bandRows: number;
  private readonly bandCols: number;
  private readonly layers: Layer[];
  private readonly cells = new Map<string, StyledCell>();

  constructor(
    private readonly styles: DocxStyles,
    private readonly tableStyleId: string | undefined,
    tblPr: Element | null,
    private readonly rowCount: number,
  ) {
    this.look = tableLook(tblPr);
    const bandSize = (name: string) => {
      const sizes = styles.tableProperties(tableStyleId).map((props) => intOr(childVal(props, name), 0));
      return sizes.filter((size) => size > 0).pop() ?? 1;
    };
    this.bandRows = bandSize('tblStyleRowBandSize');
    this.bandCols = bandSize('tblStyleColBandSize');
    this.layers = PARTS.flatMap((part) => {
      const formats = styles.tableFormats(tableStyleId, part);
      if (formats.length === 0) return [];
      const tcPrs = formats.flatMap((el) => childNamed(el, 'tcPr') ?? []);
      const borders: TableLevelBorders = {};
      for (const el of formats) {
        Object.assign(
          borders,
          mapTableBorders(childNamed(childNamed(el, 'tblPr'), 'tblBorders')),
          mapTableBorders(childNamed(childNamed(el, 'tcPr'), 'tcBorders')),
        );
      }
      return [{ part, tcPrs, borders }];
    });
  }

  /** Which band a row (or column) is in, counted after the header; -1 for the header and last one. */
  private band(index: number, header: boolean, isLast: boolean, size: number): number {
    const at = index - (header ? 1 : 0);
    return at < 0 || isLast ? -1 : Math.floor(at / size);
  }

  private rowBand(row: number): number {
    return this.band(row, this.look.firstRow, this.look.lastRow && row === this.rowCount - 1, this.bandRows);
  }

  private colBand({ col, last }: CellPlace): number {
    return this.band(col, this.look.firstColumn, this.look.lastColumn && last, this.bandCols);
  }

  private applies(part: TablePart, place: CellPlace): boolean {
    const { look } = this;
    const top = look.firstRow && place.row === 0;
    const bottom = look.lastRow && place.row === this.rowCount - 1;
    const left = look.firstColumn && place.first;
    const right = look.lastColumn && place.last;
    switch (part) {
      case 'wholeTable': return true;
      case 'band1Vert': case 'band2Vert': {
        const band = this.colBand(place);
        return !look.noVBand && band >= 0 && band % 2 === (part === 'band1Vert' ? 0 : 1);
      }
      case 'band1Horz': case 'band2Horz': {
        const band = this.rowBand(place.row);
        return !look.noHBand && band >= 0 && band % 2 === (part === 'band1Horz' ? 0 : 1);
      }
      case 'firstRow': return top;
      case 'lastRow': return bottom;
      case 'firstCol': return left;
      case 'lastCol': return right;
      case 'nwCell': return top && left;
      case 'neCell': return top && right;
      case 'swCell': return bottom && left;
      case 'seCell': return bottom && right;
    }
  }

  cell(place: CellPlace): StyledCell {
    const layers = this.layers.filter(({ part }) => this.applies(part, place));
    const key = layers.map(({ part }) => part).join();
    const cached = this.cells.get(key);
    if (cached) return cached;
    const out: StyledCell = {
      styleId: this.styles.tablePartStyle(this.tableStyleId, layers.map(({ part }) => part)),
      margins: {},
    };
    for (const tcPr of layers.flatMap(({ tcPrs }) => tcPrs)) {
      const props = mapTableCellProperties(tcPr);
      // A fill of none is a fill too: it takes away the one below.
      if (childNamed(tcPr, 'shd')) out.backgroundColor = props.backgroundColor;
      if (props.verticalAlign) out.verticalAlign = props.verticalAlign;
      Object.assign(out.margins, cellMargins(childNamed(tcPr, 'tcMar')));
    }
    this.cells.set(key, out);
    return out;
  }

  /**
   * The border of one side of a cell. The sides of a part are its outer edge;
   * between its cells its inside lines count.
   */
  border(side: Side, place: CellPlace): BorderStyle | undefined {
    let border: BorderStyle | undefined;
    for (const { part, borders } of this.layers) {
      if (!this.applies(part, place)) continue;
      const name = this.isEdge(part, side, place) ? side : side === 'top' || side === 'bottom' ? 'insideH' : 'insideV';
      border = borders[name] ?? border;
    }
    return border && { ...border };
  }

  /** Whether the part ends at this side of the cell. */
  private isEdge(part: TablePart, side: Side, place: CellPlace): boolean {
    if (part.endsWith('Cell')) return true;
    if (side === 'top' || side === 'bottom') {
      if (part === 'firstRow' || part === 'lastRow') return true;
      const next = place.row + (side === 'top' ? -1 : 1);
      if (next < 0 || next >= this.rowCount) return true;
      return part.endsWith('Horz') && this.rowBand(next) !== this.rowBand(place.row);
    }
    if (part === 'firstCol' || part === 'lastCol') return true;
    if (side === 'left' ? place.first : place.last) return true;
    if (!part.endsWith('Vert')) return false;
    // The next cell opens or closes a band of its own.
    const next = { ...place, col: place.col + (side === 'left' ? -1 : 1), last: false };
    return this.colBand(next) !== this.colBand(place);
  }
}
