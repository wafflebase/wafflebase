import JSZip from 'jszip';
import { parseRef, toSref } from '../model/core/coordinates';
import type { Cell, CellStyle, MergeSpan, Range, Ref, Sref } from '../model/core/types';
import { buildMergeCoverMap } from '../model/worksheet/merging';
import type { RangeStylePatch } from '../model/worksheet/range-styles';
import {
  defaultTabName,
  type SheetShape,
  type SpreadsheetDocument,
  type Worksheet,
} from '../model/workbook/worksheet-document';
import {
  getWorksheetEntries,
  resolveWorksheetCellStyle,
} from '../model/workbook/worksheet-grid';
import {
  safeWorksheetRecordEntries,
  safeWorksheetRecordKeys,
} from '../model/workbook/worksheet-record';
import { DefaultCellHeight, DefaultCellWidth } from '../view/layout';
import { RowStyleResolver } from './row-styles';
import { autoFilterXml } from './xlsx-auto-filter';
import { XlsxComments } from './xlsx-comments';
import { conditionalFormatsXml } from './xlsx-conditional-format';
import { dataValidationsXml } from './xlsx-data-validation';
import { writeSheetDrawing } from './xlsx-drawing';
import { SheetHyperlinks } from './xlsx-hyperlinks';
import { XlsxMaxColumn, XlsxMaxRow, toXlsxFormula } from './xlsx-formula';
import {
  OfficeRelationshipNs,
  PartRelationships,
  XlsxPackage,
  type SheetPartContext,
} from './xlsx-package';
import { XlsxStyleSheet } from './xlsx-style-sheet';
import { escapeCellText, escapeXml, XmlHeader } from './xlsx-text';
import { toXlsxValue, type XlsxValue } from './xlsx-value';
import { ExportPacer, type ExportProgress } from './yield';

export const XLSX_MIME_TYPE =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

export type XlsxExportOptions = {
  /** Locale that decides an unnamed currency. Absent ⇒ the viewer's. */
  locale?: string;
  onProgress?: ExportProgress;
  /**
   * Bytes of an image by its `src`, asked for once each. Absent or undefined ⇒
   * the image is left out.
   */
  fetchImage?: (src: string) => Promise<Uint8Array | undefined>;
  /** Writes a shape. Absent or undefined ⇒ the shape is left out. */
  serializeShape?: XlsxShapeSerializer;
};

/**
 * Turns a shape into its `<xdr:sp>`, `<xdr:cxnSp>` or `<xdr:grpSp>` at the
 * shape's size, with every namespace it uses declared on it. The slides
 * package does this, and sheets must not depend on it.
 *
 * Objects are numbered from 1, a link's `r:id` holds its address, and the first
 * `<a:xfrm>` is the box; the drawing writer makes ids and links the part's own.
 */
export type XlsxShapeSerializer = (
  shape: SheetShape,
) => Promise<string | undefined>;

/** What the file does not carry. Every field is 0 or empty for a full copy. */
export type XlsxExportReport = {
  charts: number;
  images: number;
  shapes: number;
  /** Comment threads. */
  comments: number;
  /** Conditional formatting rules Excel cannot hold. */
  conditionalFormats: number;
  /** Links past the 65,530 Excel allows in a sheet. Their text stays. */
  hyperlinks: number;
  /** Validation rules: checkboxes, dropdowns and comparison rules. */
  dataValidations: number;
  /** Conditions of filters. The rows they hide stay hidden. */
  filters: number;
  /** Pivot tables, exported as the values they show. */
  pivotTables: number;
  /** Names of data source and lakehouse tabs. */
  tabs: string[];
  /** Formulas exported as their value. */
  formulas: number;
  /** The first of them, to point at. */
  formulaCells: Array<{ sheet: string; ref: Sref; formula: string }>;
  /** Cells with content past column XFD, the last one Excel has. */
  cellsOutsideGrid: number;
  /** Cells cut to the 32,767 characters Excel allows. */
  truncatedCells: number;
  /** Merges left out because they overlap another. */
  merges: number;
  /** Whether the format of some empty cells was left out, to bound the file. */
  emptyCellFormats: boolean;
  /** Tabs whose name Excel does not accept. */
  renamedSheets: Array<{ from: string; to: string }>;
};

export type XlsxExportResult = { bytes: Uint8Array; report: XlsxExportReport };

const SpreadsheetNs =
  'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const ContentTypeBase =
  'application/vnd.openxmlformats-officedocument.spreadsheetml';

const MaxSheetNameLength = 31;
const MaxCellText = 32767;
const MaxColumnWidth = 255;
const MaxRowHeight = 409.5;
const MaxReportedFormulas = 20;
/**
 * Empty cells written only for their format, per workbook. A range format can
 * cover a million rows that hold nothing.
 */
const MaxFormattedBlanks = 500_000;

/** Marks a spilled formula as a dynamic array rather than a legacy `{=…}`. */
const DynamicArrayMetadata = `${XmlHeader}<metadata xmlns="${SpreadsheetNs}" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>`;

/** Column width in Excel's unit: the widest digit of Arial 10 is 7px. */
function toColumnWidth(px: number): number {
  return Math.min(MaxColumnWidth, Math.max(0, px) / 7);
}

function toRowHeight(px: number): number {
  return Math.min(MaxRowHeight, Math.max(0, px) * 0.75);
}

/**
 * Names for the exported tabs under Excel's rules, in order: 1 to 31
 * characters, none of `: \ / ? * [ ]`, no apostrophe at either end, not
 * `History`, and unique whatever the case.
 */
export function toXlsxSheetNames(names: string[]): string[] {
  const taken = new Set<string>();
  // Slicing can halve a surrogate pair, which a file cannot hold.
  const cut = (name: string, length: number) =>
    name.slice(0, length).replace(/[\ud800-\udbff]$/, '');
  // Names that need no change keep theirs, wherever they are in the order.
  const cleaned = names.map((name) => {
    const clean = cut(
      name
        // eslint-disable-next-line no-control-regex
        .replace(/[\u0000-\u001f\ufffe\uffff]/g, '')
        .replace(/[:\\/?*[\]]/g, '_')
        .trim(),
      MaxSheetNameLength,
    ).replace(/^'+|'+$/g, '');
    if (!clean) return defaultTabName();
    return clean.toUpperCase() === 'HISTORY' ? `${clean}_` : clean;
  });
  const reserved = new Set(
    names.filter((name, i) => name === cleaned[i]).map((n) => n.toUpperCase()),
  );
  return cleaned.map((base, i) => {
    let name = base;
    const free = (candidate: string) =>
      !taken.has(candidate.toUpperCase()) &&
      (candidate === names[i] || !reserved.has(candidate.toUpperCase()));
    for (let n = 2; !free(name); n++) {
      const suffix = ` (${n})`;
      name = cut(base, MaxSheetNameLength - suffix.length) + suffix;
    }
    taken.add(name.toUpperCase());
    return name;
  });
}

class SharedStrings {
  private readonly ids = new Map<string, number>();
  private uses = 0;

  idOf(text: string): number {
    this.uses += 1;
    let id = this.ids.get(text);
    if (id === undefined) this.ids.set(text, (id = this.ids.size));
    return id;
  }

  toXml(): string {
    const items = [...this.ids.keys()]
      .map((text) => `<si><t xml:space="preserve">${text}</t></si>`)
      .join('');
    return `${XmlHeader}<sst xmlns="${SpreadsheetNs}" count="${this.uses}" uniqueCount="${this.ids.size}">${items}</sst>`;
  }
}

/** State shared by the sheets of one export. */
type WorkbookContext = {
  styles: XlsxStyleSheet;
  strings: SharedStrings;
  comments: XlsxComments;
  /** Upper-cased tab name to the name in the file. */
  sheetNames: ReadonlyMap<string, string>;
  report: XlsxExportReport;
  pacer: ExportPacer;
  /** Format-only cells that may still be written. */
  blanks: number;
  usesDynamicArrays: boolean;
};

function indexKeys(record: Record<string, unknown> | undefined): number[] {
  return safeWorksheetRecordKeys(record ?? {})
    .map(Number)
    .filter((index) => Number.isInteger(index) && index >= 1);
}

function rangeOfSpan(anchor: Ref, span: MergeSpan): Range {
  return [
    { ...anchor },
    { r: anchor.r + span.rs - 1, c: anchor.c + span.cs - 1 },
  ];
}

class SheetWriter {
  private readonly rows = new Map<number, Map<number, Cell>>();
  private readonly merges: Range[] = [];
  /** Every merged cell, by the anchor it takes its format from. */
  private readonly merged = new Map<Sref, Ref>();
  private readonly anchorStyles = new Map<Ref, CellStyle>();
  /** Every cell under a merge, of one the file leaves out too. */
  private hidden: ReadonlyMap<Sref, Sref> = new Map();
  /** Cells of the spilled arrays written so far. */
  private readonly spilled = new Set<Sref>();
  private readonly links: SheetHyperlinks;
  private readonly hiddenRows: Set<number>;
  private readonly styles: RowStyleResolver;
  private lastContentColumn = 0;
  /** Range formats too large to write on every empty cell they cover. */
  private readonly oversized = new Set<RangeStylePatch>();

  constructor(
    private readonly name: string,
    private readonly ws: Worksheet,
    private readonly ctx: WorkbookContext,
    private readonly part: SheetPartContext,
  ) {
    this.links = new SheetHyperlinks(part.rels);
    this.hiddenRows = new Set([
      ...(ws.hiddenRows ?? []),
      ...(ws.filter?.hiddenRows ?? []),
    ]);
    this.styles = new RowStyleResolver(ws);
    this.readCells();
    this.readMerges();
  }

  private readCells(): void {
    for (const [sref, cell] of getWorksheetEntries(this.ws)) {
      const { r, c } = parseRef(sref);
      const hasContent = !!cell.v || !!cell.f;
      if (r > XlsxMaxRow || c > XlsxMaxColumn) {
        if (hasContent) this.ctx.report.cellsOutsideGrid += 1;
        continue;
      }
      if (!hasContent && !cell.s) continue;
      this.rowAt(r).set(c, cell);
      if (hasContent) {
        this.lastContentColumn = Math.max(this.lastContentColumn, c);
      }
    }
  }

  private rowAt(r: number): Map<number, Cell> {
    let row = this.rows.get(r);
    if (!row) this.rows.set(r, (row = new Map()));
    return row;
  }

  private readMerges(): void {
    const { admitted, coverToAnchor } = buildMergeCoverMap(
      safeWorksheetRecordEntries<MergeSpan>(this.ws.merges),
    );
    this.hidden = coverToAnchor;
    for (const [sref, span] of admitted) {
      if (span.rs * span.cs <= 1) continue;
      const anchor = parseRef(sref);
      const range = rangeOfSpan(anchor, span);
      range[1].r = Math.min(range[1].r, XlsxMaxRow);
      range[1].c = Math.min(range[1].c, XlsxMaxColumn);
      if (range[1].r < anchor.r || range[1].c < anchor.c) continue;
      const cells: Sref[] = [];
      for (let r = range[0].r; r <= range[1].r; r++) {
        for (let c = range[0].c; c <= range[1].c; c++) {
          cells.push(toSref({ r, c }));
        }
      }
      // Two users can merge overlapping blocks at once. Excel calls a file
      // with such a pair damaged.
      if (cells.length <= 1) continue;
      if (cells.some((cell) => this.merged.has(cell))) {
        this.ctx.report.merges += 1;
        continue;
      }
      for (const cell of cells) this.merged.set(cell, anchor);
      this.merges.push(range);
    }
  }

  async toXml(selected: boolean): Promise<string> {
    const data = await this.sheetData();
    const { report, styles } = this.ctx;
    const rules = conditionalFormatsXml(
      this.ws.conditionalFormats ?? [],
      styles,
    );
    report.conditionalFormats += rules.leftOut;
    report.hyperlinks += this.links.leftOut;
    const drawing = await writeSheetDrawing(this.part);
    const legacyDrawing = this.ctx.comments.writeSheet(this.part);
    const merges = this.merges
      .map(
        ([from, to]) => `<mergeCell ref="${toSref(from)}:${toSref(to)}"/>`,
      )
      .join('');
    return (
      `${XmlHeader}<worksheet xmlns="${SpreadsheetNs}" xmlns:r="${OfficeRelationshipNs}">` +
      `<sheetViews><sheetView${selected ? ' tabSelected="1"' : ''} workbookViewId="0">${this.pane()}</sheetView></sheetViews>` +
      `<sheetFormatPr defaultColWidth="${toColumnWidth(DefaultCellWidth)}" defaultRowHeight="${toRowHeight(DefaultCellHeight)}" customHeight="1"/>` +
      this.columns() +
      `<sheetData>${data}</sheetData>` +
      autoFilterXml(this.part) +
      (merges
        ? `<mergeCells count="${this.merges.length}">${merges}</mergeCells>`
        : '') +
      rules.xml +
      dataValidationsXml(this.part) +
      this.links.toXml() +
      drawing +
      legacyDrawing +
      '</worksheet>'
    );
  }

  private pane(): string {
    const rows = Math.min(Math.max(0, this.ws.frozenRows || 0), XlsxMaxRow - 1);
    const cols = Math.min(
      Math.max(0, this.ws.frozenCols || 0),
      XlsxMaxColumn - 1,
    );
    if (!rows && !cols) return '';
    const active =
      rows && cols ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight';
    return (
      `<pane${cols ? ` xSplit="${cols}"` : ''}${rows ? ` ySplit="${rows}"` : ''}` +
      ` topLeftCell="${toSref({ r: rows + 1, c: cols + 1 })}" activePane="${active}" state="frozen"/>` +
      `<selection pane="${active}"/>`
    );
  }

  private columns(): string {
    const { ws } = this;
    const hidden = new Set(ws.hiddenColumns ?? []);
    const indexes = [
      ...new Set([
        ...indexKeys(ws.colWidths),
        ...indexKeys(ws.colStyles),
        ...hidden,
      ]),
    ]
      .filter((c) => c >= 1 && c <= XlsxMaxColumn)
      .sort((a, b) => a - b);

    const spans: Array<{ min: number; max: number; attributes: string }> = [];
    const add = (min: number, max: number, attributes: string) => {
      const last = spans[spans.length - 1];
      if (last?.max === min - 1 && last.attributes === attributes) {
        last.max = max;
      } else {
        spans.push({ min, max, attributes });
      }
    };
    const attributesOf = (c?: number) => {
      const width = c === undefined ? undefined : ws.colWidths?.[String(c)];
      const style = this.ctx.styles.idOf(
        {
          ...ws.sheetStyle,
          ...(c === undefined ? undefined : ws.colStyles?.[String(c)]),
        },
        'blank',
      );
      return (
        ` width="${toColumnWidth(width ?? DefaultCellWidth)}"` +
        (width === undefined ? '' : ' customWidth="1"') +
        (style ? ` style="${style}"` : '') +
        (c !== undefined && hidden.has(c) ? ' hidden="1"' : '')
      );
    };
    // The columns in between carry the format of the whole sheet.
    const rest =
      Object.keys(ws.sheetStyle ?? {}).length > 0 ? attributesOf() : undefined;
    let next = 1;
    for (const c of indexes) {
      if (rest && c > next) add(next, c - 1, rest);
      add(c, c, attributesOf(c));
      next = c + 1;
    }
    if (rest && next <= XlsxMaxColumn) add(next, XlsxMaxColumn, rest);
    if (spans.length === 0) return '';
    return `<cols>${spans
      .map(
        ({ min, max, attributes }) =>
          `<col min="${min}" max="${max}"${attributes}/>`,
      )
      .join('')}</cols>`;
  }

  /**
   * The rows worth writing, in order. A range format that is too large to
   * write in full only reaches the rows that are there for another reason, up
   * to the last column with content.
   */
  private rowsToWrite(): number[] {
    const rows = new Set<number>([
      ...this.rows.keys(),
      ...indexKeys(this.ws.rowHeights),
      ...indexKeys(this.ws.rowStyles),
      ...this.hiddenRows,
    ]);
    for (const [from, to] of this.merges) {
      for (let r = from.r; r <= to.r; r++) rows.add(r);
    }
    let budget = this.ctx.blanks;
    for (const patch of this.ws.rangeStyles ?? []) {
      const [from, to] = patch.range;
      const area = (to.r - from.r + 1) * (to.c - from.c + 1);
      if (area > budget) {
        this.oversized.add(patch);
        this.ctx.report.emptyCellFormats = true;
        continue;
      }
      budget -= area;
      for (let r = from.r; r <= to.r; r++) rows.add(r);
    }
    return [...rows]
      .filter((r) => r >= 1 && r <= XlsxMaxRow)
      .sort((a, b) => a - b);
  }

  private async sheetData(): Promise<string> {
    const { ws, ctx } = this;
    const styledColumns = indexKeys(ws.colStyles).filter(
      (c) => c <= XlsxMaxColumn,
    );
    const rows = this.rowsToWrite();
    const mergesByRow = [...this.merges].sort((a, b) => a[0].r - b[0].r);
    let nextMerge = 0;
    let openMerges: Range[] = [];
    const out: string[] = [];
    for (const r of rows) {
      const cells = this.rows.get(r);
      const patches = this.styles.enter(r);
      const columns = new Set<number>(cells?.keys());
      const addBlanks = (from: number, to: number) => {
        for (let c = from; c <= to; c++) {
          if (columns.has(c)) continue;
          if (ctx.blanks <= 0) {
            ctx.report.emptyCellFormats = true;
            return;
          }
          ctx.blanks -= 1;
          columns.add(c);
        }
      };

      openMerges = openMerges.filter(([, to]) => to.r >= r);
      while (mergesByRow[nextMerge]?.[0].r <= r) {
        openMerges.push(mergesByRow[nextMerge++]);
      }
      for (const [from, to] of openMerges) addBlanks(from.c, to.c);
      for (const patch of patches) {
        const last = this.oversized.has(patch)
          ? this.lastContentColumn
          : XlsxMaxColumn;
        addBlanks(patch.range[0].c, Math.min(patch.range[1].c, last));
      }
      const rowStyle = ws.rowStyles?.[String(r)];
      // An empty cell takes its row's format, which hides its column's.
      if (rowStyle) for (const c of styledColumns) addBlanks(c, c);

      let xml = '';
      for (const c of [...columns].sort((a, b) => a - b)) {
        xml += this.cell({ r, c }, cells?.get(c));
        const pause = ctx.pacer.advance(cells?.has(c) ? 1 : 0);
        if (pause) await pause;
      }
      out.push(`<row r="${r}"${this.rowAttributes(r, rowStyle)}>${xml}</row>`);
      const pause = ctx.pacer.advance(0);
      if (pause) await pause;
    }
    return out.join('');
  }

  private rowAttributes(r: number, rowStyle: CellStyle | undefined): string {
    const height = this.ws.rowHeights?.[String(r)];
    const style = rowStyle
      ? this.ctx.styles.idOf({ ...this.ws.sheetStyle, ...rowStyle }, 'blank')
      : 0;
    return (
      (style ? ` s="${style}" customFormat="1"` : '') +
      (height === undefined
        ? ''
        : ` ht="${toRowHeight(height)}" customHeight="1"`) +
      (this.hiddenRows.has(r) ? ' hidden="1"' : '')
    );
  }

  private cell(ref: Ref, cell: Cell | undefined): string {
    const { ctx } = this;
    const sref = toSref(ref);
    const anchor = this.merged.get(sref);
    const covered = !!anchor && (anchor.r !== ref.r || anchor.c !== ref.c);
    // Neither does the grid show or compute what a merge covers, be it one the
    // file leaves out.
    if (this.hidden.has(sref)) cell = undefined;
    if (cell) cell = this.links.take(sref, cell);
    // The grid draws one box for a merge, with the anchor's format. Excel
    // draws each cell of it, so each needs that format for the outer borders.
    const style =
      covered
        ? this.anchorStyle(anchor)
        : this.styles.at(ref.r, ref.c, cell?.s);
    const formula = cell?.f ? this.formula(ref, sref, cell) : undefined;
    // Without its formula a value is a literal, and is typed as one.
    const value = cell?.v ? toXlsxValue(cell.v, style, !!formula) : undefined;
    const styleId = ctx.styles.idOf(
      style,
      value?.kind ?? 'blank',
      value?.type === 'text' && value.text.includes('\n'),
    );
    if (!value && !formula) {
      return styleId ? `<c r="${sref}" s="${styleId}"/>` : '';
    }
    return (
      `<c r="${sref}"${styleId ? ` s="${styleId}"` : ''}` +
      `${this.valueType(value, !!formula)}${formula?.attributes ?? ''}>` +
      `${formula?.xml ?? ''}${this.valueXml(value, !!formula)}</c>`
    );
  }

  /** Resolved once: a merge can cover many cells, all of this format. */
  private anchorStyle(anchor: Ref): CellStyle {
    let style = this.anchorStyles.get(anchor);
    if (!style) {
      style = resolveWorksheetCellStyle(this.ws, anchor) ?? {};
      this.anchorStyles.set(anchor, style);
    }
    return style;
  }

  private valueType(value: XlsxValue | undefined, computed: boolean): string {
    switch (value?.type) {
      case 'boolean':
        return ' t="b"';
      case 'error':
        return ' t="e"';
      case 'text':
        return computed ? ' t="str"' : ' t="s"';
      default:
        return '';
    }
  }

  private valueXml(value: XlsxValue | undefined, computed: boolean): string {
    if (!value) return '';
    if (value.type !== 'text') return `<v>${value.text}</v>`;
    let { text } = value;
    if (text.length > MaxCellText) {
      this.ctx.report.truncatedCells += 1;
      text = text.slice(0, MaxCellText);
    }
    const escaped = escapeCellText(text);
    return `<v>${computed ? escaped : this.ctx.strings.idOf(escaped)}</v>`;
  }

  /** The `<f>` element, or undefined when only the value can be kept. */
  private formula(
    ref: Ref,
    sref: Sref,
    cell: Cell,
  ): { xml: string; attributes: string } | undefined {
    const { ctx } = this;
    const formula = toXlsxFormula(cell.f!, ctx.sheetNames);
    const spill = formula ? this.spillRange(ref, sref, cell) : undefined;
    const isArray = !!spill || !!formula?.array;
    // Excel has no array formulas inside a merged cell.
    if (!formula || (isArray && this.merged.has(sref))) {
      ctx.report.formulas += 1;
      if (ctx.report.formulaCells.length < MaxReportedFormulas) {
        ctx.report.formulaCells.push({
          sheet: this.name,
          ref: sref,
          formula: cell.f!,
        });
      }
      return undefined;
    }
    const text = escapeXml(formula.text);
    if (!isArray) return { xml: `<f>${text}</f>`, attributes: '' };
    if (!spill) {
      // One cell shows one value, also where Excel would spill more.
      return { xml: `<f t="array" ref="${sref}">${text}</f>`, attributes: '' };
    }
    ctx.usesDynamicArrays = true;
    return {
      xml: `<f t="array" ref="${sref}:${toSref(spill[1])}">${text}</f>`,
      attributes: ' cm="1"',
    };
  }

  /**
   * The block a formula spills into. The cells in it are written with their
   * values, and belong to the formula because they are inside its `ref`.
   */
  private spillRange(ref: Ref, sref: Sref, cell: Cell): Range | undefined {
    const rs = cell.spillRows ?? 1;
    const cs = cell.spillCols ?? 1;
    if (cell.spillBlocked || rs * cs <= 1) return undefined;
    const range = rangeOfSpan(ref, { rs, cs });
    if (range[1].r > XlsxMaxRow || range[1].c > XlsxMaxColumn) return undefined;
    const block: Sref[] = [sref];
    for (let r = range[0].r; r <= range[1].r; r++) {
      const row = this.rows.get(r);
      for (let c = range[0].c; c <= range[1].c; c++) {
        if (r === ref.r && c === ref.c) continue;
        const other = row?.get(c);
        const at = toSref({ r, c });
        if (
          other?.f ||
          (other?.v && other.spillAnchor !== sref) ||
          this.merged.has(at) ||
          this.spilled.has(at)
        ) {
          return undefined;
        }
        block.push(at);
      }
    }
    for (const at of block) this.spilled.add(at);
    return range;
  }
}

function emptyReport(): XlsxExportReport {
  return {
    charts: 0,
    images: 0,
    shapes: 0,
    comments: 0,
    conditionalFormats: 0,
    hyperlinks: 0,
    dataValidations: 0,
    filters: 0,
    pivotTables: 0,
    tabs: [],
    formulas: 0,
    formulaCells: [],
    cellsOutsideGrid: 0,
    truncatedCells: 0,
    merges: 0,
    emptyCellFormats: false,
    renamedSheets: [],
  };
}

/**
 * Writes every sheet tab of a workbook to `.xlsx`, and reports what the file
 * leaves out.
 *
 * It yields while it runs, so pass a copy of the document rather than the live
 * one. Throws when the workbook has no sheet tab.
 */
export async function exportXlsxWorkbook(
  doc: SpreadsheetDocument,
  options: XlsxExportOptions = {},
): Promise<XlsxExportResult> {
  const report = emptyReport();
  const tabs = doc.tabOrder.map((id) => doc.tabs[id]).filter((tab) => !!tab);
  // A tab stored before tabs had types is a sheet, as the API reads it.
  const sheets = tabs.filter(
    (tab) => (tab.type ?? 'sheet') === 'sheet' && doc.sheets[tab.id],
  );
  report.tabs = tabs
    .filter((tab) => !sheets.includes(tab))
    .map((tab) => tab.name);
  if (sheets.length === 0) throw new Error('The workbook has no sheet to export.');

  const names = toXlsxSheetNames(sheets.map((tab) => tab.name));
  const sheetNames = new Map<string, string>();
  sheets.forEach((tab, i) => {
    const key = tab.name.toUpperCase();
    if (!sheetNames.has(key)) sheetNames.set(key, names[i]);
    if (names[i] !== tab.name) {
      report.renamedSheets.push({ from: tab.name, to: names[i] });
    }
  });

  const total = sheets.reduce(
    (sum, tab) => sum + safeWorksheetRecordKeys(doc.sheets[tab.id].cells).length,
    0,
  );
  const ctx: WorkbookContext = {
    styles: new XlsxStyleSheet(options.locale),
    strings: new SharedStrings(),
    comments: new XlsxComments(),
    sheetNames,
    report,
    pacer: new ExportPacer(total, options.onProgress),
    blanks: MaxFormattedBlanks,
    usesDynamicArrays: false,
  };

  const zip = new JSZip();
  const pkg = new XlsxPackage(zip);
  const workbookRels = new PartRelationships();
  const definedNames: string[] = [];
  const namesByTabId = new Map(sheets.map((tab, i) => [tab.id, names[i]]));
  /** Adds a part the workbook refers to, and returns the id it does so by. */
  const addWorkbookPart = (
    path: string,
    type: string,
    xml: string,
    rels?: PartRelationships,
  ) => {
    pkg.addPart(`xl/${path}`, `${ContentTypeBase}.${type}+xml`, xml, rels);
    return workbookRels.add(`${OfficeRelationshipNs}/${type}`, path);
  };

  const sheetIds: string[] = [];
  for (const [index, tab] of sheets.entries()) {
    const ws = doc.sheets[tab.id];
    report.pivotTables += ws.pivotTable ? 1 : 0;
    const rels = new PartRelationships();
    const writer = new SheetWriter(names[index], ws, ctx, {
      index,
      tabId: tab.id,
      name: names[index],
      ws,
      doc,
      namesByTabId,
      pkg,
      rels,
      report,
      options,
      definedNames,
    });
    const xml = await writer.toXml(index === 0);
    sheetIds.push(
      addWorkbookPart(`worksheets/sheet${index + 1}.xml`, 'worksheet', xml, rels),
    );
  }
  addWorkbookPart('styles.xml', 'styles', ctx.styles.toXml());
  addWorkbookPart('sharedStrings.xml', 'sharedStrings', ctx.strings.toXml());
  if (ctx.usesDynamicArrays) {
    addWorkbookPart('metadata.xml', 'sheetMetadata', DynamicArrayMetadata);
  }
  ctx.comments.finish(pkg, workbookRels);

  pkg.addPart(
    'xl/workbook.xml',
    `${ContentTypeBase}.sheet.main+xml`,
    `${XmlHeader}<workbook xmlns="${SpreadsheetNs}" xmlns:r="${OfficeRelationshipNs}"><bookViews><workbookView/></bookViews><sheets>${names
      .map(
        (name, i) =>
          `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="${sheetIds[i]}"/>`,
      )
      .join('')}</sheets>${
      definedNames.length > 0
        ? `<definedNames>${definedNames.join('')}</definedNames>`
        : ''
    }<calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>`,
    workbookRels,
  );
  const rootRels = new PartRelationships();
  rootRels.add(`${OfficeRelationshipNs}/officeDocument`, 'xl/workbook.xml');
  zip.file('_rels/.rels', rootRels.toXml()!);
  zip.file('[Content_Types].xml', pkg.contentTypesXml());

  const bytes = await zip.generateAsync({
    type: 'uint8array',
    compression: 'DEFLATE',
  });
  ctx.pacer.finish();
  return { bytes, report };
}
