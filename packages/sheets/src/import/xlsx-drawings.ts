import type JSZip from 'jszip';
import type { ChartSkipReason } from './xlsx-charts';
import { toSref } from '../model/core/coordinates';
import type { Sref } from '../model/core/types';
import type {
  SheetImage,
  SheetShape,
  Worksheet,
} from '../model/workbook/worksheet-document';
import {
  columnWidthToPixels,
  directChildren,
  firstDirectChild,
  normalizeZipPath,
  pointsToPixels,
  readText,
  tryParseXml,
} from './xlsx-xml';
import type {
  XlsxDrawingObjectInput,
  XlsxImportOptions,
} from './xlsx-importer';

// Spreadsheet DrawingML (`xl/drawings/drawingN.xml`) reader. Each anchor in
// a drawing part holds one object: pictures become `SheetImage`s and shapes,
// connectors and groups go to the caller's parser to become `SheetShape`s.
// Charts (`graphicFrame`) are handed back, since they can read sheets that come
// later. SmartArt and ink (`contentPart`) are not imported.

type DrawingRelationships = XlsxDrawingObjectInput['rels'];

const EMU_PER_PX = 9525;
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const XDR_NS =
  'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';
const A_NS = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const R_NS =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// Excel's defaults when a sheet states neither `<sheetFormatPr>` sizes nor
// per-column/row overrides: 8.43 chars (64px) by 15pt (20px).
const EXCEL_DEFAULT_COL_PX = 64;
const EXCEL_DEFAULT_ROW_PX = 20;
const EXCEL_MAX_COLUMNS = 16384;
const EXCEL_MAX_ROWS = 1048576;

/**
 * One axis (columns or rows) of a sheet as Excel lays it out: a default size
 * plus sparse `[min, max]` spans that override it. Anchors are measured in
 * this layout — not the model's — because that is what the EMU offsets in
 * the drawing part were computed against.
 */
class ExcelAxis {
  private readonly spans: Array<{ min: number; max: number; size: number }>;
  /** `deltas[i]`: total size change of `spans[0..i)` against the default. */
  private readonly deltas: number[] = [0];

  constructor(
    private readonly defaultSize: number,
    spans: Array<{ min: number; max: number; size: number }>,
    private readonly limit: number,
  ) {
    // Spans are disjoint in well-formed files; sorting lets `start` binary
    // search a prefix sum instead of scanning every row on each lookup.
    this.spans = [...spans].sort((a, b) => a.min - b.min);
    for (const span of this.spans) {
      const delta = (span.max - span.min + 1) * (span.size - defaultSize);
      this.deltas.push(this.deltas[this.deltas.length - 1] + delta);
    }
  }

  /** Number of spans whose `min` is at most `index`. */
  private spansStartingBy(index: number): number {
    let lo = 0;
    let hi = this.spans.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (this.spans[mid].min <= index) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  size(index: number): number {
    const span = this.spans[this.spansStartingBy(index) - 1];
    return span && index <= span.max ? span.size : this.defaultSize;
  }

  /** Pixel offset of the leading edge of 1-based `index`. */
  start(index: number): number {
    const count = this.spansStartingBy(index - 1);
    let offset = (index - 1) * this.defaultSize + this.deltas[count];
    const last = this.spans[count - 1];
    if (last && last.max >= index) {
      // `index` falls inside the last span: drop the part at or after it.
      offset -= (last.max - index + 1) * (last.size - this.defaultSize);
    }
    return offset;
  }

  /** The 1-based index whose extent contains `px`, plus the offset in it. */
  locate(px: number): { index: number; offset: number } {
    // `start` is monotonic, so binary-search the last index starting at or
    // before `px`. Hidden (zero-sized) indices share a start with the next
    // visible one and therefore never win.
    let lo = 1;
    let hi = this.limit;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (this.start(mid) <= px) lo = mid;
      else hi = mid - 1;
    }
    return { index: lo, offset: px - this.start(lo) };
  }
}

type ExcelLayout = { cols: ExcelAxis; rows: ExcelAxis };

function nonNegativeNumber(value: string | null): number | undefined {
  const n = Number(value);
  return value !== null && Number.isFinite(n) && n >= 0 ? n : undefined;
}

function readExcelLayout(worksheetDoc: Document): ExcelLayout {
  const root = worksheetDoc.documentElement;
  const formatPr = firstDirectChild(root, 'sheetFormatPr');
  const defaultColWidth = nonNegativeNumber(
    formatPr?.getAttribute('defaultColWidth') ?? null,
  );
  const defaultRowHeight = nonNegativeNumber(
    formatPr?.getAttribute('defaultRowHeight') ?? null,
  );
  const defaultColPx =
    defaultColWidth !== undefined
      ? columnWidthToPixels(defaultColWidth)
      : EXCEL_DEFAULT_COL_PX;
  const defaultRowPx =
    formatPr?.getAttribute('zeroHeight') === '1'
      ? 0
      : defaultRowHeight !== undefined
        ? pointsToPixels(defaultRowHeight)
        : EXCEL_DEFAULT_ROW_PX;

  const colSpans: Array<{ min: number; max: number; size: number }> = [];
  const cols = firstDirectChild(root, 'cols');
  for (const col of cols ? directChildren(cols, 'col') : []) {
    const min = Number(col.getAttribute('min'));
    const max = Number(col.getAttribute('max'));
    if (!Number.isInteger(min) || !Number.isInteger(max) || min < 1) continue;
    const width = nonNegativeNumber(col.getAttribute('width'));
    const size =
      col.getAttribute('hidden') === '1'
        ? 0
        : width !== undefined
          ? columnWidthToPixels(width)
          : defaultColPx;
    colSpans.push({ min, max, size });
  }

  const rowSpans: Array<{ min: number; max: number; size: number }> = [];
  const sheetData = firstDirectChild(root, 'sheetData');
  for (const row of sheetData ? directChildren(sheetData, 'row') : []) {
    const r = Number(row.getAttribute('r'));
    if (!Number.isInteger(r) || r < 1) continue;
    const height = nonNegativeNumber(row.getAttribute('ht'));
    if (row.getAttribute('hidden') === '1') {
      rowSpans.push({ min: r, max: r, size: 0 });
    } else if (height !== undefined) {
      rowSpans.push({ min: r, max: r, size: pointsToPixels(height) });
    } else if (defaultRowPx === 0) {
      // Under `zeroHeight`, a row element without `hidden` is shown.
      rowSpans.push({ min: r, max: r, size: EXCEL_DEFAULT_ROW_PX });
    }
  }

  return {
    cols: new ExcelAxis(defaultColPx, colSpans, EXCEL_MAX_COLUMNS),
    rows: new ExcelAxis(defaultRowPx, rowSpans, EXCEL_MAX_ROWS),
  };
}

function emuToPx(value: string | null | undefined): number {
  const n = Number(value);
  return Number.isFinite(n) ? n / EMU_PER_PX : 0;
}

type AnchorBox = {
  anchor: Sref;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
  /** Top-left in Excel's sheet pixels. */
  x: number;
  y: number;
};

type MarkerPoint = {
  col: number;
  row: number;
  offsetX: number;
  offsetY: number;
  x: number;
  y: number;
};

/** Resolves an `<xdr:from>` / `<xdr:to>` cell marker to sheet pixels. */
function readMarker(marker: Element, layout: ExcelLayout): MarkerPoint {
  const field = (name: string) =>
    readText(firstDirectChild(marker, name)).trim();
  const col = Math.max(0, Math.floor(Number(field('col')) || 0)) + 1;
  const row = Math.max(0, Math.floor(Number(field('row')) || 0)) + 1;
  // Excel clamps an offset that overruns its cell (e.g. after the column
  // was narrowed) to the cell's far edge.
  const offsetX = Math.min(
    Math.max(0, emuToPx(field('colOff'))),
    layout.cols.size(col),
  );
  const offsetY = Math.min(
    Math.max(0, emuToPx(field('rowOff'))),
    layout.rows.size(row),
  );
  return {
    col,
    row,
    offsetX,
    offsetY,
    x: layout.cols.start(col) + offsetX,
    y: layout.rows.start(row) + offsetY,
  };
}

function readExtent(anchor: Element): { width: number; height: number } {
  const ext = firstDirectChild(anchor, 'ext');
  return {
    width: Math.max(0, emuToPx(ext?.getAttribute('cx'))),
    height: Math.max(0, emuToPx(ext?.getAttribute('cy'))),
  };
}

/**
 * Computes the anchor's box. The anchor is authoritative over the object's
 * own `<a:xfrm>`, which Excel leaves stale after a column or row resize.
 */
function readAnchorBox(
  anchor: Element,
  layout: ExcelLayout,
): AnchorBox | undefined {
  switch (anchor.localName) {
    case 'twoCellAnchor': {
      const fromEl = firstDirectChild(anchor, 'from');
      const toEl = firstDirectChild(anchor, 'to');
      if (!fromEl || !toEl) return undefined;
      const from = readMarker(fromEl, layout);
      const to = readMarker(toEl, layout);
      return {
        anchor: toSref({ r: from.row, c: from.col }),
        offsetX: from.offsetX,
        offsetY: from.offsetY,
        width: Math.max(0, to.x - from.x),
        height: Math.max(0, to.y - from.y),
        x: from.x,
        y: from.y,
      };
    }
    case 'oneCellAnchor': {
      const fromEl = firstDirectChild(anchor, 'from');
      if (!fromEl) return undefined;
      const from = readMarker(fromEl, layout);
      return {
        anchor: toSref({ r: from.row, c: from.col }),
        offsetX: from.offsetX,
        offsetY: from.offsetY,
        ...readExtent(anchor),
        x: from.x,
        y: from.y,
      };
    }
    case 'absoluteAnchor': {
      const pos = firstDirectChild(anchor, 'pos');
      return placeBox(
        layout,
        Math.max(0, emuToPx(pos?.getAttribute('x'))),
        Math.max(0, emuToPx(pos?.getAttribute('y'))),
        readExtent(anchor),
      );
    }
    default:
      return undefined;
  }
}

/** The fields of a box that are stored on an image or shape. */
function placement(
  box: AnchorBox,
): Pick<AnchorBox, 'anchor' | 'offsetX' | 'offsetY' | 'width' | 'height'> {
  const { anchor, offsetX, offsetY, width, height } = box;
  return { anchor, offsetX, offsetY, width, height };
}

/** Anchors a box whose top-left is at sheet pixel `(x, y)`. */
function placeBox(
  layout: ExcelLayout,
  x: number,
  y: number,
  size: { width: number; height: number },
): AnchorBox {
  const col = layout.cols.locate(x);
  const row = layout.rows.locate(y);
  return {
    anchor: toSref({ r: row.index, c: col.index }),
    offsetX: col.offset,
    offsetY: row.offset,
    ...size,
    x,
    y,
  };
}

/**
 * Excel anchors a shape turned 45°–135° (or 225°–315°) by its rotated
 * bounding box: the anchor holds the box with width and height swapped. Swap
 * them back around the same centre so the frame is the unrotated box the
 * `rot` applies to.
 */
function unrotateAnchorBox(
  box: AnchorBox,
  object: Element,
  layout: ExcelLayout,
): AnchorBox {
  const props =
    firstDirectChild(object, 'spPr') ?? firstDirectChild(object, 'grpSpPr');
  const rot = Number(
    (props ? firstDirectChild(props, 'xfrm') : undefined)?.getAttribute('rot'),
  );
  if (!Number.isFinite(rot) || rot === 0) return box;
  const degrees = (((rot / 60_000) % 180) + 180) % 180;
  if (degrees < 45 || degrees >= 135) return box;
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  return placeBox(
    layout,
    Math.max(0, cx - box.height / 2),
    Math.max(0, cy - box.width / 2),
    { width: box.height, height: box.width },
  );
}

/**
 * Picks the branch of an `mc:AlternateContent` to read: the first
 * `mc:Choice`, else `mc:Fallback`. Returns its first element child.
 */
function resolveAlternateContent(element: Element): Element | undefined {
  const branch =
    firstDirectChild(element, 'Choice') ?? firstDirectChild(element, 'Fallback');
  return branch?.firstElementChild ?? undefined;
}

const ANCHOR_NAMES = new Set([
  'twoCellAnchor',
  'oneCellAnchor',
  'absoluteAnchor',
]);
const OBJECT_NAMES = new Set([
  'sp',
  'cxnSp',
  'grpSp',
  'pic',
  'graphicFrame',
  'contentPart',
]);

function anchorObject(anchor: Element): Element | undefined {
  for (const child of Array.from(anchor.children)) {
    const object =
      child.localName === 'AlternateContent'
        ? resolveAlternateContent(child)
        : child;
    if (object && OBJECT_NAMES.has(object.localName)) return object;
  }
  return undefined;
}

/** `<xdr:cNvPr>` of an object, from its `nv*Pr` child. */
function objectProperties(object: Element): Element | null {
  for (const child of Array.from(object.children)) {
    if (child.localName.startsWith('nv')) {
      return firstDirectChild(child, 'cNvPr');
    }
  }
  return null;
}

/**
 * Serializes an object with every in-scope namespace declared on its root,
 * so the parser can read it standalone. `XMLSerializer` would otherwise
 * declare inherited prefixes lazily on whichever descendant first uses them.
 */
function serializeObject(object: Element): string {
  const clone = object.cloneNode(true) as Element;
  const declare = (prefix: string, uri: string) => {
    if (!clone.hasAttributeNS(XMLNS_NS, prefix)) {
      clone.setAttributeNS(XMLNS_NS, `xmlns:${prefix}`, uri);
    }
  };
  for (
    let node: Element | null = object.parentElement;
    node;
    node = node.parentElement
  ) {
    for (const attr of Array.from(node.attributes)) {
      if (attr.prefix === 'xmlns') declare(attr.localName, attr.value);
    }
  }
  declare('xdr', XDR_NS);
  declare('a', A_NS);
  declare('r', R_NS);
  return new XMLSerializer().serializeToString(clone);
}

export function parsePartRelationships(
  relsXml: string | undefined,
): DrawingRelationships {
  const relationships: DrawingRelationships = new Map();
  const doc = relsXml ? tryParseXml(relsXml) : undefined;
  if (!doc) return relationships;
  for (const rel of directChildren(doc.documentElement, 'Relationship')) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    if (!id || !target) continue;
    relationships.set(id, {
      type: rel.getAttribute('Type') ?? '',
      target,
      external: rel.getAttribute('TargetMode') === 'External',
    });
  }
  return relationships;
}

/** Resolves a relationship target written relative to `sourcePartPath`. */
export function resolvePartTarget(
  sourcePartPath: string,
  target: string,
): string {
  if (target.startsWith('/')) return normalizeZipPath(target);
  const slash = sourcePartPath.lastIndexOf('/');
  const dir = slash >= 0 ? sourcePartPath.slice(0, slash) : '';
  return normalizeZipPath(`${dir}/${target}`);
}

export function relationshipsPathFor(partPath: string): string {
  const slash = partPath.lastIndexOf('/');
  return `${partPath.slice(0, slash + 1)}_rels/${partPath.slice(slash + 1)}.rels`;
}

/**
 * The raster type a picture's bytes actually are (PNG, JPEG, GIF, WebP), or
 * undefined. The zip entry name is attacker-controlled, so it never decides
 * the type an upload is stored and served as; anything else (EMF, WMF, SVG,
 * markup) is skipped.
 */
export function sniffImageMime(bytes: Uint8Array): string | undefined {
  const ascii = (from: number, to: number) =>
    String.fromCharCode(...bytes.subarray(from, to));
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(1, 4) === 'PNG') {
    return 'image/png';
  }
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (bytes.length >= 6 && (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a')) {
    return 'image/gif';
  }
  if (bytes.length >= 12 && ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') {
    return 'image/webp';
  }
  return undefined;
}

/**
 * Natural pixel size from a PNG / GIF / JPEG header, or undefined for other
 * formats (the caller falls back to the anchor box).
 */
export function readImageSize(
  bytes: Uint8Array,
): { width: number; height: number } | undefined {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length >= 24 && view.getUint32(0) === 0x89504e47) {
    return { width: view.getUint32(16), height: view.getUint32(20) };
  }
  if (bytes.length >= 10 && view.getUint32(0) === 0x47494638) {
    return { width: view.getUint16(6, true), height: view.getUint16(8, true) };
  }
  if (bytes.length >= 4 && view.getUint16(0) === 0xffd8) {
    let offset = 2;
    while (offset + 9 <= bytes.length) {
      if (bytes[offset] !== 0xff) return undefined;
      const marker = bytes[offset + 1];
      const length = view.getUint16(offset + 2);
      // SOF0..SOF15 except DHT (C4), JPG (C8) and DAC (CC).
      if (
        marker >= 0xc0 &&
        marker <= 0xcf &&
        marker !== 0xc4 &&
        marker !== 0xc8 &&
        marker !== 0xcc
      ) {
        return {
          height: view.getUint16(offset + 5),
          width: view.getUint16(offset + 7),
        };
      }
      offset += 2 + length;
    }
  }
  return undefined;
}

export function generateObjectId(prefix: string): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  let suffix = '';
  for (const byte of bytes) suffix += (byte % 36).toString(36);
  return `${prefix}-${Date.now()}-${suffix}`;
}

const CHART_URI = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
/** Waterfall, treemap and the other chart types of Excel 2016. */
const CHARTEX_URI = 'http://schemas.microsoft.com/office/drawing/2014/chartex';
/** Far past any screen; the extents of a file can be any number. */
const MAX_CHART_PX = 10_000;

/** A chart of a drawing: where it goes, and its part or why it has none. */
export type DrawingChart = {
  name: string;
  altText?: string;
  place: ReturnType<typeof placement>;
  source: { partPath: string } | { skipped: ChartSkipReason };
};

type DrawingContext = {
  charts: DrawingChart[];
  drawingPartPath: string;
  rels: DrawingRelationships;
  themeXml?: string;
  layout: ExcelLayout;
  worksheet: Worksheet;
  options: XlsxImportOptions;
  readBytes(path: string): Promise<Uint8Array | undefined>;
};

async function importPicture(
  context: DrawingContext,
  object: Element,
  box: AnchorBox,
  properties: Element | null,
): Promise<void> {
  const { uploadImage } = context.options;
  if (!uploadImage) return;
  const blipFill = firstDirectChild(object, 'blipFill');
  const blip = blipFill ? firstDirectChild(blipFill, 'blip') : null;
  const embed =
    blip?.getAttributeNS(R_NS, 'embed') ?? blip?.getAttribute('r:embed');
  const rel = embed ? context.rels.get(embed) : undefined;
  if (!rel || rel.external) return;

  const mediaPath = resolvePartTarget(context.drawingPartPath, rel.target);
  const bytes = await context.readBytes(mediaPath);
  if (!bytes) return;
  const mime = sniffImageMime(bytes);
  if (!mime) return;

  let src: string;
  try {
    src = await uploadImage(bytes, mime);
  } catch {
    return;
  }
  const natural = readImageSize(bytes);
  const id = generateObjectId('img');
  const image: SheetImage = {
    id,
    src,
    ...placement(box),
    originalWidth: natural?.width ?? box.width,
    originalHeight: natural?.height ?? box.height,
  };
  const alt = properties?.getAttribute('descr');
  if (alt) image.alt = alt;
  context.worksheet.images ??= {};
  context.worksheet.images[id] = image;
}

async function importShape(
  context: DrawingContext,
  object: Element,
  box: AnchorBox,
  properties: Element | null,
): Promise<void> {
  const { parseDrawingObject } = context.options;
  if (!parseDrawingObject) return;
  let element: SheetShape['element'] | null;
  try {
    element = await parseDrawingObject({
      objectXml: serializeObject(object),
      drawingPartPath: context.drawingPartPath,
      rels: context.rels,
      themeXml: context.themeXml,
      readBytes: context.readBytes,
      width: box.width,
      height: box.height,
    });
  } catch {
    return;
  }
  if (!element) return;
  const id = generateObjectId('shape');
  const shape: SheetShape = { id, ...placement(box), element };
  const name = properties?.getAttribute('name');
  if (name) shape.name = name;
  context.worksheet.shapes ??= {};
  context.worksheet.shapes[id] = shape;
}

function chartUri(frame: Element): string | undefined {
  const graphic = firstDirectChild(frame, 'graphic');
  const data = graphic && firstDirectChild(graphic, 'graphicData');
  const uri = data?.getAttribute('uri');
  return uri === CHART_URI || uri === CHARTEX_URI ? uri : undefined;
}

function readChartFrame(
  context: DrawingContext,
  frame: Element,
  box: AnchorBox,
  isGrouped = false,
): void {
  const uri = chartUri(frame);
  if (!uri) return;
  const properties = objectProperties(frame);
  const reference = Array.from(frame.getElementsByTagNameNS(CHART_URI, 'chart'))[0];
  const rel = context.rels.get(reference?.getAttributeNS(R_NS, 'id') ?? '');
  const place = placement(box);
  const skipped: ChartSkipReason | undefined = isGrouped
    ? 'grouped'
    : uri === CHARTEX_URI
      ? 'type'
      : !rel || rel.external
        ? 'unreadable'
        : undefined;
  context.charts.push({
    name: (properties?.getAttribute('name') ?? '').slice(0, 200),
    altText: properties?.getAttribute('descr')?.slice(0, 1000) || undefined,
    place: {
      ...place,
      width: Math.min(place.width, MAX_CHART_PX),
      height: Math.min(place.height, MAX_CHART_PX),
    },
    source:
      skipped || !rel
        ? { skipped: skipped ?? 'unreadable' }
        : { partPath: resolvePartTarget(context.drawingPartPath, rel.target) },
  });
}

async function importAnchor(
  context: DrawingContext,
  anchor: Element,
): Promise<void> {
  const object = anchorObject(anchor);
  if (!object) return;
  const properties = objectProperties(object);
  const hidden = properties?.getAttribute('hidden');
  if (hidden === '1' || hidden === 'true') return;
  const anchorBox = readAnchorBox(anchor, context.layout);
  if (!anchorBox) return;
  const box = unrotateAnchorBox(anchorBox, object, context.layout);

  switch (object.localName) {
    case 'pic':
      await importPicture(context, object, box, properties);
      return;
    case 'sp':
    case 'cxnSp':
    case 'grpSp':
      // The shape parser drops these; say so for the charts.
      for (const frame of Array.from(
        object.getElementsByTagNameNS(XDR_NS, 'graphicFrame'),
      )) {
        readChartFrame(context, frame, box, true);
      }
      await importShape(context, object, box, properties);
      return;
    case 'graphicFrame':
      readChartFrame(context, object, box);
      return;
    default:
      // contentPart (ink): unsupported.
      return;
  }
}

/**
 * Imports the pictures and shapes of the drawing part a worksheet references
 * through `<drawing r:id>`. A drawing that cannot be read is skipped rather
 * than failing the whole import, as is each object that fails on its own.
 * Returns the charts of the drawing.
 */
export async function importWorksheetDrawing(params: {
  zip: JSZip;
  worksheetPath: string;
  worksheetDoc: Document;
  worksheet: Worksheet;
  loadThemeXml(): Promise<string | undefined>;
  options: XlsxImportOptions;
}): Promise<DrawingChart[]> {
  const { zip, worksheetPath, worksheetDoc, worksheet, options } = params;

  const drawingRef = firstDirectChild(worksheetDoc.documentElement, 'drawing');
  const drawingRelId =
    drawingRef?.getAttributeNS(R_NS, 'id') ?? drawingRef?.getAttribute('r:id');
  if (!drawingRelId) return [];

  const sheetRels = parsePartRelationships(
    await zip.file(relationshipsPathFor(worksheetPath))?.async('string'),
  );
  const drawingRel = sheetRels.get(drawingRelId);
  if (!drawingRel || drawingRel.external) return [];

  const drawingPartPath = resolvePartTarget(worksheetPath, drawingRel.target);
  const drawingXml = await zip.file(drawingPartPath)?.async('string');
  const drawingDoc = drawingXml ? tryParseXml(drawingXml) : undefined;
  if (!drawingDoc) return [];

  const context: DrawingContext = {
    charts: [],
    drawingPartPath,
    rels: parsePartRelationships(
      await zip.file(relationshipsPathFor(drawingPartPath))?.async('string'),
    ),
    themeXml: await params.loadThemeXml(),
    layout: readExcelLayout(worksheetDoc),
    worksheet,
    options,
    readBytes: async (path: string) =>
      zip.file(normalizeZipPath(path))?.async('uint8array'),
  };

  for (const child of Array.from(drawingDoc.documentElement.children)) {
    const anchor =
      child.localName === 'AlternateContent'
        ? resolveAlternateContent(child)
        : child;
    if (anchor && ANCHOR_NAMES.has(anchor.localName)) {
      await importAnchor(context, anchor);
    }
  }
  return context.charts;
}
