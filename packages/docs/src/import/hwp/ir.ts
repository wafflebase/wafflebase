/**
 * HwpIR — the format-neutral intermediate representation every Hangul
 * reader (HWPX, HWP 5.0 binary, HWP 3.x binary) produces and the single
 * `mapHwpToDocument` mapper consumes.
 *
 * Design rules:
 * - Keep the ID-referenced tables HWP itself uses (char/para shapes, border
 *   fills, styles, numberings) so each reader stays a thin decoder. Ids are
 *   0-based indices into the arrays below; readers translate any 1-based or
 *   string ids of their format into these indices.
 * - Keep source units. Lengths are HWPUNIT (1/7200 inch); font heights are
 *   1/100 pt. The mapper owns every conversion to CSS px.
 * - Colors are normalized by readers to `#rrggbb` (lowercase). A color the
 *   source marks as "none"/transparent is `undefined`.
 * - Anything a reader cannot decode becomes an `unsupported` control (and a
 *   report counter bump) — never a thrown error, unless the container
 *   itself is unreadable.
 */

/** Source format the IR was decoded from. */
import type { TabAlign, TabStop } from '../../model/tab-stops.js';

export type HwpFormat = 'hwpx' | 'hwp5' | 'hwp3';

/**
 * The seven HWP language slots a char shape carries a font/ratio/spacing
 * for, in HWP's order. Mapper picks `hangul` first, then `latin`.
 */
export const HWP_LANGS = ['hangul', 'latin', 'hanja', 'japanese', 'other', 'symbol', 'user'] as const;
export type HwpLang = (typeof HWP_LANGS)[number];

/** Seven values, one per `HWP_LANGS` slot. */
export type PerLang<T> = [T, T, T, T, T, T, T];

/** Line shape for borders, underline and strike (subset; others → 'solid'). */
export type HwpLineType =
  | 'none'
  | 'solid'
  | 'dash'
  | 'dot'
  | 'dashDot'
  | 'dashDotDot'
  | 'longDash'
  | 'circle'
  | 'double'
  | 'thinThick'
  | 'thickThin'
  | 'thinThickThin'
  | 'wave'
  | 'doubleWave';

export interface HwpFontFace {
  name: string;
  /** Substitute font name the file declares, if any. */
  altName?: string;
  /** One of Hangul's own outline fonts (HFT), which it widens when bold. */
  hft?: boolean;
}

export interface HwpCharShape {
  /** Index into `HwpDocument.fontFaces[lang]`, per language slot. */
  fontIds: PerLang<number>;
  /** 장평 (width ratio) percent, 100 = normal. */
  ratios: PerLang<number>;
  /** 자간 (char spacing) percent of font size, 0 = normal, -50..50. */
  spacings: PerLang<number>;
  /** Relative size percent, 100 = normal. */
  relSizes: PerLang<number>;
  /** Base font height in 1/100 pt (1000 = 10 pt). */
  height: number;
  bold: boolean;
  italic: boolean;
  underline: 'none' | 'bottom' | 'top';
  underlineShape: HwpLineType;
  underlineColor?: string;
  strike: boolean;
  strikeShape: HwpLineType;
  superscript: boolean;
  subscript: boolean;
  outline: boolean;
  shadow: boolean;
  emboss: boolean;
  engrave: boolean;
  /**
   * 글꼴에 어울리는 빈칸: spaces take the face's own width. Off (the
   * default), Hangul sets every space half an em, whatever the face.
   */
  useFontSpace?: boolean;
  /** Text color (`#rrggbb`); undefined = default black. */
  color?: string;
  /** Shade (highlight) color; undefined = none. */
  shadeColor?: string;
  borderFillId?: number;
}

export type HwpAlign = 'justify' | 'left' | 'right' | 'center' | 'distribute' | 'divide';

export interface HwpParaShape {
  align: HwpAlign;
  /** Left margin (HWPUNIT). */
  marginLeft: number;
  /** Right margin (HWPUNIT). */
  marginRight: number;
  /** First-line indent (HWPUNIT); negative = hanging indent. */
  indent: number;
  /** Space before / after paragraph (HWPUNIT). */
  spacingBefore: number;
  spacingAfter: number;
  /**
   * `percent`: value is percent of the line (160 = 1.6×).
   * `fixed` / `atLeast` / `betweenLines`: value is HWPUNIT.
   */
  lineSpacingType: 'percent' | 'fixed' | 'betweenLines' | 'atLeast';
  lineSpacing: number;
  /** Paragraph heading kind (개요/번호/글머리표). */
  headingType: 'none' | 'outline' | 'number' | 'bullet';
  /** 0-based level for outline/number/bullet (0..6, HWPX up to 9). */
  headingLevel: number;
  /** Index into `numberings` (headingType number/outline) or `bullets` (bullet). */
  headingRefId?: number;
  borderFillId?: number;
  /** Lines may break between Hangul syllables (글자), not only words (어절). */
  breakHangul?: boolean;
  /** Lines may break between Latin letters and digits (글자), not only words or hyphens. */
  breakLatin?: boolean;
  /** Letter spacing keeps the paragraph on one line (한 줄로 입력), as a cell may ask for all of its own. */
  oneLine?: boolean;
  /** 최소 공백, the percent of its spaces (0–75) a line may give up for text that nearly fits. */
  condense?: number;
  /** 글꼴에 어울리는 줄 높이: a line is as high as its font, not one em. */
  fontLineHeight?: boolean;
  /** Tab stops, from the left edge of the column in HWPUNIT. Hangul has more every 40 pt. */
  tabStops?: TabStop[];
  /** A tab after the last stop goes to the right edge (문단 오른쪽 끝 자동 탭). */
  autoTabRight?: true;
  /** 외톨이줄 보호: no line of it is alone at either end of a page. */
  widowOrphan?: boolean;
  keepWithNext?: boolean;
  /** 문단 보호: its lines stay on one page. */
  keepLines?: boolean;
  pageBreakBefore?: boolean;
}

export interface HwpStyle {
  name: string;
  engName?: string;
  kind: 'para' | 'char';
  paraShapeId: number;
  charShapeId: number;
  nextStyleId?: number;
}

/** Number glyph format for one numbering level. */
export type HwpNumberFormat =
  | 'digit'
  | 'circledDigit'
  | 'romanUpper'
  | 'romanLower'
  | 'latinUpper'
  | 'latinLower'
  | 'circledLatinUpper'
  | 'circledLatinLower'
  | 'hangulSyllable'
  | 'circledHangulSyllable'
  | 'hangulJamo'
  | 'circledHangulJamo'
  | 'hangulPhonetic'
  | 'ideograph'
  | 'circledIdeograph'
  | 'other';

export interface HwpNumberingLevel {
  /** Display template, e.g. `^1.` / `(^2)`; `^N` is the level-N counter. */
  format: string;
  numberFormat: HwpNumberFormat;
  start: number;
  charShapeId?: number;
}

export interface HwpNumbering {
  /** Up to 7 (HWP5) or 10 (HWPX) levels. */
  levels: HwpNumberingLevel[];
}

export interface HwpBullet {
  char: string;
  charShapeId?: number;
}

export interface HwpBorder {
  type: HwpLineType;
  /** Width in millimetres (HWP widths are an enumerated 0.1..5 mm ladder). */
  widthMm: number;
  color?: string;
}

export interface HwpBorderFill {
  left: HwpBorder;
  right: HwpBorder;
  top: HwpBorder;
  bottom: HwpBorder;
  /** Lines across the cell, `slash` being `/`; absent when none is drawn. */
  diagonal?: { line: HwpBorder; slash: boolean; backSlash: boolean };
  /** A line through the middle of the cell (중심선). */
  centerLine?: boolean;
  /** Solid fill (face) color; undefined = no fill. */
  fillColor?: string;
  /** Key into `HwpDocument.binData` of a picture stretched over the whole of it. */
  fillPicture?: string;
}

export interface HwpBinData {
  /** Lowercase extension the file declares (`png`, `bmp`, `wmf`…). Do not trust it: sniff bytes. */
  ext: string;
  /** Embedded storage kind. `link` targets an external path and has no bytes. */
  kind: 'embedding' | 'storage' | 'link';
  /** Lazily load (and decompress) the bytes. Rejects if absent/over limit. */
  load: () => Promise<Uint8Array>;
}

export interface HwpPageDef {
  /** Paper width/height (HWPUNIT), as stored (before orientation). */
  width: number;
  height: number;
  landscape: boolean;
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
  marginHeader: number;
  marginFooter: number;
  marginGutter: number;
}

export type HwpPageApply = 'both' | 'even' | 'odd';

/**
 * A header/footer control. Several may share an `apply` kind: as in Hangul,
 * the later one replaces the earlier (an empty one blanks it).
 */
export interface HwpHeaderFooter {
  kind: 'header' | 'footer';
  apply: HwpPageApply;
  paragraphs: HwpParagraph[];
}

/**
 * 바탕쪽 (master page): content Hangul paints behind the body of every page
 * it applies to — typically a text box with a notice, a logo or page
 * numbers. The model has no such layer; the mapper may stand its text in
 * for an empty header.
 */
export interface HwpMasterPage {
  apply: HwpPageApply;
  /**
   * True for a master page bound to particular pages (the section's last
   * page, or page N) rather than to all/odd/even pages.
   */
  pageSpecific?: boolean;
  /** Paragraphs of the master page as stored (text boxes are shape controls). */
  paragraphs: HwpParagraph[];
}

export interface HwpPageNumberDecoration {
  prefix?: string;
  suffix?: string;
  dash?: string;
}

/** 각주 모양: the space around the notes, in HWPUNIT, and what follows their numbers. */
export interface HwpFootnoteShape {
  above: number;
  below: number;
  between: number;
  suffix?: ')' | '.';
}

export interface HwpSection {
  pageDef?: HwpPageDef;
  footnotes?: HwpFootnoteShape;
  /** Column count of the section's first column definition (1 = single). */
  columnCount?: number;
  /** 빈 줄 감추기: a page does not start with an empty paragraph, up to two of them. */
  hideEmptyAtPageTop?: true;
  /** What its first page leaves out. */
  hidesFirst?: HwpHidden;
  headers: HwpHeaderFooter[];
  footers: HwpHeaderFooter[];
  /** Master pages in stored order (later ones of a kind replace earlier). */
  masterPages?: HwpMasterPage[];
  /**
   * Page-number position declared by the section (HWP "쪽 번호 매기기"),
   * when the file shows page numbers without a header/footer control.
   */
  pageNumberPosition?: 'top' | 'bottom';
  pageNumberAlign?: 'left' | 'center' | 'right';
  /**
   * Decoration Hangul draws around that page number: prefix/suffix
   * characters hug the number, a dash (줄표, "- 1 -") sits one space out.
   * The number format (roman, circled…) is not kept: the model's page
   * number field is decimal only.
   */
  pageNumberDecoration?: HwpPageNumberDecoration;
  paragraphs: HwpParagraph[];
}

/** One item in a paragraph's inline sequence, in reading order. */
export type HwpInline =
  | HwpTextRun
  | { kind: 'tab' }
  | { kind: 'lineBreak' }
  | { kind: 'pageNumber'; charShapeId: number }
  | { kind: 'control'; control: HwpControl };

export interface HwpTextRun {
  kind: 'text';
  charShapeId: number;
  /** Plain text with every HWP control character already removed. */
  text: string;
  /** Hyperlink target when this run sits inside a hyperlink field. */
  href?: string;
}

export interface HwpParagraph {
  paraShapeId: number;
  styleId: number;
  inlines: HwpInline[];
  /**
   * Char shape of a paragraph with no text run (readers set it only then).
   * Hangul still sizes the empty line with it: spacer rows in tables are
   * often 1 pt empty paragraphs.
   */
  charShapeId?: number;
  /**
   * Char shape of the paragraph mark (문단 끝), where the file says. Hangul
   * counts it as a character: the last line is at least as high as the mark.
   */
  markCharShapeId?: number;
  /** Page/column break recorded on the paragraph itself. */
  breakBefore?: 'page' | 'column';
  /** In a cell, a note…: the columns the text is set in from this paragraph on. */
  columns?: HwpColumns;
  /**
   * Where the text of its last line ended in its list when Hangul last laid the
   * file out (HWPUNIT). Only for telling Hangul's row heights apart; the
   * document is laid out anew. Absent when not recorded, or cut by a page.
   */
  laidOutBottom?: number;
  /** Its lines as Hangul last laid them out. As above, only a hint. */
  laidOut?: HwpLaidOut;
  /**
   * Where each of these lines starts in the text and how wide it is (HWPUNIT),
   * its indent included. Only of paragraphs of nothing but text and line breaks.
   */
  lines?: readonly { start: number; width: number }[];
  /** What the page it is on leaves out (감추기), here or in an object of it. */
  hides?: HwpHidden;
  /** The number Hangul gives it in its list; set before mapping (`numberParagraphs`). */
  number?: number;
}

/** The most columns Hangul sets text in. */
export const MAX_TEXT_COLUMNS = 255;

/** 단 정의: columns side by side. */
export interface HwpColumns {
  count: number;
  /** Between two columns (HWPUNIT). */
  gap: number;
  /** Of columns that are not all as wide: the share of each, and of the gap after it. */
  sizes?: [width: number, gap: number][];
}

/** What one page does not show. */
export interface HwpHidden {
  header?: true;
  footer?: true;
  /** The number of "쪽 번호 매기기". */
  pageNumber?: true;
}

export function hiddenParts(header: boolean, footer: boolean, pageNumber: boolean): HwpHidden | undefined {
  if (!header && !footer && !pageNumber) return undefined;
  return { ...(header && { header }), ...(footer && { footer }), ...(pageNumber && { pageNumber }) };
}

export interface HwpLaidOut {
  /** Top of the first line in its list, or on its page (HWPUNIT). */
  top: number;
  count: number;
  /** The narrowest line: where it starts in the column and how wide it is (HWPUNIT). */
  left: number;
  width: number;
  /** Each line with its height and the gap below it (HWPUNIT). Only next to a table, whose line the text does not tell. */
  sizes?: readonly (readonly [top: number, height: number, gap: number])[];
}

/** `HwpParagraph.laidOut` of the lines a file records, as [top, left, width]. */
export function laidOutLines(lines: readonly (readonly [number, number, number])[]): HwpLaidOut | undefined {
  if (lines.length === 0) return undefined;
  const [, left, width] = lines.reduce((narrow, line) => (line[2] < narrow[2] ? line : narrow));
  return { top: lines[0][0], count: lines.length, left, width };
}

/** Whether a table stands in the paragraph. */
export function hasTable({ inlines }: HwpParagraph): boolean {
  return inlines.some((i) => i.kind === 'control' && i.control.kind === 'table');
}

/** `HwpParagraph.laidOutBottom` of the lines a file records, as [top, text height]. */
export function laidOutBottom(lines: readonly (readonly [number, number])[]): number | undefined {
  let bottom: number | undefined;
  let above = -Infinity;
  for (const [top, height] of lines) {
    // Back at the top: the list went on to the next page.
    if (top < above || height <= 0) return undefined;
    above = top;
    bottom = top + height;
  }
  return bottom;
}

export type HwpControl =
  | HwpTable
  | HwpPicture
  | HwpEquation
  | HwpNote
  | HwpShape
  | HwpUnsupported;

/** How an object sits relative to text. Only `inline` (글자처럼 취급) maps 1:1. */
export type HwpPlacement = 'inline' | 'floating';

export interface HwpTableCell {
  /** A header cell of a table that repeats its header rows on every page. */
  repeats?: boolean;
  row: number;
  col: number;
  rowSpan: number;
  colSpan: number;
  /** Cell box size (HWPUNIT). */
  width: number;
  height: number;
  borderFillId?: number;
  /** Lines and fill of its own, not from the document's list (a text box). */
  borderFill?: HwpBorderFill;
  verticalAlign: 'top' | 'middle' | 'bottom';
  /** Letter spacing keeps each paragraph on one line ("한 줄로 입력"). */
  oneLine?: boolean;
  /** Inner padding left/right/top/bottom (HWPUNIT). */
  padding?: [number, number, number, number];
  /** Kept free (HWPUNIT) at the right of its text, before the next column of text. */
  gapAfter?: number;
  paragraphs: HwpParagraph[];
}

/** "셀 구역": first and last cell address, both inside. */
export interface HwpCellZone {
  startRow: number;
  startCol: number;
  endRow: number;
  endCol: number;
  borderFillId: number;
}

export interface HwpTable {
  kind: 'table';
  rowCount: number;
  colCount: number;
  /** Cells as stored (only owning cells; covered positions are absent). */
  cells: HwpTableCell[];
  borderFillId?: number;
  placement: HwpPlacement;
  /** Borders and fill laid over ranges of cells, the later ones on top. */
  zones?: HwpCellZone[];
  /** Placement of a floating table. */
  position?: HwpObjectPosition;
  /** Space kept clear left/right/above/below the table (HWPUNIT). */
  outerMargin?: [number, number, number, number];
  /**
   * "쪽 경계에서" — how the table may break at a page boundary (HWP5
   * `HWPTAG_TABLE` attribute bits 0–1, HWPX `hp:tbl/@pageBreak`):
   * - `none` (0, HWPX `NONE`): never split; moved whole to the next page.
   * - `cell` (1, HWPX `TABLE`, "셀 단위로 나눔"): split only between rows.
   * - `split` (2, HWPX `CELL`, "나눔"): rows may split mid-row.
   * Undefined when the format does not record it (HWP 3.x).
   */
  pageBreak?: HwpTablePageBreak;
  /** Outer width/height (HWPUNIT) when known. */
  width?: number;
  height?: number;
  caption?: HwpParagraph[];
  /** Where the caption is, and its distance from the table (HWPUNIT). */
  captionSide?: 'left' | 'right' | 'top' | 'bottom';
  captionGap?: number;
  /**
   * A control without a look of its own (page number, bookmark, header…)
   * stands right before or after a treat-as-char table. It is a character all
   * the same, so beside a table too wide for the line it has a line of its own.
   */
  hiddenBefore?: true;
  hiddenAfter?: true;
}

/** Add `inline`, noting in a table the hidden controls beside it: `hidden` when one came just before. */
export function pushBesideHidden(inlines: HwpInline[], inline: HwpInline, hidden: boolean): void {
  if (hidden && inline.kind === 'control' && inline.control.kind === 'table') inline.control.hiddenBefore = true;
  inlines.push(inline);
}

/** Note a hidden control after the last of `inlines`. */
export function noteHidden(inlines: readonly HwpInline[]): void {
  const last = inlines[inlines.length - 1];
  if (last?.kind === 'control' && last.control.kind === 'table') last.control.hiddenAfter = true;
}

export type HwpTablePageBreak = 'none' | 'cell' | 'split';

export interface HwpPicture {
  kind: 'picture';
  /** Key into `HwpDocument.binData`. */
  binDataId: string;
  /** Displayed size (HWPUNIT): of the box a turned one takes. */
  width: number;
  height: number;
  placement: HwpPlacement;
  /** Clockwise, in degrees. */
  rotation?: number;
  /** Crop insets as fraction 0..1 of the original image, when known. */
  crop?: { left: number; top: number; right: number; bottom: number };
  /**
   * HWP 5 only, when `crop` is unknown: the visible rectangle's edges in
   * HWPUNIT, placed against the decoded image's pixel size at import
   * (`cropRectToInsets`).
   */
  cropRect?: { left: number; top: number; right: number; bottom: number };
  /** A group member's place in the outermost group's box (HWPUNIT). */
  offset?: readonly [number, number];
  /** Where a floating picture sits (top-level objects only). */
  position?: HwpObjectPosition;
  /** Space kept clear left/right/above/below it (HWPUNIT). */
  outerMargin?: [number, number, number, number];
  alt?: string;
  caption?: HwpParagraph[];
}

export interface HwpEquation {
  kind: 'equation';
  /** Hancom equation script (e.g. `{a} over {b}`). */
  script: string;
  width: number;
  height: number;
  placement: HwpPlacement;
}

export interface HwpNote {
  kind: 'footnote' | 'endnote';
  paragraphs: HwpParagraph[];
}

/**
 * One drawing-path segment. Coordinates are HWPUNIT in the space of the
 * top-level object's displayed box: `(0, 0)`–`(width, height)` of the
 * outermost `HwpShape` (group children use their group's box), with the
 * source's rendering matrix (scale, rotation, flip) already applied.
 */
export type HwpPathOp =
  | readonly ['M', number, number]
  | readonly ['L', number, number]
  | readonly ['C', number, number, number, number, number, number]
  | readonly ['Z'];

/** Arrowhead at a line end (HWP 화살표 모양; size code 0..8 = length × 3 + width). */
export interface HwpArrowHead {
  style: 'arrow' | 'spear' | 'concave' | 'diamond' | 'circle' | 'square';
  filled: boolean;
  size: number;
}

export interface HwpShapeStroke {
  color: string;
  /** Pen width (HWPUNIT); 0 = the thinnest visible line. */
  width: number;
  lineType: HwpLineType;
  /** Arrowhead at the path's first / last point (open paths only). */
  startArrow?: HwpArrowHead;
  endArrow?: HwpArrowHead;
}

/** A line of text in a drawing, placed at its baseline (DOCX diagrams only). */
export interface HwpDrawText {
  x: number;
  y: number;
  text: string;
  /** Em size, HWPUNIT. */
  size: number;
  align: 'left' | 'center' | 'right';
  color: string;
  bold?: boolean;
  italic?: boolean;
  font?: string;
}

/** One painted path of a drawing object. */
export interface HwpDrawItem {
  path: HwpPathOp[];
  /** Solid fill colour; undefined = not filled. */
  fill?: string;
  /** Outline; undefined = no line. */
  stroke?: HwpShapeStroke;
  /** Text in place of a path, which is then empty. */
  text?: HwpDrawText;
}

/** Drawing objects (rect, ellipse, line, polygon, container, text art…). */
export interface HwpShape {
  kind: 'shape';
  shapeType: string;
  width: number;
  height: number;
  placement: HwpPlacement;
  /** Text inside a text box / drawing object, if any. */
  textParagraphs?: HwpParagraph[];
  /** Pictures/shapes grouped inside a container object. */
  children?: HwpControl[];
  /**
   * Decoded geometry of a simple drawing object (line, rect, ellipse, arc,
   * polygon, curve), when the reader could recover it. The mapper
   * rasterizes it to an inline image; without it the shape is dropped.
   */
  drawing?: HwpDrawItem[];
  /** A group member's place in the outermost group's box (HWPUNIT). */
  offset?: readonly [number, number];
  /**
   * Where a floating object sits (top-level objects only; a group member's
   * place is its group's). Undefined for inline objects and old writers.
   */
  position?: HwpObjectPosition;
  /** Space kept clear left/right/above/below it (HWPUNIT). */
  outerMargin?: [number, number, number, number];
  /** Frame of a text box: inner margins, vertical alignment, outline/fill. */
  textBox?: HwpTextBoxFrame;
}

/**
 * Floating object placement (spec 표 70 attr bits 3–12, HWPX `hp:pos`):
 * an offset from a reference box edge chosen by `*RelTo` and `*Align`.
 * `inside`/`outside` resolve like left/right on odd pages.
 */
export interface HwpObjectPosition {
  horzRelTo: 'paper' | 'page' | 'column' | 'para';
  horzAlign: 'left' | 'center' | 'right' | 'inside' | 'outside';
  /** HWPUNIT, signed; measured from the aligned edge toward the inside. */
  horzOffset: number;
  vertRelTo: 'paper' | 'page' | 'para';
  vertAlign: 'top' | 'center' | 'bottom' | 'inside' | 'outside';
  vertOffset: number;
  /** How the text goes around it; absent when not recorded (HWP 3.x). */
  wrap?: HwpTextWrap;
  /** Kept inside the text area of the page (쪽 영역 안으로 제한). */
  inPage?: boolean;
  /** Stacking order among the objects of a layer, the higher on top. */
  zOrder?: number;
}

/** 어울림 (`beside`), 자리차지 (`topBottom`), 글 뒤로, 글 앞으로. */
export type HwpTextWrap = 'beside' | 'topBottom' | 'behind' | 'front';

export interface HwpTextBoxFrame {
  /** Inner margins between the box and its text (HWPUNIT). */
  marginLeft: number;
  marginRight: number;
  marginTop: number;
  marginBottom: number;
  verticalAlign: 'top' | 'middle' | 'bottom';
  /** Visible outline of the box; undefined = none. */
  stroke?: HwpShapeStroke;
  /** Solid fill colour of the box; undefined = not filled. */
  fill?: string;
}

export interface HwpUnsupported {
  kind: 'unsupported';
  /** Control id / element name, e.g. `ole`, `chart`, `memo`, `form`. */
  name: string;
}

export interface HwpDocument {
  format: HwpFormat;
  /** e.g. `5.1.0.1`, `1.4` (HWPX), `3.0`. */
  version: string;
  /** Font faces per language slot. */
  fontFaces: PerLang<HwpFontFace[]>;
  charShapes: HwpCharShape[];
  paraShapes: HwpParaShape[];
  styles: HwpStyle[];
  borderFills: HwpBorderFill[];
  numberings: HwpNumbering[];
  bullets: HwpBullet[];
  binData: Map<string, HwpBinData>;
  sections: HwpSection[];
  /** Hangul faces whose bold runs were not widened, as the mapper reads from the lines (`plainBoldFaces`). */
  plainBoldFaces?: ReadonlySet<string>;
}

/** Empty per-language font table helper for readers. */
export function emptyFontFaces(): PerLang<HwpFontFace[]> {
  return [[], [], [], [], [], [], []];
}

/** Fill a PerLang tuple with one value. */
export function perLang<T>(value: T): PerLang<T> {
  return [value, value, value, value, value, value, value];
}

/** A neutral char shape (10 pt, black) readers can fall back on. */
export function defaultCharShape(): HwpCharShape {
  return {
    fontIds: perLang(0),
    ratios: perLang(100),
    spacings: perLang(0),
    relSizes: perLang(100),
    height: 1000,
    bold: false,
    italic: false,
    underline: 'none',
    underlineShape: 'solid',
    strike: false,
    strikeShape: 'solid',
    superscript: false,
    subscript: false,
    outline: false,
    shadow: false,
    emboss: false,
    engrave: false,
  };
}

/** A neutral para shape (justify, 160 % line spacing) readers can fall back on. */
export function defaultParaShape(): HwpParaShape {
  return {
    align: 'justify',
    marginLeft: 0,
    marginRight: 0,
    indent: 0,
    spacingBefore: 0,
    spacingAfter: 0,
    lineSpacingType: 'percent',
    lineSpacing: 160,
    headingType: 'none',
    headingLevel: 0,
  };
}

/** Convert a Windows COLORREF (0x00BBGGRR) to `#rrggbb`. */
export function colorRefToHex(colorRef: number): string {
  const r = colorRef & 0xff;
  const g = (colorRef >>> 8) & 0xff;
  const b = (colorRef >>> 16) & 0xff;
  const hex = (n: number) => n.toString(16).padStart(2, '0');
  return `#${hex(r)}${hex(g)}${hex(b)}`;
}

/** What a paragraph takes from its tab definition. */
export type HwpTabDef = Pick<HwpParaShape, 'tabStops' | 'autoTabRight'>;

/** A tab stop as both formats have it: `type` from 0 (left, right, center, decimal), `leader` a line. */
export function hwpTabStop(pos: number, type: number, leader: HwpLineType | undefined): TabStop {
  const align = (['left', 'right', 'center', 'decimal'] satisfies TabAlign[])[type] ?? 'left';
  const line = leader === 'dot' ? 'dot' : leader === 'dash' ? 'hyphen' : leader === 'solid' ? 'underscore' : undefined;
  return { pos, align, ...(line && { leader: line }) };
}
