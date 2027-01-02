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
  Footnote,
  HeaderFooter,
  HeadingLevel,
  Inline,
  InlineStyle,
  PageSetup,
  PaperSize,
} from '../../model/types.js';
import { FOOTNOTE_TEXT, footnoteFormat, footnoteIds, footnoteReference } from '../../model/footnotes.js';
import { lineBaselineY } from '../../view/theme.js';
import { floatsInRegion } from '../../view/floats.js';
import {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_CELL_STYLE,
  DEFAULT_INLINE_STYLE,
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
import { regionsOf, type RegionKey } from '../../model/page-regions.js';
import { cloneBlockWithFreshIds } from '../../store/block-helpers.js';
import { BUILTIN_STYLES, blockStyleId } from '../../model/named-styles.js';
import { computeLayout, DOCS_LAYOUT_OPTIONS, layoutBlock } from '../../view/layout.js';
import { ownMargins } from '../../view/section-setup.js';
import { computeCellLineLayouts } from '../../view/table-geometry.js';
import { isTurned, SectionMargins } from '../section-margins.js';
import { MAX_TABLE_NESTING_DEPTH } from '../../model/table-nesting.js';
import { SYMBOL_FONT } from '../../model/symbol-font.js';
import { formatHangulFaces } from '../../view/hangul-faces.js';
import { readTabStops } from '../../model/tab-stops.js';
import { MAX_LIST_LEVEL } from '../../model/list-level.js';
import { normalizeRotation } from '../../model/image-crop.js';
import { MAX_IMAGE_SIZE, MAX_TABLE_COLUMNS } from '../../model/numeric-attrs.js';
import type { ImageUploader } from '../docx-importer.js';
import { hwpUnitToPx } from '../units.js';
import type {
  HwpBinData,
  HwpBorder,
  HwpBorderFill,
  HwpCharShape,
  HwpColumns,
  HwpControl,
  HwpDocument,
  HwpDrawItem,
  HwpHeaderFooter,
  HwpHidden,
  HwpInline,
  HwpLaidOut,
  HwpMasterPage,
  HwpPageApply,
  HwpPageDef,
  HwpPageNumberDecoration,
  HwpParagraph,
  HwpParaShape,
  HwpPicture,
  HwpSection,
  HwpShape,
  HwpShapeStroke,
  HwpTable,
} from './ir.js';
import { defaultCharShape, defaultParaShape, hasTable } from './ir.js';
import type { HwpLimits } from './limits.js';
import type { HwpImportReport } from './report.js';
import { cropKey, resolveImages, type CropInsets, type PictureCrop } from './images.js';
import { charShapeFontSizePt, fontHeightEm, hangulSpacePt, mapCharShape, mapParaShape, type ParagraphFont } from './map-style.js';
import { columnRuns, columnSizes } from './cell-columns.js';
import { mapTable } from './map-table.js';
import { mapSymbolChars, symbolRuns, symbolTableFor } from './symbol-chars.js';
import { equationToRuns } from './equation.js';
import { plainBoldFaces } from './bold-face.js';
import { keepNumbers, numberParagraphs } from './list-numbers.js';
import { fitToRecord, recordFit } from './recorded-lines.js';
import { countPoints } from './drawing.js';
import {
  floatInline, intoEmptyCells, isObject, MIN_BESIDE, layerOf, startsBeside, topInParagraph,
  type HwpObjectBox, type ObjectLayer, type PlacedPicture,
} from './objects.js';
import { drawingToEmf, type DrawingEmf } from './shape-emf.js';
import {
  boxRect,
  docsFirstBaseline,
  hangulBaseline,
  hangulFirstBaseline,
  hangulLineGap,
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
const NO_BREAK_SPACE = '\u00A0';
/** The height of a box that passes for a character of its line, in font sizes of the line. */
const MAX_LABEL_LINES = 2;
const PAPER_TOLERANCE_PX = 2;
/** Room (px) the text between two tables of a line gets on top of its own width. */
const TEXT_SLACK = 2;
/** By how much of its width that text may be squeezed for all to fit. */
const MAX_TEXT_SQUEEZE = 0.15;
/** Wide enough (px) for any one line. */
const MAX_LINE = 100_000;
/** How far down (HWPUNIT) a recorded line may end to be believed: two pages of A4. */
const MAX_LINE_END = 2 * 84188;
/** Hangul's tab stops where a paragraph has none of its own: every 40 pt, in px. */
const DEFAULT_TAB = 53.33;

/**
 * From the left edge of a marker to its text, in em: the marker and Hangul's
 * half-em gap. `bullet` is the character of one, which is half an em wide in
 * ASCII and one in the rest; without it, a number like "1." (`number`).
 */
function markerRoomEm(bullet?: string, number = 1): number {
  if (bullet === undefined) return 1.4 + (String(number).length - 1) / 2;
  return bullet < '\u0080' ? 1 : 1.5;
}

/** That room in px, beside text of `sizePt`. */
export function listMarkerRoom(sizePt: number, bullet?: string): number {
  return Math.round(markerRoomEm(bullet) * sizePt * (96 / 72) * 100) / 100;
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

const NUMBER_PX = DEFAULT_INLINE_STYLE.fontSize! * (96 / 72);
/** How far down (px) in its line the text of a page number ends. The spacing below that may be off the paper. */
const NUMBER_ROOM = lineBaselineY(0, NUMBER_PX * DEFAULT_BLOCK_STYLE.lineHeight, NUMBER_PX) + 0.12 * NUMBER_PX;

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
  /** Room (px) at each side of the text of a cell, which a table in it may take. */
  cellPadding?: number;
  /** Width (px) of the text the paragraphs stand in. */
  width: number;
  /** True for top-level body paragraphs (page breaks allowed). */
  body: boolean;
  /**
   * Inside a header/footer, the only place the editor swaps a page-number
   * inline's placeholder for the real number.
   */
  headerFooter?: boolean;
  /** Inside a note, which cannot have notes of its own. */
  note?: boolean;
}

type MapTable = (table: HwpTable, ctx: ParaContext, placeTable: (width: number) => number) => Block[];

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
      const blank = child.kind === 'shape' && child.textParagraphs && !hasContent(child.textParagraphs);
      const childItems = blank ? child.drawing ?? [] : child.kind === 'shape' ? shapeItems(child) : undefined;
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
    // One picture, but each drawing has a place of its own.
    if (same) return { id: same.id, emf: { ...emf, bytes: same.emf.bytes } };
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
        for (const cell of c.cells) {
          const fill = ir.borderFills[cell.borderFillId ?? -1]?.fillPicture;
          if (fill) ids.push(fill);
          visitParas(cell.paragraphs);
        }
        visitParas(c.caption);
        break;
      case 'footnote':
      case 'endnote':
        visitParas(c.paragraphs);
        break;
      case 'shape': {
        // A text box in a group is a picture of its frame, with its text over it.
        const items = inGroup && c.textParagraphs ? c.drawing : shapeItems(c);
        if (items && countPoints(items) <= limits.maxDrawingPoints) {
          // A group member's coordinates are its group's: crop to its own bounds.
          const emf = drawingToEmf(items, inGroup ? undefined : c);
          const drawing = emf && register(emf);
          if (drawing) {
            drawings.set(c, drawing);
            if (!c.textParagraphs) break;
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
    for (const list of [first.headers, first.footers]) visitParas(evenPages(list)?.paragraphs);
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
  /** Notes that stand at the end of the document: endnotes, and those referred to outside the body. */
  private readonly notes: Block[] = [];
  private readonly footnotes: Footnote[] = [];
  private noteNumber = 0;
  /** The master page whose text became the header, if any. */
  private masterPageUsed: HwpMasterPage | undefined;
  /** Page content width (px) images are clamped to. */
  contentWidth = DEFAULT_PAGE_SETUP.paperSize.width - 192;
  private contentHeight = Infinity;
  /** The same of the section's own page, which the places the file records are on. */
  private recordedHeight = Infinity;
  /** Numbers of list items in Hangul, by block id. */
  private readonly numbers = new Map<string, number>();
  /** The lowest bottom margin (px) of any section. */
  private lowestMargin = Infinity;
  /** Page margins (px) beside that content. */
  private pageLeft = 96;
  private pageRight = 96;
  /** The page the section comes out on: its own, or the document's where that cannot be kept. */
  private pageDef: HwpPageDef | undefined;
  /** The section's own page, which the places the file records are on. */
  private recordedPage: HwpPageDef | undefined;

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
    // The document has one width of text: that of the widest section. The others are set in.
    const sides = ir.sections.map(({ pageDef }) => (pageSetup && sideMargins(pageDef, pageSetup)));
    if (pageSetup) {
      const known = sides.flatMap((s) => s ?? []);
      pageSetup.margins.left = Math.min(...known.map((s) => s.left));
      pageSetup.margins.right = Math.min(...known.map((s) => s.right));
    }
    const setIn = (i: number) => {
      const own = sides[i] ?? pageSetup?.margins;
      return { left: own ? own.left - pageSetup!.margins.left : 0, right: own ? own.right - pageSetup!.margins.right : 0 };
    };
    if (pageSetup) {
      this.lowestMargin = Math.min(...ir.sections.map(({ pageDef }) => sectionSetup(pageDef, pageSetup).margins.bottom));
    }
    const enter = (i: number) => {
      if (!pageSetup) return;
      const { pageDef } = ir.sections[i];
      const section = sectionSetup(pageDef, pageSetup);
      this.pageDef = section === pageSetup ? first.pageDef : pageDef;
      this.recordedPage = pageDef;
      const page = isTurned(section, pageSetup) ? section : pageSetup;
      const { width, height } = getEffectiveDimensions(page);
      const { top, bottom } = page.margins;
      const { left, right } = sides[i] ?? page.margins;
      this.contentHeight = Math.max(1, height - top - bottom);
      const own = pageDef ? mapPageSetup(pageDef) : pageSetup;
      this.recordedHeight = Math.max(1, getEffectiveDimensions(own).height - own.margins.top - own.margins.bottom);
      this.contentWidth = Math.max(1, width - left - right);
      this.pageLeft = left;
      this.pageRight = right;
    };

    const blocks: Block[] = [];
    const margins = new SectionMargins(pageSetup);
    ir.sections.forEach((section, i) => {
      if (i > 0) blocks.push(ruleBlock('page-break'));
      enter(i);
      const notes = this.notes.length;
      const footnotes = this.footnotes.length;
      if ((section.columnCount ?? 1) > 1) this.report.multiColumnFlattened++;
      const mapped = this.mapParagraphs(section.paragraphs, { tableDepth: 0, width: this.contentWidth, body: true });
      // It starts a page as it is, which its first paragraph may ask for as well.
      if (mapped[0]?.type === 'page-break') mapped.shift();
      if (section.hideEmptyAtPageTop) {
        for (const block of mapped) {
          if (block.type === 'paragraph' && block.inlines.every((i) => i.text === '' && !i.style.image)) block.style.hideAtPageTop = true;
        }
      }
      if (pageSetup) margins.section(sectionSetup(section.pageDef, pageSetup), mapped);
      setBlocksIn([...mapped, ...this.notes.slice(notes), ...this.footnotes.slice(footnotes).flatMap((note) => note.blocks)], setIn(i), this.contentWidth);
      blocks.push(...mapped);
    });
    margins.mark(blocks);

    const doc: Document = { blocks };
    if (pageSetup) doc.pageSetup = pageSetup;
    if (first) {
      enter(0);
      Object.assign(doc, this.mapHeaderFooter(first, 'header'), this.mapHeaderFooter(first, 'footer'));
      for (const [, { blocks: own }] of regionsOf(doc)) setBlocksIn(own, setIn(0), this.contentWidth);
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

    keepNumbers(blocks, this.numbers);

    // Not those of text that was left out.
    const cited = new Set(footnoteIds(blocks));
    const notes = this.footnotes.filter(({ id }) => cited.has(id));
    if (notes.length > 0) {
      const { above = 850, below = 567, between = 283, suffix } = first?.footnotes ?? { suffix: ')' as const };
      doc.footnotes = {
        ...footnoteFormat({
          spaceAbove: round2(hwpUnitToPx(above)), spaceBelow: round2(hwpUnitToPx(below)), spaceBetween: round2(hwpUnitToPx(between)), suffix,
        }),
        notes,
      };
    }
    if (this.notes.length > 0) {
      blocks.push(ruleBlock('horizontal-rule'), ...this.notes);
    }
    if (this.notes.length === 0 && regionsOf(doc).length === 0) dropEmptyLastPages(blocks);
    // Leave the caret somewhere to land after a trailing table or break.
    const last = blocks[blocks.length - 1];
    if (!last || last.type === 'table' || last.type === 'page-break' || last.type === 'horizontal-rule') {
      blocks.push(emptyParagraph());
    }
    return doc;
  }

  /** The header or footer of a section, with those of the even pages and the first where they are others. */
  private mapHeaderFooter(section: HwpSection, kind: 'header' | 'footer'): Partial<Pick<Document, RegionKey>> {
    const list: HwpHeaderFooter[] = kind === 'header' ? section.headers : section.footers;
    const chosen = chooseHeaderFooter(list);
    const even = evenPages(list);
    this.report.evenOddHeaderFooterDropped += countOtherPageKinds(list, chosen?.apply, even?.apply);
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
    // As the text of a footer, the number takes no room of the body. Where it does not fit below it, it has to.
    const fits = kind === 'footer' && this.lowestMargin >= NUMBER_ROOM;
    const paging = fits ? { hangulWidths: true, spacingOverflow: true } : {};
    // Hangul draws it at the end of the area whatever is there; here it is a line below that.
    const number = (content: Block[]) => (section.pageNumberPosition === wanted && !content.some(hasPageNumber)
      ? [textBlock('paragraph', pageNumberInlines(section.pageNumberDecoration), {
        ...DEFAULT_BLOCK_STYLE,
        alignment: section.pageNumberAlign ?? 'center',
        ...paging,
      })] : []);
    const region = (content: Block[]): HeaderFooter => ({
      blocks: content.length > 0 ? content : [{ ...emptyParagraph(), style: { ...DEFAULT_BLOCK_STYLE, ...paging } }], marginFromEdge: edge,
    });
    const out: Partial<Pick<Document, RegionKey>> = {};
    const numbered = number(blocks);
    if (blocks.length + numbered.length > 0) out[kind] = region([...blocks, ...numbered]);
    const [firstKey, evenKey] = kind === 'header' ? ['firstHeader', 'evenHeader'] as const : ['firstFooter', 'evenFooter'] as const;
    if (even || (own && chosen?.apply === 'odd')) {
      const content = even && hasContent(even.paragraphs) ? this.mapParagraphs(even.paragraphs, hfCtx) : [];
      out[evenKey] = region([...content, ...number(content)]);
    }
    // Only the first page can leave out what the others show.
    const hides = this.hiddenOnFirstPage(section);
    const [noText, noNumber] = [own && !!hides[kind], numbered.length > 0 && !!hides.pageNumber];
    if (noText || noNumber) {
      out[firstKey] = region([...(noText ? [] : blocks), ...(noNumber ? [] : numbered)].map(cloneBlockWithFreshIds));
    }
    return out;
  }

  /** What 감추기 leaves out of the first page, which ends where Hangul began the next one. */
  private hiddenOnFirstPage(section: HwpSection): HwpHidden {
    let hides = { ...section.hidesFirst };
    let top = -Infinity;
    for (const [i, p] of section.paragraphs.entries()) {
      if (i > 0 && (p.breakBefore === 'page' || this.ir.paraShapes[p.paraShapeId]?.pageBreakBefore)) break;
      if (p.laidOut && p.laidOut.top < top) break;
      top = p.laidOut?.top ?? top;
      hides = { ...hides, ...p.hides };
    }
    return hides;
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
              const ps = this.ir.paraShapes[i.para.paraShapeId] ?? defaultParaShape();
              const { family } = this.paragraphFont(i.para);
              return { height: size * fontHeightEm(ps, family), baseline: hangulBaseline(ps, size, family), pitch: hangulLinePitch(ps, size, family) };
            });
          const baseline = hangulFirstBaseline(box, rect, lines);
          // Only a box whose text starts inside the header band moves the edge.
          if (baseline - (lines[0]?.height ?? 0) < paper.bodyTop) {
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

  mapParagraphs(source: HwpParagraph[], ctx: ParaContext): Block[] {
    if (ctx.tableDepth === 0) {
      // A note is mapped in the middle of the text that has it.
      const outer = this.acrossPage;
      this.acrossPage = new Set();
      const blocks = this.fromTheirCells(this.mapOneColumn(source, ctx), ctx.width);
      this.acrossPage = outer;
      return blocks;
    }
    if (ctx.tableDepth >= MAX_TABLE_NESTING_DEPTH) return this.mapOneColumn(source, ctx);
    return columnRuns(source).flatMap(({ columns, parts }) =>
      (columns ? this.mapTableOrFlatten(columnTable(columns, parts, ctx.width), ctx, () => 0) : this.mapOneColumn(parts[0], ctx)));
  }

  /** `picture` as an inline; one placed from the page is noted until its table is in place. */
  private floating(picture: PlacedPicture, top: number, style?: Inline['style']): Inline {
    const inline = floatInline(picture, top, style);
    if (picture.acrossPage && inline.style.image?.float) this.acrossPage.add(inline.style.image);
    return inline;
  }
  private acrossPage = new Set<Inline['style']['image']>();

  /**
   * `blocks` of a text `width` px wide, with the pictures in their tables that
   * the file places from the paper counted from the text of their cell, as the
   * model does. Where that is comes from laying the tables out.
   */
  private fromTheirCells(blocks: Block[], width: number): Block[] {
    if (this.acrossPage.size === 0) return blocks;
    const { layout } = computeLayout(blocks.filter((b) => b.type === 'table'), this.recordFit.measurers[0], width, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS);
    for (const { x, run } of floatsInRegion(layout.blocks, 0, 0)) {
      const { image } = run.inline.style;
      if (image?.float && this.acrossPage.delete(image)) image.float = { ...image.float, x: round2(2 * image.float.x - x) };
    }
    return blocks;
  }

  private mapOneColumn(source: HwpParagraph[], ctx: ParaContext): Block[] {
    const paras = this.tablesBesidePictures(source, ctx);
    const out: Block[] = [];
    /** Room (px) an object with text beside it takes from the lines next to it. */
    let beside = 0;
    /** The paragraph before, when it is only an object with text above and below. */
    let cleared: HwpParagraph | undefined;
    /** How far (px) the text of that paragraph ends below its table; above when negative. */
    let clearedBy = 0;
    for (let i = 0; i < paras.length; i++) {
      const p = paras[i];
      const next = paras[i + 1];
      const blocks = this.mapParagraph(p, ctx, ctx.tableDepth > 0 && i === paras.length - 1, next);
      const { beside: own, bottom, clears, clearsTo, textBelow, picturesBelow } = this.objectsOf;
      beside = Math.max(beside, own);
      if (beside > 0 && !this.makeRoomBeside(p, blocks, beside, ctx.width) && own === 0) beside = 0;
      const last = blocks[blocks.length - 1];
      if (last?.type === 'table') {
        // Empty lines that fit between the text and a table further down stand there.
        let { above } = this.objectsOf;
        const { tableTop } = this.objectsOf;
        while (i + 1 < paras.length - 1 && isEmpty(paras[i + 1])) {
          const { height, text } = this.emptyLine(paras[i + 1]);
          const laidOut = paras[i + 1].laidOut?.top ?? 0;
          if (text > above || (p.laidOut && hwpUnitToPx(laidOut - p.laidOut.top) > tableTop)) break;
          above -= height;
          last.style.marginTop = round2(last.style.marginTop - height);
          blocks.splice(-1, 0, ...this.mapParagraph(paras[++i], ctx));
        }
      }
      // The spacing above a line does not add to the room of an object it would otherwise run into.
      const [first] = blocks;
      // With more than one block the first may be a picture, which that spacing is not above.
      if (cleared && blocks.length === 1 && first.type !== 'table' && first.type !== 'page-break' && !(p.laidOut && p.laidOut.top < cleared.laidOut!.top)) {
        const spacing = hwpUnitToPx(this.ir.paraShapes[p.paraShapeId]?.spacingBefore ?? 0);
        first.style.marginTop = round2(Math.max(0, first.style.marginTop - spacing + Math.max(0, spacing + clearedBy)));
      }
      cleared = last?.type === 'table' && clears && p.laidOut ? p : undefined;
      clearedBy = textBelow;
      out.push(...blocks, ...(picturesBelow ? [picturesBelow] : []));
      // Its line is below its tables when the file has it further down than they are high, and the next right after.
      if (clears && last?.type === 'table' && textBelow === -Infinity && next && startsBeside(p, next, clearsTo)
        && lineBelow(paras[i - 1], p, clearsTo + hwpUnitToPx(this.ir.paraShapes[p.paraShapeId]?.spacingBefore ?? 0))) {
        last.style.marginBottom = round2(last.style.marginBottom + this.emptyLine(p).height - hwpUnitToPx(this.ir.paraShapes[p.paraShapeId]?.spacingBefore ?? 0));
        cleared = undefined;
        continue;
      }
      // Past the end of the page a line that is recorded higher is on the next one, and beside nothing.
      if (bottom > 0 && p.laidOut && hwpUnitToPx(p.laidOut.top) + clearsTo > this.recordedHeight) continue;
      if (bottom === 0 || !next || !startsBeside(p, next, bottom) || last?.type !== 'table') continue;
      // Empty lines Hangul laid beside, under or over the object: it takes their room here.
      let after = i + 1;
      while (after < paras.length - 1 && isEmpty(paras[after]) && startsBeside(p, paras[after], bottom)
        && paras[after + 1].laidOut && startsBeside(paras[after], paras[after + 1], Infinity)) after++;
      if (after === i + 1) continue;
      const rest = hwpUnitToPx(paras[after].laidOut!.top - p.laidOut!.top) - bottom;
      last.style.marginBottom = round2(Math.max(0, rest));
      i = after - 1;
    }
    return out;
  }

  /**
   * `paras` with each table drawn over the free end of the pictures of the next
   * paragraph beside them, in a row of two cells: above them it would take its
   * height once more. Only where all of it is known: not in a cell, whose place
   * is not, nor with a paragraph of pictures whose own look both cells would have.
   */
  private tablesBesidePictures(paras: HwpParagraph[], ctx: ParaContext): HwpParagraph[] {
    if (!ctx.body) return paras;
    const out = [...paras];
    for (let i = 0; i + 1 < out.length; i++) {
      const p = out[i];
      const next = out[i + 1];
      // Something else in it may belong to the table, as what is drawn over an empty cell.
      const [table, ...others] = p.inlines.flatMap((q) => (q.kind === 'control' ? [q.control] : []));
      if (table?.kind !== 'table' || others.length > 0 || table.placement !== 'floating' || table.caption
        || (table.position?.wrap !== 'front' && table.position?.wrap !== 'behind')) continue;
      const row = pictureRow(next.inlines, (id) => hangulSpacePt(this.ir, this.charShape(id)).space * 100);
      const ps = this.ir.paraShapes[next.paraShapeId];
      if (!row || !ps || !p.laidOut || !next.laidOut || next.laidOut.count !== 1 || ps.align === 'center' || ps.align === 'right') continue;
      if (ps.headingType !== 'none' || ps.marginLeft || ps.marginRight || ps.indent || ps.spacingBefore || ps.spacingAfter) continue;
      const place = this.placeInParagraph(table, p);
      // The recorded top is that of the line, and a place in the paragraph counts from above its spacing.
      const above = table.position.vertRelTo === 'para' ? this.ir.paraShapes[p.paraShapeId]?.spacingBefore ?? 0 : 0;
      const down = hwpUnitToPx(next.laidOut.top - p.laidOut.top + above);
      if (!place || down <= 0) continue;
      const [at, top] = [place[0], place[1] - down].map((px) => px / hwpUnitToPx(1));
      const { width = 0, height = 0 } = table;
      // Drawn over the text it may overlap the last picture by its own inner margin, and is moved off it.
      const left = Math.max(at, row.width);
      // Beside all of them, within their height and the text area.
      if (width <= 0 || hwpUnitToPx(left - at) > MAX_OVERLAP || top < 0 || top + height > row.height || hwpUnitToPx(left + width) > ctx.width) continue;
      const beside: HwpTable = { ...table, placement: 'inline', position: undefined, outerMargin: [0, 0, top, 0] };
      const line = strokeBorder(undefined);
      const cell = { padding: [0, 0, 0, 0] as [number, number, number, number], verticalAlign: 'top' as const, borderFill: { left: line, right: line, top: line, bottom: line } };
      const both = oneRowTable({ width: left + width, height: row.height, placement: 'inline' }, [
        { ...cell, width: left, paragraphs: [{ ...next, laidOut: undefined }] },
        { ...cell, width, paragraphs: [{ ...next, laidOut: undefined, inlines: [{ kind: 'control', control: beside }] }] },
      ]);
      out[i] = { ...p, inlines: p.inlines.filter((q) => q.kind !== 'control' || q.control !== table) };
      out[++i] = { ...next, inlines: [{ kind: 'control', control: both }] };
    }
    return out;
  }

  /**
   * Of the paragraph mapped last: room taken beside its objects, how far down a
   * frame in it goes, and what is free between its text and a table that starts
   * at `tableTop`. `clears`: its last table lets no text beside it, and
   * `textBelow` is how far below its lowest table its text ends. The lowest that
   * clears goes down to `clearsTo`. `picturesBelow` comes right after its blocks.
   */
  private objectsOf = {
    beside: 0, bottom: 0, above: 0, tableTop: 0, clears: false, clearsTo: 0, textBelow: 0, picturesBelow: undefined as Block | undefined,
  };

  /** Height (px) of an empty paragraph, and how far down in it its text goes, which lines set close overlap. */
  private emptyLine(p: HwpParagraph): { height: number; text: number } {
    const ps = this.ir.paraShapes[p.paraShapeId] ?? defaultParaShape();
    const font = this.paragraphFont(p);
    const { marginTop, marginBottom } = mapParaShape(ps, font);
    const size = font.sizePt * (96 / 72);
    const height = hangulLinePitch(ps, size, font.family) + marginTop + marginBottom;
    return { height, text: Math.max(height, marginTop + size * fontHeightEm(ps, font.family)) };
  }

  /** Indent a paragraph Hangul set beside an object as it did. False when it had lines of full width. */
  private makeRoomBeside(p: HwpParagraph, blocks: Block[], object: number, width: number): boolean {
    const { laidOut } = p;
    if (!laidOut || laidOut.width <= 0) return true;
    const ps = this.ir.paraShapes[p.paraShapeId] ?? defaultParaShape();
    const left = hwpUnitToPx(laidOut.left - ps.marginLeft);
    const right = width - hwpUnitToPx(ps.marginRight + laidOut.left + laidOut.width);
    if (left < 2 && right < 2) return false;
    // More than the object takes is something else.
    if (left + right > object + 10) return true;
    for (const { type, style } of blocks) {
      if (type === 'table' || type === 'page-break') continue;
      if (left >= 2) style.marginLeft = round2(style.marginLeft + left);
      if (right >= 2) style.marginRight = round2((style.marginRight ?? 0) + right);
    }
    return true;
  }

  private charShape(id: number | undefined): HwpCharShape {
    return (id !== undefined ? this.ir.charShapes[id] : undefined) ?? defaultCharShape();
  }

  /**
   * Run text with symbol-font private-use characters decoded. Hangul draws a
   * soft hyphen in the text as a hyphen; every other reader hides it.
   */
  private inlineText(text: string, charShapeId: number): string {
    return mapSymbolChars(text.replace(/\u00AD/g, '-'), symbolTableFor(this.ir, this.charShape(charShapeId)));
  }

  private inlineStyle(id: number | undefined): InlineStyle {
    const mapped = mapCharShape(this.ir, this.charShape(id), this.western);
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
    const western = isWestern(p);
    let best: ParagraphFont | undefined;
    for (const inline of p.inlines) {
      if (inline.kind !== 'text' || !inline.text) continue;
      const cs = this.charShape(inline.charShapeId);
      const sizePt = charShapeFontSizePt(cs);
      if (!best || sizePt > best.sizePt) {
        const symbols = symbolRuns(this.inlineText(inline.text, inline.charShapeId)).every((run) => run.symbol);
        best = { sizePt, family: symbols ? SYMBOL_FONT : mapCharShape(this.ir, cs, western).style.fontFamily };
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
    /** Character of a bullet. */
    bullet?: string;
  } {
    if (ps.headingType === 'outline') {
      return { type: 'heading', headingLevel: clampHeading(ps.headingLevel + 1) };
    }
    if (ps.headingType === 'number' || ps.headingType === 'bullet') {
      return {
        type: 'list-item',
        listKind: ps.headingType === 'number' ? 'ordered' : 'unordered',
        listLevel: Math.max(0, Math.min(MAX_LIST_LEVEL, ps.headingLevel | 0)),
        ...(ps.headingType === 'bullet' && { bullet: this.bulletChar(p, ps) }),
      };
    }
    const style = this.ir.styles[p.styleId];
    for (const name of [style?.name, style?.engName]) {
      const m = name?.trim().match(/^(?:개요|outline)\s*(\d+)$/i);
      if (m) return { type: 'heading', headingLevel: clampHeading(parseInt(m[1], 10)) };
    }
    return { type: 'paragraph' };
  }

  private bulletChar(p: HwpParagraph, ps: HwpParaShape): string {
    const bullet = this.ir.bullets[ps.headingRefId ?? -1];
    const shape = this.charShape(bullet?.charShapeId ?? this.startCharShapeId(p));
    return mapSymbolChars(bullet?.char || '\u25CF', symbolTableFor(this.ir, shape));
  }

  private readonly recordFit = recordFit();
  /** Whether the paragraph being mapped has letters and none of Korean. */
  private western = false;

  /** `endsCell`: nothing follows the paragraph in its table cell. */
  mapParagraph(own: HwpParagraph, ctx: ParaContext, endsCell = false, next?: HwpParagraph): Block[] {
    const outer = this.western;
    this.western = isWestern(own);
    const blocks = this.mapOwnParagraph(this.tablesOnOneLine(own, ctx) ?? own, ctx, endsCell, next);
    this.western = outer;
    return blocks;
  }

  /**
   * `p` with the treat-as-char tables of its only line in a row, a cell for each
   * and for the text between them: a table is a block here, which would put
   * each on a line of its own. Undefined for any other paragraph, also when the
   * file does not record that Hangul had them on one line, or when all of them
   * can be characters of its text.
   */
  private tablesOnOneLine(p: HwpParagraph, ctx: ParaContext): HwpParagraph | undefined {
    if (p.laidOut?.count !== 1 || !hasTable(p) || ctx.tableDepth + 1 >= MAX_TABLE_NESTING_DEPTH) return undefined;
    const ps = this.ir.paraShapes[p.paraShapeId] ?? defaultParaShape();
    if (this.blockKind(p, ps).type !== 'paragraph') return undefined;
    /** Text, or a table and the blanks before it. */
    const pieces: { texts: HwpInline[]; table?: HwpTable }[] = [];
    let texts: HwpInline[] = [];
    const blank = () => texts.every((i) => i.kind === 'text' && i.text.trim() === '');
    for (const inline of p.inlines) {
      if (inline.kind === 'text') {
        texts.push(inline);
        continue;
      }
      const table = inline.kind === 'control' && inline.control.kind === 'table' ? inline.control : undefined;
      if (table?.placement !== 'inline' || table.caption || !table.width) return undefined;
      if (!blank()) {
        pieces.push({ texts });
        texts = [];
      }
      pieces.push({ texts, table });
      texts = [];
    }
    if (!blank()) pieces.push({ texts });
    if (pieces.length < 2 || pieces.length > MAX_TABLE_COLUMNS) return undefined;
    const size = this.paragraphFont(p).sizePt * (96 / 72);
    const inText = (table: HwpTable) => this.labelInText(table, size, ctx.width) !== undefined || onlyPicture(table, size) !== undefined;
    if (pieces.some(({ table }) => !table) && pieces.every(({ table }) => !table || inText(table))) return undefined;

    const plain = { ...p, paraShapeId: this.plainParaShape(p.paraShapeId), laidOut: undefined, laidOutBottom: undefined, lines: undefined };
    const unit = hwpUnitToPx(1);
    const room = (ctx.width - hwpUnitToPx(ps.marginLeft + ps.marginRight + Math.max(0, ps.indent))) / unit;
    const line = strokeBorder(undefined);
    let height = 0;
    const cells = pieces.map(({ texts: own, table }) => {
      const [before, after, above, below] = table?.outerMargin ?? [0, 0, 0, 0];
      const lead = own.length > 0 ? this.lineWidth({ ...plain, inlines: own }) / unit : 0;
      if (table) height = Math.max(height, (table.height ?? 0) + above + below);
      const inlines: HwpInline[] = table
        ? [{ kind: 'control', control: { ...table, outerMargin: [before + lead, after, above, below] } }] : own;
      return {
        width: table ? lead + before + table.width! + after : lead + TEXT_SLACK / unit,
        oneLine: !table, padding: [0, 0, 0, 0] as [number, number, number, number], verticalAlign: 'bottom' as const,
        borderFill: { left: line, right: line, top: line, bottom: line }, paragraphs: [{ ...plain, inlines }],
      };
    });
    const sum = (list: typeof cells) => list.reduce((total, { width }) => total + width, 0);
    const labels = cells.filter((_, i) => !pieces[i].table);
    const over = sum(cells) - room;
    // Text is as wide as it is measured, give or take; more than that is not this line.
    if (over > sum(labels) * MAX_TEXT_SQUEEZE) return undefined;
    const last = cells[cells.length - 1];
    if (over > 0) {
      const share = 1 - over / sum(labels);
      for (const cell of labels) cell.width *= share;
    } else if (last.oneLine && ps.align !== 'center' && ps.align !== 'right') {
      last.width -= over;
      last.oneLine = false;
    }
    const row = oneRowTable({ width: sum(cells), height, placement: 'inline' }, cells);
    for (const cell of row.cells) cell.height = 0;
    return { ...p, charShapeId: this.startCharShapeId(p), inlines: [{ kind: 'control', control: row }] };
  }

  /** The para shape `id` without a place of its own, for text in a table that has it. */
  private plainParaShape(id: number): number {
    let plain = this.plainShapes.get(id);
    if (plain === undefined) {
      const ps = this.ir.paraShapes[id] ?? defaultParaShape();
      plain = this.ir.paraShapes.push({ ...ps, align: 'left', marginLeft: 0, marginRight: 0, indent: 0, spacingBefore: 0, spacingAfter: 0 }) - 1;
      this.plainShapes.set(id, plain);
    }
    return plain;
  }
  private readonly plainShapes = new Map<number, number>();

  /** Width (px) of the text of `p` on one line. */
  private lineWidth(p: HwpParagraph): number {
    const [block] = this.mapParagraph(p, { tableDepth: 1, width: MAX_LINE, body: false });
    return Math.max(...this.recordFit.measurers.map((measurer) =>
      layoutBlock(block, measurer, MAX_LINE).reduce((widest, { runs }) => Math.max(widest, ...runs.map((run) => run.x + run.width)), 0)));
  }

  private mapOwnParagraph(own: HwpParagraph, ctx: ParaContext, endsCell: boolean, next?: HwpParagraph): Block[] {
    const p = ctx.body ? this.withFilledCells(own) : own;
    const ps = this.ir.paraShapes[p.paraShapeId] ?? defaultParaShape();
    const kind = this.blockKind(p, ps);
    const font = this.paragraphFont(p);
    const blockStyle = mapParaShape(ps, font);
    // Hangul lets go of an indent that leaves the first line no room.
    if (blockStyle.textIndent > 0 && blockStyle.textIndent >= ctx.width - blockStyle.marginLeft - Math.max(0, blockStyle.marginRight ?? 0)) blockStyle.textIndent = 0;
    /** Size of the paragraph mark, which is one more character of its last line. */
    const markSize = p.markCharShapeId === undefined ? 0 : charShapeFontSizePt(this.charShape(p.markCharShapeId));
    if (ctx.body) {
      // In a cell these would keep rows together, as Word has it.
      if (ps.widowOrphan) blockStyle.widowControl = true;
      if (ps.keepWithNext) blockStyle.keepNext = true;
      if (ps.keepLines) blockStyle.keepLines = true;
    }
    if (p.inlines.some((i) => i.kind === 'tab')) {
      blockStyle.defaultTab = DEFAULT_TAB;
      const own = ps.tabStops?.map((stop) => ({ ...stop, pos: round2(hwpUnitToPx(stop.pos)) })) ?? [];
      const edge = round2(ctx.width - Math.max(0, blockStyle.marginRight ?? 0));
      const stops = readTabStops(ps.autoTabRight ? [...own.filter(({ pos }) => pos < edge), { pos: edge, align: 'right' }] : own);
      if (stops?.length) blockStyle.tabStops = stops;
    }
    if (kind.type === 'list-item' && blockStyle.textIndent >= 0) {
      // Hangul hangs the text after the marker by itself.
      const room = listMarkerRoom(font.sizePt, kind.bullet);
      blockStyle.marginLeft += blockStyle.textIndent + room;
      blockStyle.textIndent = -room;
    }
    const hasText = p.inlines.some((i) => i.kind === 'text' && i.text.trim() !== '');

    const out: Block[] = [];
    if (ctx.body && (p.breakBefore === 'page' || ps.pageBreakBefore)) {
      out.push(ruleBlock('page-break'));
    }
    if (p.inlines.length === 0 && isRule(this.ir.borderFills[ps.borderFillId ?? -1])) {
      const { marginTop, marginBottom, authoredMarginTop, authoredMarginBottom } = blockStyle;
      const rule = ruleBlock('horizontal-rule');
      // Those of the paragraph before are in the document already.
      this.objectsOf.picturesBelow = undefined;
      Object.assign(rule.style, { marginTop, marginBottom }, authoredMarginTop && { authoredMarginTop }, authoredMarginBottom && { authoredMarginBottom });
      return [...out, rule];
    }
    const start = out.length;
    /** Pictures without room of their own, and those the text goes above and below. */
    const over: PlacedPicture[] = [];
    const stacked: PlacedPicture[] = [];
    const size = font.sizePt * (96 / 72);
    const pitch = hangulLinePitch(ps, size, font.family);
    /** The larger of that font and the one of the paragraph mark. */
    const largest = markSize > font.sizePt ? { sizePt: markSize, family: this.inlineStyle(p.markCharShapeId).fontFamily } : font;
    /** Whether the paragraph has a line that Hangul keeps clear of its objects, and how high the first is. */
    const inLine = p.inlines.flatMap((i) => (i.kind === 'control' && isObject(i.control) && i.control.placement === 'inline' ? [i.control] : []));
    const hasLine = hasText || inLine.length > 0;
    const firstLine = Math.max(size, ...inLine.map((c) => hwpUnitToPx(c.height ?? 0)));
    const linesBottom = (p.laidOut?.count ?? 1) * pitch + firstLine - size;
    /** Bottom of the floating tables placed so far, from the top of the paragraph. */
    let tablesBottom = 0;
    let beside = 0;
    let frameBottom = 0;
    let clears = false;
    let clearsTo = 0;
    let textBelow = Infinity;
    let freeAbove = 0;
    let tableTop = 0;
    /** The line of the pictures that are on the page its tables end on. */
    let picturesBelow: Block | undefined;
    /** Blocks placed after the paragraph (captions, text boxes, hanging tables). */
    const after: Block[] = [];
    let current: Inline[] = [];
    let emittedText = false;
    /** Whether a block has its number; one paragraph can become several. */
    let numbered = false;
    /** Whether what is a block of its own is a character of this paragraph: spaces beside it are on its line. */
    let blockInLine = false;
    /** Whether a line break came right after that table. */
    let endsLine = false;
    /** The table the line before ends with. */
    let lineTable: Block | undefined;
    /** How many of the recorded lines are above the table that comes next. */
    let linesAbove = 0;
    let lastStyle: InlineStyle = this.inlineStyle(this.startCharShapeId(p));

    const flush = (force: boolean): void => {
      // Blanks take no line next to a table, nor under one unless they show or have a number.
      if (!hasText && ((blockInLine && current.every((i) => /^[ \u2007]*$/.test(i.text)))
        || (frameBottom >= pitch && !kind.listKind && current.every(isBlank)))) current = [];
      const among = { fontFamily: lastStyle.fontFamily, fontSize: lastStyle.fontSize };
      const merged = mergeInlines(current.filter((i) => i.text.length > 0)
        // The line of a picture has the gap of the text it is among.
        .map((i) => (i.style.image ? { ...i, style: { ...among, ...i.style } } : i)));
      if (merged.length === 0 && !force) {
        current = [];
        return;
      }
      // Hangul keeps the size of a picture wider than its line, which then runs
      // over to the right whatever the alignment.
      const widest = hasText ? 0 : Math.max(0, ...merged.map(({ style: { image } }) => (image && !image.float ? image.width : 0)));
      const room = ctx.width - blockStyle.marginLeft - blockStyle.textIndent - (blockStyle.marginRight ?? 0);
      const over = widest > room ? { marginRight: round2((blockStyle.marginRight ?? 0) + room - widest) } : {};
      const block = textBlock(
        kind.type,
        merged.length > 0 ? merged : [{ text: '', style: { ...lastStyle } }],
        { ...blockStyle, ...over },
      );
      if (kind.headingLevel) block.headingLevel = kind.headingLevel;
      // What Hangul sets upright and light stays so on top of a heading's own style.
      const own = BUILTIN_STYLES[blockStyleId(block)].inline;
      for (const { style } of block.inlines) {
        if (own.bold && !style.bold) style.bold = false;
        if (own.italic && !style.italic) style.italic = false;
      }
      if (kind.listKind) {
        block.listKind = kind.listKind;
        block.listLevel = kind.listLevel;
        // Hangul indents a list by its own margins only, whatever the level.
        block.marker = { marginLevel: kind.listLevel };
        if (p.number !== undefined && !numbered) this.numbers.set(block.id, p.number);
        numbered = true;
        if (kind.bullet !== undefined) block.marker.char = kind.bullet;
        // An indent of the file's own holds from the second line on.
        if (Math.abs(blockStyle.textIndent + listMarkerRoom(font.sizePt, kind.bullet)) > 0.02) {
          block.marker.textRoom = markerRoomEm(kind.bullet, p.number);
        }
      }
      out.push(block);
      emittedText = true;
      current = [];
    };

    const placeBlocks = (blocks: Block[]): void => {
      flush(false);
      out.push(...blocks);
    };

    const layer = (control: HwpObjectBox): ObjectLayer => layerOf(
      control, this.objectLeft(control, hwpUnitToPx(control.width ?? 0), ctx, blockStyle, ps, false, 0), ctx.width, p, next, hasText);

    /** A table, or what becomes one: `source` is the control of the paragraph it stands for. */
    const placeTable = (table: HwpTable, source: HwpControl, map: MapTable): void => {
      if (table.placement === 'inline') blockInLine = true;
      // Only one with text above and below has the place it has in Hangul.
      else if (layer(table) !== 'block') this.report.floatingObjectsInlined++;
      const afterText = emittedText || current.some((i) => i.text.trim() !== '');
      const lead = afterText || hasText ? 0 : this.spacesBefore(p, source);
      const blocks = map.call(this, table, ctx, (width) =>
        this.objectLeft(table, width, ctx, blockStyle, ps, afterText, lead));
      const hangs = hasText && hangsBelowFirstLine(table, font);
      if (blocks[0]?.type === 'table') {
        const room = tableRoom(table, ps, largest, hasText, endsCell && !textFollows(p, source));
        /** Whether the file tells which line it stands on. */
        let recorded = false;
        if (table.placement === 'inline') {
          // The gap below its line is that of the largest character on it, which the file tells.
          const sizes = plausibleLines(p.laidOut?.sizes);
          const [, , above = 0, below = 0] = table.outerMargin ?? [];
          const at = hasText ? -1 : sizes.findIndex(([, height], k) => k >= linesAbove && Math.abs(height - (table.height ?? 0) - above - below) <= 2);
          if (at >= 0) {
            recorded = true;
            // Blanks before it that left it no room are a line of their own. A picture there is a block, with its line.
            const before = inLine[inLine.findIndex((c) => c === source) - 1];
            if (linesAbove < at && sizes[at][0] > sizes[linesAbove][0]
              && (!before || before.kind === 'table') && onlyBlanks(p, before, source)) {
              room.marginTop = round2(room.marginTop + hwpUnitToPx(sizes[at][0] - sizes[linesAbove][0]));
            }
            linesAbove = at + 1;
            const [top, height] = sizes[at];
            // Blanks behind it that had no room on its line stand on the next, which may be over the table.
            const end = onlyBlanks(p, source) && sizes.every(([t], k) => k <= at || t > sizes[k - 1][0]) ? sizes.length - 1 : at;
            if (!endsCell && percentGap(ps)) {
              const down = sizes[end][0] + sizes[end][1] + sizes[end][2] - top - height;
              room.marginBottom = round2(Math.max(0, hwpUnitToPx(below + ps.spacingAfter)) + hwpUnitToPx(down));
            }
          }
          // The paragraph has its spacing once, above its first line and below its last.
          if (lineTable && !hasText) {
            room.marginTop = round2(Math.max(0, room.marginTop - hwpUnitToPx(ps.spacingBefore)));
            lineTable.style.marginBottom = round2(lineTable.style.marginBottom - hwpUnitToPx(ps.spacingAfter));
          }
          // The line break before it ends the line above, and starts none of its own.
          if (current.length > 1 && current[current.length - 1].text === '\n') current.pop();
          lineTable = blocks[0];
        }
        if (table.placement === 'floating' && table.position?.vertRelTo === 'para') {
          const top = topInParagraph(table);
          const bottom = top + hwpUnitToPx((table.height ?? 0) + (table.outerMargin?.[3] ?? 0));
          const above = hangs ? Math.max(tablesBottom, linesBottom) : tablesBottom;
          // What is above it already takes part of the way down to it.
          const own = hwpUnitToPx(table.outerMargin?.[2] ?? 0);
          // One with text above it may start in the gap below that text.
          const inGap = hangs && tablesBottom <= linesBottom && top - own >= linesBottom - Math.max(0, hangulLineGap(ps, size, font.family)) - 0.02;
          room.marginTop = round2(inGap ? Math.max(0, top - above) : Math.max(room.marginTop, hasLine && !hangs ? 0 : top - above, own));
          freeAbove = hangs ? Math.max(0, top - above - own) : 0;
          tableTop = top;
          tablesBottom = Math.max(tablesBottom, bottom);
          if (!hasLine) {
            // From the paragraph's line, which is recorded below its spacing; the table starts above that.
            frameBottom = Math.max(frameBottom, bottom - hwpUnitToPx(ps.spacingBefore));
          }
          // The line after one its text ends above starts at its bottom as well.
          if (!hasLine || (hangs && linesBottom - pitch + size <= top + 1)) {
            clears = table.position.wrap === 'topBottom';
            // From where the line is recorded, as `frameBottom`.
            if (clears) clearsTo = Math.max(clearsTo, bottom - hwpUnitToPx(ps.spacingBefore));
            // The table stands below all of the text here.
            textBelow = Math.min(textBelow, hangs ? linesBottom - (bottom - top + above + room.marginTop) : -Infinity);
          }
          // It is on the page of its line, however far down that ends. Those kept in the text area are moved.
          // A line with only a table goes below it, to the next page, and leaves it where the paragraph starts;
          // one with text above it is on its page already.
          if ((hangs || (!hasText && !(hasLine && top > 1))) && table.position.wrap
            && (table.position.wrap !== 'beside' || ctx.width - hwpUnitToPx(table.width ?? 0) < MIN_BESIDE)
            && !table.position.inPage && table.pageBreak === 'none') {
            blocks[0].tableData!.anchorHeight = hasLine ? 1 : round2(Math.max(size, markSize * (96 / 72)));
          }
        }
        if (!recorded && this.fillsLine(table, ctx, blockStyle)) {
          const line = (id: number | undefined) => {
            const cs = this.charShape(id);
            return hangulLinePitch(ps, charShapeFontSizePt(cs) * (96 / 72), this.inlineStyle(id).fontFamily);
          };
          const spaces = !hasText && !afterText && out.every((b) => b.type === 'page-break') && current.length > 0
            && current.every((i) => !i.style.image);
          if (spaces || (table.hiddenBefore && current.length === 0)) {
            room.marginTop = round2(room.marginTop + line(this.startCharShapeId(p)));
          }
          if (table.hiddenAfter && !textFollows(p, source)) room.marginBottom = round2(room.marginBottom + (markSize > 0 ? line(p.markCharShapeId) : pitch));
        }
        Object.assign(blocks[0].style, room);
      }
      if (table.caption) this.addCaption(blocks, table, ctx);
      if (hangs) after.push(...blocks);
      else placeBlocks(blocks);
    };

    /** Pictures that make up one object, each with its place in it. */
    const placePictures = (object: HwpObjectBox, pictures: PlacedPicture[], group = false): void => {
      const how = layer(object);
      const width = hwpUnitToPx(object.width ?? 0);
      const height = hwpUnitToPx(object.height ?? 0);
      const wrap = object.position?.wrap;
      if (how === 'text') {
        if (!group || hasText || inLine.length > 1) {
          if (object.placement === 'floating') this.report.floatingObjectsInlined++;
          const style = fontOf(lastStyle);
          for (const { image } of pictures) {
            const own = hasText && pictures.length === 1 ? withoutOutline(image, width, height) : image;
            current.push({ text: OBJECT_REPLACEMENT, style: { ...style, image: hasText ? this.clampImage(own) : own } });
          }
          return;
        }
      }
      if (how === 'text') blockInLine = true;
      const acrossPage = how === 'over' && ctx.tableDepth > 0 && object.position?.horzRelTo === 'paper';
      const x = this.objectLeft(object, width, acrossPage ? { ...ctx, tableDepth: 0, width: this.contentWidth } : ctx, blockStyle, ps, false,
        how === 'text' ? this.spacesBefore(p, object as HwpControl) : 0);
      const fromPage = how === 'over' && object.position?.vertRelTo !== 'para';
      let y = fromPage ? this.topOnPage(object) : topInParagraph(object, how === 'over');
      if (how === 'block' && ctx.body && object.position?.inPage && p.laidOut) {
        // Hangul moves it up until its bottom is on the page.
        y = Math.max(0, Math.min(y, this.contentHeight - hwpUnitToPx(p.laidOut.top) - height));
      }
      // The line of a treat-as-char one has its gap below it.
      const below = how !== 'text' ? hwpUnitToPx(object.outerMargin?.[3] ?? 0) : endsCell ? 0 : Math.max(0, hangulLineGap(ps, size, font.family));
      if (how === 'over' && wrap === 'beside') beside = Math.max(beside, width + hwpUnitToPx((object.outerMargin?.[0] ?? 0) + (object.outerMargin?.[1] ?? 0)));
      for (const picture of pictures) {
        (how === 'over' ? over : stacked).push({
          image: picture.image, x: x + picture.x, y: y + picture.y, fromPage, acrossPage, behind: wrap === 'behind', z: object.position?.zOrder,
          below: below + Math.max(0, height - picture.y - picture.image.height),
        });
      }
    };

    /** Lay the pictures collected out around the paragraph's own blocks, which are all in `out` and `after`. */
    const placeCollected = (): void => {
      const style = fontOf(this.inlineStyle(this.startCharShapeId(p)));
      const bottomOf = (o: PlacedPicture) => o.y + o.image.height;
      const bottom = stacked.reduce((max, o) => Math.max(max, bottomOf(o) + o.below), 0);
      let carrier: Block | undefined;
      /** How far down the paragraph the first line of the block the others hang on is. */
      let top = 0;
      // The empty line has the room of these.
      if (!hasLine && bottom <= pitch) over.push(...stacked.splice(0));
      over.sort((a, b) => (a.z ?? 0) - (b.z ?? 0));
      if (stacked.length > 0) {
        const lowest = stacked.reduce((a, b) => (bottomOf(b) > bottomOf(a) ? b : a));
        const under = hasLine && Math.min(...stacked.map((o) => o.y)) >= firstLine;
        const own = (o: PlacedPicture) => o !== lowest;
        carrier = pictureBlock(lowest, ctx.width, [
          ...stacked.filter(own).map((o) => this.floating(o, lowest.y)),
          ...(hasLine ? [] : over.map((o) => this.floating(o, lowest.y))),
        ]);
        carrier.style.marginTop = round2(under ? Math.max(0, lowest.y - linesBottom - blockStyle.marginBottom)
          : lowest.y + (hasLine ? 0 : blockStyle.marginTop));
        carrier.style.marginBottom = round2(bottom - bottomOf(lowest) + (hasLine ? 0 : blockStyle.marginBottom));
        if (under) after.unshift(carrier);
        else {
          out.splice(start, 0, carrier);
          top = bottom;
        }
        if (!hasLine) over.length = 0;
      }
      if (over.length === 0) return;
      const line = out.slice(start).find((b) => b !== carrier && b.type !== 'table' && b.type !== 'page-break');
      const inlines = over.map((o) => this.floating(o, top, style));
      if (line) line.inlines = [...inlines, ...line.inlines.filter((i) => i.text.length > 0)];
      else if (out.length === start) {
        flush(true);
        out[out.length - 1].inlines = inlines;
      } else {
        // Only tables are left of the paragraph: a line next to nothing holds them, on the page of the first table.
        // Those placed from the page are on that of the paragraph's line, which is below a table it makes room for.
        const below = ctx.body && clears ? over.filter((o) => o.fromPage) : [];
        const above = over.filter((o) => !below.includes(o));
        const holding = (o: PlacedPicture[]) => pictureBlock(undefined, ctx.width, o.map((picture) => this.floating(picture, top)));
        if (above.length > 0) {
          const line = holding(above);
          line.style.keepNext = true;
          out.splice(start, 0, line);
        }
        if (below.length > 0) picturesBelow = holding(below);
      }
    };

    const handleControl = (control: HwpControl): void => {
      switch (control.kind) {
        case 'table': {
          const label = hasText && this.labelInText(control, size, ctx.width);
          const only = hasText ? onlyPicture(control, size) : undefined;
          if (label) current.push(label);
          else if (only) handleControl(only);
          else placeTable(control, control, this.mapTableOrFlatten);
          break;
        }
        case 'picture': {
          // A crop baked into its own upload replaces the model's crop.
          const crop = pictureCrop(control);
          const baked = crop && this.images.get(cropKey(control.binDataId, crop));
          const src = baked || this.images.get(control.binDataId);
          if (src) placePictures(control, [{ image: this.imageData(control, src, !!baked), x: 0, y: 0, below: 0 }]);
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
          if (control.kind === 'footnote' && !ctx.headerFooter && !ctx.note) {
            const id = generateBlockId();
            const { style } = footnoteReference(id);
            current.push({ text: FOOTNOTE_TEXT, style: { ...lastStyle, ...style, subscript: undefined } });
            this.footnotes.push({ id, blocks: this.footnoteBlocks(control.paragraphs) });
            break;
          }
          if (control.kind === 'footnote') this.report.footnotes++;
          else this.report.endnotes++;
          const n = ++this.noteNumber;
          current.push({ text: String(n), style: { ...lastStyle, superscript: true, subscript: undefined } });
          this.appendNote(n, control.paragraphs);
          break;
        }
        case 'shape': {
          const isText = (control.textParagraphs?.length ?? 0) > 0;
          const hasChildren = (control.children?.length ?? 0) > 0;
          if (this.drawings.has(control) || (!isText && !hasChildren)) {
            const drawn = this.drawnShape(control);
            if (drawn) placePictures(control, [drawn]);
            break;
          }
          if (control.textBox) {
            const label = hasText && this.labelInText(textBoxTable(control), size, ctx.width);
            if (label) {
              current.push(label);
              break;
            }
            if (ctx.tableDepth < MAX_TABLE_NESTING_DEPTH) {
              placeTable(textBoxTable(control), control, this.mapTableOrFlatten);
              break;
            }
          }
          if (isText) {
            this.report.textBoxesFlattened++;
            after.push(...this.mapParagraphs(control.textParagraphs!, nested(ctx)));
          }
          if (!hasChildren) break;
          const { pictures, texts } = this.groupMembers(control);
          const cells = textCells(control, texts);
          if (texts.length === 0) placePictures(control, pictures, true);
          else if (hasText && control.placement === 'inline' || ctx.tableDepth >= MAX_TABLE_NESTING_DEPTH || !cells) {
            // One character of a line of text cannot be a table, nor can more boxes than it has columns.
            for (const { image } of pictures) current.push({ text: OBJECT_REPLACEMENT, style: { image: this.clampImage(image) } });
            for (const { textParagraphs } of texts) {
              this.report.textBoxesFlattened++;
              after.push(...this.mapParagraphs(textParagraphs!, nested(ctx)));
            }
          } else {
            placeTable(groupTable(control, cells), control, (table, context, place) =>
              [this.mapGroupTable(table, cells, pictures, context, place)]);
          }
          break;
        }
        default:
          // `unsupported`: the reader already counted it.
          break;
      }
    };

    const inlines = hasText ? p.inlines : boxesOnOneLine(
      ps.align === 'center' || ps.align === 'right' ? p.inlines : boxBesidePictures(p.inlines, (box) => this.placeInParagraph(box, p)));
    for (const inline of inlines) {
      switch (inline.kind) {
        case 'text': {
          const style = this.inlineStyle(inline.charShapeId);
          const href = safeHref(inline.href);
          // A link is underlined unless it says otherwise.
          if (href) Object.assign(style, { href, underline: !!style.underline });
          lastStyle = style;
          for (const run of symbolRuns(this.inlineText(inline.text, inline.charShapeId))) {
            current.push({ text: run.text, style: run.symbol ? { ...style, ...symbolStyle(style) } : style });
          }
          break;
        }
        case 'tab':
          current.push({ text: '\t', style: { ...lastStyle } });
          break;
        case 'lineBreak':
          // Right after a table it ends the line the table is on.
          if (lineTable && current.length === 0 && out[out.length - 1] === lineTable) {
            endsLine = true;
            break;
          }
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
    // So does the line that a break after its last table starts, which holds the mark only.
    const markLine = endsLine && current.length === 0 && out[out.length - 1] === lineTable;
    if (markLine && p.markCharShapeId !== undefined) lastStyle = this.inlineStyle(p.markCharShapeId);
    flush((!emittedText && onlyBreak && stacked.length === 0) || markLine);
    const last = out[out.length - 1];
    const lastSize = last?.inlines[last.inlines.length - 1]?.style.fontSize ?? 0;
    // After a line break at the end the mark is alone on the last line.
    const alone = p.inlines[p.inlines.length - 1]?.kind === 'lineBreak' && markSize > 0 && markSize !== lastSize;
    if (last && emittedText && last.type !== 'table' && last.type !== 'page-break' && (markSize > lastSize || alone)) {
      last.style.markFontSize = markSize;
    }
    const record = p.lines?.map((line) => line.start) ?? p.laidOut?.count;
    if (last && emittedText && record && out.length === start + 1) fitToRecord(last, record, ctx.width, this.recordFit);
    placeCollected();
    this.objectsOf = { beside, bottom: frameBottom, above: freeAbove, tableTop, clears, clearsTo, textBelow, picturesBelow };
    out.push(...after);
    return out;
  }

  /**
   * A box about as high as the text it stands in, as one of its characters: a
   * table there would end the line before and after it. It keeps text, fill and
   * width, and loses its frame. Undefined for any other box.
   */
  private labelInText(box: HwpTable, lineSize: number, lineWidth: number): Inline | undefined {
    const [cell, ...rest] = box.cells;
    if (box.placement !== 'inline' || box.caption || !cell || rest.length > 0 || cell.paragraphs.length > 1) return undefined;
    const width = hwpUnitToPx(box.width ?? cell.width);
    const height = box.height ?? cell.height;
    if (!height || hwpUnitToPx(height) > lineSize * MAX_LABEL_LINES || width > lineWidth / 2) return undefined;
    const p = cell.paragraphs[0];
    if (!p || p.inlines.some((i) => i.kind !== 'text' || i.href)) return undefined;
    const fill = (cell.borderFill ?? this.ir.borderFills[cell.borderFillId ?? -1])?.fillColor;
    const shape = p.inlines.find((i) => i.kind === 'text')?.charShapeId ?? this.startCharShapeId(p);
    const text = p.inlines.map((i) => (i.kind === 'text' ? this.inlineText(i.text, i.charShapeId) : '')).join('').trim();
    if (!text && !fill) return undefined;
    const style = this.inlineStyle(shape);
    // Hangul's characters are an em wide, and its spaces half of one.
    const half = charShapeFontSizePt(this.charShape(shape)) * (96 / 72) / 2;
    const taken = [...text].reduce((sum, c) => sum + (c > '\u007f' ? 2 : 1), 0) * half;
    const side = Math.max(0, Math.round((width - taken) / half));
    const before = NO_BREAK_SPACE.repeat(Math.floor(side / 2));
    return { text: before + text + NO_BREAK_SPACE.repeat(side - before.length), style: { ...style, ...(fill && { backgroundColor: fill }) } };
  }

  /** A drawing object as the picture it was rendered to, with its place in its object; undefined, and counted, when it was not. */
  private drawnShape(shape: HwpShape): PlacedPicture | undefined {
    const drawn = this.drawings.get(shape);
    const src = drawn && this.drawingImages.get(drawn.id);
    if (!drawn || !src) {
      this.report.shapes += shapeCount(shape);
      return undefined;
    }
    const { width, height, left, top } = drawn.emf;
    const image = this.imageData({ kind: 'picture', binDataId: drawn.id, width, height, placement: shape.placement }, src);
    return { image, x: hwpUnitToPx(left), y: hwpUnitToPx(top), below: 0 };
  }

  /** The pictures of a group, in the coordinates of its box, and its text boxes, whose frames are pictures too. */
  private groupMembers(group: HwpShape): { pictures: PlacedPicture[]; texts: HwpShape[] } {
    const pictures: PlacedPicture[] = [];
    const texts: HwpShape[] = [];
    const visit = (members: HwpControl[]): void => {
      for (const member of members) {
        if (member.kind === 'picture') {
          const crop = pictureCrop(member);
          const baked = crop && this.images.get(cropKey(member.binDataId, crop));
          const src = baked || this.images.get(member.binDataId);
          const [x, y] = member.offset ?? [0, 0];
          if (src) pictures.push({ image: this.imageData(member, src, !!baked), x: hwpUnitToPx(x), y: hwpUnitToPx(y), below: 0 });
        } else if (member.kind === 'shape') {
          const text = member.textParagraphs !== undefined && hasContent(member.textParagraphs);
          const whole = this.drawings.has(member);
          if (whole || (!member.textParagraphs && !member.children)) {
            const drawn = this.drawnShape(member);
            if (drawn) pictures.push(drawn);
          }
          if (text) texts.push(member);
          else if (!whole) visit(member.children ?? []);
        }
      }
    };
    visit(group.children ?? []);
    return { pictures, texts };
  }

  /**
   * A group with text boxes: each text stands where its box is, with the
   * pictures behind it, so that all of it can be edited.
   */
  private mapGroupTable(
    table: HwpTable, cells: GroupCell[], pictures: PlacedPicture[], ctx: ParaContext, placeTable: (width: number) => number,
  ): Block {
    let index = 0;
    const depth = ctx.tableDepth;
    const block = mapTable(table, {
      borderFills: [], report: this.report, width: ctx.width,
      maxWidth: ctx.width + (depth === 0 ? this.pageRight : 0),
      placeTable,
      mapCellParagraphs: (_, cellDepth) => {
        const cell = cells[index++];
        const [cellLeft, cellTop] = [cell.left, cell.top].map(hwpUnitToPx);
        const out: Block[] = [];
        let bottom = 0;
        for (const box of cell.boxes) {
          const frame = box.textBox;
          const paragraphs = box.textParagraphs!;
          const [boxLeft, boxTop] = (box.offset ?? [0, 0]).map(hwpUnitToPx);
          const left = boxLeft - cellLeft + hwpUnitToPx(frame?.marginLeft ?? 0);
          const inner = Math.max(1, hwpUnitToPx(box.width - (frame?.marginLeft ?? 0) - (frame?.marginRight ?? 0)));
          const mapped = this.mapParagraphs(paragraphs, { tableDepth: cellDepth, width: inner, body: false, headerFooter: ctx.headerFooter });
          const right = hwpUnitToPx(cell.width) - left - inner;
          for (const b of mapped) {
            b.style.marginLeft = round2(Math.max(0, b.style.marginLeft + left));
            if (b.type !== 'table') b.style.marginRight = round2(Math.max(0, (b.style.marginRight ?? 0) + right));
          }
          if (mapped[0]?.type === 'table') mapped.unshift(pictureBlock(undefined, inner, []));
          const height = this.textHeight(paragraphs);
          const spare = hwpUnitToPx(box.height - (frame?.marginTop ?? 0) - (frame?.marginBottom ?? 0)) - height;
          const share = frame?.verticalAlign === 'middle' ? 0.5 : frame?.verticalAlign === 'bottom' ? 1 : 0;
          const top = Math.max(0, boxTop - cellTop + hwpUnitToPx(frame?.marginTop ?? 0) + Math.max(0, spare) * share);
          mapped[0].style.marginTop = round2(Math.max(0, top - bottom));
          mapped[0].style.authoredMarginTop = true;
          // The next one starts below the gap of the last line, which `height` lacks.
          bottom = top + height + this.lineGap(paragraphs[paragraphs.length - 1]);
          out.push(...mapped);
        }
        if (index === 1 && out.length > 0) {
          const style = fontOf(out[0].inlines.find((i) => !i.style.image)?.style ?? {});
          const behind = pictures.map((picture) => floatInline({ ...picture, x: picture.x - cellLeft, behind: true }, out[0].style.marginTop, style));
          out[0].inlines = [...behind, ...out[0].inlines];
        }
        return out;
      },
    }, depth);
    return block;
  }

  /** Height (px) of the paragraphs of a text box: as laid out by Hangul, else of one line each. */
  private textHeight(paragraphs: HwpParagraph[]): number {
    const known = paragraphs[paragraphs.length - 1].laidOutBottom;
    if (known !== undefined) return hwpUnitToPx(known);
    return paragraphs.reduce((sum, p, i) => {
      const { family, sizePt } = this.paragraphFont(p);
      const size = sizePt * (96 / 72);
      const ps = this.ir.paraShapes[p.paraShapeId] ?? defaultParaShape();
      return sum + (i < paragraphs.length - 1 ? hangulLinePitch(ps, size, family) : size * fontHeightEm(ps, family));
    }, 0);
  }

  /** The room (px) below the text of a line of `p`, to the next line. */
  private lineGap(p: HwpParagraph): number {
    const { family, sizePt } = this.paragraphFont(p);
    const size = sizePt * (96 / 72);
    return hangulLineGap(this.ir.paraShapes[p.paraShapeId] ?? defaultParaShape(), size, family);
  }

  /** `p` with what is drawn over the empty cells of its table in them. */
  private withFilledCells(p: HwpParagraph): HwpParagraph {
    return intoEmptyCells(p, (object) => this.placeInParagraph(object, p)?.[1]);
  }

  /** Left (from the text area) and top (from the paragraph) of a floating object of `p` in px, where the file says so. */
  private placeInParagraph(object: HwpObjectBox, p: HwpParagraph): [left: number, top: number] | undefined {
    const pageDef = this.recordedPage ?? this.ir.sections[0]?.pageDef;
    const { width = 0, height = 0, placement, position } = object;
    if (!pageDef) return undefined;
    const paper = paperFrame(pageDef);
    const rect = boxRect({ width, height, placement, position }, paper);
    if (!rect) return undefined;
    if (position?.vertRelTo === 'para') return [rect.x - paper.bodyLeft, topInParagraph(object, true)];
    return p.laidOut && [rect.x - paper.bodyLeft, rect.y - paper.bodyTop - hwpUnitToPx(p.laidOut.top)];
  }

  /** How far down the page an object is that is placed from the page or the paper, in px. */
  private topOnPage(object: HwpObjectBox): number {
    const { pageDef } = this;
    const { width = 0, height = 0, placement, position } = object;
    return (pageDef && boxRect({ width, height, placement, position }, paperFrame(pageDef))?.y) ?? 0;
  }

  /** Whether nothing else has room on the line of a treat-as-char table. */
  private fillsLine({ placement, width, outerMargin }: HwpTable, ctx: ParaContext, style: BlockStyle): boolean {
    const [before, after] = outerMargin ?? [0, 0];
    return placement === 'inline' && hwpUnitToPx((width ?? 0) + before + after)
      > ctx.width - style.marginLeft - style.textIndent - (style.marginRight ?? 0) + 0.02;
  }

  /**
   * Put the caption of `table` with it. Hangul makes one box of the two, the
   * caption's gap between them, so the room around the table goes around both
   * and the caption's last line has no gap of its own.
   */
  private addCaption(blocks: Block[], table: HwpTable, ctx: ParaContext): void {
    const caption = this.mapParagraphs(table.caption!, nested(ctx));
    const above = table.captionSide === 'top';
    const [body] = blocks;
    const last = table.caption![table.caption!.length - 1];
    const [first, end] = [caption[0], caption[caption.length - 1]];
    if (body?.type === 'table' && first && end && end.type !== 'table' && (above || table.captionSide === 'bottom')) {
      const lineGap = this.lineGap(last);
      const gap = hwpUnitToPx(table.captionGap ?? 0);
      if (above) {
        first.style.marginTop = round2(first.style.marginTop + body.style.marginTop);
        end.style.marginBottom = round2(gap - lineGap);
        body.style.marginTop = 0;
        if (ctx.body) for (const block of caption) block.style.keepNext = true;
      } else {
        end.style.marginBottom = round2(body.style.marginBottom - lineGap);
        body.style.marginBottom = round2(gap);
      }
    }
    if (above) blocks.unshift(...caption);
    else blocks.push(...caption);
  }

  /** How far the spaces before `table` on its line push it, in px: `flush` drops them. */
  private spacesBefore(p: HwpParagraph, table: HwpControl): number {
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
   * Where the left edge of a table or picture `width` px wide goes in the text around it,
   * with spaces `lead` px wide before it on its line.
   */
  private objectLeft(
    table: HwpObjectBox,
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

  /**
   * Put the picture a cell is filled with, by the id of its first block, behind
   * its text: the model has no such fill. Where the text is in the cell, and how
   * large that is, comes from laying the table out.
   */
  private fillCells(block: Block, fills: ReadonlyMap<unknown, string>, width: number): void {
    const filled = block.tableData!.rows.flatMap((row, r) => row.cells.flatMap((cell, c) => {
      const src = fills.get(cell.blocks[0]?.id);
      if (!src) return [];
      if (cell.blocks.every((b) => b.type === 'table')) cell.blocks.unshift(pictureBlock(undefined, width, []));
      return [{ src, cell, r, c }];
    }));
    const table = computeLayout([block], this.recordFit.measurers[0], width, undefined, undefined, undefined, undefined, DOCS_LAYOUT_OPTIONS)
      .layout.blocks[0].layoutTable!;
    const sum = (sizes: number[], from: number, count = 1) => Math.round(sizes.slice(from, from + count).reduce((a, b) => a + b, 0));
    for (const { src, cell, r, c } of filled) {
      const { lines, blockBoundaries } = table.cells[r][c];
      const at = cell.blocks.findIndex((b) => b.type !== 'table');
      const line = computeCellLineLayouts(lines, cell, r, table.rowYOffsets, table.rowHeights)[blockBoundaries[at]];
      const holder = cell.blocks[at];
      const image = { src, width: sum(table.columnPixelWidths, c, cell.colSpan), height: sum(table.rowHeights, r, cell.rowSpan) };
      const picture = floatInline(
        { image, x: -(cell.style.padding ?? DEFAULT_CELL_STYLE.padding ?? 0), y: table.rowYOffsets[r], below: 0, behind: true },
        line.runLineY, fontOf(holder.inlines[0]?.style ?? {}),
      );
      holder.inlines = [picture, ...holder.inlines.filter(({ text }) => text.length > 0)];
    }
  }

  private mapTableOrFlatten(table: HwpTable, ctx: ParaContext, placeTable: (width: number) => number): Block[] {
    if (ctx.tableDepth < MAX_TABLE_NESTING_DEPTH) {
      /** The picture each cell is filled with, by the paragraphs of the cell and then by its first block. */
      const fills = new Map<unknown, string>();
      for (const { borderFillId, paragraphs } of table.cells) {
        const id = this.ir.borderFills[borderFillId ?? -1]?.fillPicture;
        const src = id && this.images.get(id);
        if (src) fills.set(paragraphs, src);
      }
      const block = mapTable(
        table,
        {
          borderFills: this.ir.borderFills,
          report: this.report,
          width: ctx.width,
          maxWidth: ctx.width + (ctx.tableDepth === 0 ? this.pageRight : ctx.cellPadding ?? 0),
          placeTable,
          mapCellParagraphs: (paras, depth, width, cellPadding) => {
            const blocks = this.mapParagraphs(paras, { tableDepth: depth, width, cellPadding, body: false, headerFooter: ctx.headerFooter, note: ctx.note });
            const fill = fills.get(paras);
            if (fill && blocks[0]) fills.set(blocks[0].id, fill);
            return blocks;
          },
        },
        ctx.tableDepth,
      );
      if (fills.size > 0) this.fillCells(block, fills, ctx.width);
      return [block];
    }
    // Past the editor's nesting cap: keep the text, lose the grid.
    this.report.nestedTablesFlattened++;
    const cells = [...table.cells].sort((a, b) => a.row - b.row || a.col - b.col);
    const out: Block[] = [];
    for (const cell of cells) out.push(...this.mapParagraphs(cell.paragraphs, { ...ctx, body: false }));
    return out;
  }

  /** The text of a footnote, without the space Hangul has between it and its number. */
  private footnoteBlocks(paragraphs: HwpParagraph[]): Block[] {
    const blocks = this.mapParagraphs(paragraphs, { tableDepth: 0, width: this.contentWidth, body: false, note: true });
    const inline = blocks[0]?.inlines[0];
    if (inline && !isStructuralInline(inline)) inline.text = inline.text.replace(/^ +/, '');
    return blocks.length > 0 ? blocks : [emptyParagraph()];
  }

  private appendNote(n: number, paragraphs: HwpParagraph[]): void {
    const blocks = this.mapParagraphs(paragraphs, { tableDepth: 0, width: this.contentWidth, body: false, note: true });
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

  /** A picture in a line is never wider than the text. */
  private clampImage(image: NonNullable<InlineStyle['image']>): NonNullable<InlineStyle['image']> {
    return { ...image, ...clampImageToWidth(image.width, image.height, Math.round(this.contentWidth)) };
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
    width = Math.min(width, MAX_IMAGE_SIZE);
    height = Math.min(height, MAX_IMAGE_SIZE);
    const image: NonNullable<InlineStyle['image']> = { src, width, height };
    if (pic.alt) image.alt = pic.alt;
    const rotation = normalizeRotation(pic.rotation);
    if (rotation !== undefined) image.rotation = rotation;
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

/** The font of `style` alone: what the line of a picture is as high as without it. */
function fontOf({ fontFamily, fontSize }: InlineStyle): InlineStyle {
  return { ...(fontFamily && { fontFamily }), ...(fontSize && { fontSize }) };
}

/** Whether a paragraph has neither text nor objects. */
function isEmpty({ inlines, breakBefore }: HwpParagraph): boolean {
  return !breakBefore && inlines.every((i) => i.kind === 'text' && i.text.trim() === '');
}

/**
 * A paragraph no higher than the picture in it, or than next to nothing, with
 * `floats` counted from its top.
 */
function pictureBlock(picture: PlacedPicture | undefined, width: number, floats: Inline[]): Block {
  const style: InlineStyle = { fontSize: 1 };
  const inlines = [...floats.map((i) => ({ ...i, style: { ...i.style, ...style } })),
    ...(picture ? [{ text: OBJECT_REPLACEMENT, style: { ...style, image: picture.image } }] : [])];
  return textBlock('paragraph', inlines.length > 0 ? inlines : [{ text: '', style }], {
    ...DEFAULT_BLOCK_STYLE,
    alignment: 'left',
    marginLeft: picture ? round2(Math.max(0, Math.min(picture.x, width - picture.image.width))) : 0,
    ...(picture && picture.image.width > width && { marginRight: round2(width - picture.image.width) }),
    lineHeight: 1, authoredLineHeight: true,
    marginTop: 0, authoredMarginTop: true,
    marginBottom: 0, authoredMarginBottom: true,
  });
}

function strokeBorder(stroke: HwpShapeStroke | undefined): HwpBorderFill['left'] {
  if (!stroke) return { type: 'none', widthMm: 0 };
  return { type: stroke.lineType, widthMm: Math.max(0.1, (stroke.width / 7200) * 25.4), color: stroke.color };
}

function oneRowTable(object: HwpObjectBox & Pick<HwpShape, 'width' | 'height'>, cells: Pick<HwpTable['cells'][number], 'width' | 'paragraphs' | 'padding' | 'gapAfter' | 'oneLine' | 'borderFill' | 'verticalAlign'>[]): HwpTable {
  const { width, height, placement, position, outerMargin } = object;
  return {
    kind: 'table', rowCount: 1, colCount: cells.length, width, height, placement, position, outerMargin, pageBreak: 'none',
    cells: cells.map((cell, col) => ({ ...cell, row: 0, col, rowSpan: 1, colSpan: 1, height })),
  };
}

/** Take the pages off the end that show nothing at all, which the official PDFs of such files do not have. */
function dropEmptyLastPages(blocks: Block[]): void {
  for (let i = blocks.length - 1; i >= 0; i--) {
    const { type, inlines } = blocks[i];
    if (type === 'page-break') blocks.length = i;
    else if (type !== 'paragraph' || inlines.some(({ text, style }) => text.trim() !== ''
      || (text !== '' && (style.underline || style.strikethrough || style.backgroundColor)))) return;
  }
}

/** Columns of text in a cell `width` px wide, as a table: a cell for each with text, which has the gap after it. */
function columnTable(columns: HwpColumns, parts: HwpParagraph[][], width: number): HwpTable {
  const size = width / hwpUnitToPx(1);
  const sizes = columnSizes(columns, size);
  // The columns without text are one cell: how many a file asks for has no bound.
  const empty = sizes.splice(parts.length).reduce((sum, { width: own, gap }) => sum + own + gap, 0);
  if (empty > 0) sizes.push({ width: empty, gap: 0 });
  return oneRowTable({ width: size, height: 0, placement: 'inline' }, sizes.map(({ width: own, gap }, i) => ({
    width: own + gap, gapAfter: gap, padding: [0, 0, 0, 0], verticalAlign: 'top', paragraphs: parts[i] ?? [],
  })));
}

/** A text box as a table of one cell, which has its frame, size and inner margins and grows with its text. */
function textBoxTable(shape: HwpShape): HwpTable {
  const { marginLeft, marginRight, marginTop, marginBottom, verticalAlign, stroke, fill } = shape.textBox!;
  const line = strokeBorder(stroke);
  return oneRowTable(shape, [{
    width: shape.width, paragraphs: shape.textParagraphs!, verticalAlign,
    padding: [marginLeft, marginRight, marginTop, marginBottom],
    borderFill: { left: line, right: line, top: line, bottom: line, ...(fill && { fillColor: fill }) },
  }]);
}

/**
 * The text boxes of a group by column, from the left, and from the top in each.
 * Boxes that overlap from left to right share a column, where one pushes down
 * the next: only those, or a flow chart of two columns gets as tall as both.
 */
function textColumns(texts: readonly HwpShape[]): HwpShape[][] {
  const [left, top] = [0, 1].map((axis) => (box: HwpShape) => box.offset?.[axis] ?? 0);
  const columns: HwpShape[][] = [];
  let right = -Infinity;
  for (const box of [...texts].sort((a, b) => left(a) - left(b))) {
    if (left(box) >= right) columns.push([]);
    columns[columns.length - 1].push(box);
    right = Math.max(right, left(box) + box.width);
  }
  for (const column of columns) column.sort((a, b) => top(a) - top(b));
  return columns;
}

/**
 * The text boxes of a group by row, from the top. All of them are one row,
 * unless a box stands under (or over) several columns of others: it would make
 * one column of them, and stack what is side by side.
 */
function textRows(texts: readonly HwpShape[]): HwpShape[][] {
  const top = (box: HwpShape) => box.offset?.[1] ?? 0;
  const rows: HwpShape[][] = [];
  let band: HwpShape[] = [];
  let bottom = -Infinity;
  const endBand = (): void => {
    const row = rows[rows.length - 1];
    const columns = (boxes: HwpShape[]) => textColumns(boxes).length;
    if (row && columns([...row, ...band]) >= Math.max(columns(row), columns(band))) row.push(...band);
    else if (band.length > 0) rows.push(band);
    band = [];
  };
  for (const box of [...texts].sort((a, b) => top(a) - top(b))) {
    if (top(box) >= bottom) endBand();
    band.push(box);
    bottom = Math.max(bottom, top(box) + box.height);
  }
  endBand();
  return rows;
}

/** A cell of the table of a group: its text boxes, its place in the group (HWPUNIT) and in the grid. */
interface GroupCell {
  boxes: HwpShape[];
  left: number; top: number; width: number; height: number;
  row: number; col: number; colSpan: number;
}

/**
 * The cells a group with text boxes becomes: one for each column of them in
 * each row, from the top left. None if a table cannot hold them: it would
 * drop those past its last column.
 */
function textCells(group: HwpShape, texts: readonly HwpShape[]): GroupCell[] | undefined {
  if (texts.length === 0) return undefined;
  const rows = textRows(texts);
  const edge = (axis: 0 | 1, boxes: HwpShape[], i: number) => (i === 0 ? 0 : Math.min(...boxes.map((box) => box.offset?.[axis] ?? 0)));
  const tops = rows.map((row, i) => edge(1, row, i));
  const columns = rows.map(textColumns);
  // Where a second box starts left of the group, the first column does too, or it had no width.
  const before = columns.some((row) => row.some((boxes, i) => i > 0 && edge(0, boxes, i) <= 0));
  const start = before ? Math.min(...texts.map((box) => box.offset?.[0] ?? 0)) : 0;
  const lefts = columns.map((row) => row.reduce<number[]>((out, boxes, i) => [...out, i === 0 ? start : Math.max(out[i - 1] + 1, edge(0, boxes, i))], []));
  const grid = [...new Set(lefts.flat())].sort((a, b) => a - b);
  if (grid.length > MAX_TABLE_COLUMNS) return undefined;
  const right = Math.max(group.width, grid[grid.length - 1] + 1);
  const bottom = Math.max(group.height, tops[tops.length - 1] + 1);
  return columns.flatMap((row, r) => row.map((boxes, c) => {
    const [left, end] = [lefts[r][c], lefts[r][c + 1]];
    const col = grid.indexOf(left);
    return {
      boxes, left, top: tops[r], width: (end ?? right) - left, height: (tops[r + 1] ?? bottom) - tops[r],
      row: r, col, colSpan: (end === undefined ? grid.length : grid.indexOf(end)) - col,
    };
  }));
}

/** The table a group with text boxes becomes. */
function groupTable(group: HwpShape, cells: GroupCell[]): HwpTable {
  return {
    ...oneRowTable(group, []),
    rowCount: cells[cells.length - 1].row + 1, colCount: Math.max(...cells.map((cell) => cell.col + cell.colSpan)),
    cells: cells.map(({ row, col, colSpan, width, height }) => ({
      row, col, colSpan, rowSpan: 1, width, height, paragraphs: [], padding: [0, 0, 0, 0], verticalAlign: 'top',
    })),
  };
}

/**
 * A text box drawn over the free end of a line of pictures, as one group with
 * them: below or above the pictures it would take its height once more.
 * `placeOf` is where it is in its paragraph.
 */
function boxBesidePictures(inlines: HwpInline[], placeOf: (box: HwpShape) => [left: number, top: number] | undefined): HwpInline[] {
  const pictures: HwpPicture[] = [];
  const boxes: HwpShape[] = [];
  for (const inline of inlines) {
    if (inline.kind === 'text') continue;
    const control = inline.kind === 'control' ? inline.control : undefined;
    // A member of a group has no caption.
    if (control?.kind === 'picture' && control.placement === 'inline' && !control.caption) pictures.push(control);
    else if (control?.kind === 'shape' && control.placement === 'floating' && control.textBox && control.textParagraphs?.length
      && (control.position?.wrap === 'front' || control.position?.wrap === 'behind') && !hasVisibleFrame(control)) boxes.push(control);
    else return inlines;
  }
  const [box] = boxes;
  const place = boxes.length === 1 && pictures.length > 0 ? placeOf(box) : undefined;
  if (!place) return inlines;
  const [left, top] = place.map((px) => px / hwpUnitToPx(1));
  const height = Math.max(...pictures.map((picture) => picture.height));
  let width = 0;
  const children = pictures.map((picture): HwpControl => {
    const offset = [width, height - picture.height] as const;
    width += picture.width;
    return { ...picture, offset };
  });
  // It has to stand beside them, within their height but for the room above its text.
  if (left < width || top + box.height / 2 < 0 || top + box.height > height) return inlines;
  children.push({ ...box, offset: [left, top] });
  return [{ kind: 'control', control: {
    kind: 'shape', shapeType: 'container', placement: 'inline', width: left + box.width, height, children,
  } }];
}

/** Most px a table drawn beside pictures may start over the last of them. */
const MAX_OVERLAP = 6;

/** The size of a line of nothing but pictures, in whole pixels, and the blanks between them, each `spaceOf` wide. */
function pictureRow(inlines: HwpInline[], spaceOf: (charShapeId: number) => number): { width: number; height: number } | undefined {
  let [width, height] = [0, 0];
  let blanks = 0;
  for (const inline of inlines) {
    if (inline.kind === 'text' && inline.text.trim() === '') {
      blanks += inline.text.length * spaceOf(inline.charShapeId);
      continue;
    }
    const control = inline.kind === 'control' ? inline.control : undefined;
    if (control?.kind !== 'picture' || control.placement !== 'inline' || control.caption) return undefined;
    // Those behind the last picture take no room.
    width += blanks + Math.ceil(hwpUnitToPx(control.width)) / hwpUnitToPx(1);
    blanks = 0;
    height = Math.max(height, control.height);
  }
  return height > 0 ? { width, height } : undefined;
}

/**
 * Text boxes and pictures side by side on a line of their own, as one group:
 * a text box is a table here, which nothing stands beside.
 */
function boxesOnOneLine(inlines: HwpInline[]): HwpInline[] {
  const members: (HwpPicture | HwpShape)[] = [];
  for (const inline of inlines) {
    if (inline.kind === 'text') continue;
    const control = inline.kind === 'control' ? inline.control : undefined;
    if (control?.kind !== 'picture' && control?.kind !== 'shape') return inlines;
    // A frame is drawn by the table a box becomes on its own.
    if (control.placement !== 'inline' || (control.kind === 'shape' && (!control.textParagraphs || hasVisibleFrame(control)))) return inlines;
    members.push(control);
  }
  if (members.length < 2 || !members.some((m) => m.kind === 'shape')) return inlines;
  const height = Math.max(...members.map((m) => m.height));
  let width = 0;
  const children = members.map((member): HwpControl => {
    const offset = [width, height - member.height] as const;
    width += member.width;
    return { ...member, offset };
  });
  return [{ kind: 'control', control: { kind: 'shape', shapeType: 'container', placement: 'inline', width, height, children } }];
}

/** Most px that half an outline at each side adds to the picture of a shape. */
const MAX_OUTLINE = 4;

/** `image` at the size of its object, `width` × `height`: in a line of text Hangul gives the outline around it no room. */
function withoutOutline(image: PlacedPicture['image'], width: number, height: number): PlacedPicture['image'] {
  const [w, h] = [Math.round(width), Math.round(height)];
  const over = [image.width - w, image.height - h];
  if (w < 1 || h < 1 || over.some((px) => px < 0 || px > MAX_OUTLINE)) return image;
  return { ...image, width: w, height: h };
}

/** The picture that is all a small table in a line of text holds: it is a character of the line, which the table would end. */
function onlyPicture(table: HwpTable, lineSize: number): HwpPicture | undefined {
  const [cell, ...rest] = table.cells;
  if (table.placement !== 'inline' || table.caption || !cell || rest.length > 0 || cell.paragraphs.length !== 1) return undefined;
  const [inline, ...others] = cell.paragraphs[0].inlines;
  if (others.length > 0 || inline?.kind !== 'control' || inline.control.kind !== 'picture') return undefined;
  const picture = inline.control;
  return picture.placement === 'inline' && hwpUnitToPx(picture.height) <= lineSize * MAX_LABEL_LINES ? picture : undefined;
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

/** The header/footer of the even pages, where they do not have that of all pages. */
function evenPages(list: HwpHeaderFooter[]): HwpHeaderFooter | undefined {
  return lastOfKind(list, 'both') ? undefined : lastOfKind(list, 'even');
}

/** The master page that applies to every (else odd) page, by the same rule. */
function chooseMasterPage(list: HwpMasterPage[] | undefined): HwpMasterPage | undefined {
  const pages = (list ?? []).filter((m) => !m.pageSpecific);
  return lastOfKind(pages, 'both') ?? lastOfKind(pages, 'odd');
}

/**
 * Page kinds other than those kept whose (last) control has content:
 * even/odd-page headers beside one for all pages. A control
 * replaced by a later one of its own kind is not counted — Hangul never
 * shows it either.
 */
function countOtherPageKinds(list: HwpHeaderFooter[], ...kept: (HwpPageApply | undefined)[]): number {
  return (['both', 'even', 'odd'] as const).filter((apply) => {
    if (kept.includes(apply)) return false;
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
  return block.inlines.some((i) => i.style.pageNumber)
    || !!block.tableData?.rows.some((row) => row.cells.some((cell) => cell.blocks.some(hasPageNumber)));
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
function hangsBelowFirstLine(table: HwpObjectBox, font: ParagraphFont): boolean {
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
  { family, sizePt }: ParagraphFont,
  hasText: boolean,
  endsCell: boolean,
): Pick<BlockStyle, 'marginTop' | 'marginBottom' | 'authoredMarginTop' | 'authoredMarginBottom'> {
  const [, , above, below] = (table.outerMargin ?? [0, 0, 0, 0]).map(hwpUnitToPx);
  let [top, bottom, gap] = [above, below, 0];
  if (table.placement === 'inline') {
    if (!hasText) top += hwpUnitToPx(ps.spacingBefore);
    if (!endsCell) {
      if (!hasText) bottom += hwpUnitToPx(ps.spacingAfter);
      // A fixed or least pitch is met by the table itself.
      if (percentGap(ps)) {
        const size = sizePt * (96 / 72);
        // Below 100 % the next line comes up over the table.
        gap = hangulLineGap(ps, size, family);
      }
    }
  }
  const px = (v: number) => (Number.isFinite(v) ? round2(v) : 0);
  return { marginTop: Math.max(0, px(top)), marginBottom: px(Math.max(0, bottom) + gap), authoredMarginTop: true, authoredMarginBottom: true };
}

/** Whether the lines have a gap below them, however high they are. A fixed or least pitch is met by a table itself. */
function percentGap({ lineSpacingType }: HwpParaShape): boolean {
  return lineSpacingType === 'percent' || lineSpacingType === 'betweenLines';
}

/** Recorded lines (HWPUNIT) that a page can have; none when one of them is not such. */
function plausibleLines(lines: HwpLaidOut['sizes'] = []): NonNullable<HwpLaidOut['sizes']> {
  return lines.every(([top, height, gap]) => top >= 0 && height >= 0 && gap >= -height && top + height + Math.abs(gap) <= MAX_LINE_END) ? lines : [];
}

/** Whether there is nothing but spaces between two objects of the paragraph, or its start and end. */
function onlyBlanks({ inlines }: HwpParagraph, from?: HwpControl, to?: HwpControl): boolean {
  const at = (control: HwpControl) => inlines.findIndex((i) => i.kind === 'control' && i.control === control);
  return inlines.slice(from ? at(from) + 1 : 0, to ? at(to) : undefined).every((i) => i.kind === 'text' && /^[ \u2007]*$/.test(i.text));
}

/** Whether the file has the line of `p` at least `height` px below the paragraph before it, or the top of the page. */
function lineBelow(before: HwpParagraph | undefined, p: HwpParagraph, height: number): boolean {
  if (!p.laidOut || (before && (before.laidOutBottom === undefined || !before.laidOut))) return false;
  const from = before && before.laidOut!.top < p.laidOut.top ? before.laidOutBottom! : 0;
  return hwpUnitToPx(p.laidOut.top - from) >= height - 1;
}

/** Spaces that show nothing, not even a line under or through them. */
function isBlank({ text, style }: Inline): boolean {
  return /^[ \u2007]*$/.test(text) && !style.underline && !style.strikethrough && !style.backgroundColor;
}

function clampHeading(level: number): HeadingLevel {
  return Math.max(1, Math.min(6, Number.isFinite(level) ? Math.trunc(level) : 1)) as HeadingLevel;
}

/** The side margins of a section on paper of the document's size, `undefined` on another. */
function sideMargins(pageDef: HwpPageDef | undefined, document: PageSetup): { left: number; right: number } | undefined {
  const own = pageDef ? mapPageSetup(pageDef) : document;
  const [page, other] = [getEffectiveDimensions(own), getEffectiveDimensions(document)];
  if (page.width !== other.width || page.height !== other.height) return undefined;
  // Sections of one file differ by a unit or so where they are meant to be alike.
  const settle = (side: 'left' | 'right') =>
    (Math.abs(own.margins[side] - document.margins[side]) < 0.5 ? document : own).margins[side];
  return { left: settle('left'), right: settle('right') };
}

/** Move the blocks of a section with text `width` px wide in from the edges of wider text. */
function setBlocksIn(blocks: Block[], by: { left: number; right: number }, width: number): void {
  const left = Math.max(0, round2(by.left));
  const right = Math.max(0, round2(by.right));
  if (left === 0 && right === 0) return;
  for (const { type, style, inlines, tableData } of blocks) {
    if (type === 'page-break' || type === 'horizontal-rule') continue;
    style.marginLeft = round2(style.marginLeft + left);
    if (tableData) {
      tableData.columnWidths = tableData.columnWidths.map((share) => (share * width) / (width + left + right));
      continue;
    }
    style.marginRight = round2((style.marginRight ?? 0) + right);
    // Blocks of one paragraph share the list.
    if (style.tabStops) style.tabStops = style.tabStops.map((stop) => ({ ...stop, pos: round2(stop.pos + left) }));
    for (const { style: { image } } of inlines) if (image?.float) image.float.x = round2(image.float.x + left);
  }
}

/** Whether `p` has letters and all of them are of a Latin face. */
function isWestern(p: HwpParagraph): boolean {
  const text = p.inlines.map((i) => (i.kind === 'text' ? i.text : '')).join('');
  return /[A-Za-z]/.test(text) && !/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff]/.test(text);
}

/** The font of symbols in a run of `style`. The faces of the run are not used for them, but an export needs their names. */
function symbolStyle({ fontFamily, hangulFaces }: InlineStyle): InlineStyle {
  const faces = hangulFaces
    ?? (fontFamily && formatHangulFaces(fontFamily, { hangul: fontFamily, latin: fontFamily, symbol: fontFamily, bold: false }));
  return { fontFamily: SYMBOL_FONT, ...(faces && { hangulFaces: faces }) };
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
  return own && (sharesPage(own, document) || isTurned(own, document)) ? own : document;
}

/**
 * Whether a later section's pages come out as its page definition has them.
 * The document has one place for each header and footer, which have the width of the first section on its paper.
 */
function keepsPageDef(
  own: HwpPageDef | undefined, first: HwpPageDef | undefined, { header, footer }: Pick<Document, 'header' | 'footer'>,
): boolean {
  if (!own || !first) return own === first;
  // Sections of one file differ by a unit or so where they are meant to be alike.
  const same = (...keys: Exclude<keyof HwpPageDef, 'landscape'>[]) =>
    keys.every((k) => Math.abs(hwpUnitToPx(own[k] - first[k])) < 0.5);
  // Headers and footers are laid out in the width of each.
  const turned = isTurned(mapPageSetup(own), mapPageSetup(first));
  if (!turned && (own.landscape !== first.landscape || !same('width', 'height'))) return false;
  if (!turned && (header || footer) && !same('marginLeft', 'marginRight', 'marginGutter')) return false;
  if ((header && !same('marginTop')) || (footer && !same('marginBottom'))) return false;
  return same('marginTop', 'marginHeader', 'marginBottom', 'marginFooter') || turned || sharesPage(mapPageSetup(own), mapPageSetup(first));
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
  // The paper is in whole px. What that adds is not for the text, which would
  // take a syllable more on a line that is full to the last unit.
  const extra = (orientation === 'landscape' ? paperSize.height : paperSize.width) - effW;
  return resolvePageSetup({
    paperSize,
    orientation,
    margins: {
      top: round2(hwpUnitToPx(pd.marginTop + pd.marginHeader)),
      bottom: round2(hwpUnitToPx(pd.marginBottom + pd.marginFooter)),
      left: round2(hwpUnitToPx(pd.marginLeft + pd.marginGutter)),
      right: Math.max(0, round2(hwpUnitToPx(pd.marginRight) + extra)),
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
export async function mapHwpToDocument(source: HwpDocument, options: MapOptions): Promise<Document> {
  const ir: HwpDocument = { ...source, plainBoldFaces: plainBoldFaces(source) };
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
  numberParagraphs(ir);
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
