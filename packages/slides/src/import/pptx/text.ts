import type { Block, BlockMarker, BlockStyle, Inline, InlineStyle, TabAlign } from '@wafflebase/docs';
import {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_TAB_PX,
  generateBlockId,
  isListNumbering,
  normalizeLineHeightPt,
  MIN_TIGHT_LINE_HEIGHT,
  normalizeListStart,
  readDefaultTab,
  readTabStops,
  coarseUnderline,
  isUnderlineKind,
  listMarkerText,
  SYMBOL_FONT,
} from '@wafflebase/docs';
import { parseColorFromContainer, type ClrMap } from './color';
import { parsePrimaryTypeface, resolveScriptFace, resolveTypeface, type ThemeScriptFonts } from './font';
import { levelProps, mergeProps } from './inherit';
import { linkSound } from './sounds';
import { keepsTextColor, parseLink } from './link';
import { ImportReport } from './report';
import type { PptxRel } from './rels';
import { parseRunFill, parseTextEffects } from './run-effects';
import { isSymbolFont, readSymbolText } from './symbol-fonts';
import type { PendingPictures } from './text-picture';
import { attr, attrBool, attrInt, child, children, textOf } from './xml';
import { isLiveField } from '../../model/fields';
import type { AutofitMode, VerticalAnchorMode } from '../../model/element';
import type { CustomShow } from '../../model/links';
import type { ColorScheme, FontScheme, ThemeColor } from '../../model/theme';

/**
 * Per-slide context the text parser needs to resolve hyperlink relationships
 * and report autofit pre-scaling globally.
 */
export interface TextParseContext {
  /** Slide-scoped rels — used to look up `<a:hlinkClick r:id="rIdN">` targets. */
  rels?: Map<string, PptxRel>;
  /** Path of the part those rels belong to, for links to other slides. */
  partPath?: string;
  customShows?: readonly CustomShow[];
  report: ImportReport;
  /**
   * Size (points) of a run when nothing in its cascade sets `sz`. The PPTX
   * importer passes OOXML's default of 18pt; absent ⇒ left unset.
   */
  defaultFontSize?: number;
  /** Master-level `<p:clrMap>` translation table for `<a:schemeClr>` lookups. */
  clrMap?: ClrMap;
  /**
   * Containers of `<a:lvl1pPr>`…`<a:lvl9pPr>` this body inherits from after
   * its own `<a:lstStyle>`, nearest first (see `inheritedListStyles`).
   */
  listStyles?: readonly Element[];
  /** Theme fonts behind `+mj-lt` / `+mn-lt` references. */
  themeFonts?: FontScheme;
  /** The same for `+mn-ea` / `+mn-cs`. */
  scriptFonts?: ThemeScriptFonts;
  /** Deck palette, for the average color of a gradient. */
  themeColors?: ColorScheme;
  /**
   * Run color when nothing in the cascade sets one. Needed only where the
   * color map sends `tx1` to something other than the theme's text color.
   */
  defaultColor?: ThemeColor;
  /**
   * A table style's text formatting for this cell. It outranks everything the
   * cell inherits and yields only to what the run says itself.
   */
  tableText?: { color?: ThemeColor; bold?: boolean; italic?: boolean };
  /**
   * Collects list markers and runs whose picture has yet to be uploaded
   * (`placeTextPictures`). Absent ⇒ they do without.
   */
  pictures?: PendingPictures;
}

/** Map an OOXML `<a:pPr algn>` token to a docs `BlockStyle['alignment']`. */
export function mapAlgn(algn: string | undefined): BlockStyle['alignment'] | undefined {
  switch (algn) {
    case 'ctr':
      return 'center';
    case 'r':
      return 'right';
    case 'just':
    case 'justLow':
    case 'dist':
    case 'thaiDist':
      return 'justify';
    case 'l':
      return 'left';
    default:
      return undefined;
  }
}


/** The kinds of justification {@link mapAlgn} folds into `justify`. */
const JUSTIFY_KINDS = new Map<string | undefined, BlockStyle['justifyKind']>([
  ['dist', 'distribute'],
  ['thaiDist', 'thai'],
  ['justLow', 'low'],
]);

/** OOXML tab alignments. */
const TAB_ALIGN = new Map<string | undefined, TabAlign>([
  ['ctr', 'center'],
  ['r', 'right'],
  ['dec', 'decimal'],
]);

/**
 * Map the `<a:bodyPr>` autofit child to an AutofitMode. normAutofit's
 * fontScale is baked into run sizes by `parseTextBody`; the live engine
 * takes over once the text is edited (`TextBody.autofitSaved`).
 */
export function detectAutofitMode(txBody: Element): AutofitMode {
  const bodyPr = child(txBody, 'bodyPr');
  if (!bodyPr) return 'none';
  if (child(bodyPr, 'normAutofit')) return 'shrink';
  if (child(bodyPr, 'spAutoFit')) return 'grow';
  return 'none';
}

/** Least font scale PowerPoint's autofit goes to: titles stay near their size. */
const TITLE_MIN_SCALE = 0.9;
const TEXT_MIN_SCALE = 0.25;

/** The font scale PowerPoint saved in the body itself, which `parseTextBody` bakes in. */
function savedFontScale(txBody: Element): number {
  const bodyPr = child(txBody, 'bodyPr');
  const autofit = bodyPr && child(bodyPr, 'normAutofit');
  const raw = autofit && attrInt(autofit, 'fontScale');
  return raw != null && raw > 0 ? raw / 100_000 : 1;
}

/** Whether the body says at which scale its text was fitted. */
export function statesFontScale(txBody: Element): boolean {
  const bodyPr = child(txBody, 'bodyPr');
  const autofit = bodyPr && child(bodyPr, 'normAutofit');
  return autofit !== undefined && attr(autofit, 'fontScale') !== undefined;
}

/** How far a shrinking body may go below its saved scale once it is edited. */
export function detectAutofitMin(txBody: Element, title: boolean): number {
  return Math.min(1, (title ? TITLE_MIN_SCALE : TEXT_MIN_SCALE) / savedFontScale(txBody));
}

/**
 * Map the `<a:bodyPr anchor>` attribute to a `VerticalAnchorMode`.
 *
 * OOXML anchor values:
 *   - `"t"`    → `'top'`    — content hugs the top of the frame (default)
 *   - `"ctr"`  → `'middle'` — content is vertically centred
 *   - `"b"`    → `'bottom'` — content sits at the bottom of the frame
 *   - `"just"` / `"dist"` — justify/distribute (rare, unsupported by the
 *     renderer) — fall back to `'top'` so content stays visible rather than
 *     being clipped or misplaced.
 *
 * Returns `undefined` when `<a:bodyPr>` is absent or has no `anchor`
 * attribute, preserving the pre-feature default behaviour.
 */
export function detectVerticalAnchor(txBody: Element): VerticalAnchorMode | undefined {
  const bodyPr = child(txBody, 'bodyPr');
  if (!bodyPr) return undefined;
  const anchor = attr(bodyPr, 'anchor');
  if (anchor === undefined) return undefined;
  if (anchor === '') return undefined;
  if (anchor === 'b') return 'bottom';
  if (anchor === 'ctr') return 'middle';
  // 't' is the canonical top value; unsupported values (e.g. 'just', 'dist')
  // fall back to 'top' so content remains visible.
  return 'top';
}

/**
 * OOXML default `<a:bodyPr>` insets (EMU): 0.1" left/right, 0.05" top/bottom.
 * PowerPoint applies these when the corresponding attribute is omitted; we
 * mirror that so a box that sets, say, only `lIns` stays symmetric with the
 * source rather than collapsing the unset sides to zero.
 */
const DEFAULT_INS = { l: 91_440, t: 45_720, r: 91_440, b: 45_720 } as const;

/**
 * Points → CSS px at 96 dpi. The docs layout engine renders `fontSize`
 * (points) via the same 96/72 factor, so paragraph margins derived from
 * point-valued `<a:spcBef>`/`<a:spcAft>` must use it too to scale in step
 * with the text they space.
 */
const PX_PER_PT = 96 / 72;

/**
 * Line-height multiplier for PowerPoint "single" line spacing (a paragraph
 * with no `<a:lnSpc>`). PowerPoint's single spacing includes the font's
 * natural leading, rendering at roughly 1.2× the em — so 1.0 packs text too
 * tight and the docs 1.5 word-processor default spreads it too far. An
 * explicit `<a:lnSpc>` percentage multiplies it.
 */
export const PPTX_SINGLE_LINE_HEIGHT = 1.2;

/**
 * `share` of PowerPoint's single line as the block fields that hold it. Under
 * 83% the line is shorter than the font, which layout refuses unless the
 * paragraph is marked (`BlockStyle.tightLines`).
 */
function lineSpacingStyle(share: number): Pick<BlockStyle, 'lineHeight' | 'tightLines'> {
  const lineHeight = Math.max(MIN_TIGHT_LINE_HEIGHT, share * PPTX_SINGLE_LINE_HEIGHT);
  return { lineHeight, ...(lineHeight < 1 ? { tightLines: true } : {}) };
}

/**
 * Convert an `<a:spcBef>` / `<a:spcAft>` container to a px margin:
 * `<a:spcPts>` is hundredths of a point, `<a:spcPct>` a share of the
 * single-spaced line of `fontSize` points. `undefined` when the element is
 * absent or unreadable, so the caller leaves the axis at its default.
 */
function parseSpacingPx(spc: Element | undefined, fontSize: number): number | undefined {
  if (!spc) return undefined;
  const pts = child(spc, 'spcPts');
  if (pts) {
    const v = attrInt(pts, 'val');
    return v != null ? (v / 100) * PX_PER_PT : undefined;
  }
  const pct = child(spc, 'spcPct');
  const v = pct ? attrInt(pct, 'val') : undefined;
  return v != null
    ? (v / 100_000) * fontSize * PPTX_SINGLE_LINE_HEIGHT * PX_PER_PT
    : undefined;
}

/** Whether the space above a body's first paragraph shows. PowerPoint leaves it out by default. */
export function showsEdgeSpacing(txBody: Element): boolean {
  const bodyPr = child(txBody, 'bodyPr');
  return bodyPr !== undefined && attrBool(bodyPr, 'spcFirstLastPara') === true;
}

/**
 * Read `<a:bodyPr lIns/tIns/rIns/bIns>` and convert EMU → deck-canvas px via
 * the per-axis scale (horizontal insets use `sx`, vertical use `sy`), exactly
 * like table-cell padding. Returns `undefined` when `<a:bodyPr>` declares no
 * inset attribute at all — leaving the box on the renderer's per-kind default
 * so plain imported text boxes are unaffected. When at least one inset is
 * present, absent sides are filled with the OOXML defaults above.
 */
export function detectBodyInset(
  txBody: Element,
  scale: { sx: number; sy: number },
): { left: number; top: number; right: number; bottom: number } | undefined {
  const bodyPr = child(txBody, 'bodyPr');
  if (!bodyPr) return undefined;
  const l = attrInt(bodyPr, 'lIns');
  const t = attrInt(bodyPr, 'tIns');
  const r = attrInt(bodyPr, 'rIns');
  const b = attrInt(bodyPr, 'bIns');
  if (l == null && t == null && r == null && b == null) return undefined;
  return {
    left: (l ?? DEFAULT_INS.l) * scale.sx,
    top: (t ?? DEFAULT_INS.t) * scale.sy,
    right: (r ?? DEFAULT_INS.r) * scale.sx,
    bottom: (b ?? DEFAULT_INS.b) * scale.sy,
  };
}

/** The OOXML insets of a body that declares none, in deck-canvas px. */
export function defaultBodyInset(scale: { sx: number; sy: number }): {
  left: number;
  top: number;
  right: number;
  bottom: number;
} {
  return {
    left: DEFAULT_INS.l * scale.sx,
    top: DEFAULT_INS.t * scale.sy,
    right: DEFAULT_INS.r * scale.sx,
    bottom: DEFAULT_INS.b * scale.sy,
  };
}

/**
 * Parse `<p:txBody>` into a docs `Block[]`.
 *
 * Honors `<a:bodyPr><a:normAutofit fontScale=...>`: each run's `fontSize`
 * is pre-multiplied by `fontScale / 100000` so the rendered output
 * approximates the source. This is lossy (we don't auto-re-fit on
 * resize), but acceptable for v1 — see the design doc's "re-validated
 * gap" section.
 */
export function parseTextBody(txBody: Element, ctx: TextParseContext): Block[] {
  const fontScale = savedFontScale(txBody);
  if (fontScale !== 1) ctx.report.textBoxesPreScaled += 1;
  let lineReduction = 0;
  const bodyPr = child(txBody, 'bodyPr');
  if (bodyPr) {
    const autofit = child(bodyPr, 'normAutofit');
    if (autofit) {
      lineReduction = Math.min(1, Math.max(0, (attrInt(autofit, 'lnSpcReduction') ?? 0) / 100_000));
    }
  }

  const paragraphs = children(txBody, 'p');
  if (paragraphs.length === 0) return [emptyBlock()];

  const listStyles = [child(txBody, 'lstStyle'), ...(ctx.listStyles ?? [])];
  const byLevel = new Map<number, Element | undefined>();
  const levelDefaults = (level: number): Element | undefined => {
    if (!byLevel.has(level)) byLevel.set(level, levelProps(listStyles, level));
    return byLevel.get(level);
  };
  return paragraphs.map((p) => parseParagraph(p, fontScale, lineReduction, ctx, levelDefaults));
}

const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7FF]/;
const HANGING_MARK = /[).,;）．，；。、]/;

/** A run of `p` is marked as Korean, or none says what language it is in. */
function isKorean(p: Element): boolean {
  const runs = [...children(p, 'r'), ...children(p, 'fld')];
  const marked = (runs.length ? runs.map((r) => child(r, 'rPr')) : [child(p, 'endParaRPr')])
    .flatMap((rPr) => (rPr ? [attr(rPr, 'lang'), attr(rPr, 'altLang')] : []))
    .filter((lang) => lang);
  return !marked.length || marked.some((lang) => /^ko\b/i.test(lang!));
}

function parseParagraph(
  p: Element,
  fontScale: number,
  lineReduction: number,
  ctx: TextParseContext,
  levelDefaults: (level: number) => Element | undefined,
): Block {
  // The paragraph's own properties over the ones its level inherits. Both go
  // through the same parser, as one merged element.
  const ownPPr = child(p, 'pPr');
  const level = Math.min(8, Math.max(0, (ownPPr && attrInt(ownPPr, 'lvl')) ?? 0));
  const inherited = levelDefaults(level);
  const pPr = mergeProps([ownPPr, inherited]);
  const runDefaults = inherited && child(inherited, 'defRPr');
  const { style, list, marker, buBlip } = parseParagraphProperties(pPr, level, lineReduction, ctx);
  const runStyle = (rPr: Element | undefined, text = ''): InlineStyle =>
    parseRunStyle(rPr, runDefaults, fontScale, ctx, text);

  const inlines: Inline[] = [];
  // Font size of the most recent real run — a bare `<a:br/>` inherits it so
  // the break line matches the surrounding text (PowerPoint sizes the break
  // from the adjacent run's formatting).
  let lastRunFontSize: number | undefined;
  for (let i = 0; i < p.childNodes.length; i++) {
    const n = p.childNodes[i];
    if (n.nodeType !== 1) continue;
    const el = n as Element;
    if (el.localName === 'r') {
      const inline = parseRun(el, runStyle, ctx);
      inlines.push(inline);
      if (inline.style.fontSize != null) lastRunFontSize = inline.style.fontSize;
    } else if (el.localName === 'br') {
      // `<a:br>` carries its own `<a:rPr>` (font size, weight, …). Lift it
      // onto the soft-break inline so the blank/broken line is sized to the
      // surrounding text — a bare `{}` style would fall back to the docs
      // default (11 pt) and drop the newline visibly too far below small text.
      // When the break has no explicit size, inherit the preceding run's.
      const rPr = child(el, 'rPr');
      const style = runStyle(rPr);
      if ((!rPr || attrInt(rPr, 'sz') == null) && lastRunFontSize != null) {
        style.fontSize = lastRunFontSize;
      }
      inlines.push({ text: '\n', style });
    } else if (el.localName === 'fld') {
      const inline = parseRun(el, runStyle, ctx);
      const type = attr(el, 'type');
      const rPr = child(el, 'rPr');
      const lang = rPr && attr(rPr, 'lang');
      // A field we cannot work out stays the text it last said.
      if (type && isLiveField(type)) {
        inline.style.field = { type, ...(lang ? { lang } : {}) };
        inline.text ||= ' ';
      }
      if (inline.text) inlines.push(inline);
    }
  }

  // A blank paragraph — no runs at all, or only empty `<a:t/>` runs — is one
  // empty visual line that still needs a height. Collapse it to a single
  // placeholder (docs's `computeLayout` needs at least one inline per block)
  // and give it a font size, else the line falls back to the docs default
  // (11 pt) and opens a gap that's too large next to small-point body text.
  // Prefer a size an empty run already carries — this is what an exported
  // blank line round-trips as (`<a:r sz=…/>` with no `<a:endParaRPr>`), so
  // reading only endParaRPr here would drop the size on the second import.
  // Otherwise fall back to `<a:endParaRPr>`, the paragraph-mark run PowerPoint
  // uses to size a blank line. Paragraphs holding a `<a:br>` newline keep
  // their own already-sized inlines and are untouched here.
  if (!inlines.some((i) => i.text !== '')) {
    const sized = children(p, 'r')
      .map((r) => child(r, 'rPr'))
      .find((rPr) => rPr && attrInt(rPr, 'sz') != null);
    const style = runStyle(sized ?? child(p, 'endParaRPr'));
    inlines.length = 0;
    inlines.push({ text: '', style });
  }

  // PowerPoint heeds these two in text marked as Korean only: a deck that marks
  // its Korean `en-US` breaks inside words whatever they say. Nearly every
  // paragraph has them, so only those keep them whose text they can matter to.
  if (pPr && isKorean(p)) {
    const text = inlines.map((i) => i.text).join('');
    if (attrBool(pPr, 'latinLnBrk') === false && (!text || HANGUL.test(text))) style.keepWords = true;
    if (attrBool(pPr, 'hangingPunct') && (!text || HANGING_MARK.test(text))) style.hangPunct = true;
  }

  // The line a trailing break opens holds the paragraph mark only.
  if (inlines[inlines.length - 1].text === '\n') {
    const { fontSize: mark } = runStyle(child(p, 'endParaRPr'));
    if (mark !== undefined) style.markFontSize = mark;
  }

  // Paragraph spacing — `<a:spcBef>`/`<a:spcAft>` map to the block's top /
  // bottom margins. A percentage is of the paragraph's own text, not of the
  // size its level inherits.
  const sizes = inlines.flatMap((i) => i.style.fontSize ?? []);
  const fontSize = sizes.length ? Math.max(...sizes) : 18 * fontScale;
  const before = parseSpacingPx(pPr && child(pPr, 'spcBef'), fontSize);
  if (before != null) style.marginTop = before;
  const after = parseSpacingPx(pPr && child(pPr, 'spcAft'), fontSize);
  if (after != null) style.marginBottom = after;

  // Every master states a default tab distance, so it is only worth keeping
  // on a paragraph that has a tab to lay out.
  const tabbed = inlines.some((i) => i.text.includes('\t'));
  if (pPr && (tabbed || (ownPPr && child(ownPPr, 'tabLst')))) {
    const stops = readTabStops(children(child(pPr, 'tabLst') ?? pPr, 'tab').map((tab) => ({
      pos: (attrInt(tab, 'pos') ?? NaN) / 9525,
      align: TAB_ALIGN.get(attr(tab, 'algn')) ?? 'left',
    })));
    if (stops?.length) style.tabStops = stops;
  }
  if (tabbed) {
    const every = pPr && attrInt(pPr, 'defTabSz');
    style.defaultTab = readDefaultTab(every == null ? undefined : every / 9525) ?? DEFAULT_TAB_PX;
  }

  const block: Block = {
    id: generateBlockId(),
    type: list ? 'list-item' : 'paragraph',
    inlines,
    style,
  };
  if (list) {
    block.listKind = list.kind;
    block.listLevel = list.level;
  } else if (level > 0) {
    // A plain paragraph below a numbered one does not restart its numbers.
    block.listLevel = level;
  }
  // Marker style is only meaningful on list-items. Persist it only when
  // the paragraph is a list so non-list blocks don't carry a dead field
  // through Yorkie/snapshots.
  // The link color is for the link's text only; the bullet keeps the fill below it.
  const linked = list && !marker?.color && isLinkColored(inlines[0].style);
  const listMarker = linked
    ? { ...marker, color: colorBelowLink(p, runDefaults, ctx) ?? { kind: 'role' as const, role: 'text' as const } }
    : marker;
  if (list && listMarker) {
    block.marker = listMarker;
    if (buBlip) ctx.pictures?.push({ marker: listMarker, buBlip });
  }
  return block;
}

function isLinkColored({ href, color }: InlineStyle): boolean {
  return href !== undefined && typeof color === 'object' && color.kind === 'role' && color.role === 'hyperlink';
}

/** The color the first run of `p` would have if it were no link. */
function colorBelowLink(p: Element, runDefaults: Element | undefined, ctx: TextParseContext): InlineStyle['color'] {
  const run = Array.from(p.children).find(({ localName }) => localName === 'r' || localName === 'fld');
  const rPr = run && (child(run, 'rPr')?.cloneNode(true) as Element | undefined);
  const link = rPr && child(rPr, 'hlinkClick');
  if (link) rPr.removeChild(link);
  // Read a second time, so nothing is counted or uploaded again.
  return parseRunStyle(rPr, runDefaults, 1, { ...ctx, report: new ImportReport(), pictures: undefined }).color;
}

/** PPTX bullet config extracted from `<a:pPr>`. */
interface ListInfo {
  kind: 'ordered' | 'unordered';
  level: number;
}

function parseParagraphProperties(
  pPr: Element | undefined,
  level: number,
  lineReduction: number,
  ctx: TextParseContext,
): {
  style: BlockStyle;
  list: ListInfo | undefined;
  marker: BlockMarker | undefined;
  /** The element that names the picture of a picture bullet. */
  buBlip?: Element;
} {
  // PPTX paragraphs carry no implicit inter-paragraph gap, and their
  // default line spacing is PowerPoint "single" — which renders at ~1.2×
  // the font size (it folds in the font's natural leading), NOT 1.0.
  // `DEFAULT_BLOCK_STYLE` is the docs *word-processor* default (1.5 line
  // height, 8 px bottom margin); inheriting it made every imported line
  // 25 % too tall and injected an 8 px gap the source never asked for —
  // visible as over-wide blank lines. But 1.0 is the opposite error: it
  // strips the leading and packs body text too tight. Reset to the PPTX
  // single-spacing defaults, then layer on whatever the deck specifies.
  const style: BlockStyle = {
    ...DEFAULT_BLOCK_STYLE,
    ...lineSpacingStyle(1 - lineReduction),
    marginTop: 0,
    marginBottom: 0,
  };
  if (!pPr) return { style, list: undefined, marker: undefined };

  const algn = mapAlgn(attr(pPr, 'algn'));
  if (algn) style.alignment = algn;
  const justifyKind = JUSTIFY_KINDS.get(attr(pPr, 'algn'));
  if (justifyKind) style.justifyKind = justifyKind;
  // `algn` names a side of the box, not of the text, so a right-to-left
  // paragraph that states none starts on the right.
  if (attrBool(pPr, 'rtl')) {
    style.rtl = true;
    if (!algn) style.alignment = 'right';
  }

  // Line spacing — PPTX exposes either percentage (1000ths) or absolute pts.
  const lnSpc = child(pPr, 'lnSpc');
  if (lnSpc) {
    const pct = child(lnSpc, 'spcPct');
    if (pct) {
      const v = attrInt(pct, 'val');
      if (v != null) {
        delete style.tightLines;
        Object.assign(style, lineSpacingStyle(v / 100_000 - lineReduction));
      }
    }
    // Hundredths of a point. `lineHeight` keeps the single-spacing default,
    // which is what the paragraph falls back to if the pitch is cleared.
    const pts = child(lnSpc, 'spcPts');
    const pitch = pts && attrInt(pts, 'val');
    // 0 puts every line in the same place. The model's 0 means "no pitch".
    const exact = pitch != null && pitch >= 0 ? normalizeLineHeightPt(Math.max(1, pitch) / 100) : undefined;
    if (exact !== undefined) style.lineHeightPt = exact;
  }

  // Indent / left margin — PPTX values are in EMU; docs values are px.
  // We don't have the slide scale at parse time, so we approximate with
  // the EMU→px ratio at 96 dpi (914400 EMU/in ÷ 96 px/in = 9525 EMU/px).
  // Sufficient for outline indentation; precise placement is bounded by
  // the text box anyway.
  const marL = attrInt(pPr, 'marL');
  if (marL != null) style.marginLeft = Math.round(marL / 9525);
  const indent = attrInt(pPr, 'indent');
  if (indent != null) style.textIndent = Math.round(indent / 9525);

  let list: ListInfo | undefined;
  if (child(pPr, 'buAutoNum')) list = { kind: 'ordered', level };
  else if (child(pPr, 'buChar') || child(pPr, 'buBlip')) list = { kind: 'unordered', level };
  // `<a:buNone/>` and absence both mean "no list" — leave list undefined.

  // Paragraph-level bullet style. PowerPoint applies these to the marker
  // glyph independent of the run's font / size / color, so the marker
  // stays consistent even when the first run is wrapped in a different
  // font (e.g. Korean-Hangul fallback). `<a:buFontTx>`, `<a:buSzTx>` and
  // `<a:buClrTx>` mean "as the text", which is what a missing field does; the
  // merge already let them replace an inherited font, size or color. The
  // marker only matters for list items, so callers gate attaching it to the
  // block on `list !== undefined`.
  let marker = parseBulletStyle(pPr, ctx);
  // Authored margins place the whole list, so the built-in indent must not be
  // added on top of them (`BlockMarker.marginLevel`).
  if (list && (marL != null || indent != null)) marker = { ...marker, marginLevel: level };

  const buBlip = child(pPr, 'buBlip');
  if (buBlip) return { style, list, marker: marker ?? {}, buBlip };
  return { style, list, marker };
}

function parseBulletStyle(
  pPr: Element,
  ctx: TextParseContext,
): BlockMarker | undefined {
  let marker: BlockMarker | undefined;

  const buFont = child(pPr, 'buFont');
  if (buFont) {
    const typeface = resolveTypeface(attr(buFont, 'typeface'), ctx.themeFonts);
    if (typeface) marker = { ...(marker ?? {}), fontFamily: typeface };
  }

  const buChar = child(pPr, 'buChar');
  const char = buChar && attr(buChar, 'char');
  if (char) {
    marker = { ...marker, char };
    // Google Slides' bullets, such as its arrow, are now in the second of
    // the two families the font has been split into.
    if (marker.fontFamily === 'Noto Sans Symbols') marker.fontFamily = SYMBOL_FONT;
    const face = marker.fontFamily;
    // The docs engine knows the usual bullets of Wingdings and Symbol, which
    // stay as they are for the export.
    const known = listMarkerText({ listKind: 'unordered', marker } as Block) !== char;
    if (face && isSymbolFont(face) && !known) {
      const { text, complete, rare } = readSymbolText(char, face);
      if (!complete) ctx.report.textApproximated += 1;
      else marker = { ...marker, char: text, fontFamily: rare ? SYMBOL_FONT : ctx.themeFonts?.body ?? SYMBOL_FONT };
    }
  }

  const numbering = child(pPr, 'buAutoNum');
  if (numbering) {
    const type = attr(numbering, 'type');
    const startAt = normalizeListStart(attrInt(numbering, 'startAt'));
    // A symbol font has no numbers, so they are written in the text's font.
    if (isSymbolFont(marker?.fontFamily)) delete marker!.fontFamily;
    marker = {
      ...marker,
      numbering: isListNumbering(type) ? type : 'arabicPeriod',
      ...(startAt !== 1 && { startAt }),
    };
  }

  const buSzPct = child(pPr, 'buSzPct');
  if (buSzPct) {
    // Thousandths of a percent; `80%` in the strict variant of the format.
    const raw = attr(buSzPct, 'val') ?? '';
    const share = raw.endsWith('%') ? parseFloat(raw) / 100 : Number(raw) / 100_000;
    // `ST_TextBulletSizePercent` runs from 25% to 400%.
    if (share > 0) marker = { ...marker, sizeShare: Math.min(4, Math.max(0.25, share)) };
  }

  const buSzPts = child(pPr, 'buSzPts');
  if (buSzPts) {
    // `val` is in hundredths of a point per OOXML.
    const v = attrInt(buSzPts, 'val');
    if (v != null && v > 0) marker = { ...(marker ?? {}), fontSize: v / 100 };
  }

  const buClr = child(pPr, 'buClr');
  if (buClr) {
    const color = parseColorFromContainer(buClr, ctx.clrMap);
    if (color) marker = { ...(marker ?? {}), color };
  }

  return marker;
}

/** The arrows and smileys autocorrect writes as a letter of Wingdings, alone in their run. */
const AUTOCORRECTED = /^\s*[JKLàßóè]\s*$/;

function parseRun(
  r: Element,
  runStyle: (rPr: Element | undefined, text: string) => InlineStyle,
  ctx: TextParseContext,
): Inline {
  const rPr = child(r, 'rPr');
  const t = child(r, 't');
  const raw = t ? textOf(t) : r.localName === 'fld' ? '' : textOf(r);
  const style = runStyle(rPr, raw);
  // `<a:sym>` is what autocorrect puts on the arrow or smiley it inserts. An
  // inherited one says nothing about this run's text.
  const sym = rPr && child(rPr, 'sym');
  const symFace = sym && attr(sym, 'typeface');
  const face = isSymbolFont(symFace) ? symFace : style.fontFamily;
  if (!face || !isSymbolFont(face)) return { text: raw, style };
  // The symbol face is for the run's symbols: its letters stay letters.
  const lettersToo = isSymbolFont(style.fontFamily) || AUTOCORRECTED.test(raw);
  const { text, complete, rare } = readSymbolText(raw, face, lettersToo);
  if (!complete) ctx.report.textApproximated += 1;
  if (isSymbolFont(style.fontFamily)) {
    delete style.fontFamily;
    if (ctx.themeFonts?.body) style.fontFamily = ctx.themeFonts.body;
  }
  if (rare) style.fontFamily = SYMBOL_FONT;
  return { text, style };
}

/**
 * Parse an `<a:rPr>`-shaped element into an `InlineStyle`.
 *
 * The element is the run-property container itself: `<a:rPr>` for a run,
 * the `<a:rPr>` child of an `<a:br>`, or the paragraph's `<a:endParaRPr>`
 * (whose attributes/children mirror `<a:rPr>` exactly). Sharing this path
 * is what lets line breaks and empty paragraphs carry their real font
 * size instead of collapsing to the docs default — a blank line sized at
 * 11 pt next to 8 pt body text is what makes an imported `<a:br>` drop
 * visibly too far.
 */
function parseRunStyle(
  own: Element | undefined,
  inherited: Element | undefined,
  fontScale: number,
  ctx: TextParseContext,
  text = '',
): InlineStyle {
  const style: InlineStyle = {};
  const rPr = mergeProps([own, inherited]);
  // Pairs are kerned only where the file asks for it, from a size on.
  const kern = rPr && attrInt(rPr, 'kern');
  style.kerning = kern != null && kern >= 0 ? kern / 100 : 'none';

  // Apply the defaults first so an explicit `sz` / fill below overrides them.
  if (ctx.defaultFontSize != null) {
    style.fontSize = ctx.defaultFontSize * fontScale;
  }
  const baseColor = ctx.tableText?.color ?? ctx.defaultColor;
  if (baseColor && !(ctx.tableText?.color && isThemeText(baseColor))) style.color = baseColor;
  const flag = (name: 'b' | 'i', fromTable: boolean | undefined) =>
    (own && attrBool(own, name)) ?? fromTable ?? (rPr && attrBool(rPr, name));
  if (flag('b', ctx.tableText?.bold)) style.bold = true;
  if (flag('i', ctx.tableText?.italic)) style.italic = true;

  if (rPr) {
    const u = attr(rPr, 'u');
    if (u && u !== 'none') {
      style.underline = true;
      // A plain single line, or a value we do not know, is the default one.
      if (isUnderlineKind(u) && u !== 'sng') {
        style.underlineKind = u;
        const coarse = coarseUnderline(u);
        if (coarse !== 'single') style.underlineStyle = coarse;
      }
      const report = text ? ctx.report : new ImportReport();
      const uLn = child(rPr, 'uLn');
      const width = uLn && attrInt(uLn, 'w');
      if (width != null && width > 0) style.underlineWidth = width / 12_700;
      // The line's own dash would come on top of the kind's.
      if (uLn && child(uLn, 'prstDash') && attr(child(uLn, 'prstDash')!, 'val') !== 'solid') {
        report.textApproximated += 1;
      }
      const host = child(rPr, 'uFillTx') ? undefined : child(rPr, 'uFill') ?? uLn;
      const fill = host && parseRunFill(host, { ...ctx, report });
      if (fill) style.underlineColor = fill;
      const blipFill = host && child(host, 'blipFill');
      if (blipFill && text.trim()) {
        ctx.pictures?.push({ blipFill, place: (color) => (style.underlineColor = color) });
      }
    }
    const strike = attr(rPr, 'strike');
    if (strike === 'sngStrike' || strike === 'dblStrike') {
      style.strikethrough = true;
      if (strike === 'dblStrike') style.strikeStyle = 'double';
    }
    const cap = attr(rPr, 'cap');
    if (cap === 'all' || cap === 'small') style.caps = cap;
    // baseline -> super/subscript. PPTX stores as 1000ths of a percent.
    const baseline = attrInt(rPr, 'baseline');
    if (baseline != null) {
      if (baseline > 0) style.superscript = true;
      else if (baseline < 0) style.subscript = true;
      if (baseline) style.baselineShift = baseline / 100_000;
    }

    const sz = attrInt(rPr, 'sz');
    if (sz != null) style.fontSize = (sz / 100) * fontScale;

    // Character spacing `@spc` is in hundredths of a point (may be negative).
    const spc = attrInt(rPr, 'spc');
    if (spc != null && spc !== 0) style.letterSpacing = spc / 100;

    const face = resolveTypeface(parsePrimaryTypeface(rPr), ctx.themeFonts);
    if (face) style.fontFamily = face;
    // Stored only where they differ, so most runs stay as small as before.
    const fonts = { theme: ctx.themeFonts, scripts: ctx.scriptFonts };
    const ea = resolveScriptFace(rPr, 'ea', text, fonts);
    if (ea && ea !== face && !isSymbolFont(ea)) style.eaFontFamily = ea;
    const cs = resolveScriptFace(rPr, 'cs', text, fonts);
    if (cs && cs !== face && !isSymbolFont(cs)) style.csFontFamily = cs;

    const solidFill = child(rPr, 'solidFill');
    if (solidFill) {
      const color = parseColorFromContainer(solidFill, ctx.clrMap);
      // An inherited plain text color is what an uncolored run paints in
      // anyway; leave it implicit so the run keeps following the theme.
      if (color && (own && child(own, 'solidFill') || !isThemeText(color))) style.color = color;
      else if (color) delete style.color;
    } else {
      const color = parseRunFill(rPr, text ? ctx : { ...ctx, report: new ImportReport() });
      if (color) style.color = color;
      const blipFill = child(rPr, 'blipFill');
      if (blipFill && text.trim()) ctx.pictures?.push({ blipFill, place: (color) => (style.color = color) });
    }
    if (ctx.tableText?.color && !(own && hasOwnFill(own))) {
      if (isThemeText(ctx.tableText.color)) delete style.color;
      else style.color = ctx.tableText.color;
    }
    // Nothing shows on a break or an empty paragraph.
    const effects = text.trim() ? parseTextEffects(rPr, ctx) : undefined;
    if (effects) {
      style.textEffects = effects;
      // A client without text effects would paint hollow text in the text
      // color; the outline's is the one the reader is meant to see.
      if (effects.hollow && effects.outline) style.color = effects.outline.color;
    }

    // Text highlight (`<a:highlight>` — a:solidFill-like container).
    const highlight = child(rPr, 'highlight');
    if (highlight) {
      const bg = parseColorFromContainer(highlight, ctx.clrMap);
      if (bg) style.backgroundColor = bg;
    }

    const href = parseLink(child(rPr, 'hlinkClick'), ctx);
    if (href) {
      style.href = href;
      // PowerPoint paints a link in the theme's link color whatever fill the
      // run has, unless the link says to keep the text's. That one is spelled
      // out, as a link without a color is painted blue.
      if (!keepsTextColor(child(rPr, 'hlinkClick'))) style.color = { kind: 'role', role: 'hyperlink' };
      else style.color ??= { kind: 'role', role: 'text' };
    }
    const hoverHref = parseLink(child(rPr, 'hlinkMouseOver'), ctx);
    if (hoverHref) style.hoverHref = hoverHref;
    const hrefSound = linkSound(child(rPr, 'hlinkClick'), ctx.report);
    if (hrefSound) style.hrefSound = hrefSound;
    const hoverSound = linkSound(child(rPr, 'hlinkMouseOver'), ctx.report);
    if (hoverSound) style.hoverSound = hoverSound;
  }

  return style;
}

/** The bare theme text color, with no tint, luminance or alpha change. */
function isThemeText(color: ThemeColor): boolean {
  return color.kind === 'role' && color.role === 'text' && Object.keys(color).length === 2;
}

/** Whether a run says itself what it is filled with. */
function hasOwnFill(rPr: Element): boolean {
  return ['solidFill', 'gradFill', 'pattFill', 'blipFill', 'noFill'].some((name) => child(rPr, name));
}

function emptyBlock(): Block {
  return {
    id: generateBlockId(),
    type: 'paragraph',
    inlines: [{ text: '', style: {} }],
    style: { ...DEFAULT_BLOCK_STYLE },
  };
}
