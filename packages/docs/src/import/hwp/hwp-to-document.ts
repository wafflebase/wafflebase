/**
 * HwpIR → Docs `Document`.
 *
 * One mapper for all three readers (HWPX, HWP 5.0, HWP 3.x). It owns every
 * unit conversion (HWPUNIT → px, 1/100 pt → pt) and every lossy decision,
 * bumping the shared `HwpImportReport` as it goes. It never throws for
 * content: anything it cannot express is dropped or flattened and counted.
 *
 * Model conventions follow `DocxImporter` (covered merge cells, nested
 * table cap, image upload + progress, authored spacing markers, empty
 * paragraphs carrying one empty inline). See `map-style.ts` for the line
 * height and letter spacing conversions.
 */
import type {
  Block,
  BlockStyle,
  Document,
  HeaderFooter,
  HeadingLevel,
  ImageFloat,
  Inline,
  InlineStyle,
  PageSetup,
  PaperSize,
} from '../../model/types.js';
import {
  DEFAULT_BLOCK_STYLE,
  PAPER_SIZES,
  clampImageToWidth,
  generateBlockId,
  inlineStylesEqual,
  isStructuralInline,
  getEffectiveDimensions,
  resolvePageSetup,
  DEFAULT_HEADER_MARGIN_FROM_EDGE,
  DEFAULT_PAGE_SETUP,
} from '../../model/types.js';
import { ownMargins } from '../../view/header-footer-layout.js';
import { SectionMargins } from '../section-margins.js';
import { MAX_TABLE_NESTING_DEPTH } from '../../model/table-nesting.js';
import { SYMBOL_FONT } from '../../model/symbol-font.js';
import { normalizeFloat } from '../../model/image-float.js';
import { readTabStops } from '../../model/tab-stops.js';
import { MAX_LIST_LEVEL } from '../../model/list-level.js';
import { MAX_IMAGE_SIZE } from '../../model/numeric-attrs.js';
import type { ImageUploader } from '../docx-importer.js';
import { hwpUnitToPx } from '../units.js';
import type {
  HwpBinData,
  HwpBorder,
  HwpBorderFill,
  HwpCharShape,
  HwpControl,
  HwpDocument,
  HwpDrawItem,
  HwpHeaderFooter,
  HwpMasterPage,
  HwpPageApply,
  HwpPageDef,
  HwpPageNumberDecoration,
  HwpParagraph,
  HwpParaShape,
  HwpSection,
  HwpShape,
  HwpTable,
} from './ir.js';
import { defaultCharShape, defaultParaShape } from './ir.js';
import type { HwpLimits } from './limits.js';
import type { HwpImportReport } from './report.js';
import { cropKey, resolveImages, type CropInsets, type PictureCrop } from './images.js';
import { charShapeFontSizePt, hangulSpacePt, mapCharShape, mapParaShape, type ParagraphFont } from './map-style.js';
import { mapTable } from './map-table.js';
import { mapSymbolChars, symbolRuns, symbolTableFor } from './symbol-chars.js';
import { equationToRuns } from './equation.js';
import { countPoints } from './drawing.js';
import { drawingToEmf, type DrawingEmf } from './shape-emf.js';
import {
  boxRect,
  docsFirstBaseline,
  hangulFirstBaseline,
  hangulLinePitch,
  hasVisibleFrame,
  masterPageItems,
  paperFrame,
  placeHorizontally,
  type MasterText,
} from './master-page.js';

/**
 * Re-encode an image the editor cannot display into PNG/JPEG. Receives
 * `image/bmp`, `image/tiff`, `image/wmf` or `image/emf` (WMF/EMF are Windows
 * metafiles: rasterize them, e.g. with `rasterizeMetafile` from
 * `@wafflebase/docs/hwp`). Simple drawing objects (lines, rectangles,
 * ellipses, polygons…) arrive here too, encoded as `image/emf`. Resolve
 * `undefined` to skip the image.
 */
export type ImageConverter = (
  bytes: Uint8Array,
  mime: string,
  crop?: CropInsets,
) => Promise<{ bytes: Uint8Array; mime: string } | undefined>;

export interface MapOptions {
  report: HwpImportReport;
  imageUploader?: ImageUploader;
  onProgress?: (done: number, total: number) => void;
  convertImage?: ImageConverter;
  limits: HwpLimits;
}

export { equationPlaceholder } from './equation.js';

const OBJECT_REPLACEMENT = '\uFFFC';
const PAGE_NUMBER_TEXT = '#';
const PAPER_TOLERANCE_PX = 2;
/** Hangul's tab stops where a paragraph has none of its own: every 40 pt, in px. */
const DEFAULT_TAB = 53.33;
/** From the left edge of a marker like "1." to its text, in Hangul: the marker and a half-em gap. */
const LIST_MARKER_ROOM_EM = 1.4;

/** That room in px, beside text of `sizePt`. */
export function listMarkerRoom(sizePt: number): number {
  return Math.round(LIST_MARKER_ROOM_EM * sizePt * (96 / 72) * 100) / 100;
}

function round2(v: number): number {
  return Math.round(v * 100) / 100;
}

function textBlock(type: Block['type'], inlines: Inline[], style: BlockStyle): Block {
  return { id: generateBlockId(), type, inlines, style };
}

function ruleBlock(type: 'page-break' | 'horizontal-rule'): Block {
  return { id: generateBlockId(), type, inlines: [], style: { ...DEFAULT_BLOCK_STYLE } };
}

function emptyParagraph(): Block {
  return textBlock('paragraph', [{ text: '', style: {} }], { ...DEFAULT_BLOCK_STYLE });
}

/** Merge adjacent text runs with identical styles; structural runs stay alone. */
function mergeInlines(inlines: Inline[]): Inline[] {
  const out: Inline[] = [];
  for (const inline of inlines) {
    const prev = out[out.length - 1];
    if (
      prev &&
      !isStructuralInline(prev) &&
      !isStructuralInline(inline) &&
      inlineStylesEqual(prev.style, inline.style)
    ) {
      prev.text += inline.text;
    } else {
      out.push({ text: inline.text, style: { ...inline.style } });
    }
  }
  return out;
}

/** Where a paragraph sits: only the body takes page breaks. */
interface ParaContext {
  /** Tables already entered (0 = body / header / note). */
  tableDepth: number;
  /** Width (px) of the text the paragraphs stand in. */
  width: number;
  /** True for top-level body paragraphs (page breaks allowed). */
  body: boolean;
  /**
   * Inside a header/footer, the only place the editor swaps a page-number
   * inline's placeholder for the real number.
   */
  headerFooter?: boolean;
}

/** A drawing object rendered as one picture: its image id and EMF encoding. */
interface ShapeDrawing {
  id: string;
  emf: DrawingEmf;
}

/**
 * The geometry a shape is drawn with as a single picture: its own items, or
 * every member's for a group made only of such shapes. A shape that holds
 * text keeps flattening its text instead (no picture).
 */
function shapeItems(shape: HwpShape): HwpDrawItem[] | undefined {
  if (shape.textParagraphs?.length) return undefined;
  if (shape.children?.length) {
    const items: HwpDrawItem[] = [];
    for (const child of shape.children) {
      const childItems = child.kind === 'shape' ? shapeItems(child) : undefined;
      if (!childItems) return undefined;
      items.push(...childItems);
    }
    return items;
  }
  return shape.drawing?.length ? shape.drawing : undefined;
}

/** Shapes a drawn shape stands for in the `shapes` notice: one per group member. */
function shapeCount(shape: HwpShape): number {
  if (!shape.children?.length) return 1;
  let n = 0;
  for (const child of shape.children) n += child.kind === 'shape' ? shapeCount(child) : 1;
  return n;
}

/** FNV-1a over the bytes: buckets identical EMF encodings for dedup. */
function bytesHash(bytes: Uint8Array): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) h = Math.imul(h ^ bytes[i], 0x01000193);
  return h >>> 0;
}

function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

/**
 * Collect every picture binDataId referenced anywhere, in reading order,
 * and encode each drawable shape. Drawings live in their own namespace
 * (never in the bin-id one, whose ids a hostile HWPX manifest chooses):
 * identical encodings share one id, and at most `maxDrawings` distinct
 * drawings, holding at most `maxDrawingBytes` of encoded EMF and
 * `maxDrawingPixels` of displayed area, are kept —
 * past either a new shape is walked like an undrawable one, so the mapper
 * reports it dropped (duplicates of kept drawings still share theirs).
 */
function collectImages(
  ir: HwpDocument,
  limits: HwpLimits,
): {
  ids: string[];
  crops: Map<string, PictureCrop[]>;
  drawings: Map<HwpShape, ShapeDrawing>;
  uniqueDrawings: ShapeDrawing[];
} {
  const ids: string[] = [];
  const crops = new Map<string, PictureCrop[]>();
  const drawings = new Map<HwpShape, ShapeDrawing>();
  const uniqueDrawings: ShapeDrawing[] = [];
  const byHash = new Map<number, ShapeDrawing[]>();
  /** The drawing for `emf`: an identical earlier one, a new one, or none past the cap. */
  let drawingBytes = 0;
  let drawingPixels = 0;
  const register = (emf: DrawingEmf): ShapeDrawing | undefined => {
    const hash = bytesHash(emf.bytes);
    const bucket = byHash.get(hash) ?? [];
    const same = bucket.find((d) => bytesEqual(d.emf.bytes, emf.bytes));
    if (same) return same;
    if (uniqueDrawings.length >= limits.maxDrawings) return undefined;
    if (drawingBytes + emf.bytes.byteLength > limits.maxDrawingBytes) return undefined;
    // Raster cost follows the declared box, not the (tiny) EMF: bound it too.
    const pixels = hwpUnitToPx(Math.max(0, emf.width)) * hwpUnitToPx(Math.max(0, emf.height));
    if (!Number.isFinite(pixels) || drawingPixels + pixels > limits.maxDrawingPixels) return undefined;
    drawingBytes += emf.bytes.byteLength;
    drawingPixels += pixels;
    const drawing = { id: `shape-${uniqueDrawings.length + 1}`, emf };
    uniqueDrawings.push(drawing);
    bucket.push(drawing);
    byHash.set(hash, bucket);
    return drawing;
  };
  const visitParas = (paras: HwpParagraph[] | undefined): void => {
    for (const p of paras ?? []) {
      for (const inline of p.inlines) {
        if (inline.kind === 'control') visitControl(inline.control, false);
      }
    }
  };
  const visitControl = (c: HwpControl, inGroup: boolean): void => {
    switch (c.kind) {
      case 'picture': {
        const crop = pictureCrop(c);
        if (crop) {
          const list = crops.get(c.binDataId) ?? [];
          if (!list.some((k) => cropKey(c.binDataId, k) === cropKey(c.binDataId, crop))) list.push(crop);
          crops.set(c.binDataId, list);
        } else {
          ids.push(c.binDataId);
        }
        visitParas(c.caption);
        break;
      }
      case 'table':
        for (const cell of c.cells) visitParas(cell.paragraphs);
        visitParas(c.caption);
        break;
      case 'footnote':
      case 'endnote':
        visitParas(c.paragraphs);
        break;
      case 'shape': {
        const items = shapeItems(c);
        if (items && countPoints(items) <= limits.maxDrawingPoints) {
          // A group member's coordinates are its group's: crop to its own bounds.
          const emf = drawingToEmf(items, inGroup ? undefined : c);
          const drawing = emf && register(emf);
          if (drawing) {
            drawings.set(c, drawing);
            break;
          }
        }
        visitParas(c.textParagraphs);
        for (const child of c.children ?? []) visitControl(child, true);
        break;
      }
      default:
        break;
    }
  };
  for (const section of ir.sections) {
    visitParas(section.paragraphs);
  }
  // Header/footer of the first section are the only ones mapped.
  const first = ir.sections[0];
  if (first) {
    const header = chooseHeaderFooter(first.headers);
    visitParas(header?.paragraphs);
    visitParas(chooseHeaderFooter(first.footers)?.paragraphs);
    // The master page stands in for a header without content.
    if (!header || !hasContent(header.paragraphs)) visitParas(masterPageText(first));
  }
  return { ids, crops, drawings, uniqueDrawings };
}

/** A picture's crop as `resolveImages` takes it, or none when uncropped. */
function pictureCrop(pic: Extract<HwpControl, { kind: 'picture' }>): PictureCrop | undefined {
  if (pic.crop) return { fractions: pic.crop };
  if (pic.cropRect) return { rect: pic.cropRect };
  return undefined;
}

class HwpMapper {
  private readonly report: HwpImportReport;
  private readonly notes: Block[] = [];
  private noteNumber = 0;
  /** The master page whose text became the header, if any. */
  private masterPageUsed: HwpMasterPage | undefined;
  /** Page content width (px) images are clamped to. */
  contentWidth = DEFAULT_PAGE_SETUP.paperSize.width - 192;
  /** Page margins (px) beside that content. */
  private pageLeft = 96;
  private pageRight = 96;
  private pageTop = 96;

  constructor(
    private readonly ir: HwpDocument,
    options: MapOptions,
    private readonly images: Map<string, string>,
    private readonly drawings: Map<HwpShape, ShapeDrawing> = new Map(),
    private readonly drawingImages: Map<string, string> = new Map(),
  ) {
    this.report = options.report;
  }

  // ── Document ────────────────────────────────────────────────────────

  map(): Document {
    const ir = this.ir;
    const first = ir.sections[0];
    const pageSetup = first?.pageDef ? mapPageSetup(first.pageDef) : undefined;
    if (pageSetup) {
      const resolved = resolvePageSetup(pageSetup);
      const w = resolved.orientation === 'landscape' ? resolved.paperSize.height : resolved.paperSize.width;
      this.contentWidth = Math.max(1, w - resolved.margins.left - resolved.margins.right);
      this.pageLeft = resolved.margins.left;
      this.pageRight = resolved.margins.right;
      this.pageTop = resolved.margins.top;
    }

    const blocks: Block[] = [];
    const margins = new SectionMargins(pageSetup);
    ir.sections.forEach((section, i) => {
      if (i > 0) blocks.push(ruleBlock('page-break'));
      if ((section.columnCount ?? 1) > 1) this.report.multiColumnFlattened++;
      const mapped = this.mapParagraphs(section.paragraphs, { tableDepth: 0, width: this.contentWidth, body: true });
      if (pageSetup) margins.section(sectionSetup(section.pageDef, pageSetup), mapped);
      blocks.push(...mapped);
    });
    margins.mark(blocks);

    const doc: Document = { blocks };
    if (pageSetup) doc.pageSetup = pageSetup;
    if (first) {
      const header = this.mapHeaderFooter(first, 'header');
      const footer = this.mapHeaderFooter(first, 'footer');
      if (header) doc.header = header;
      if (footer) doc.footer = footer;
      for (const { pageDef } of ir.sections.slice(1)) {
        if (!keepsPageDef(pageDef, first.pageDef, doc)) this.report.sectionsMerged++;
      }
      this.countDroppedMasterPages();
      // The model has one header and one footer: a later section that
      // redefines them with different content loses it — say so.
      const firstText = {
        header: headerFooterText(chooseHeaderFooter(first.headers)),
        footer: headerFooterText(chooseHeaderFooter(first.footers)),
      };
      for (const section of ir.sections.slice(1)) {
        for (const kind of ['header', 'footer'] as const) {
          const chosen = chooseHeaderFooter(kind === 'header' ? section.headers : section.footers);
          if (chosen && headerFooterText(chosen) !== firstText[kind]) {
            this.report.sectionHeaderFooterDropped++;
          }
        }
      }
    }

    if (this.notes.length > 0) {
      blocks.push(ruleBlock('horizontal-rule'), ...this.notes);
    }
    // Leave the caret somewhere to land after a trailing table or break.
    const last = blocks[blocks.length - 1];
    if (!last || last.type === 'table' || last.type === 'page-break' || last.type === 'horizontal-rule') {
      blocks.push(emptyParagraph());
    }
    return doc;
  }

  private mapHeaderFooter(section: HwpSection, kind: 'header' | 'footer'): HeaderFooter | undefined {
    const list: HwpHeaderFooter[] = kind === 'header' ? section.headers : section.footers;
    const chosen = chooseHeaderFooter(list);
    this.report.evenOddHeaderFooterDropped += countOtherPageKinds(list, chosen?.apply);
    const pd = section.pageDef;
    let edge = pd
      ? round2(hwpUnitToPx(kind === 'header' ? pd.marginTop : pd.marginBottom))
      : DEFAULT_HEADER_MARGIN_FROM_EDGE;
    const hfCtx: ParaContext = { tableDepth: 0, width: this.contentWidth, body: false, headerFooter: true };

    let blocks = chosen && hasContent(chosen.paragraphs) ? this.mapParagraphs(chosen.paragraphs, hfCtx) : [];
    const own = blocks.length > 0;
    if (!own && kind === 'header') {
      // Hangul paints the master page's text on every page; with no
      // header of its own, the header is the nearest place for it.
      const items = masterPageItems(chooseMasterPage(section.masterPages)?.paragraphs);
      if (items.length > 0) {
        const placed = this.mapMasterText(items, section, hfCtx);
        blocks = placed.blocks;
        if (placed.marginFromEdge !== undefined) edge = placed.marginFromEdge;
        if (blocks.length > 0) this.masterPageUsed = chooseMasterPage(section.masterPages);
      }
    }
    const wanted = kind === 'header' ? 'top' : 'bottom';
    // A header/footer of the file's own wins over the page-number setting.
    if (!own && section.pageNumberPosition === wanted && !blocks.some(hasPageNumber)) {
      blocks.push(
        textBlock('paragraph', pageNumberInlines(section.pageNumberDecoration), {
          ...DEFAULT_BLOCK_STYLE,
          alignment: section.pageNumberAlign ?? 'center',
        }),
      );
    }
    return blocks.length > 0 ? { blocks, marginFromEdge: edge } : undefined;
  }

  /**
   * Master-page text as header blocks, each paragraph aligned/indented to
   * sit where Hangul draws its text box, and the header edge solved so the
   * first box's first baseline matches Hangul's (see `master-page.ts`).
   * A box's visible outline or fill has no block equivalent: reported.
   */
  private mapMasterText(
    items: MasterText[],
    section: HwpSection,
    ctx: ParaContext,
  ): { blocks: Block[]; marginFromEdge?: number } {
    const blocks: Block[] = [];
    const paper = section.pageDef ? paperFrame(section.pageDef) : undefined;
    const framed = new Set<HwpShape>();
    let marginFromEdge: number | undefined;
    let firstBox: HwpShape | undefined;
    for (const { para, box } of items) {
      const mapped = this.mapParagraphs([para], ctx);
      const rect = box && paper ? boxRect(box, paper) : undefined;
      if (box && hasVisibleFrame(box) && !framed.has(box)) {
        framed.add(box);
        this.report.textBoxesFlattened++;
      }
      if (box && rect && paper) {
        const tb = box.textBox;
        const textLeft = rect.x + hwpUnitToPx(tb?.marginLeft ?? 0);
        const textRight = rect.x + rect.width - hwpUnitToPx(tb?.marginRight ?? 0);
        for (const b of mapped) {
          if (b.type === 'table' || b.type === 'page-break' || b.type === 'horizontal-rule') continue;
          b.style = { ...b.style, ...placeHorizontally(b.style, textLeft, textRight, paper.bodyLeft, paper.bodyRight) };
        }
        const first = mapped.find((b) => b.type !== 'table');
        if (firstBox === undefined && first) {
          firstBox = box;
          const lines = items
            .filter((i) => i.box === box)
            .map((i) => {
              const size = (charShapeFontSizePt(this.charShape(firstCharShapeId(i.para))) * 96) / 72;
              return { size, pitch: hangulLinePitch(this.ir.paraShapes[i.para.paraShapeId] ?? defaultParaShape(), size) };
            });
          const baseline = hangulFirstBaseline(box, rect, lines);
          // Only a box whose text starts inside the header band moves the edge.
          if (baseline - (lines[0]?.size ?? 0) < paper.bodyTop) {
            marginFromEdge = round2(Math.max(0, baseline - docsFirstBaseline(first)));
          }
        }
      }
      blocks.push(...mapped);
    }
    return marginFromEdge === undefined ? { blocks } : { blocks, marginFromEdge };
  }

  /**
   * Every master page with content is lost except the one standing in for
   * the header (and later sections' copies of its text).
   */
  private countDroppedMasterPages(): void {
    const used = this.masterPageUsed;
    const usedText = used ? paragraphsText(textBoxParagraphs(used.paragraphs)) : undefined;
    for (const section of this.ir.sections) {
      for (const page of section.masterPages ?? []) {
        if (page === used || !hasContent(page.paragraphs)) continue;
        if (usedText !== undefined && paragraphsText(textBoxParagraphs(page.paragraphs)) === usedText) continue;
        // A page bound to the last page / page N would need a header that
        // differs per page; the model has one header for every page.
        if (page.pageSpecific) this.report.pageMasterPagesDropped++;
        else this.report.masterPagesDropped++;
      }
    }
  }

  // ── Paragraphs ──────────────────────────────────────────────────────

  mapParagraphs(paras: HwpParagraph[], ctx: ParaContext): Block[] {
    const out: Block[] = [];
    paras.forEach((p, i) => {
      out.push(...this.mapParagraph(p, ctx, ctx.tableDepth > 0 && i === paras.length - 1));
    });
    return out;
  }

  private charShape(id: number | undefined): HwpCharShape {
    return (id !== undefined ? this.ir.charShapes[id] : undefined) ?? defaultCharShape();
  }

  /** Run text with symbol-font private-use characters decoded. */
  private inlineText(text: string, charShapeId: number): string {
    return mapSymbolChars(text, symbolTableFor(this.ir, this.charShape(charShapeId)));
  }

  private inlineStyle(id: number | undefined): InlineStyle {
    const mapped = mapCharShape(this.ir, this.charShape(id));
    return mapped.style;
  }

  /**
   * The char shape an empty paragraph's line is measured with: the
   * paragraph's start shape, else its first run's, else its style's.
   */
  private startCharShapeId(p: HwpParagraph): number | undefined {
    if (p.charShapeId !== undefined) return p.charShapeId;
    const firstText = p.inlines.find((i) => i.kind === 'text');
    return firstText?.kind === 'text' ? firstText.charShapeId : this.ir.styles[p.styleId]?.charShapeId;
  }

  /** The paragraph's tallest run font — what its line height is relative to. */
  private paragraphFont(p: HwpParagraph): ParagraphFont {
    let best: ParagraphFont | undefined;
    for (const inline of p.inlines) {
      if (inline.kind !== 'text' || !inline.text) continue;
      const cs = this.charShape(inline.charShapeId);
      const sizePt = charShapeFontSizePt(cs);
      if (!best || sizePt > best.sizePt) {
        const symbols = symbolRuns(this.inlineText(inline.text, inline.charShapeId)).every((run) => run.symbol);
        best = { sizePt, family: symbols ? SYMBOL_FONT : mapCharShape(this.ir, cs).style.fontFamily };
      }
    }
    if (best) return best;
    // Empty paragraph: its own (or its first run's, or style's) char shape.
    const cs = this.charShape(this.startCharShapeId(p));
    return { sizePt: charShapeFontSizePt(cs), family: mapCharShape(this.ir, cs).style.fontFamily };
  }

  /** Block type + list/heading metadata for a paragraph. */
  private blockKind(p: HwpParagraph, ps: HwpParaShape): {
    type: Block['type'];
    headingLevel?: HeadingLevel;
    listKind?: 'ordered' | 'unordered';
    listLevel?: number;
  } {
    if (ps.headingType === 'outline') {
      return { type: 'heading', headingLevel: clampHeading(ps.headingLevel + 1) };
    }
    if (ps.headingType === 'number' || ps.headingType === 'bullet') {
      return {
        type: 'list-item',
        listKind: ps.headingType === 'number' ? 'ordered' : 'unordered',
        listLevel: Math.max(0, Math.min(MAX_LIST_LEVEL, ps.headingLevel | 0)),
      };
    }
    const style = this.ir.styles[p.styleId];
    for (const name of [style?.name, style?.engName]) {
      const m = name?.trim().match(/^(?:개요|outline)\s*(\d+)$/i);
      if (m) return { type: 'heading', headingLevel: clampHeading(parseInt(m[1], 10)) };
    }
    return { type: 'paragraph' };
  }

  /** `endsCell`: nothing follows the paragraph in its table cell. */
  mapParagraph(p: HwpParagraph, ctx: ParaContext, endsCell = false): Block[] {
    const ps = this.ir.paraShapes[p.paraShapeId] ?? defaultParaShape();
    const kind = this.blockKind(p, ps);
    const font = this.paragraphFont(p);
    const blockStyle = mapParaShape(ps, font);
    if (p.inlines.some((i) => i.kind === 'tab')) {
      blockStyle.defaultTab = DEFAULT_TAB;
      const stops = readTabStops(ps.tabStops?.map((stop) => ({ ...stop, pos: Math.round(hwpUnitToPx(stop.pos) * 100) / 100 })));
      if (stops?.length) blockStyle.tabStops = stops;
    }
    if (kind.type === 'list-item' && blockStyle.textIndent >= 0) {
      // Hangul hangs the text after the marker by itself.
      const room = listMarkerRoom(font.sizePt);
      blockStyle.marginLeft += blockStyle.textIndent + room;
      blockStyle.textIndent = -room;
    }
    const hasText = p.inlines.some((i) => i.kind === 'text' && i.text.trim() !== '');

    const out: Block[] = [];
    if (ctx.body && (p.breakBefore === 'page' || ps.pageBreakBefore)) {
      out.push(ruleBlock('page-break'));
    }
    if (p.inlines.length === 0 && isRule(this.ir.borderFills[ps.borderFillId ?? -1])) return [...out, ruleBlock('horizontal-rule')];
    /** Blocks placed after the paragraph (captions, text boxes, hanging tables). */
    const after: Block[] = [];
    let current: Inline[] = [];
    let emittedText = false;
    /** Whether a table is a character of this paragraph: spaces beside it are on its line. */
    let tableInLine = false;
    let lastStyle: InlineStyle = this.inlineStyle(this.startCharShapeId(p));

    const flush = (force: boolean): void => {
      if (tableInLine && !hasText && current.every((i) => /^[ \u2007]*$/.test(i.text))) current = [];
      const merged = mergeInlines(current.filter((i) => i.text.length > 0));
      if (merged.length === 0 && !force) {
        current = [];
        return;
      }
      const block = textBlock(
        kind.type,
        merged.length > 0 ? merged : [{ text: '', style: { ...lastStyle } }],
        { ...blockStyle },
      );
      if (kind.headingLevel) block.headingLevel = kind.headingLevel;
      if (kind.listKind) {
        block.listKind = kind.listKind;
        block.listLevel = kind.listLevel;
        // Hangul indents a list by its own margins only, whatever the level.
        block.marker = { marginLevel: kind.listLevel };
      }
      out.push(block);
      emittedText = true;
      current = [];
    };

    const placeBlocks = (blocks: Block[]): void => {
      flush(false);
      out.push(...blocks);
    };

    const handleControl = (control: HwpControl): void => {
      switch (control.kind) {
        case 'table': {
          if (control.placement === 'floating') this.report.floatingObjectsInlined++;
          else tableInLine = true;
          const afterText = emittedText || current.some((i) => i.text.trim() !== '');
          const lead = afterText || hasText ? 0 : this.spacesBefore(p, control);
          const blocks = this.mapTableOrFlatten(control, ctx, (width) =>
            this.tableLeft(control, width, ctx, blockStyle, ps, afterText, lead));
          if (blocks[0]?.type === 'table') {
            Object.assign(blocks[0].style, tableRoom(control, ps, font, hasText, endsCell && !textFollows(p, control)));
          }
          if (control.caption) blocks.push(...this.mapParagraphs(control.caption, nested(ctx)));
          if (hasText && hangsBelowFirstLine(control, font)) after.push(...blocks);
          else placeBlocks(blocks);
          break;
        }
        case 'picture': {
          // A crop baked into its own upload replaces the model's crop.
          const crop = pictureCrop(control);
          const baked = crop && this.images.get(cropKey(control.binDataId, crop));
          const src = baked || this.images.get(control.binDataId);
          if (src) {
            const image = this.imageData(control, src, !!baked);
            const float = this.imageFloat(control, ctx, blockStyle, ps);
            if (float) image.float = float;
            else if (control.placement === 'floating') this.report.floatingObjectsInlined++;
            current.push({ text: OBJECT_REPLACEMENT, style: { image } });
          }
          if (control.caption) after.push(...this.mapParagraphs(control.caption, nested(ctx)));
          break;
        }
        case 'equation': {
          // The model has no math: the script becomes linear text in the
          // surrounding run's style, top-level scripts as super/subscript.
          this.report.equations++;
          for (const run of equationToRuns(control.script)) {
            const style: InlineStyle = { ...lastStyle };
            if (run.script) {
              style.superscript = run.script === 'sup' ? true : undefined;
              style.subscript = run.script === 'sub' ? true : undefined;
            }
            current.push({ text: run.text, style });
          }
          break;
        }
        case 'footnote':
        case 'endnote': {
          if (control.kind === 'footnote') this.report.footnotes++;
          else this.report.endnotes++;
          const n = ++this.noteNumber;
          current.push({ text: String(n), style: { ...lastStyle, superscript: true, subscript: undefined } });
          this.appendNote(n, control.paragraphs);
          break;
        }
        case 'shape': {
          const drawn = this.drawings.get(control);
          if (drawn) {
            const src = this.drawingImages.get(drawn.id);
            if (!src) {
              this.report.shapes += shapeCount(control);
              break;
            }
            if (control.placement === 'floating') this.report.floatingObjectsInlined++;
            const box = { kind: 'picture' as const, binDataId: drawn.id, width: drawn.emf.width, height: drawn.emf.height, placement: control.placement };
            current.push({ text: OBJECT_REPLACEMENT, style: { image: this.imageData(box, src) } });
            break;
          }
          const hasText = (control.textParagraphs?.length ?? 0) > 0;
          const hasChildren = (control.children?.length ?? 0) > 0;
          if (hasText) {
            this.report.textBoxesFlattened++;
            after.push(...this.mapParagraphs(control.textParagraphs!, nested(ctx)));
          }
          for (const child of control.children ?? []) handleControl(child);
          if (!hasText && !hasChildren) this.report.shapes++;
          break;
        }
        default:
          // `unsupported`: the reader already counted it.
          break;
      }
    };

    for (const inline of p.inlines) {
      switch (inline.kind) {
        case 'text': {
          const style = this.inlineStyle(inline.charShapeId);
          const href = safeHref(inline.href);
          if (href) style.href = href;
          lastStyle = style;
          for (const run of symbolRuns(this.inlineText(inline.text, inline.charShapeId))) {
            current.push({ text: run.text, style: run.symbol ? { ...style, fontFamily: SYMBOL_FONT } : style });
          }
          break;
        }
        case 'tab':
          current.push({ text: '\t', style: { ...lastStyle } });
          break;
        case 'lineBreak':
          current.push({ text: '\n', style: { ...lastStyle } });
          break;
        case 'pageNumber': {
          // Elsewhere the editor would paint the bare `#` placeholder.
          if (!ctx.headerFooter) {
            this.report.fieldsDropped++;
            break;
          }
          const style = this.inlineStyle(inline.charShapeId);
          current.push({ text: PAGE_NUMBER_TEXT, style: { ...style, pageNumber: true } });
          break;
        }
        case 'control':
          handleControl(inline.control);
          break;
      }
    }
    // The paragraph itself survives when it had text, or when nothing else
    // stood in for it (an empty line is content in a Hangul document).
    const onlyBreak = out.every((b) => b.type === 'page-break');
    flush(!emittedText && onlyBreak);
    out.push(...after);
    return out;
  }

  /** How far the spaces before `table` on its line push it, in px: `flush` drops them. */
  private spacesBefore(p: HwpParagraph, table: HwpTable): number {
    let px = 0;
    for (const inline of p.inlines) {
      if (inline.kind === 'control' && inline.control === table) return px;
      if (inline.kind !== 'text' || inline.text.trim() !== '') px = 0;
      else {
        const fixed = inline.text.split('\u2007').length - 1;
        const pt = hangulSpacePt(this.ir, this.charShape(inline.charShapeId));
        px += ((inline.text.length - fixed) * pt.space + fixed * pt.fixed) * (96 / 72);
      }
    }
    return 0;
  }

  /**
   * Where the left edge of a table `width` px wide goes in the text around it,
   * with spaces `lead` px wide before it on its line.
   */
  private tableLeft(
    table: HwpTable,
    width: number,
    ctx: ParaContext,
    style: BlockStyle,
    ps: HwpParaShape,
    afterText: boolean,
    lead: number,
  ): number {
    // Hangul places the table with its outer margins around it.
    const [before, after] = (table.outerMargin ?? [0, 0]).map(hwpUnitToPx);
    width += before + after;
    const paraLeft = style.marginLeft;
    const paraRight = ctx.width - hwpUnitToPx(ps.marginRight);
    const pos = table.placement === 'floating' ? table.position : undefined;
    if (!pos) {
      // One character of the paragraph: on its first line, or on one below the text before it.
      const left = paraLeft + (afterText ? 0 : style.textIndent) + before;
      const spare = paraRight + before - left - width;
      return style.alignment === 'center' ? left + (spare + lead) / 2 : style.alignment === 'right' ? left + spare : left + lead;
    }
    let [left, right] = [0, ctx.width];
    if (pos.horzRelTo === 'para') [left, right] = [paraLeft + Math.min(0, style.textIndent), paraRight];
    else if (pos.horzRelTo === 'paper' && ctx.tableDepth === 0) [left, right] = [-this.pageLeft, ctx.width + this.pageRight];
    left += before;
    right += before;
    const offset = hwpUnitToPx(pos.horzOffset);
    if (pos.horzAlign === 'center') return (left + right - width) / 2 + offset;
    return pos.horzAlign === 'right' || pos.horzAlign === 'outside' ? right - width - offset : left + offset;
  }

  private mapTableOrFlatten(table: HwpTable, ctx: ParaContext, placeTable: (width: number) => number): Block[] {
    if (ctx.tableDepth < MAX_TABLE_NESTING_DEPTH) {
      return [
        mapTable(
          table,
          {
            borderFills: this.ir.borderFills,
            report: this.report,
            width: ctx.width,
            maxWidth: ctx.width + (ctx.tableDepth === 0 ? this.pageRight : 0),
            placeTable,
            mapCellParagraphs: (paras, depth, width) =>
              this.mapParagraphs(paras, { tableDepth: depth, width, body: false, headerFooter: ctx.headerFooter }),
          },
          ctx.tableDepth,
        ),
      ];
    }
    // Past the editor's nesting cap: keep the text, lose the grid.
    this.report.nestedTablesFlattened++;
    const cells = [...table.cells].sort((a, b) => a.row - b.row || a.col - b.col);
    const out: Block[] = [];
    for (const cell of cells) out.push(...this.mapParagraphs(cell.paragraphs, { ...ctx, body: false }));
    return out;
  }

  private appendNote(n: number, paragraphs: HwpParagraph[]): void {
    const blocks = this.mapParagraphs(paragraphs, { tableDepth: 0, width: this.contentWidth, body: false });
    const firstText = blocks.find((b) => b.type !== 'table' && b.type !== 'page-break');
    const { image: _image, pageNumber: _pageNumber, ...base } = firstText?.inlines[0]?.style ?? {};
    const marker: Inline = { text: `${n} `, style: { ...base, superscript: true, subscript: undefined } };
    if (firstText) {
      firstText.inlines = mergeInlines([marker, ...firstText.inlines.filter((i) => i.text.length > 0)]);
    } else {
      blocks.unshift(textBlock('paragraph', [marker], { ...DEFAULT_BLOCK_STYLE }));
    }
    this.notes.push(...blocks);
  }

  /** The place of a picture over or under the text, or none where the model has none like it. */
  private imageFloat(
    { layer, position: pos, width }: Extract<HwpControl, { kind: 'picture' }>,
    ctx: ParaContext,
    style: BlockStyle,
    ps: HwpParaShape,
  ): ImageFloat | undefined {
    // A header is laid out on its own, and a cell knows nothing of the page.
    if (!layer || !pos || pos.vertAlign !== 'top') return undefined;
    if (!ctx.body && (pos.vertRelTo !== 'para' || pos.horzRelTo === 'paper' || pos.horzRelTo === 'page')) return undefined;
    let [left, right] = [0, ctx.width];
    if (pos.horzRelTo === 'para') [left, right] = [style.marginLeft + Math.min(0, style.textIndent), ctx.width - hwpUnitToPx(ps.marginRight)];
    else if (pos.horzRelTo === 'paper') [left, right] = [-this.pageLeft, ctx.width + this.pageRight];
    const spare = right - left - hwpUnitToPx(width);
    const offset = hwpUnitToPx(pos.horzOffset);
    const x = pos.horzAlign === 'center' ? left + spare / 2 + offset
      : pos.horzAlign === 'right' || pos.horzAlign === 'outside' ? left + spare - offset : left + offset;
    const top = pos.vertRelTo === 'page' ? this.pageTop : 0;
    return normalizeFloat({
      x: round2(x), y: round2(top + hwpUnitToPx(pos.vertOffset)), fromPage: pos.vertRelTo !== 'para', behind: layer === 'behind',
    });
  }

  private imageData(
    pic: Extract<HwpControl, { kind: 'picture' }>,
    src: string,
    cropBaked = false,
  ): NonNullable<InlineStyle['image']> {
    let width = Math.round(hwpUnitToPx(pic.width));
    let height = Math.round(hwpUnitToPx(pic.height));
    if (!(width > 0) || !(height > 0)) {
      width = Math.max(1, width || 100);
      height = Math.max(1, height || 100);
    }
    ({ width, height } = clampImageToWidth(width, height, Math.round(this.contentWidth)));
    width = Math.min(width, MAX_IMAGE_SIZE);
    height = Math.min(height, MAX_IMAGE_SIZE);
    const image: NonNullable<InlineStyle['image']> = { src, width, height };
    if (pic.alt) image.alt = pic.alt;
    const crop = cropBaked ? undefined : pic.crop;
    if (crop) {
      const frac = (v: number) => (Number.isFinite(v) ? Math.min(0.99, Math.max(0, v)) : 0);
      const [l, r, t, b] = [frac(crop.left), frac(crop.right), frac(crop.top), frac(crop.bottom)];
      if (l + r < 1 && t + b < 1) {
        if (l) image.cropLeft = l;
        if (r) image.cropRight = r;
        if (t) image.cropTop = t;
        if (b) image.cropBottom = b;
      }
    }
    return image;
  }
}

/** Whether a paragraph's border is a line under it and nothing else: a rule, when it has no text. */
function isRule(border: HwpBorderFill | undefined): boolean {
  const drawn = (edge: HwpBorder | undefined) => edge !== undefined && edge.type !== 'none';
  return border !== undefined && drawn(border.bottom) && !drawn(border.top) && !drawn(border.left) && !drawn(border.right);
}

/** Last item of `list` with apply kind `apply`. */
function lastOfKind<T extends { apply: HwpPageApply }>(list: readonly T[], apply: HwpPageApply): T | undefined {
  for (let i = list.length - 1; i >= 0; i--) if (list[i].apply === apply) return list[i];
  return undefined;
}

/**
 * The header/footer the model keeps: both-pages first, else odd pages.
 * Within a kind the last control wins — Hangul lets a later control
 * replace an earlier one of the same kind, even with an empty one.
 */
function chooseHeaderFooter(list: HwpHeaderFooter[]): HwpHeaderFooter | undefined {
  return lastOfKind(list, 'both') ?? lastOfKind(list, 'odd');
}

/** The master page that applies to every (else odd) page, by the same rule. */
function chooseMasterPage(list: HwpMasterPage[] | undefined): HwpMasterPage | undefined {
  const pages = (list ?? []).filter((m) => !m.pageSpecific);
  return lastOfKind(pages, 'both') ?? lastOfKind(pages, 'odd');
}

/**
 * Page kinds other than the kept one whose (last) control has content:
 * the even/odd-page headers the single-header model loses. A control
 * replaced by a later one of its own kind is not counted — Hangul never
 * shows it either.
 */
function countOtherPageKinds(list: HwpHeaderFooter[], kept: HwpPageApply | undefined): number {
  return (['both', 'even', 'odd'] as const).filter((apply) => {
    if (apply === kept) return false;
    const last = lastOfKind(list, apply);
    return last !== undefined && hasContent(last.paragraphs);
  }).length;
}

/** True when the paragraphs hold any text or object (not just empty lines). */
function hasContent(paras: HwpParagraph[]): boolean {
  return paras.some((p) =>
    p.inlines.some((i) => (i.kind === 'text' ? i.text.trim().length > 0 : i.kind !== 'tab' && i.kind !== 'lineBreak')),
  );
}

/**
 * The page-number paragraph for a "쪽 번호 매기기" setting: the field with
 * its prefix/suffix attached and the dash one space out, as Hangul draws
 * it ("- 1 -", "(1)").
 */
function pageNumberInlines(decoration: HwpPageNumberDecoration | undefined): Inline[] {
  const dash = decoration?.dash;
  const before = (dash ? `${dash} ` : '') + (decoration?.prefix ?? '');
  const after = (decoration?.suffix ?? '') + (dash ? ` ${dash}` : '');
  const inlines: Inline[] = [];
  if (before) inlines.push({ text: before, style: {} });
  inlines.push({ text: PAGE_NUMBER_TEXT, style: { pageNumber: true } });
  if (after) inlines.push({ text: after, style: {} });
  return inlines;
}

function hasPageNumber(block: Block): boolean {
  return block.inlines.some((i) => i.style.pageNumber);
}

/** The paragraphs a master page shows (see `masterPageItems`). */
function textBoxParagraphs(paras: HwpParagraph[] | undefined): HwpParagraph[] {
  return masterPageItems(paras).map((i) => i.para);
}

/** Char shape of a paragraph's first text run (its dominant face for sizing). */
function firstCharShapeId(p: HwpParagraph): number | undefined {
  for (const i of p.inlines) if (i.kind === 'text') return i.charShapeId;
  return undefined;
}

/** Text paragraphs of the section's master page (empty when it has none). */
function masterPageText(section: HwpSection): HwpParagraph[] {
  return textBoxParagraphs(chooseMasterPage(section.masterPages)?.paragraphs);
}

function paragraphsText(paras: HwpParagraph[]): string {
  return paras.map((p) => p.inlines.map((i) => (i.kind === 'text' ? i.text : '')).join('')).join('\n');
}

/** Plain text of a header/footer, to tell a repeated one from a new one. */
function headerFooterText(hf: HwpHeaderFooter | undefined): string | undefined {
  return hf ? paragraphsText(hf.paragraphs) : undefined;
}

function nested(ctx: ParaContext): ParaContext {
  return { tableDepth: ctx.tableDepth, width: ctx.width, body: false, headerFooter: ctx.headerFooter };
}

/**
 * Whether a floating table starts below its paragraph's first line. Text goes
 * around it there; here it stands after the paragraph.
 */
function hangsBelowFirstLine(table: HwpTable, font: ParagraphFont): boolean {
  const pos = table.placement === 'floating' ? table.position : undefined;
  return pos?.vertRelTo === 'para' && pos.vertAlign === 'top' && pos.vertOffset >= font.sizePt * 100;
}

/** Whether `p` has text, or what becomes some, after `control`: it gets a block below it. */
function textFollows({ inlines }: HwpParagraph, control: HwpControl): boolean {
  const at = inlines.findIndex((i) => i.kind === 'control' && i.control === control);
  return inlines.slice(at + 1).some((i) => (i.kind === 'text' ? i.text.trim() !== ''
    : i.kind === 'control' && ((i.control.kind === 'equation' && i.control.script.trim() !== '')
      || (i.control.kind === 'picture' && i.control.placement !== 'floating'))));
}

/**
 * The room above and below a table. A treat-as-char one is a character of its
 * paragraph's line: the line is as high as the table with its outer margins,
 * and like any line has its gap below, unless it ends a cell. The paragraph's
 * own spacing goes with the text when there is some.
 */
function tableRoom(
  table: HwpTable,
  ps: HwpParaShape,
  font: ParagraphFont,
  hasText: boolean,
  endsCell: boolean,
): Pick<BlockStyle, 'marginTop' | 'marginBottom' | 'authoredMarginTop' | 'authoredMarginBottom'> {
  const [, , above, below] = (table.outerMargin ?? [0, 0, 0, 0]).map(hwpUnitToPx);
  let [top, bottom] = [above, below];
  if (table.placement === 'inline') {
    if (!hasText) top += hwpUnitToPx(ps.spacingBefore);
    if (!endsCell) {
      if (!hasText) bottom += hwpUnitToPx(ps.spacingAfter);
      // A fixed or least pitch is met by the table itself.
      if (ps.lineSpacingType === 'percent' || ps.lineSpacingType === 'betweenLines') {
        const size = font.sizePt * (96 / 72);
        bottom += Math.max(0, hangulLinePitch(ps, size) - size);
      }
    }
  }
  const px = (v: number) => (Number.isFinite(v) ? Math.max(0, round2(v)) : 0);
  return { marginTop: px(top), marginBottom: px(bottom), authoredMarginTop: true, authoredMarginBottom: true };
}

function clampHeading(level: number): HeadingLevel {
  return Math.max(1, Math.min(6, Number.isFinite(level) ? Math.trunc(level) : 1)) as HeadingLevel;
}

/** Whether pages set up as `a` and `b` are of one size, and `a` has margins such a page can hold. */
function sharesPage(a: PageSetup, b: PageSetup): boolean {
  const [page, other] = [getEffectiveDimensions(a), getEffectiveDimensions(b)];
  const { top, bottom } = a.margins;
  return page.width === other.width && page.height === other.height
    && ownMargins({ style: { pageTop: top, pageBottom: bottom } }, page.height) !== undefined;
}

/** The page setup of a later section: the document's where its own cannot be kept. */
function sectionSetup(pageDef: HwpPageDef | undefined, document: PageSetup): PageSetup {
  const own = pageDef && mapPageSetup(pageDef);
  return own && sharesPage(own, document) ? own : document;
}

/**
 * Whether a later section's pages come out as its page definition has them.
 * The document has one width of text, and one place for each header and footer.
 */
function keepsPageDef(
  own: HwpPageDef | undefined, first: HwpPageDef | undefined, { header, footer }: Pick<Document, 'header' | 'footer'>,
): boolean {
  if (!own || !first) return own === first;
  // Sections of one file differ by a unit or so where they are meant to be alike.
  const same = (...keys: Exclude<keyof HwpPageDef, 'landscape'>[]) =>
    keys.every((k) => Math.abs(hwpUnitToPx(own[k] - first[k])) < 0.5);
  if (own.landscape !== first.landscape || !same('width', 'height', 'marginLeft', 'marginRight', 'marginGutter')) return false;
  if ((header && !same('marginTop')) || (footer && !same('marginBottom'))) return false;
  return same('marginTop', 'marginHeader', 'marginBottom', 'marginFooter') || sharesPage(mapPageSetup(own), mapPageSetup(first));
}

/**
 * HWP page definition → `PageSetup`.
 *
 * HWP's top/bottom margins run from the paper edge to the header/footer
 * area, and the body starts below the header (`marginTop + marginHeader`).
 * The model's margins are the *body* box with the header placed
 * `marginFromEdge` from the edge, so header/footer heights fold into the
 * body margins and the header sits at `marginTop`. The gutter folds into the
 * left margin.
 */
export function mapPageSetup(pd: HwpPageDef): PageSetup {
  const w = hwpUnitToPx(pd.width);
  const h = hwpUnitToPx(pd.height);
  // Effective (as-laid-out) box: HWP stores paper size before orientation.
  const effW = pd.landscape ? h : w;
  const effH = pd.landscape ? w : h;
  const orientation: PageSetup['orientation'] = effW > effH ? 'landscape' : 'portrait';
  const portraitW = Math.min(w, h);
  const portraitH = Math.max(w, h);
  const paperSize: PaperSize = matchPaper(portraitW, portraitH);
  return resolvePageSetup({
    paperSize,
    orientation,
    margins: {
      top: round2(hwpUnitToPx(pd.marginTop + pd.marginHeader)),
      bottom: round2(hwpUnitToPx(pd.marginBottom + pd.marginFooter)),
      left: round2(hwpUnitToPx(pd.marginLeft + pd.marginGutter)),
      right: round2(hwpUnitToPx(pd.marginRight)),
    },
  });
}

function matchPaper(width: number, height: number): PaperSize {
  for (const paper of Object.values(PAPER_SIZES)) {
    if (
      Math.abs(paper.width - width) <= PAPER_TOLERANCE_PX &&
      Math.abs(paper.height - height) <= PAPER_TOLERANCE_PX
    ) {
      return { ...paper };
    }
  }
  return { name: 'Custom', width: Math.round(width), height: Math.round(height) };
}

/** Map the format-neutral IR onto a Docs `Document`. */
export async function mapHwpToDocument(ir: HwpDocument, options: MapOptions): Promise<Document> {
  const { ids, crops, drawings, uniqueDrawings } = collectImages(ir, options.limits);
  // Pictures and drawings resolve separately (their ids are separate
  // namespaces) but report one progress run over both.
  const pictureCount = new Set([...ids, ...crops.keys()]).size;
  const total = pictureCount + uniqueDrawings.length;
  const { onProgress } = options;
  const images = await resolveImages(ids, ir.binData, {
    report: options.report,
    imageUploader: options.imageUploader,
    onProgress: onProgress && ((done) => onProgress(done, total)),
    convertImage: options.convertImage,
    crops,
    limits: options.limits,
  });
  // Drawing objects travel as EMF so they share the picture pipeline
  // (convertImage → upload) without touching the IR.
  const shapeBin = new Map<string, HwpBinData>();
  for (const { id, emf } of uniqueDrawings) {
    shapeBin.set(id, { ext: 'emf', kind: 'embedding', load: async () => emf.bytes });
  }
  const drawingImages = await resolveImages(
    uniqueDrawings.map((d) => d.id),
    shapeBin,
    {
      report: options.report,
      imageUploader: options.imageUploader,
      onProgress: onProgress && ((done) => done > 0 && onProgress(pictureCount + done, total)),
      convertImage: options.convertImage,
      limits: options.limits,
      // A shape that does not render is a dropped shape; the mapper counts it.
      onSkip: () => {},
    },
  );
  return new HwpMapper(ir, options, images, drawings, drawingImages).map();
}

/**
 * Link target allowed into the document. Every reader hands raw targets
 * here, so the scheme policy lives in one place: web, mail and phone links
 * only. Script-capable schemes (`javascript:`, `vbscript:`, `data:`) and
 * local paths (`file:`, `C:\…`, bookmarks) are dropped; a bare `www.` host
 * gains `http://`, as Hangul itself opens it.
 */
export function safeHref(raw: string | undefined): string | undefined {
  const href = raw?.trim();
  // Control characters and inner whitespace let `java\tscript:` slip past
  // a scheme test, and no real link needs them.
  if (!href || /[\u0000-\u0020\u007f]/.test(href)) return undefined;
  if (/^(https?|mailto|tel):/i.test(href)) return href;
  if (/^www\.[^/]+\./i.test(href)) return `http://${href}`;
  return undefined;
}
