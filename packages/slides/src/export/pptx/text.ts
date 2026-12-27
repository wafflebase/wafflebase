import { autofitLimit } from '../../model/autofit.js';
import type { Block, BlockMarker, Inline } from '@wafflebase/docs';
import type { StoredColor, TextEffects } from '@wafflebase/docs';
import {
  authoredMarginLeft,
  isListNumbering,
  drawnPieces,
  exactUnderline,
  laidOutLineHeight,
  normalizeFontSize,
  normalizeLineHeightPt,
  normalizeListLevel,
  normalizeListStart,
  readDefaultTab,
  readRunExtras,
  readTabStops,
  toRgbHexColor,
} from '@wafflebase/docs';
import type { TextBody, TextDirection } from '../../model/element.js';
import type { ColorRole, ThemeColor } from '../../model/theme.js';
import { readTextColumns } from '../../model/text-flow.js';
import { areaFillXml, type PictureResolver } from './picture.js';
import { avLstXml, escapeXmlText, escapeXmlAttr } from './xml.js';
import { PPTX_SINGLE_LINE_HEIGHT } from '../../import/pptx/text.js';
import { pxToEmu, ptToHundredths, radToRot60k } from './units.js';
import { ROLE_TO_SCHEME, colorChildXml, fillXml } from './color.js';
import { hlinkClickXml, type HyperlinkRIdResolver } from './link.js';
import { isLiveField } from '../../model/fields.js';
import { readPaint } from '../../model/paint.js';
import { readPicture } from '../../model/picture.js';
import type { Fill, PaintedColor } from '../../model/theme.js';
import { textWarpAdjustments } from '../../view/canvas/shapes/preset.js';
import { readThreeD } from '../../model/three-d.js';
import { reflectionXml, threeDXml } from './effects.js';
import { readTextWarp } from '../../view/canvas/shapes/text-warp.js';

/**
 * Serialize a `TextBody` to an OOXML `<a:txBody>` or `<p:txBody>` element.
 *
 * @param body   The text body to serialize.
 * @param tag    The wrapper element tag. Shapes use `'p:txBody'`; table cells
 *               use `'a:txBody'`. Defaults to `'a:txBody'`.
 * @param resolveHyperlinkRId  Optional resolver turning a run's `href` into a
 *               relationship ID. When omitted, hyperlinks are not emitted (the
 *               `href` is preserved in the model but no `<a:hlinkClick>` node
 *               is written — appropriate for callers with no `.rels` part).
 * @param resolvePicture  Stores a bullet's picture; without it, or when it
 *               fails, the list keeps a character bullet.
 * @param size   The element's size, to tell whether text that shrinks fits.
 */
export function textBodyToXml(
  body: TextBody,
  tag: 'a:txBody' | 'p:txBody' = 'a:txBody',
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
  size?: { w: number; h: number },
): string {
  const paras = body.blocks
    .map((block) => blockToXml(block, resolveHyperlinkRId, resolvePicture))
    .join('');
  return `<${tag}>${bodyPrXml(body, size)}${paras || '<a:p/>'}</${tag}>`;
}

/**
 * One `<a:bodyPr>` inset side in EMU, clamped to `ST_Coordinate32` (a signed
 * 32-bit integer; OOXML allows a negative inset, and the importer keeps one).
 * A side the model holds as non-finite is written as 0 rather than as `NaN`,
 * which PowerPoint rejects.
 */
function insetEmu(px: number): number {
  if (!Number.isFinite(px)) return 0;
  return Math.max(-2_147_483_648, Math.min(pxToEmu(px), 2_147_483_647));
}

function bodyPrXml(body: TextBody, size?: { w: number; h: number }): string {
  const { autofit, verticalAnchor: anchor, inset, direction, wrap } = body;
  // An explicit inset is written on all four sides — the importer reads
  // `lIns/tIns/rIns/bIns` back into `body.inset`. Without it the box keeps the
  // receiving app's default insets (OOXML: 0.1in / 0.05in), and the text
  // re-wraps inside a narrower box than the one wafflebase painted.
  const insetAttrs = inset
    ? ` lIns="${insetEmu(inset.left)}" tIns="${insetEmu(inset.top)}" rIns="${insetEmu(inset.right)}" bIns="${insetEmu(inset.bottom)}"`
    : '';
  const anchorAttr =
    anchor === 'middle'
      ? ' anchor="ctr"'
      : anchor === 'bottom'
        ? ' anchor="b"'
        : anchor === 'top'
          ? ' anchor="t"'
          : '';
  const fit =
    autofit === 'none'
      ? '<a:noAutofit/>'
      : autofit === 'shrink'
        ? // A stated scale says that the sizes are fitted: our importer fits
          // the text of our own files again where there is none.
          size && autofitLimit(body.autofitSaved, body.blocks, size) === 1
          ? '<a:normAutofit fontScale="100000"/>'
          : '<a:normAutofit/>'
        : '<a:spAutoFit/>';
  const vertAttr = textDirectionAttr(direction);
  const wrapAttr = wrap === 'none' ? ' wrap="none"' : '';
  const { rotation } = body;
  const rotAttr =
    typeof rotation === 'number' && Number.isFinite(rotation) && rotation !== 0
      ? ` rot="${radToRot60k(rotation)}"`
      : '';
  const columns = readTextColumns(body.columns);
  const columnAttrs = columns
    ? ` numCol="${columns.count}" spcCol="${insetEmu(columns.gap)}"${columns.rtl ? ' rtlCol="1"' : ''}`
    : '';
  const placeAttrs =
    (body.anchorCenter === true ? ' anchorCtr="1"' : '') +
    (body.upright === true ? ' upright="1"' : '');
  // Without the flag PowerPoint, and our importer, leave this space out.
  const edgeSpacing = body.blocks[0]?.style.marginTop || body.blocks[body.blocks.length - 1]?.style.marginBottom;
  const edgeAttr = edgeSpacing ? ' spcFirstLastPara="1"' : '';
  return `<a:bodyPr${rotAttr}${edgeAttr}${vertAttr}${wrapAttr}${insetAttrs}${columnAttrs}${anchorAttr}${placeAttrs}>${warpXml(body.warp)}${fit}${threeDXml(readThreeD(body.threeD))}</a:bodyPr>`;
}

function warpXml(stored: TextBody['warp']): string {
  const warp = readTextWarp(stored);
  if (!warp) return '';
  const names = textWarpAdjustments(warp.preset)?.map((a) => a.name) ?? [];
  return `<a:prstTxWarp prst="${warp.preset}">${avLstXml(warp.adjustments, names)}</a:prstTxWarp>`;
}

const TEXT_DIRECTIONS: ReadonlySet<TextDirection> = new Set([
  'vert', 'vert270', 'eaVert', 'mongolianVert', 'wordArtVert', 'wordArtVertRtl',
]);

/**
 * ` vert="…"` for a `<a:bodyPr>` or `<a:tcPr>`, or nothing. Compared, not
 * interpolated: a text body is stored verbatim from the content PUT API.
 */
export function textDirectionAttr(direction: TextBody['direction']): string {
  return direction && TEXT_DIRECTIONS.has(direction) ? ` vert="${direction}"` : '';
}

/**
 * `BlockStyle.alignment` → OOXML `ST_TextAlignType`. A `Map`, not an object
 * literal: an object lookup walks the prototype chain, so an alignment of
 * `toString` / `constructor` would resolve to an inherited member, survive
 * the `?? 'l'` fallback and be stringified into `<a:pPr algn>`. Slide text
 * bodies are plain JSON persisted verbatim by the content PUT API, so the
 * value is untrusted at this sink.
 */
const ALGN = new Map<string, string>([
  ['left', 'l'],
  ['center', 'ctr'],
  ['right', 'r'],
  ['justify', 'just'],
]);

/** `BlockStyle.justifyKind` of a justified paragraph → `ST_TextAlignType`. */
const JUSTIFY_ALGN = new Map<string | undefined, string>([
  ['distribute', 'dist'],
  ['thai', 'thaiDist'],
  ['low', 'justLow'],
]);

/** `TabStop.align` → `ST_TextTabAlignType`. */
const TAB_ALGN = { left: 'l', center: 'ctr', right: 'r', decimal: 'dec' } as const;

/**
 * `<a:pPr lvl>` is `ST_TextIndentLevelType` — an integer in `[0, 8]`. The
 * model value is untrusted (content PUT API, PPTX import), so it is coerced
 * and clamped rather than interpolated; anything non-numeric drops the
 * attribute and the paragraph renders at the outermost level.
 *
 * The `[0, MAX_LIST_LEVEL]` band itself is `normalizeListLevel`'s, shared with
 * every other reader of a `Block.listLevel` rather than kept as a third copy
 * of the ceiling. This sink adds the two things that band does not do:
 * omitting level 0 (which is `<a:pPr>`'s default), and the `Number(...)`
 * coercion.
 *
 * The coercion is load-bearing *here specifically*, for the reason `ALGN`
 * above gives: a slide text body is persisted verbatim as JSON by
 * `writeSlidesRoot`, and unlike a docs block it passes no attribute codec on
 * read — `treeNodeToBlock` is what runs `normalizeListLevel(Number(...))` on
 * the docs path, and slides has no equivalent. The v1 content `PUT`'s slides
 * arm (`assertValidSlideBlocks`, `api/v1/docs-content.controller.ts`) checks a
 * block's `style`, `inlines` and nested table cells and never looks at
 * `listLevel`, so `{"type": "list-item", "listLevel": "2"}` is stored as the
 * *string* it was sent as and arrives here with that type.
 * `normalizeListLevel` takes a `number` and reads anything else as
 * non-finite, so without the coercion such a level would flatten to 0 and the
 * exported deck would lose its nesting silently.
 */
function listLevelAttr(listLevel: number | undefined): string {
  const n = normalizeListLevel(Number(listLevel));
  return n > 0 ? ` lvl="${n}"` : '';
}

/**
 * EMU per pixel at 96 dpi (914400 EMU/in ÷ 96 px/in = 9525).
 * The importer converts marL/indent from EMU to px by dividing by this value,
 * so the exporter inverts it by multiplying.
 */
const EMU_PER_PX = 9525;

function blockToXml(
  block: Block,
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
): string {
  const { style } = block;
  const algn =
    (style.alignment === 'justify' && JUSTIFY_ALGN.get(style.justifyKind)) ||
    (ALGN.get(style.alignment) ?? 'l');
  const lvl = listLevelAttr(block.listLevel);

  // marL / indent — importer reads attrInt(pPr,'marL') / 'indent' then
  // divides by 9525 (EMU→px). Invert: multiply by 9525 and emit only when non-zero.
  // A list whose margins were authored keeps `marL` even at 0: the importer
  // reads its presence as "no built-in list indent".
  const authored = block.type === 'list-item' && block.marker?.marginLevel !== undefined;
  const marginLeft = authoredMarginLeft(block);
  const marLAttr =
    marginLeft || authored ? ` marL="${Math.round(marginLeft * EMU_PER_PX)}"` : '';
  const indentAttr =
    block.style.textIndent ? ` indent="${Math.round(block.style.textIndent * EMU_PER_PX)}"` : '';

  // lineHeight — em of the font size here, a multiple of the 1.2 em single line
  // in OOXML, as laid out: an unmarked value under 1 is drawn as 1. An exact
  // pitch replaces it as <a:spcPts>.
  const exactPt = normalizeLineHeightPt(block.style.lineHeightPt);
  const lnSpc = exactPt !== undefined
    ? `<a:lnSpc><a:spcPts val="${Math.round(exactPt * 100)}"/></a:lnSpc>`
    : block.style.lineHeight != null
      ? `<a:lnSpc><a:spcPct val="${Math.round((laidOutLineHeight(block.style.lineHeight, block.style.tightLines) / PPTX_SINGLE_LINE_HEIGHT) * 100_000)}"/></a:lnSpc>`
      : '';

  // spcBef / spcAft — importer reads <a:spcPts val> (hundredths of a point)
  // and scales by 96/72 into px. Invert: px → points × 100. Emit only when
  // non-zero (zero is the PPTX default). OOXML pPr order: lnSpc, spcBef, spcAft.
  const spcBef = block.style.marginTop
    ? `<a:spcBef><a:spcPts val="${Math.round((block.style.marginTop * 72) / 96 * 100)}"/></a:spcBef>`
    : '';
  const spcAft = block.style.marginBottom
    ? `<a:spcAft><a:spcPts val="${Math.round((block.style.marginBottom * 72) / 96 * 100)}"/></a:spcAft>`
    : '';

  // Bullet marker style — emit buClr, buSzPts, buFont BEFORE buAutoNum/buChar
  // per OOXML pPr child order. Only meaningful on list items; only emit when present.
  const markerXml = block.listKind ? markerToXml(block.marker) : '';

  let buType = '';
  if (block.listKind === 'ordered') {
    const { numbering, startAt } = block.marker ?? {};
    const type = isListNumbering(numbering) ? numbering : 'arabicPeriod';
    const start = normalizeListStart(startAt);
    buType = `<a:buAutoNum type="${type}"${start !== 1 ? ` startAt="${start}"` : ''}/>`;
  } else if (block.listKind === 'unordered') {
    const char = typeof block.marker?.char === 'string' ? block.marker.char : '';
    const src = block.marker?.image?.src;
    const picture = typeof src === 'string' && src ? resolvePicture?.(src) : undefined;
    buType = picture
      ? `<a:buBlip><a:blip r:embed="${escapeXmlAttr(picture.rId)}"/></a:buBlip>`
      : `<a:buChar char="${escapeXmlAttr(char || '•')}"/>`;
  }

  const every = readDefaultTab(style.defaultTab);
  const defTabAttr = every ? ` defTabSz="${Math.round(every * EMU_PER_PX)}"` : '';
  const wrapAttr =
    (style.keepWords === true ? ' latinLnBrk="0"' : '') + (style.hangPunct === true ? ' hangingPunct="1"' : '');
  // PowerPoint heeds those two in Korean only, and guesses where no run says.
  const lang = wrapAttr ? 'ko-KR' : undefined;
  const rtlAttr = style.rtl === true ? ' rtl="1"' : '';
  const stops = (readTabStops(style.tabStops) ?? []).map(
    (stop) => `<a:tab pos="${Math.round(stop.pos * EMU_PER_PX)}" algn="${TAB_ALGN[stop.align]}"/>`,
  );
  const tabLst = stops.length ? `<a:tabLst>${stops.join('')}</a:tabLst>` : '';

  const pPr = `<a:pPr algn="${algn}"${lvl}${marLAttr}${indentAttr}${defTabAttr}${rtlAttr}${wrapAttr}>${lnSpc}${spcBef}${spcAft}${markerXml}${buType}${tabLst}</a:pPr>`;
  const runs = block.inlines
    .map((inline) => runToXml(inline, resolveHyperlinkRId, resolvePicture, lang))
    .join('');
  // The size of the empty line a trailing break opens.
  const mark = normalizeFontSize(style.markFontSize);
  const end = mark !== undefined ? `<a:endParaRPr sz="${ptToHundredths(mark)}"/>` : '';
  return `<a:p>${pPr}${runs}${end}</a:p>`;
}

/**
 * Emit bullet marker styling children for `<a:pPr>`.
 *
 * OOXML pPr child order for bullet style: buClr → buSzPct | buSzPts → buFont.
 * The importer reads:
 *   - `<a:buFont typeface>` → marker.fontFamily
 *   - `<a:buSzPts val>` / 100 → marker.fontSize (val is hundredths of a point)
 *   - `<a:buClr>` color → marker.color
 */
function markerToXml(marker: BlockMarker | undefined): string {
  if (!marker) return '';
  const parts: string[] = [];

  // buClr — importer reads parseColorFromContainer(buClr, clrMap) → marker.color
  const buClr = storedColorToThemeColor(marker.color);
  if (buClr) {
    parts.push(`<a:buClr>${colorChildXml(buClr)}</a:buClr>`);
  }

  // buSzPts — importer reads attrInt(buSzPts,'val') / 100 → marker.fontSize (pts)
  // Invert: multiply by 100 for hundredths-of-a-point.
  if (marker.fontSize != null && marker.fontSize > 0) {
    parts.push(`<a:buSzPts val="${Math.round(marker.fontSize * 100)}"/>`);
  } else if (typeof marker.sizeShare === 'number' && marker.sizeShare > 0) {
    // `ST_TextBulletSizePercent`: 25% to 400%.
    const share = Math.min(4, Math.max(0.25, marker.sizeShare));
    parts.push(`<a:buSzPct val="${Math.round(share * 100_000)}"/>`);
  }

  // buFont — importer reads attr(buFont,'typeface') → marker.fontFamily
  if (marker.fontFamily) {
    parts.push(`<a:buFont typeface="${escapeXmlAttr(marker.fontFamily)}"/>`);
  }

  return parts.join('');
}

/**
 * Convert a `StoredColor` (which may be a plain color string, an
 * `{kind:'srgb'}` object, or a `{kind:'role'}` theme reference) to the
 * `ThemeColor` expected by `colorChildXml`, or `undefined` when the value
 * carries no color that can be written as OOXML — in which case the caller
 * omits the color child entirely and the run inherits the placeholder /
 * theme color, matching what the canvas painters do.
 *
 * The inverse of what `src/import/pptx/text.ts` does:
 *   - `<a:srgbClr val="…">` → `{ kind: 'srgb', value: '#RRGGBB' }` or a bare
 *     hex string (`'#RRGGBB'`).
 *   - `<a:schemeClr val="…">` → `{ kind: 'role', role: '…' }`.
 *
 * Concrete values are normalized through the docs package's shared
 * `toRgbHexColor` rather than trusted: slide text boxes are edited by the
 * docs `TextEditor`, so HTML paste writes browser-normalized CSS
 * (`rgb(255, 0, 0)`) into `Inline.style.color`, and the legacy `''` reset
 * of issue #728 reaches here both as the bare string and as
 * `{ kind: 'srgb', value: '' }`. `colorChildXml` only strips `#` and
 * upper-cases, so any of those would land in `<a:srgbClr val>` as an
 * invalid `ST_HexColorRGB` and PowerPoint would reject the deck. Anything
 * the normalizer cannot express as six hex digits is dropped instead.
 *
 * `StoredColor`'s role arm uses `role: string` (open), while `ThemeColor`'s
 * role arm uses `role: ColorRole` (closed, 12 values). An out-of-set role
 * string would make `colorChildXml` emit `<a:schemeClr val="undefined"/>`.
 * We validate the role against `ROLE_TO_SCHEME` keys and fall back to black
 * for any unrecognised value.
 */
function storedColorToThemeColor(
  c: StoredColor | undefined,
): ThemeColor | undefined {
  if (c == null) return undefined;
  if (typeof c === 'string' || c.kind === 'srgb') {
    const hex = toRgbHexColor(typeof c === 'string' ? c : c.value);
    if (!hex) return undefined;
    const alpha = typeof c === 'string' ? undefined : c.alpha;
    return { kind: 'srgb', value: `#${hex}`, ...(alpha !== undefined && { alpha }) };
  }
  // role arm: validate against the closed ColorRole set before casting
  if ((Object.keys(ROLE_TO_SCHEME) as string[]).includes(c.role)) {
    return { ...c, role: c.role as ColorRole };
  }
  // Unknown role — emit black rather than a broken `val="undefined"` attribute
  return { kind: 'srgb', value: '#000000' };
}

/** `<a:fld>` needs a GUID; PowerPoint repeats one across copies of a field. */
const FIELD_ID = '{6B1D2B5C-7B0F-4C55-9C5E-3B8F0B7A2E11}';

function runToXml(
  inline: Inline,
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
  lang?: string,
): string {
  const rPr = rPrXml(inline.style, inline.text, resolveHyperlinkRId, resolvePicture, lang);
  const type = inline.style.field?.type;
  if (type && isLiveField(type)) {
    return `<a:fld id="${FIELD_ID}" type="${type}">${rPr}<a:t>${escapeXmlText(inline.text)}</a:t></a:fld>`;
  }
  // Soft line breaks (`\n`, imported from `<a:br>`) must round-trip back to
  // `<a:br>`, not a literal newline in `<a:t>` — PowerPoint collapses raw
  // newlines as insignificant whitespace, losing the break. Split on `\n`
  // and emit an `<a:br>` (carrying the run's props) between text segments.
  if (inline.text.includes('\n')) {
    const segs = inline.text.split('\n');
    const parts: string[] = [];
    segs.forEach((seg, i) => {
      if (i > 0) parts.push(`<a:br>${rPr}</a:br>`);
      if (seg) parts.push(`<a:r>${rPr}<a:t>${escapeXmlText(seg)}</a:t></a:r>`);
    });
    return parts.join('');
  }
  return `<a:r>${rPr}<a:t>${escapeXmlText(inline.text)}</a:t></a:r>`;
}

/**
 * `InlineStyle.underlineStyle` → OOXML `@u` value (inverse of the import
 * map). A `Map` for the same reason as `ALGN`: an object lookup would let a
 * persisted `constructor` / `toString` resolve through the prototype chain
 * into the attribute.
 */
const UNDERLINE_STYLE_TO_U = new Map<string, string>([
  ['single', 'sng'],
  ['double', 'dbl'],
  ['heavy', 'heavy'],
  ['dotted', 'dotted'],
  ['dashed', 'dash'],
  ['wavy', 'wavy'],
]);

/** Build the `<a:rPr>` node for a run/break from an inline style. */
function rPrXml(
  s: Inline['style'],
  text: string,
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
  blockLang?: string,
): string {
  const attrs: string[] = [];
  const lang = s.field?.lang ?? blockLang;
  if (lang) attrs.push(`lang="${escapeXmlAttr(lang)}"`);
  if (s.bold) attrs.push('b="1"');
  if (s.italic) attrs.push('i="1"');
  const { underlineKind: kind, underlineWidth, baselineShift, textEffects, kerning } = readRunExtras({ ...s });
  const exact = s.underline ? exactUnderline({ ...s, underlineKind: kind, underlineWidth }) : undefined;
  if (exact) attrs.push(`u="${exact}"`);
  else if (s.underline) attrs.push(`u="${UNDERLINE_STYLE_TO_U.get(s.underlineStyle ?? 'single') ?? 'sng'}"`);
  if (s.strikethrough) {
    attrs.push(s.strikeStyle === 'double' ? 'strike="dblStrike"' : 'strike="sngStrike"');
  }
  if (s.caps === 'all' || s.caps === 'small') attrs.push(`cap="${s.caps}"`);
  // baseline — inverse of the importer's sign test (baseline > 0 →
  // superscript, < 0 → subscript). PPTX stores 1000ths of a percent;
  // 30000 / -25000 match PowerPoint's default super/subscript offsets.
  const shift = Math.round((baselineShift ?? 0) * 100_000);
  if (s.superscript) attrs.push(`baseline="${shift > 0 ? shift : 30_000}"`);
  else if (s.subscript) attrs.push(`baseline="${shift < 0 ? shift : -25_000}"`);
  if (s.fontSize != null) attrs.push(`sz="${ptToHundredths(s.fontSize)}"`);
  // PowerPoint kerns only on request; text of our own is always kerned here.
  if (text.trim() && kerning !== 'none') attrs.push(`kern="${Math.min(400_000, Math.round((kerning ?? 0) * 100))}"`);
  // Letter spacing → `@spc` (points → hundredths of a point; may be negative).
  if (s.letterSpacing) attrs.push(`spc="${Math.round(s.letterSpacing * 100)}"`);
  const children: string[] = [];
  children.push(effectsLineXml(textEffects));
  children.push(textEffects?.hollow ? '<a:noFill/>' : textFillXml(s.color, resolvePicture));
  children.push(effectsListXml(textEffects));
  // backgroundColor → <a:highlight> — importer reads parseColorFromContainer(highlight, clrMap)
  // → style.backgroundColor. Use the same colorChildXml bridge already used for style.color.
  const highlight = storedColorToThemeColor(s.backgroundColor);
  if (highlight) {
    children.push(`<a:highlight>${colorChildXml(highlight)}</a:highlight>`);
  }
  // underlineColor → <a:uFill>. Per CT_TextCharacterProperties child order,
  // uLn and uFill precede the typeface children, so push them before <a:latin>.
  if (s.underline && underlineWidth) children.push(`<a:uLn w="${ptToEmu(underlineWidth)}"/>`);
  const uFill = s.underline ? textFillXml(s.underlineColor, resolvePicture) : '';
  if (uFill) children.push(`<a:uFill>${uFill}</a:uFill>`);
  if (s.fontFamily) {
    children.push(`<a:latin typeface="${escapeXmlAttr(s.fontFamily)}"/>`);
  }
  // One family paints every script here, but not in PowerPoint, which would
  // take the theme's face for the others: name it wherever the text needs it.
  const pieces = drawnPieces(text, { eaFontFamily: 'ea', csFontFamily: 'cs' }) ?? [];
  for (const [slot, own] of [['ea', s.eaFontFamily], ['cs', s.csFontFamily]] as const) {
    const face = own ?? (pieces.some((p) => p.family === slot) ? s.fontFamily : undefined);
    if (face) children.push(`<a:${slot} typeface="${escapeXmlAttr(face)}"/>`);
  }
  const color = storedColorToThemeColor(s.color);
  const ownColor = !!color && !(color.kind === 'role' && color.role === 'hyperlink');
  children.push(hlinkClickXml(s.href, resolveHyperlinkRId, 'hlinkClick', s.hrefSound, ownColor));
  children.push(hlinkClickXml(s.hoverHref, resolveHyperlinkRId, 'hlinkMouseOver', s.hoverSound));
  const inner = children.join('');
  return attrs.length || inner
    ? `<a:rPr${attrs.length ? ' ' + attrs.join(' ') : ''}>${inner}</a:rPr>`
    : `<a:rPr/>`;
}

/** The fill of a run: its color, or the gradient, pattern or picture that stands for. */
function textFillXml(color: StoredColor | undefined, resolvePicture?: PictureResolver): string {
  const solid = storedColorToThemeColor(color);
  if (!solid) return '';
  const kind = readPaint(color as Fill)?.kind;
  if (kind === 'gradient' || kind === 'pattern') return fillXml(color as Fill);
  if (readPicture(color)) return areaFillXml(color as Fill, resolvePicture);
  return `<a:solidFill>${colorChildXml(solid)}</a:solidFill>`;
}

const ptToEmu = (pt: number): number => Math.round((Number(pt) || 0) * 12_700);

const withoutPaint = ({ paint: _, ...color }: PaintedColor): StoredColor => color;

function effectsLineXml(effects: TextEffects | undefined): string {
  const { color, width } = effects?.outline ?? {};
  // A line takes no picture.
  const fill = textFillXml(readPicture(color) ? withoutPaint(color as PaintedColor) : color);
  return width && fill ? `<a:ln w="${ptToEmu(width)}">${fill}</a:ln>` : '';
}

/** `<a:effectLst>`, in the order the schema has them. */
function effectsListXml(effects: TextEffects | undefined): string {
  let xml = '';
  const glow = storedColorToThemeColor(effects?.glow?.color);
  if (effects?.glow && glow) {
    xml += `<a:glow rad="${ptToEmu(effects.glow.radius)}">${colorChildXml(glow)}</a:glow>`;
  }
  // `rotWithShape` absent means it turns with the text, as we paint it.
  xml += shadeXml('innerShdw', effects?.innerShadow) + shadeXml('outerShdw', effects?.shadow);
  if (effects?.reflection) xml += reflectionXml({ ...effects.reflection, rotWithShape: false }, ptToEmu);
  if (effects?.softEdge) xml += `<a:softEdge rad="${ptToEmu(effects.softEdge.radius)}"/>`;
  return xml && `<a:effectLst>${xml}</a:effectLst>`;
}

function shadeXml(name: 'innerShdw' | 'outerShdw', shadow: TextEffects['shadow']): string {
  const color = storedColorToThemeColor(shadow?.color);
  if (!shadow || !color) return '';
  const { blur, dx, dy } = shadow;
  const degrees = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  return (
    `<a:${name} blurRad="${ptToEmu(blur)}" dist="${ptToEmu(Math.hypot(dx, dy))}"` +
    ` dir="${Math.round(degrees * 60_000) % 21_600_000}">${colorChildXml(color)}</a:${name}>`
  );
}
