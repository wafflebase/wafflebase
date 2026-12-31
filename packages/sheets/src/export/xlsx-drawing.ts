import { columnWidthToPixels, pointsToPixels } from '../import/xlsx-xml';
import { sniffImageMime } from '../import/xlsx-drawings';
import { parseRef } from '../model/core/coordinates';
import type { Ref } from '../model/core/types';
import type { Worksheet } from '../model/workbook/worksheet-document';
import { safeWorksheetRecordEntries } from '../model/workbook/worksheet-record';
import { DefaultCellHeight, DefaultCellWidth } from '../view/layout';
import { chartPartXml } from './xlsx-chart';
import { XlsxMaxColumn, XlsxMaxRow } from './xlsx-formula';
import {
  OfficeRelationshipNs,
  PartRelationships,
  type SheetPartContext,
  type XlsxPackage,
} from './xlsx-package';
import { escapeXml, XmlHeader } from './xlsx-text';

const EmuPerPx = 9525;
const DrawingNs = 'http://schemas.openxmlformats.org/drawingml/2006';
const DrawingType =
  'application/vnd.openxmlformats-officedocument.drawing+xml';
const ChartType =
  'application/vnd.openxmlformats-officedocument.drawingml.chart+xml';
const MaxImageFetches = 6;

/** What Excel shows. It draws a red cross for a WebP. */
const ImageExtensions = new Map([
  ['image/png', 'png'],
  ['image/jpeg', 'jpeg'],
  ['image/gif', 'gif'],
]);

const emu = (px: number) => Math.round(px * EmuPerPx);

/** A cell from 0 and the px into it, along one axis. */
type Marker = { index: number; offset: number };

/** The px sizes Excel gives the columns or rows of the file. */
class Axis {
  private readonly sizes = new Map<number, number>();
  private readonly defaultSize: number;

  constructor(
    readonly max: number,
    toExcel: (px: number) => number,
    defaultPx: number,
    custom: Record<string, number> | undefined,
    hidden: Iterable<number>,
  ) {
    this.defaultSize = toExcel(defaultPx);
    for (const [index, px] of safeWorksheetRecordEntries(custom)) {
      this.sizes.set(Number(index), toExcel(Math.max(0, px)));
    }
    for (const index of hidden) this.sizes.set(index, 0);
  }

  size(index: number): number {
    return this.sizes.get(index) ?? this.defaultSize;
  }

  /** Where `index` starts on the sheet. */
  start(index: number): number {
    let start = (index - 1) * this.defaultSize;
    for (const [i, size] of this.sizes) {
      if (i < index) start += size - this.defaultSize;
    }
    return start;
  }
}

function sheetAxes(ws: Worksheet): { cols: Axis; rows: Axis } {
  return {
    cols: new Axis(
      XlsxMaxColumn,
      (px) => columnWidthToPixels(Math.min(255, px / 7)),
      DefaultCellWidth,
      ws.colWidths,
      ws.hiddenColumns ?? [],
    ),
    rows: new Axis(
      XlsxMaxRow,
      (px) => pointsToPixels(Math.min(409.5, px * 0.75)),
      DefaultCellHeight,
      ws.rowHeights,
      [...(ws.hiddenRows ?? []), ...(ws.filter?.hiddenRows ?? [])],
    ),
  };
}

/**
 * The cell `offset` px from the start of cell `index`. Excel cuts an offset at
 * the edge of its cell, and the grid lets an object lie far from its anchor.
 */
function locate(axis: Axis, index: number, offset: number): Marker | undefined {
  while (offset < 0 && index > 1) offset += axis.size(--index);
  offset = Math.max(0, offset);
  // At 0 it stays, also on a hidden cell: showing that again must not move it.
  while (offset > 0 && index <= axis.max) {
    const size = axis.size(index);
    if (offset < size) break;
    offset -= size;
    index += 1;
  }
  return index <= axis.max ? { index: index - 1, offset } : undefined;
}

const xfrmBox = (x: number, y: number, width: number, height: number) =>
  `<a:off x="${emu(x)}" y="${emu(y)}"/>` +
  `<a:ext cx="${emu(Math.max(0, width))}" cy="${emu(Math.max(0, height))}"/>`;

type Placement = {
  anchor: string;
  offsetX: number;
  offsetY: number;
  width: number;
  height: number;
};

type Box = { x: number; y: number; width: number; height: number };

function anchorRef(anchor: string): Ref | undefined {
  try {
    const ref = parseRef(anchor);
    return ref.r >= 1 && ref.c >= 1 ? ref : undefined;
  } catch {
    return undefined;
  }
}

/** Collects the anchors of one drawing part. */
class DrawingWriter {
  readonly rels = new PartRelationships();
  private readonly anchors: string[] = [];
  private readonly axes: ReturnType<typeof sheetAxes>;
  /** Excel numbers the objects of a drawing from 2. */
  private nextId = 2;

  constructor(ws: Worksheet) {
    this.axes = sheetAxes(ws);
  }

  /**
   * Whether the object could be placed, and only then is it written. `box` is
   * relative to the anchor cell; `write` gets where it starts on the sheet.
   */
  private add(
    anchor: string,
    box: Box,
    turned: boolean,
    write: (x: number, y: number) => string,
  ): boolean {
    const ref = anchorRef(anchor);
    if (!ref || !Object.values(box).every(Number.isFinite)) return false;
    const { cols, rows } = this.axes;
    const width = Math.max(0, box.width);
    const height = Math.max(0, box.height);
    const col = locate(cols, ref.c, box.x);
    const row = locate(rows, ref.r, box.y);
    if (!col || !row) return false;
    const object = () =>
      write(
        cols.start(col.index + 1) + col.offset,
        rows.start(row.index + 1) + row.offset,
      );
    const marker = (tag: string, c: Marker, r: Marker) =>
      `<xdr:${tag}><xdr:col>${c.index}</xdr:col><xdr:colOff>${emu(c.offset)}</xdr:colOff>` +
      `<xdr:row>${r.index}</xdr:row><xdr:rowOff>${emu(r.offset)}</xdr:rowOff></xdr:${tag}>`;
    const from = marker('from', col, row);
    if (!turned) {
      this.anchors.push(
        `<xdr:oneCellAnchor>${from}<xdr:ext cx="${emu(width)}" cy="${emu(height)}"/>${object()}<xdr:clientData/></xdr:oneCellAnchor>`,
      );
      return true;
    }
    // Which box an `ext` holds for a turned shape is not written down
    // anywhere. For two cells it is known, and Excel writes these itself.
    const toCol = locate(cols, col.index + 1, col.offset + width);
    const toRow = locate(rows, row.index + 1, row.offset + height);
    if (!toCol || !toRow) return false;
    this.anchors.push(
      `<xdr:twoCellAnchor editAs="oneCell">${from}${marker('to', toCol, toRow)}${object()}<xdr:clientData/></xdr:twoCellAnchor>`,
    );
    return true;
  }

  /** `write` gets the `<xdr:cNvPr>` of the object and the inside of its xfrm. */
  addObject(
    at: Placement,
    name: string,
    alt: string | undefined,
    write: (properties: string, xfrm: string) => string,
  ): boolean {
    const properties =
      `<xdr:cNvPr id="${this.nextId}" name="${escapeXml(`${name} ${this.nextId - 1}`)}"` +
      `${alt ? ` descr="${escapeXml(alt)}"` : ''}/>`;
    const box = {
      x: at.offsetX || 0,
      y: at.offsetY || 0,
      width: at.width,
      height: at.height,
    };
    const written = this.add(at.anchor, box, false, (x, y) =>
      write(properties, xfrmBox(x, y, box.width, box.height)),
    );
    if (!written) return false;
    this.nextId += 1;
    return true;
  }

  /** Adds what an `XlsxShapeSerializer` returned. */
  addShape(at: Placement, xml: string): boolean {
    // The first is the outermost one. A connector need not fill the shape.
    const xfrm =
      /<a:xfrm([^>]*)><a:off x="(-?\d+)" y="(-?\d+)"\/><a:ext cx="(\d+)" cy="(\d+)"\/>/.exec(
        xml,
      );
    if (!xfrm) return false;
    const [x, y, width, height] = xfrm.slice(2).map((v) => Number(v) / EmuPerPx);
    let box: Box = {
      x: (at.offsetX || 0) + x,
      y: (at.offsetY || 0) + y,
      width,
      height,
    };
    // Excel anchors a shape turned this far by the box it then covers.
    const degrees = Number(/ rot="(-?\d+)"/.exec(xfrm[1])?.[1] ?? 0) / 60_000;
    const turn = ((degrees % 180) + 180) % 180;
    const turned = turn >= 45 && turn < 135;
    if (turned) {
      box = {
        x: box.x + (width - height) / 2,
        y: box.y + (height - width) / 2,
        width: height,
        height: width,
      };
    }

    // Excel goes by the anchor, but Numbers and Quick Look by this.
    const left = turned ? (height - width) / 2 : 0;
    return this.add(at.anchor, box, turned, (x, y) =>
      this.adopt(
        xml.replace(
          xfrm[0],
          `<a:xfrm${xfrm[1]}>${xfrmBox(x + left, y - left, width, height)}`,
        ),
      ),
    );
  }

  /** `xml` with the ids and relationships of this drawing. */
  private adopt(xml: string): string {
    const before = this.nextId - 1;
    return xml
      .replace(/(<xdr:cNvPr id=|<a:(?:st|end)Cxn id=)"(\d+)"/g, (_, tag, id) => {
        const own = before + Number(id);
        this.nextId = Math.max(this.nextId, own + 1);
        return `${tag}"${own}"`;
      })
      .replace(/(<a:hlink\w+ r:id=)"([^"]+)"/g, (_, tag, href) => {
        const type = `${OfficeRelationshipNs}/hyperlink`;
        return `${tag}"${this.rels.add(type, unescapeXml(href), true)}"`;
      });
  }

  toXml(): string | undefined {
    if (this.anchors.length === 0) return undefined;
    return (
      `${XmlHeader}<xdr:wsDr xmlns:xdr="${DrawingNs}/spreadsheetDrawing" xmlns:a="${DrawingNs}/main" xmlns:r="${OfficeRelationshipNs}">` +
      `${this.anchors.join('')}</xdr:wsDr>`
    );
  }
}

function unescapeXml(text: string): string {
  const entities: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };
  return text.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => entities[name]);
}

/** Media paths by `src`, undefined for one that is left out, per workbook. */
const mediaPaths = new WeakMap<XlsxPackage, Map<string, string | undefined>>();

async function loadImages(
  { pkg, options: { fetchImage } }: SheetPartContext,
  sources: Iterable<string>,
): Promise<ReadonlyMap<string, string | undefined>> {
  let paths = mediaPaths.get(pkg);
  if (!paths) mediaPaths.set(pkg, (paths = new Map()));
  const known = paths;
  const queue = [...new Set(sources)].filter((src) => !known.has(src));
  const work = async () => {
    for (let src = queue.shift(); src !== undefined; src = queue.shift()) {
      let bytes: Uint8Array | undefined;
      try {
        bytes = await fetchImage?.(src);
      } catch {
        // Left out and counted: one image must not cost the workbook.
      }
      // The type goes by the bytes, as on import: Excel repairs a file whose
      // picture is not what its extension says.
      const mime = bytes && sniffImageMime(bytes);
      const extension = mime && ImageExtensions.get(mime);
      if (!bytes || !extension) {
        known.set(src, undefined);
        continue;
      }
      const path = pkg.nextPath('xl/media/image', extension);
      pkg.addFile(path, mime, bytes);
      known.set(src, path);
    }
  };
  await Promise.all(Array.from({ length: MaxImageFetches }, work));
  return known;
}

/** `xl/media/image1.png` as a part in `xl/drawings` refers to it. */
const fromDrawing = (path: string) => path.replace(/^xl\//, '../');

async function writeImages(
  context: SheetPartContext,
  drawing: DrawingWriter,
): Promise<void> {
  const images = safeWorksheetRecordEntries(context.ws.images);
  if (images.length === 0) return;
  const paths = await loadImages(context, images.map(([, { src }]) => src));
  for (const [, image] of images) {
    const path = paths.get(image.src);
    const written =
      path !== undefined &&
      drawing.addObject(image, 'Picture', image.alt, (properties, xfrm) => {
        const id = drawing.rels.add(`${OfficeRelationshipNs}/image`, fromDrawing(path));
        return (
          `<xdr:pic><xdr:nvPicPr>${properties}<xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>` +
          `<xdr:blipFill><a:blip r:embed="${id}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>` +
          `<xdr:spPr><a:xfrm>${xfrm}</a:xfrm>` +
          '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic>'
        );
      });
    if (!written) context.report.images += 1;
  }
}

async function writeShapes(
  { ws, options: { serializeShape }, report }: SheetPartContext,
  drawing: DrawingWriter,
): Promise<void> {
  for (const [, shape] of safeWorksheetRecordEntries(ws.shapes)) {
    let xml: string | undefined;
    try {
      xml = await serializeShape?.(shape);
    } catch {
      // Left out and counted, like an image.
    }
    if (!xml || !drawing.addShape(shape, xml)) report.shapes += 1;
  }
}

function writeCharts(context: SheetPartContext, drawing: DrawingWriter): void {
  const { ws, doc, namesByTabId, pkg, options, report } = context;
  for (const [, chart] of safeWorksheetRecordEntries(ws.charts)) {
    const sheetName = namesByTabId.get(chart.sourceTabId);
    const worksheet = doc.sheets[chart.sourceTabId];
    const xml =
      sheetName !== undefined && worksheet
        ? chartPartXml(chart, { sheetName, worksheet, locale: options.locale })
        : undefined;
    const written =
      xml !== undefined &&
      drawing.addObject(chart, 'Chart', chart.altText, (properties, xfrm) => {
        const path = pkg.nextPath('xl/charts/chart');
        pkg.addPart(path, ChartType, xml);
        const id = drawing.rels.add(`${OfficeRelationshipNs}/chart`, fromDrawing(path));
        return (
          `<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr>${properties}<xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr>` +
          `<xdr:xfrm>${xfrm}</xdr:xfrm>` +
          `<a:graphic><a:graphicData uri="${DrawingNs}/chart"><c:chart xmlns:c="${DrawingNs}/chart" r:id="${id}"/></a:graphicData></a:graphic></xdr:graphicFrame>`
        );
      });
    if (!written) report.charts += 1;
  }
}

/**
 * Writes the drawing part of a sheet with its charts, images and shapes, and
 * counts those it leaves out. Returns the `<drawing>` element of the
 * worksheet, or ''.
 */
export async function writeSheetDrawing(
  context: SheetPartContext,
): Promise<string> {
  const drawing = new DrawingWriter(context.ws);
  // Later is on top: the grid stacks its layers in this order.
  await writeImages(context, drawing);
  await writeShapes(context, drawing);
  writeCharts(context, drawing);

  const xml = drawing.toXml();
  if (!xml) return '';
  const path = context.pkg.nextPath('xl/drawings/drawing');
  context.pkg.addPart(path, DrawingType, xml, drawing.rels);
  const id = context.rels.add(`${OfficeRelationshipNs}/drawing`, fromDrawing(path));
  return `<drawing r:id="${id}"/>`;
}
