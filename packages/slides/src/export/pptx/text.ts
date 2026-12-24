import type { Block, BlockMarker, Inline } from '@wafflebase/docs';
import type { StoredColor } from '@wafflebase/docs';
import {
  authoredMarginLeft,
  normalizeLineHeightPt,
  normalizeListLevel,
  toRgbHexColor,
} from '@wafflebase/docs';
import type { TextBody, TextDirection } from '../../model/element.js';
import type { ColorRole, ThemeColor } from '../../model/theme.js';
import { escapeXmlText, escapeXmlAttr } from './xml.js';
import { PPTX_SINGLE_LINE_HEIGHT } from '../../import/pptx/text.js';
import { pxToEmu, ptToHundredths } from './units.js';
import { ROLE_TO_SCHEME, colorChildXml } from './color.js';

/**
 * Resolve a run's `href` to a slide-local relationship ID for an
 * `<a:hlinkClick r:id>`, or `undefined` to drop the hyperlink (unsafe
 * scheme, or the caller — e.g. notes — has no relationship part to add
 * to). The orchestrator supplies a closure over the slide's `.rels`.
 */
export type HyperlinkRIdResolver = (href: string) => string;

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
 */
export function textBodyToXml(
  body: TextBody,
  tag: 'a:txBody' | 'p:txBody' = 'a:txBody',
  resolveHyperlinkRId?: HyperlinkRIdResolver,
): string {
  const paras = body.blocks
    .map((block) => blockToXml(block, resolveHyperlinkRId))
    .join('');
  return `<${tag}>${bodyPrXml(body)}${paras || '<a:p/>'}</${tag}>`;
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

function bodyPrXml({ autofit, verticalAnchor: anchor, inset, direction, wrap }: TextBody): string {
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
        ? '<a:normAutofit/>'
        : '<a:spAutoFit/>';
  const vertAttr = textDirectionAttr(direction);
  const wrapAttr = wrap === 'none' ? ' wrap="none"' : '';
  return `<a:bodyPr${vertAttr}${wrapAttr}${insetAttrs}${anchorAttr}>${fit}</a:bodyPr>`;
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
): string {
  const algn = ALGN.get(block.style.alignment) ?? 'l';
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
  // in OOXML. An exact pitch replaces it as <a:spcPts>.
  const exactPt = normalizeLineHeightPt(block.style.lineHeightPt);
  const lnSpc = exactPt !== undefined
    ? `<a:lnSpc><a:spcPts val="${Math.round(exactPt * 100)}"/></a:lnSpc>`
    : block.style.lineHeight != null
      ? `<a:lnSpc><a:spcPct val="${Math.round((block.style.lineHeight / PPTX_SINGLE_LINE_HEIGHT) * 100_000)}"/></a:lnSpc>`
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
  if (block.listKind === 'ordered') buType = '<a:buAutoNum type="arabicPeriod"/>';
  else if (block.listKind === 'unordered') {
    const char = typeof block.marker?.char === 'string' ? block.marker.char : '';
    buType = `<a:buChar char="${escapeXmlAttr(char || '•')}"/>`;
  }

  const pPr = `<a:pPr algn="${algn}"${lvl}${marLAttr}${indentAttr}>${lnSpc}${spcBef}${spcAft}${markerXml}${buType}</a:pPr>`;
  const runs = block.inlines
    .map((inline) => runToXml(inline, resolveHyperlinkRId))
    .join('');
  return `<a:p>${pPr}${runs}</a:p>`;
}

/**
 * Emit bullet marker styling children for `<a:pPr>`.
 *
 * OOXML pPr child order for bullet style: buClr → buSzPts → buFont.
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

function runToXml(
  inline: Inline,
  resolveHyperlinkRId?: HyperlinkRIdResolver,
): string {
  const rPr = rPrXml(inline.style, resolveHyperlinkRId);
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

// Schemes that execute code or read local resources — never propagated
// into an exported deck even if present in the model (defense-in-depth).
const UNSAFE_HREF_SCHEMES = new Set(['javascript', 'data', 'vbscript', 'file']);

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

/**
 * Whether an `href` should be written as an `<a:hlinkClick>` **external**
 * relationship. Export semantics deliberately differ from the importer's
 * `isSafeHref` (`src/import/pptx/text.ts`), which is why this is not a
 * shared allowlist:
 *   - **Requires an explicit scheme.** A scheme-less / relative / fragment
 *     target (`www.example.com`, `#slide2`) would be written as a
 *     `TargetMode="External"` relative file path and resolve to a broken
 *     link in PowerPoint, so it is dropped rather than exported wrong.
 *     (The importer accepts these because they resolve under the web app's
 *     own origin — a meaning that does not survive into a `.pptx`.)
 *   - **Blocks executable / local schemes** (`javascript:`, `data:`,
 *     `vbscript:`, `file:`).
 *   - **Passes every other scheme** (`http(s)`, `mailto`, `tel`, `sms`,
 *     `ftp`, …) — all legitimate external hyperlink targets that the
 *     import-side allowlist would have silently dropped.
 */
function isExportableHref(target: string): boolean {
  const m = /^([a-z][a-z0-9+.-]*):/i.exec(target);
  if (!m) return false; // scheme-less / relative / fragment
  return !UNSAFE_HREF_SCHEMES.has(m[1].toLowerCase());
}

/** Build the `<a:rPr>` node for a run/break from an inline style. */
function rPrXml(
  s: Inline['style'],
  resolveHyperlinkRId?: HyperlinkRIdResolver,
): string {
  const attrs: string[] = [];
  if (s.bold) attrs.push('b="1"');
  if (s.italic) attrs.push('i="1"');
  if (s.underline) attrs.push(`u="${UNDERLINE_STYLE_TO_U.get(s.underlineStyle ?? 'single') ?? 'sng'}"`);
  if (s.strikethrough) {
    attrs.push(s.strikeStyle === 'double' ? 'strike="dblStrike"' : 'strike="sngStrike"');
  }
  if (s.caps === 'all' || s.caps === 'small') attrs.push(`cap="${s.caps}"`);
  // baseline — inverse of the importer's sign test (baseline > 0 →
  // superscript, < 0 → subscript). PPTX stores 1000ths of a percent;
  // 30000 / -25000 match PowerPoint's default super/subscript offsets.
  if (s.superscript) attrs.push('baseline="30000"');
  else if (s.subscript) attrs.push('baseline="-25000"');
  if (s.fontSize != null) attrs.push(`sz="${ptToHundredths(s.fontSize)}"`);
  // Letter spacing → `@spc` (points → hundredths of a point; may be negative).
  if (s.letterSpacing) attrs.push(`spc="${Math.round(s.letterSpacing * 100)}"`);
  const children: string[] = [];
  const fill = storedColorToThemeColor(s.color);
  if (fill) {
    children.push(`<a:solidFill>${colorChildXml(fill)}</a:solidFill>`);
  }
  // backgroundColor → <a:highlight> — importer reads parseColorFromContainer(highlight, clrMap)
  // → style.backgroundColor. Use the same colorChildXml bridge already used for style.color.
  const highlight = storedColorToThemeColor(s.backgroundColor);
  if (highlight) {
    children.push(`<a:highlight>${colorChildXml(highlight)}</a:highlight>`);
  }
  // underlineColor → <a:uFill>. Per CT_TextCharacterProperties child order,
  // uFill precedes the typeface children, so push it before <a:latin>.
  const uFill = s.underline ? storedColorToThemeColor(s.underlineColor) : undefined;
  if (uFill) {
    children.push(
      `<a:uFill><a:solidFill>${colorChildXml(uFill)}</a:solidFill></a:uFill>`,
    );
  }
  if (s.fontFamily) {
    children.push(`<a:latin typeface="${escapeXmlAttr(s.fontFamily)}"/>`);
  }
  // Hyperlink → <a:hlinkClick r:id>. Per CT_TextCharacterProperties child
  // order, hlinkClick follows the typeface children, so push it last. Only
  // emitted when the caller supplies a resolver (which registers the
  // slide-local external relationship) AND the scheme is safe — otherwise
  // the href stays in the model but no node is written, avoiding an invalid
  // empty r:id and matching the importer's safe-scheme policy.
  if (s.href && resolveHyperlinkRId && isExportableHref(s.href)) {
    const rId = resolveHyperlinkRId(s.href);
    children.push(`<a:hlinkClick r:id="${escapeXmlAttr(rId)}"/>`);
  }
  return attrs.length || children.length
    ? `<a:rPr${attrs.length ? ' ' + attrs.join(' ') : ''}>${children.join('')}</a:rPr>`
    : `<a:rPr/>`;
}
