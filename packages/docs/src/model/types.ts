/**
 * Document data model types.
 *
 * Hierarchy: Document → Block[] → Inline[]
 * Inspired by Google Docs structure, simplified for Canvas rendering.
 */

import type { StoredColor } from './color.js';
import { storedColorsEqual } from './color.js';
import { CLEAR_RUN_EXTRAS, runExtrasEqual, type RunExtras } from './run-extras.js';
import type { DocStyles } from './named-styles.js';
import { floatsEqual } from './image-float.js';
import type { TabStop } from './tab-stops.js';

/**
 * Top-level document container.
 */
export interface Document {
  blocks: Block[];
  pageSetup?: PageSetup;
  header?: HeaderFooter;
  footer?: HeaderFooter;
  /**
   * Shown instead of `header` / `footer` on the first page and on even pages.
   * One without blocks leaves the place empty. See `model/page-regions.ts`.
   */
  firstHeader?: HeaderFooter;
  firstFooter?: HeaderFooter;
  evenHeader?: HeaderFooter;
  evenFooter?: HeaderFooter;
  /** Notes at the bottom of the page that refers to them (`InlineStyle.footnote`). */
  footnotes?: Footnotes;
  /**
   * Per-document named-style overrides (Google Docs "Paragraph styles").
   * Absent → all styles resolve to their built-in definitions. See
   * `model/named-styles.ts`.
   */
  styles?: DocStyles;
}

/**
 * Header or footer region containing editable blocks.
 */
export interface HeaderFooter {
  blocks: Block[];
  marginFromEdge: number;
}

/**
 * The footnotes of a document, in no order: the references in the body give
 * them theirs, and their numbers (`model/footnotes.ts`). A note nothing refers
 * to is kept for undo, and neither shown nor exported.
 */
export interface Footnotes extends FootnoteFormat {
  notes: Footnote[];
}

export interface Footnote {
  id: string;
  blocks: Block[];
}

export interface FootnoteFormat {
  /** px between the body and the line above the notes, that line and the first note, and two notes. */
  spaceAbove?: number;
  spaceBelow?: number;
  spaceBetween?: number;
  /** What follows a number, here and in the text: `)` in Hangul. */
  suffix?: ')' | '.';
}

/**
 * Block type discriminator.
 */
export type BlockType = 'paragraph' | 'title' | 'subtitle' | 'heading' | 'list-item' | 'horizontal-rule' | 'table' | 'page-break';

/**
 * Heading levels (1–6), matching HTML h1–h6.
 */
export type HeadingLevel = 1 | 2 | 3 | 4 | 5 | 6;

/**
 * A block-level element: paragraph, heading, list item, or horizontal rule.
 */
export interface Block {
  id: string;
  type: BlockType;
  inlines: Inline[];
  style: BlockStyle;
  /**
   * Heading level of a `heading` block. A `list-item` also keeps the level of
   * the heading it was made from — bulleting a heading applies the bullet *to*
   * the heading (Google Docs / Word parity), so removing the list restores it
   * (see `unlistedBlockType`). The level is inert while the block is a list
   * item: every reader (export, `blockStyleId`, toolbar labels) gates on
   * `type === 'heading'`.
   */
  headingLevel?: HeadingLevel;
  listKind?: 'ordered' | 'unordered';
  listLevel?: number;
  tableData?: TableData;
  /**
   * Optional marker style overrides for list-item blocks. Set by callers
   * that carry an authored marker font/size/color independent of the
   * paragraph's first inline — e.g. the PPTX importer reading the
   * paragraph-level `<a:buFont>`, `<a:buSzPts>`, `<a:buClr>` properties
   * which PowerPoint applies to the bullet glyph regardless of run font.
   * When omitted, `renderListMarker` falls back to `inlines[0].style`.
   *
   * Slides stores it as part of the block's plain JSON; docs as the
   * `marker.*` Tree attributes (`serializeMarkerAttrs`). No docs control
   * authors one, but a list pasted from a slide carries it.
   */
  marker?: BlockMarker;
}

/**
 * Optional bullet/number marker style for `list-item` blocks. Each field
 * is independent: a partially-populated marker (e.g. color only) still
 * inherits the other axes from the first inline at render time.
 */
export interface BlockMarker {
  fontFamily?: string;
  /** Marker glyph size in points (not pixels). */
  fontSize?: number;
  color?: StoredColor;
  /**
   * The bullet character of an unordered item (PPTX `<a:buChar>`). Absent
   * means the built-in glyph for the item's level.
   */
  char?: string;
  /**
   * Set when the block's `marginLeft` / `textIndent` already place the list:
   * the marker sits at `marginLeft + textIndent` and the text at `marginLeft`,
   * with no built-in list indent on top (PPTX `marL` / `indent`). The value is
   * the `listLevel` those margins were authored for, so indenting the item
   * later still moves it one step per level. See `model/list-geometry.ts`.
   */
  marginLevel?: number;
  /**
   * With `marginLevel` and a hanging indent: the first line's text starts this
   * far after the left edge of the marker, in em, not at `marginLeft` (Hangul).
   */
  textRoom?: number;
  /**
   * Numbering scheme of an ordered item, by its OOXML name (`alphaUcPeriod`;
   * see `model/list-numbering.ts`). Items that have one also count as
   * PowerPoint does: a deeper paragraph does not restart the list. Absent
   * means the built-in number format of the item's level.
   */
  numbering?: string;
  /** First number of the list under `numbering`. Absent = 1. */
  startAt?: number;
  /** Marker size as a share of the text's (PPTX `<a:buSzPct>`), 0.25 to 4. */
  sizeShare?: number;
  /**
   * A picture drawn instead of the bullet character (PPTX `<a:buBlip>`).
   * `char`, or the built-in glyph, stands in where pictures are not drawn.
   */
  image?: { src: string };
}

/**
 * An inline text run with uniform formatting.
 * When formatting changes mid-text, the inline is split.
 */
export interface Inline {
  text: string;
  style: InlineStyle;
}

/**
 * Block-level (paragraph) formatting.
 */
export interface BlockStyle {
  alignment: 'left' | 'center' | 'right' | 'justify';
  lineHeight: number;
  /**
   * Exact line pitch in points (PPTX `<a:lnSpc><a:spcPts>`). While it is
   * positive it replaces `lineHeight`: every line is this tall whatever its
   * fonts, with the baseline 3/4 of the way down. `0` means none, as absence
   * does; patches use it to clear the field because CRDT attributes merge.
   */
  lineHeightPt?: number;
  /**
   * Smallest line pitch in points (Word's "At least"). While it is positive it
   * replaces `lineHeight`: each line is single-spaced, but never shorter than
   * this, so a taller run or picture still grows its line. `lineHeight` keeps
   * the closest multiple for readers that ignore the field: older clients, and
   * slides and boards. `lineHeightPt` wins over it; `0` means none, as there.
   */
  minLineHeightPt?: number;
  /**
   * `lineHeight` may go under 1, letting lines overlap as PowerPoint does. Only
   * the PPTX importer writes it. Without it a value under 1 lays out as 1:
   * older imports stored a percentage of PowerPoint's 1.2 em line unconverted,
   * so their 0.9 means 1.08 em and must not get tighter.
   */
  tightLines?: boolean;
  /**
   * Lines may break inside a Korean word (Word's `w:wordWrap` off, its default
   * for Korean documents; Hangul's 글자 break unit). Without it only spaces
   * break Korean text.
   */
  breakCjk?: boolean;
  /**
   * Lines may break beside and between Latin letters and digits, whatever word
   * they are in: Hangul's 글자 break unit for Latin (`breakLatinWord`). Only
   * the HWP import writes it.
   */
  breakLatin?: boolean;
  /**
   * Words stay whole that would not without it. Where the host breaks lines
   * between syllables (`LayoutOptions.breakCjkBySyllable`, slides and boards)
   * those are the Korean ones: PPTX `latinLnBrk="0"`. In a document they are
   * numbers and Latin words, against `breakLatin` and Hangul's break at the
   * hyphen between digits: filling in a form writes it.
   */
  keepWords?: boolean;
  /**
   * The last closing mark of a line may stand past its end, as with
   * PowerPoint's `hangingPunct="1"`. Written and read like `keepWords`.
   */
  hangPunct?: boolean;
  /**
   * Lines are as high as in the font the text names, though another face may
   * be painted for it. Only the DOCX import writes it. Without it lines take
   * the height stored documents were laid out with; HWP imports solved their
   * `lineHeight` for that one. Korean lines are also as wide as in that font
   * (`view/word-widths.ts`).
   */
  namedFontLines?: boolean;
  /**
   * A space between Hangul is half an em wide whatever the font: Word's
   * `w:balanceSingleByteDoubleByteWidth`. Only the DOCX import writes it.
   */
  halfEmSpaces?: boolean;
  /**
   * A justified line may squeeze its spaces to hold one more word, as Word does
   * since 2013. Only the DOCX import writes it, and not with `breakCjk`: Word
   * then breaks a Korean word instead.
   */
  shrinkSpaces?: boolean;
  /**
   * How much of its spaces a line gives up, in percent, to hold text that
   * nearly fits: Hangul's 최소 공백 (the HWP5 field and HWPX `condense`). Only
   * the HWP import writes it. `0` means none, as absence does.
   */
  spaceSqueeze?: number;
  /**
   * Characters are as wide as in the faces of Hangul whatever face is painted:
   * a Korean syllable or bracket 1 em (`view/word-widths.ts`). Only the HWP import writes
   * it; its spaces already have Hangul's width. `false` is a paragraph of such a
   * document whose characters keep their own widths, as an official form has for
   * an answer in Latin letters: those of the faces its PDF is drawn in.
   */
  hangulWidths?: boolean;
  /**
   * The text stays on one line: where it is too long, letter spacing is taken
   * off until it fits (Hangul's 한 줄로 입력, a setting of the paragraph or of
   * the table cell it is in). Only the HWP import writes it.
   */
  oneLine?: boolean;
  marginTop: number;
  marginBottom: number;
  textIndent: number;
  marginLeft: number;
  /** Space kept free right of the text, in px; negative lets it run wider. */
  marginRight?: number;
  /**
   * Font size of the paragraph mark in points: that of the empty line after a
   * line break at the end. An empty paragraph has the size on its inline
   * instead. With `hangulWidths` it is the size of the mark at the end of the
   * last line, which it may raise. `0` means none; patches use it to clear the
   * field.
   */
  markFontSize?: number;
  /**
   * Tab stops; see `model/tab-stops.ts`, which every reader goes through. The
   * word processor has no control for them; the DOCX import writes them.
   */
  tabStops?: TabStop[];
  /** Distance between the default stops after the last authored one, in px. */
  defaultTab?: number;
  /**
   * Tabs move as in Word: to the next line where theirs has no stop left, and
   * past the right indent. Without it a tab ends at the right indent, as
   * PowerPoint has it.
   */
  wordTabs?: boolean;
  /**
   * The space that `lineHeight` puts under a line may go over the end of the
   * page: a line fits where its text does, as in Word. Only the DOCX and Hangul
   * imports write it, so that stored documents keep their page breaks. With
   * `hangulWidths` pages follow Hangul (`hangulPaging`).
   */
  spacingOverflow?: boolean;
  /**
   * While the paragraph is empty it does not open a page: it takes no room at
   * the end of the one before, up to two in a row (Hangul's 빈 줄 감추기).
   */
  hideAtPageTop?: boolean;
  /** At least two lines of the paragraph stay together at either end of a page. */
  widowControl?: boolean;
  /** The paragraph stays on the page of what follows it. */
  keepNext?: boolean;
  /** The paragraph is not split between pages. */
  keepLines?: boolean;
  /**
   * Top and bottom page margin, in px, from the page this block starts on, or
   * from the next one when it starts further down. They hold until a later
   * block has its own: a Word or Hangul section whose margins differ. Blocks of
   * the body only; see `BodyPageSetup.marginsAt`.
   */
  pageTop?: number;
  pageBottom?: number;
  /**
   * The block starts a section on a new page, with the document's paper this
   * way round. Holds until a later block has its own. `pageLeft` and `pageRight`
   * are its side margins and count only with it; see `view/section-setup.ts`.
   */
  pageOrientation?: 'portrait' | 'landscape';
  pageLeft?: number;
  pageRight?: number;

  // ── Direct-formatting markers for the three style-owned spacing fields ────
  //
  // `lineHeight` / `marginTop` / `marginBottom` are the fields a named style
  // owns (`model/named-styles.ts`). Because they are *required* numbers that
  // every writer seeds from `DEFAULT_BLOCK_STYLE`, the value alone cannot say
  // whether a paragraph authored it or merely inherited the default — which is
  // why `effectiveBlockSpacing` originally keyed on the value and why a Word
  // paragraph carrying `w:before="0"` or `w:line="360"` (exactly 1.5) had its
  // author's choice silently replaced by the named style's.
  //
  // These three booleans are that missing signal, one per field so a control
  // that writes only `lineHeight` cannot accidentally claim authorship of the
  // margins:
  //   true      — this paragraph authored the value; honour it literally, 0 and
  //               1.5 included.
  //   false     — this paragraph authored nothing; the named style supplies it.
  //               Written by `materializeBlockSpacing`, which is how applying a
  //               style *clears* direct paragraph formatting.
  //   undefined — no information (a legacy block, or one that came through a
  //               writer predating the marker); fall back to the value
  //               sentinel, which is what repairs already-persisted documents
  //               with no migration.
  //
  // They are optional so absence stays meaningful, and flat so every existing
  // `{ ...block.style, ...patch }` merge carries them correctly without a
  // bespoke union helper at each call site.
  authoredMarginTop?: boolean;
  authoredMarginBottom?: boolean;
  authoredLineHeight?: boolean;

  /**
   * Which kind of justification `alignment: 'justify'` is. `distribute`
   * spreads the characters of every line, `thai` those of all but the last;
   * `low` draws like plain justification. `divide` fills the last line too, but
   * between its words. Absent = plain. Documents keep only `distribute` and
   * `divide` (Hangul's 배분 and 나눔); the others are for presentations.
   */
  justifyKind?: 'distribute' | 'divide' | 'thai' | 'low';

  // ── Presentation paragraphs only ──────────────────────────────────────────
  // Slides persists these in its plain-JSON text bodies. The word processor
  // has no control or CRDT attribute for them, and lays out as before without.

  /** Right-to-left paragraph: indents, marker, tabs and word order mirror. */
  rtl?: boolean;
}

/**
 * Image metadata for an inline image element.
 * Used when an Inline has text '\uFFFC' (Object Replacement Character).
 *
 * All fields beyond `src/width/height/alt` are optional — older persisted
 * documents that lack them keep working, and absence is treated as
 * "no rotation / no crop / reset-to-displayed-size".
 */
export interface ImageData {
  /** Displayed width in px (post-scale, pre-crop viewport). */
  src: string;
  width: number;
  /** Displayed height in px. */
  height: number;
  alt?: string;

  /**
   * Clockwise rotation in degrees, normalized to [0, 360). Default 0. `width`
   * and `height` stay those of the box the turned picture takes on the page
   * (`turnedSize`).
   */
  rotation?: number;
  /** Fraction of natural width hidden on the left edge. 0..1. Default 0. */
  cropLeft?: number;
  /** Fraction of natural width hidden on the right edge. 0..1. Default 0. */
  cropRight?: number;
  /** Fraction of natural height hidden on the top edge. 0..1. Default 0. */
  cropTop?: number;
  /** Fraction of natural height hidden on the bottom edge. 0..1. Default 0. */
  cropBottom?: number;
  /** Intrinsic pixel size of the source image, captured at insert time. */
  originalWidth?: number;
  originalHeight?: number;
  /** Set for a picture that lies behind or in front of the text. */
  float?: ImageFloat;
}

/**
 * Where a picture that takes no room in its line is drawn. It moves with the
 * paragraph its inline is in, and is on the page that paragraph starts on.
 */
export interface ImageFloat {
  /** Its left edge from that of the column the paragraph is in, in px. */
  x: number;
  /** Its top from that of the paragraph's first line, in px. */
  y: number;
  /** `y` counts from the top of the page. */
  fromPage?: true;
  /** Drawn under the text. Absent = over it. */
  behind?: true;
}

/**
 * Character-level formatting applied to an Inline.
 * All properties are optional; undefined means "inherit default".
 */
export interface InlineStyle extends RunExtras {
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  /**
   * Underline line variant, meaningful only when `underline` is set.
   * `undefined` renders as a single line (the default). Maps to OOXML
   * `@u` (17 values collapsed to this representative set).
   */
  underlineStyle?: 'single' | 'double' | 'heavy' | 'dotted' | 'dashed' | 'wavy';
  /** Underline color, meaningful only when `underline` is set. OOXML `<a:uFill>`. */
  underlineColor?: StoredColor;
  strikethrough?: boolean;
  /**
   * Strikethrough line variant, meaningful only when `strikethrough` is
   * set. `undefined` renders as a single line (the default). Maps to OOXML
   * `@strike` (`sngStrike` / `dblStrike`).
   */
  strikeStyle?: 'single' | 'double';
  /**
   * Extra spacing between characters, in points (negative = condensed).
   * Maps to OOXML `@spc` (hundredths of a point). Applied additively at
   * measure and paint time; `undefined` = normal spacing.
   */
  letterSpacing?: number;
  /**
   * Extra width added to every space (U+0020, U+00A0), in points, on top of
   * `letterSpacing` — CSS `word-spacing`. No editor control sets it; the
   * Hangul importer does, because Hangul lays spaces out half an em wide
   * while web faces draw them about a quarter em. `undefined` = normal.
   */
  wordSpacing?: number;
  /**
   * Horizontal scale of the glyphs, 1 = normal (Hangul's 장평, OOXML `w:w`).
   * Scales each glyph's advance and shape, not its height, and not
   * `letterSpacing` / `wordSpacing`, which stay absolute points.
   */
  charScale?: number;
  /**
   * The faces an HWP file names for the run, which no reader need have: layout
   * gives their digits, marks and symbols the widths Hangul does. Written and
   * read by `view/hangul-faces.ts`; it counts only while `fontFamily` is the
   * one the import chose for them.
   */
  hangulFaces?: string;
  /**
   * Draw letters as capitals: `'all'` at full size, `'small'` with the
   * lower-case ones at 80 % (OOXML `@cap`, `w:caps` / `w:smallCaps`). The text
   * keeps its typed case; only measuring and painting change it
   * (`view/drawn-text.ts`).
   */
  caps?: 'all' | 'small';
  fontSize?: number;
  fontFamily?: string;
  /**
   * Either a concrete hex string (legacy / sheets / docs-only callers) or
   * a `StoredColor` object whose role is resolved at paint time by the
   * caller's `ColorResolver`. See `model/color.ts`.
   */
  color?: StoredColor;
  /** See `color` above for the StoredColor rationale. */
  backgroundColor?: StoredColor;
  superscript?: boolean;
  subscript?: boolean;
  href?: string;
  pageNumber?: boolean;
  /** This inline is one character that stands for the number of the note with that id. */
  footnote?: string;
  image?: ImageData;
}

/**
 * A position within the document: block ID + character offset
 * within the block's concatenated inline text.
 *
 * `lineAffinity` disambiguates an offset that sits exactly on a visual
 * wrap boundary, where the same offset is both the end of one line and
 * the start of the next: `'forward'` means the next line, `'backward'`
 * the previous one. It is view-level metadata — model operations use only
 * `blockId` and `offset` — and is optional. An endpoint that carries none is
 * read from the side its range extends towards: a range's start defaults to
 * `'forward'` and its end to `'backward'`, so a highlight covers the wrapped
 * line the two endpoints bracket instead of opening on a zero-width sliver of
 * the line above. A standalone caret still reads `'backward'`.
 */
export interface DocPosition {
  blockId: string;
  offset: number;
  lineAffinity?: 'forward' | 'backward';
}

/**
 * A range of text spanning from anchor to focus.
 * Can span multiple blocks.
 */
export interface TableCellRange {
  blockId: string;
  start: CellAddress;
  end: CellAddress;
}

export interface DocRange {
  anchor: DocPosition;
  focus: DocPosition;
  tableCellRange?: TableCellRange;
}

/**
 * Default block style for new paragraphs.
 */
export const DEFAULT_BLOCK_STYLE: BlockStyle = {
  alignment: 'left',
  lineHeight: 1.5,
  marginTop: 0,
  marginBottom: 8,
  textIndent: 0,
  marginLeft: 0,
};

/**
 * Default inline style.
 */
export const DEFAULT_INLINE_STYLE: InlineStyle = {
  fontSize: 11,
  fontFamily: 'Arial',
  color: '#000000',
};

/**
 * Inline-style override used by Clear formatting actions: every
 * surface-level key set to `undefined` so the inline-style merge in
 * `applyInlineStyle` strips them all in one call. `pageNumber`,
 * `image` and `href` are intentionally omitted — they say *what the run
 * is*, not how it looks. (The first two also make the run structural,
 * i.e. not text at all; `isStructuralInline` is that narrower test. A
 * linked run is ordinary text carrying a content attribute.)
 *
 * `href`: a hyperlink survives Clear formatting, matching
 * Word's *Clear All Formatting*, which leaves links alone and keeps
 * *Remove Hyperlink* as a separate command — `EditorAPI.removeLink`
 * here (issue #1051). Clearing still wipes an author's custom colour or
 * underline off a linked run; the link's blue + underline are derived
 * from the presence of `href` at paint time (`renderRun`), never stored
 * on the run, so the run just falls back to the default link paint.
 */
export const CLEAR_INLINE_STYLE: Partial<InlineStyle> = {
  bold: undefined,
  italic: undefined,
  underline: undefined,
  underlineStyle: undefined,
  underlineColor: undefined,
  strikethrough: undefined,
  strikeStyle: undefined,
  letterSpacing: undefined,
  wordSpacing: undefined,
  charScale: undefined,
  hangulFaces: undefined,
  caps: undefined,
  fontSize: undefined,
  fontFamily: undefined,
  color: undefined,
  backgroundColor: undefined,
  superscript: undefined,
  subscript: undefined,
  ...CLEAR_RUN_EXTRAS,
};

/**
 * Inline-style color keys whose "None" / "Reset" picker entry passes an empty
 * string. See `normalizeStyleClears`.
 */
const CLEARABLE_COLOR_KEYS = ['color', 'backgroundColor'] as const;

/**
 * Cell-style color keys with the same "None" / "Reset" convention. See
 * `normalizeCellStyleClears`.
 */
const CLEARABLE_CELL_COLOR_KEYS = ['backgroundColor'] as const;

function clearEmptyStringKeys<T extends object>(
  style: T,
  keys: readonly (keyof T)[],
): T {
  let normalized: T | null = null;
  for (const key of keys) {
    if ((style[key] as unknown) === '') {
      normalized ??= { ...style };
      normalized[key] = undefined as T[keyof T];
    }
  }
  return normalized ?? style;
}

/**
 * Normalize an inline-style patch so an empty-string color means "clear this
 * key", the same way `CLEAR_INLINE_STYLE` and `removeLink` express it: the key
 * present with the value `undefined` (absent would mean "leave it alone").
 *
 * The color pickers' "None" / "Reset" entries pass `''` rather than dropping
 * the key. Merged verbatim, that stores a dead `backgroundColor: ''` on the run:
 * it stops painting (`''` is falsy) but never compares equal to an unset color,
 * so `normalizeInlines` can never merge the run back into its neighbours, and
 * anything treating a present `backgroundColor` as "there is a highlight" —
 * export paths included — still sees one (issue #793).
 */
export function normalizeStyleClears(style: Partial<InlineStyle>): Partial<InlineStyle> {
  return clearEmptyStringKeys(style, CLEARABLE_COLOR_KEYS);
}

/**
 * The table-cell counterpart of `normalizeStyleClears`: the cell-background
 * "Reset" entry passes `backgroundColor: ''`, which the stores must read as
 * "clear this key" so the old color is actually removed from the CRDT node
 * rather than merged over with a dead empty value (issue #793).
 */
export function normalizeCellStyleClears(style: Partial<CellStyle>): Partial<CellStyle> {
  return clearEmptyStringKeys(style, CLEARABLE_CELL_COLOR_KEYS);
}

let counter = 0;

/**
 * Generate a unique block ID.
 */
export function generateBlockId(): string {
  return `block-${Date.now()}-${counter++}`;
}

/**
 * Normalize a block style by filling missing fields with defaults.
 * Guards against older persisted documents that lack newly added fields.
 */
export function normalizeBlockStyle(style: Partial<BlockStyle>): BlockStyle {
  return { ...DEFAULT_BLOCK_STYLE, ...style };
}

/**
 * Create an empty paragraph block.
 */
export function createEmptyBlock(): Block {
  return {
    id: generateBlockId(),
    type: 'paragraph',
    inlines: [{ text: '', style: {} }],
    style: { ...DEFAULT_BLOCK_STYLE },
  };
}

// Named-style defaults live in `model/named-styles.ts` (the redefinable
// Google Docs paragraph-style registry). Use `resolveStyleInline` /
// `resolveStyleBlock` there instead of hardcoded per-type constants.

// --- List constants ---

export const LIST_INDENT_PX = 36;
export const UNORDERED_MARKERS = ['●', '○', '■'];
export const ORDERED_FORMATS = ['decimal', 'lower-alpha', 'lower-roman'] as const;

// --- Block factory ---

/**
 * Create a block of the given type with sensible defaults.
 */
export function createBlock(
  type: BlockType = 'paragraph',
  opts?: { headingLevel?: HeadingLevel; listKind?: 'ordered' | 'unordered'; listLevel?: number },
): Block {
  const block: Block = {
    id: generateBlockId(),
    type,
    inlines: type === 'horizontal-rule' || type === 'table' || type === 'page-break' ? [] : [{ text: '', style: {} }],
    style: { ...DEFAULT_BLOCK_STYLE },
  };
  if (type === 'heading') {
    block.headingLevel = opts?.headingLevel ?? 1;
  }
  if (type === 'list-item') {
    block.listKind = opts?.listKind ?? 'unordered';
    block.listLevel = opts?.listLevel ?? 0;
  }
  return block;
}

/**
 * A horizontal rule or page break: a block with no text, which block-type
 * and list commands over a selection must step over rather than convert.
 */
export function isRuleBlock(block: Pick<Block, 'type'>): boolean {
  return block.type === 'horizontal-rule' || block.type === 'page-break';
}

/**
 * The block type a list item returns to when its list is removed: the heading
 * it was bulleted from, if any, else a plain paragraph. Keeps the three
 * `toggleList` implementations (docs editor, text editor, text-box editor)
 * from drifting.
 */
export function unlistedBlockType(
  block: Block,
): { type: BlockType; opts?: { headingLevel: HeadingLevel } } {
  if (block.headingLevel !== undefined) {
    return { type: 'heading', opts: { headingLevel: block.headingLevel } };
  }
  return { type: 'paragraph' };
}

/**
 * Get the total text length of a block.
 */
export function getBlockTextLength(block: Block): number {
  return block.inlines.reduce((sum, inline) => sum + inline.text.length, 0);
}

/**
 * Get the concatenated text of a block.
 */
export function getBlockText(block: Block): string {
  return block.inlines.map((inline) => inline.text).join('');
}

/**
 * Scale an image's displayed dimensions down so its width does not
 * exceed `maxWidth`, preserving the original aspect ratio. Returns
 * the input unchanged when the image already fits or when the width
 * is zero/negative (defensive against bogus callers).
 *
 * Used on every `insertImage` call so a 4000px screenshot pasted into
 * an 8.5" page fits within the content area instead of overflowing the
 * right margin. Height gets rounded to the nearest integer pixel and
 * clamped to at least 1 to avoid invisible rows when a very wide +
 * very short source scales down hard.
 */
export function clampImageToWidth(
  width: number,
  height: number,
  maxWidth: number,
): { width: number; height: number } {
  if (width <= maxWidth || width <= 0 || maxWidth <= 0) {
    return { width, height };
  }
  const scale = maxWidth / width;
  return {
    width: maxWidth,
    height: Math.max(1, Math.round(height * scale)),
  };
}

/**
 * Return the `ImageData` of the inline whose character offset span
 * contains `offset`, or `null` if that position is not inside an image
 * inline. Image inlines carry exactly one character (ORC = '\uFFFC'),
 * so the caller is expected to pass the image's start offset — this
 * helper tolerates any offset inside the image run for convenience.
 */
export function findImageAtOffset(block: Block, offset: number): ImageData | null {
  let pos = 0;
  for (const inline of block.inlines) {
    const inlineEnd = pos + inline.text.length;
    if (offset >= pos && offset < inlineEnd && inline.style.image) {
      return inline.style.image;
    }
    pos = inlineEnd;
  }
  return null;
}

function imageDataEqual(a: ImageData | undefined, b: ImageData | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.src === b.src &&
    a.width === b.width &&
    a.height === b.height &&
    a.alt === b.alt &&
    a.rotation === b.rotation &&
    a.cropLeft === b.cropLeft &&
    a.cropRight === b.cropRight &&
    a.cropTop === b.cropTop &&
    a.cropBottom === b.cropBottom &&
    a.originalWidth === b.originalWidth &&
    a.originalHeight === b.originalHeight &&
    floatsEqual(a.float, b.float)
  );
}

/**
 * Check if two inline styles are equal.
 */
export function inlineStylesEqual(a: InlineStyle, b: InlineStyle): boolean {
  return (
    a.bold === b.bold &&
    a.italic === b.italic &&
    a.underline === b.underline &&
    a.underlineStyle === b.underlineStyle &&
    storedColorsEqual(a.underlineColor, b.underlineColor) &&
    a.strikethrough === b.strikethrough &&
    a.strikeStyle === b.strikeStyle &&
    a.letterSpacing === b.letterSpacing &&
    a.wordSpacing === b.wordSpacing &&
    a.charScale === b.charScale &&
    a.hangulFaces === b.hangulFaces &&
    a.caps === b.caps &&
    a.fontSize === b.fontSize &&
    a.fontFamily === b.fontFamily &&
    storedColorsEqual(a.color, b.color) &&
    storedColorsEqual(a.backgroundColor, b.backgroundColor) &&
    a.superscript === b.superscript &&
    a.subscript === b.subscript &&
    a.href === b.href &&
    a.pageNumber === b.pageNumber &&
    a.footnote === b.footnote &&
    runExtrasEqual(a, b) &&
    imageDataEqual(a.image, b.image)
  );
}

/**
 * Whether an inline is a *structural* kind — an image, page or note number —
 * rather than styled text.
 *
 * These carry their payload in the style (`style.image`) while their text
 * is a single placeholder character, so one inline describes exactly one
 * object. That makes them unmergeable: concatenating two image inlines
 * gives a two-character run under a single `style.image`, which cannot
 * describe two images — the second is lost while the offsets still count
 * both. Equality is not the test here; two *identical* images (copy an
 * image, then paste it beside itself) must still stay separate runs.
 */
export function isStructuralInline(inline: Inline): boolean {
  return inline.style.image !== undefined || inline.style.pageNumber === true || inline.style.footnote !== undefined;
}

/** The style of text beside a run: without what makes that run an object, and the raised place of a note number. */
export function besideStyle({ image: _image, pageNumber: _pageNumber, footnote, ...style }: InlineStyle): InlineStyle {
  if (footnote !== undefined) delete style.superscript;
  return style;
}

// --- Table types ---

/**
 * Line kind of a table-cell border edge. `double` draws two parallel lines
 * of `width` each, separated by a gap; the others draw one line of `width`.
 */
export type BorderLineStyle = 'solid' | 'dotted' | 'dashed' | 'double' | 'none';

/** Every `BorderLineStyle`, for validating persisted or pasted values. */
export const BORDER_LINE_STYLES: readonly BorderLineStyle[] = [
  'solid', 'dotted', 'dashed', 'double', 'none',
];

export interface BorderStyle {
  width: number;
  color: string;
  style: BorderLineStyle;
}

/**
 * Dash pattern (in the border's own units) for a dotted or dashed edge;
 * an empty array means a continuous line. Shared by the canvas renderer
 * and the PDF painter so both draw the same rhythm. Segments scale with
 * the line width but never shrink below one unit, so a hairline dotted
 * border still reads as dots instead of a grey smear.
 */
export function borderDashPattern(border: BorderStyle): number[] {
  const unit = Math.max(border.width, 1);
  switch (border.style) {
    case 'dotted':
      return [unit, unit * 1.5];
    case 'dashed':
      return [unit * 4, unit * 2];
    default:
      return [];
  }
}

/**
 * Perpendicular offsets of the strokes that make up one edge: `[0]` for a
 * single line, two offsets (each line `width` thick, gap `max(width, 1)`)
 * for `double`.
 */
export function borderStrokeOffsets(border: BorderStyle): number[] {
  if (border.style !== 'double') return [0];
  const offset = (border.width + Math.max(border.width, 1)) / 2;
  return [-offset, offset];
}

export const DEFAULT_BORDER_STYLE: BorderStyle = {
  width: 1,
  color: '#000000',
  style: 'solid',
};

export interface CellStyle {
  backgroundColor?: string;
  borderTop?: BorderStyle;
  borderBottom?: BorderStyle;
  borderLeft?: BorderStyle;
  borderRight?: BorderStyle;
  /** Line across the cell from its top left to its bottom right corner. */
  borderDiagonalDown?: BorderStyle;
  /** Line across the cell from its bottom left to its top right corner. */
  borderDiagonalUp?: BorderStyle;
  verticalAlign?: 'top' | 'middle' | 'bottom';
  padding?: number;
  /**
   * Space above and below the content, in px, where it differs from
   * `padding`, which then holds only beside it. Absent: `padding` on all
   * sides. Word's cells have none above and below unless the file says so.
   */
  paddingY?: number;
}

export const DEFAULT_CELL_STYLE: CellStyle = {
  padding: 4,
};

export interface TableCell {
  blocks: Block[];
  style: CellStyle;
  colSpan?: number;
  rowSpan?: number;
}

export interface TableRow {
  cells: TableCell[];
  /**
   * The row must not be split across pages: when it does not fit in the
   * space left on a page but fits on an empty one, pagination moves it whole
   * to the next page. Rows taller than a page still split. DOCX
   * `w:trPr/w:cantSplit`; HWP "셀 단위로 나눔" sets it on every row.
   */
  cantSplit?: boolean;
  /**
   * Show the row again at the top of every page the table continues on. Counts
   * only for rows at the start of the table with no other row before them
   * (`headerRowCount`). DOCX `w:trPr/w:tblHeader`.
   */
  repeatHeader?: boolean;
  /**
   * The row's stored height (`TableData.rowHeights`) is its height, not the
   * least it may be: what does not fit is cut off below. Nothing without a
   * stored height. DOCX `w:trHeight w:hRule="exact"`.
   */
  exactHeight?: boolean;
}

/** Whose rules size the cells of an imported table; see `TableData.cellLayout`. */
export type CellLayout = 'hwp' | 'word';

export interface TableData {
  rows: TableRow[];
  columnWidths: number[];
  rowHeights?: (number | undefined)[];
  /**
   * The whole table must not be split across pages: when it does not fit in
   * the space left on a page but fits on an empty one, pagination moves it
   * whole to the next page. A table taller than a page falls back to row
   * splitting. HWP treat-as-char tables and "나누지 않음" tables set it.
   */
  keepTogether?: boolean;
  /**
   * With `keepTogether`: the table hangs on an empty line this high (px), and
   * is on the page of that line even where it runs into the bottom margin, as a
   * floating text box in Hangul that need not stay in the text area. What
   * follows goes on the next page. Set by the HWP importer.
   */
  anchorHeight?: number;
  /**
   * Size cells the way Hangul does (set by the HWP importer, whose stored
   * row heights are Hangul's own results): a stored row height is not
   * raised to the editor's minimum row height, a cell's last line drops
   * the line-spacing gap below its text, and a merged cell runs through its
   * rows as one text without growing them line by line. All its rules are in
   * docs/design/docs/docs-tables.md.
   *
   * `'word'` (set by the DOCX importer) makes rows as low as their content,
   * counts stored row heights before merged cells spread theirs, flows a
   * merged cell through its rows as one, and keeps a row with the next one
   * when its first paragraph asks for that (`BlockStyle.keepNext`).
   */
  cellLayout?: CellLayout;
}

export interface CellAddress {
  rowIndex: number;
  colIndex: number;
}

/**
 * Reverse lookup: maps a cell-internal block ID to its parent table/cell.
 */
export interface BlockCellInfo {
  tableBlockId: string;
  rowIndex: number;
  colIndex: number;
}

export interface CellRange {
  start: CellAddress;
  end: CellAddress;
}

/**
 * Create an empty table cell with default style.
 */
export function createTableCell(): TableCell {
  return {
    blocks: [{
      id: generateBlockId(),
      type: 'paragraph',
      inlines: [{ text: '', style: {} }],
      style: { ...DEFAULT_BLOCK_STYLE },
    }],
    style: { ...DEFAULT_CELL_STYLE },
  };
}

/**
 * Get the concatenated text content of a table cell.
 */
export function getCellText(cell: TableCell): string {
  return cell.blocks.flatMap(b => b.inlines).map(i => i.text).join('');
}

/**
 * Create a table block with the given dimensions.
 */
export function createTableBlock(rows: number, cols: number): Block {
  if (rows < 1 || cols < 1) {
    throw new Error('Table must have at least 1 row and 1 column');
  }
  const columnWidths = Array(cols).fill(1 / cols);
  const tableRows: TableRow[] = [];
  for (let r = 0; r < rows; r++) {
    const cells: TableCell[] = [];
    for (let c = 0; c < cols; c++) {
      cells.push(createTableCell());
    }
    tableRows.push({ cells });
  }
  return {
    id: generateBlockId(),
    type: 'table',
    inlines: [],
    style: { ...DEFAULT_BLOCK_STYLE },
    tableData: { rows: tableRows, columnWidths },
  };
}

/**
 * Repair a table's merge invariant in place. The layout
 * (`view/table-layout.ts`) trusts that:
 *  - an anchor (`colSpan`/`rowSpan` > 1) stays within the grid and has every
 *    cell it covers marked `colSpan: 0`;
 *  - a covered cell (`colSpan: 0`) is reachable from such an anchor.
 *
 * Table cell paste copies merge metadata verbatim, so a pasted block can
 * carry an anchor whose span overruns the grid, or a covered marker whose
 * anchor was left behind. This walks the grid in row-major order and repairs
 * both: anchors are clamped to the bounds and re-mark their covered cells;
 * orphaned covered markers are restored to normal cells; on overlap the first
 * anchor in row-major order wins.
 */
export function normalizeTableMerges(td: TableData): void {
  const numRows = td.rows.length;
  if (numRows === 0) return;
  const numCols = td.rows[0].cells.length;

  // coverage[r][c] — true once an accepted anchor claims this cell.
  const coverage: boolean[][] = Array.from({ length: numRows }, () =>
    new Array<boolean>(numCols).fill(false),
  );

  for (let r = 0; r < numRows; r++) {
    for (let c = 0; c < numCols; c++) {
      const cell = td.rows[r].cells[c];
      if (!cell) continue;

      if (coverage[r][c]) {
        // Claimed by an earlier anchor — force it covered and drop any span
        // it carried (this is how overlapping anchors are resolved).
        cell.colSpan = 0;
        cell.rowSpan = undefined;
        continue;
      }

      const cs = cell.colSpan ?? 1;
      const rs = cell.rowSpan ?? 1;
      if (cs <= 1 && rs <= 1) {
        // Normal cell, or an orphaned `colSpan: 0` marker with no anchor —
        // either way it owns its single cell, so clear any span markers.
        cell.colSpan = undefined;
        cell.rowSpan = undefined;
        continue;
      }

      // Anchor: clamp the span to the grid, then claim its covered cells.
      const clampedCols = Math.min(cs, numCols - c);
      const clampedRows = Math.min(rs, numRows - r);
      cell.colSpan = clampedCols > 1 ? clampedCols : undefined;
      cell.rowSpan = clampedRows > 1 ? clampedRows : undefined;
      for (let dr = 0; dr < clampedRows; dr++) {
        for (let dc = 0; dc < clampedCols; dc++) {
          if (dr === 0 && dc === 0) continue;
          coverage[r + dr][c + dc] = true;
        }
      }
    }
  }
}

// --- Search ---

export interface SearchOptions {
  caseSensitive?: boolean;
  useRegex?: boolean;
}

export interface SearchMatch {
  blockId: string;
  startOffset: number;
  endOffset: number;
  cellAddress?: CellAddress;
  cellBlockIndex?: number;
}

// --- Page Setup ---

export interface PageMargins {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface PaperSize {
  name: string;
  width: number;
  height: number;
}

export interface PageSetup {
  paperSize: PaperSize;
  orientation: 'portrait' | 'landscape';
  margins: PageMargins;
}

export const PAPER_SIZES = {
  LETTER: { name: 'Letter', width: 816, height: 1056 } as PaperSize,
  A4: { name: 'A4', width: 794, height: 1123 } as PaperSize,
  LEGAL: { name: 'Legal', width: 816, height: 1344 } as PaperSize,
} as const;

export const DEFAULT_HEADER_MARGIN_FROM_EDGE = 48;

export const DEFAULT_PAGE_SETUP: PageSetup = {
  paperSize: PAPER_SIZES.LETTER,
  orientation: 'portrait',
  margins: { top: 96, bottom: 96, left: 96, right: 96 },
};

/**
 * Smallest content box `resolvePageSetup` will leave standing. One pixel is
 * enough for `paginateLayout` to make progress; the value only matters when
 * the stored margins were already unusable.
 *
 * Exported because it is the floor on *both* sides of the page-setup
 * contract: `resolvePageSetup` clamps up to it when reading geometry nobody
 * validated, and `assertUsablePageSetup` refuses below it when validating a
 * deliberate write. Two copies of the number would let a write pass the
 * assert and then be silently rescaled by the resolver — the exact
 * substitution the assert exists to prevent.
 */
export const MIN_CONTENT_PX = 1;

/** A stored dimension we are willing to lay out with, or the default. */
function usableSize(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? value
    : fallback;
}

/** A stored margin we are willing to lay out with, or the default. */
function usableMargin(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : fallback;
}

/**
 * Shrink a margin pair proportionally until it leaves a usable content box.
 * Proportional rather than reset-to-default so a document whose margins are
 * merely too large for its page keeps the ratio its author chose.
 */
function fitMargins(
  near: number,
  far: number,
  extent: number,
): [number, number] {
  const total = near + far;
  if (total <= extent - MIN_CONTENT_PX) return [near, far];
  // A page narrower than `MIN_CONTENT_PX` cannot satisfy the floor at all, and
  // scaling a zero pair would divide by zero (`0 * -Infinity` is `NaN`, which
  // is exactly the value this function exists to keep out). Zero margins give
  // the whole page to content, which is the most room there is.
  if (total === 0) return [0, 0];
  const scale = Math.max(0, (extent - MIN_CONTENT_PX) / total);
  return [near * scale, far * scale];
}

/**
 * Resolve a stored page setup into one every layout pass can consume.
 *
 * This is the single read path — the editor, the ruler, `MemDocStore`,
 * `YorkieDocStore`, the CLI's pagination, and both exporters (`PdfExporter`
 * and `DocxExporter`) reach the page setup through it — and it is the only
 * place that sees geometry we did not validate ourselves.
 * `EditorAPI.setPageSetup` refuses unusable geometry at the write it owns,
 * but two paths never touch that write: a `.docx` import stores its parsed
 * geometry through `setDocument`, and a collaborator's CRDT write lands in
 * `document.pageSetup` with no local check at all — where
 * `YorkieDocStore.readPageSetup`'s `Number(undefined)` renders a missing
 * field as `NaN`.
 *
 * The exporters are named explicitly because they were the exception this
 * docstring once claimed they were not: both read `doc.pageSetup` raw, so the
 * Export menu could hand NaN geometry to `<w:pgSz w:w="NaN"/>` and to
 * `addPage`. They route through here now, and this list is the contract they
 * belong to rather than a description of the callers that happened to exist.
 *
 * Clamping (rather than throwing) is the honest answer for data we do not
 * control: a remote peer must not be able to make this replica's document
 * un-openable, and there is no caller here to report an error to. The
 * deliberate write path still throws, so a caller that *can* be told it
 * passed nonsense still is.
 */
export function resolvePageSetup(setup: PageSetup | undefined): PageSetup {
  const resolved = setup ?? DEFAULT_PAGE_SETUP;
  const storedPaper = resolved.paperSize ?? DEFAULT_PAGE_SETUP.paperSize;
  const storedMargins = resolved.margins ?? DEFAULT_PAGE_SETUP.margins;

  const paperSize: PaperSize = {
    name: storedPaper.name ?? DEFAULT_PAGE_SETUP.paperSize.name,
    width: usableSize(storedPaper.width, DEFAULT_PAGE_SETUP.paperSize.width),
    height: usableSize(storedPaper.height, DEFAULT_PAGE_SETUP.paperSize.height),
  };
  const orientation =
    resolved.orientation === 'landscape' ? 'landscape' : 'portrait';

  // Measured against the *effective* box so the fit follows the orientation
  // rather than the stored paper dimensions.
  const width = orientation === 'landscape' ? paperSize.height : paperSize.width;
  const height =
    orientation === 'landscape' ? paperSize.width : paperSize.height;

  const [left, right] = fitMargins(
    usableMargin(storedMargins.left, DEFAULT_PAGE_SETUP.margins.left),
    usableMargin(storedMargins.right, DEFAULT_PAGE_SETUP.margins.right),
    width,
  );
  const [top, bottom] = fitMargins(
    usableMargin(storedMargins.top, DEFAULT_PAGE_SETUP.margins.top),
    usableMargin(storedMargins.bottom, DEFAULT_PAGE_SETUP.margins.bottom),
    height,
  );

  return { paperSize, orientation, margins: { top, bottom, left, right } };
}

export function getEffectiveDimensions(setup: PageSetup): { width: number; height: number } {
  const { width, height } = setup.paperSize;
  return setup.orientation === 'landscape'
    ? { width: height, height: width }
    : { width, height };
}
