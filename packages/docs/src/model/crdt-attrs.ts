/**
 * Yorkie Tree attribute codec for block-level style.
 *
 * The docs body is a Yorkie `Tree` CRDT whose element nodes carry a flat
 * `Record<string, string>` of attributes. Two writers encode it — the editor's
 * `YorkieDocStore` (`packages/frontend/src/app/docs/yorkie-doc-store.ts`) and
 * the backend's `docs-tree.ts` (the v1 content REST endpoint) — and either
 * one's output must be readable by the other's reader. That contract used to
 * be maintained by copy-paste; it lives here instead so there is exactly one
 * encoding of a block style on the wire.
 *
 * Pure data-model code: no DOM, no Yorkie import. Exported from both the
 * browser (`src/index.ts`) and Node (`src/node.ts`) entries.
 */
import type { CellLayout, TableRow } from './types.js';
import {
  DEFAULT_BLOCK_STYLE,
  DEFAULT_HEADER_MARGIN_FROM_EDGE,
  normalizeBlockStyle,
  type BlockMarker,
  type BlockStyle,
} from './types.js';
import { defaultColorResolver } from './color.js';
import { normalizeListLevel } from './list-level.js';
import { normalizeRowHeight } from './row-height.js';
import { isListNumbering, normalizeListStart } from './list-numbering.js';
import { parseTabStops, readDefaultTab, serializeTabStops } from './tab-stops.js';
import { normalizeFontSize, normalizeLineHeight, normalizeLineHeightPt, normalizeSpaceSqueeze } from './numeric-attrs.js';

/** The alignments a block style may carry. Mirrors `BlockStyle['alignment']`. */
export const BLOCK_ALIGNMENTS: ReadonlyArray<NonNullable<BlockStyle['alignment']>> =
  ['left', 'center', 'right', 'justify'];

/**
 * Narrow an untrusted value to a paintable alignment. Anything else (a legacy
 * attribute, a hand-edited CRDT, the literal string `"undefined"` an older
 * serializer could persist) is not an alignment the layout engine can honor.
 */
export function isBlockAlignment(
  value: unknown,
): value is NonNullable<BlockStyle['alignment']> {
  return (
    typeof value === 'string' &&
    (BLOCK_ALIGNMENTS as ReadonlyArray<string>).includes(value)
  );
}

/** Narrow an untrusted value to a `BlockStyle.pageOrientation`. */
export function isPageOrientation(value: unknown): value is NonNullable<BlockStyle['pageOrientation']> {
  return value === 'portrait' || value === 'landscape';
}

/** The numeric block-style fields persisted as Tree attributes. */
export const BLOCK_STYLE_NUMERIC_FIELDS = [
  'lineHeight',
  'lineHeightPt',
  'minLineHeightPt',
  'marginTop',
  'marginBottom',
  'textIndent',
  'marginLeft',
  'marginRight',
  'markFontSize',
  'defaultTab',
  'pageTop',
  'pageBottom',
  'pageLeft',
  'pageRight',
  'spaceSqueeze',
] as const;

/** A stored or pasted `TableData.cellLayout`; `undefined` for one not known here. */
export function parseCellLayout(raw: unknown): CellLayout | undefined {
  return raw === 'hwp' || raw === 'word' ? raw : undefined;
}

/** `TableData.anchorHeight` as stored or pasted, to spread into a table; nothing for one that is no height. */
export function parseAnchorHeight(raw: unknown): { anchorHeight?: number } {
  const anchorHeight = typeof raw === 'string' || typeof raw === 'number' ? normalizeRowHeight(Number(raw)) : undefined;
  return anchorHeight === undefined ? {} : { anchorHeight };
}

/** The on/off block-style fields persisted as Tree attributes; absent is off, and only for `hangulWidths` more than `0`. */
export const BLOCK_STYLE_FLAGS = [
  'breakCjk', 'breakLatin', 'keepWords', 'hangPunct', 'namedFontLines', 'halfEmSpaces', 'shrinkSpaces', 'hangulWidths', 'oneLine', 'wordTabs', 'spacingOverflow', 'hideAtPageTop', 'widowControl', 'keepNext', 'keepLines',
] as const;

/** The on/off fields of a table row, on its `row` node; absent is off. */
export const TABLE_ROW_FLAGS = ['cantSplit', 'repeatHeader', 'exactHeight'] as const;

/** Encode a row's flags as Tree attributes. */
export function serializeRowFlags(row: Partial<TableRow>): Record<string, string> {
  const attrs: Record<string, string> = {};
  for (const flag of TABLE_ROW_FLAGS) if (row[flag] === true) attrs[flag] = 'true';
  return attrs;
}

/** The flags set among a `row` node's attributes, or with `on` = `true`, on a row of the model. */
export function parseRowFlags(
  raw: Record<string, unknown>,
  on: true | 'true' = 'true',
): Pick<TableRow, (typeof TABLE_ROW_FLAGS)[number]> {
  const flags: ReturnType<typeof parseRowFlags> = {};
  for (const flag of TABLE_ROW_FLAGS) if (raw[flag] === on) flags[flag] = true;
  return flags;
}

/**
 * The three style-owned spacing fields and the boolean attribute that records
 * whether the paragraph authored each one (see `BlockStyle`). Key and attribute
 * name are deliberately identical, so the model field and the wire attribute
 * cannot drift apart.
 *
 * **Three attributes rather than one packed key.** `Tree.styleByPath` is
 * per-attribute LWW, so a single `authoredSpacing="marginTop,lineHeight"` would
 * lose one peer's marker when two peers author different fields on the same
 * paragraph concurrently. One key would be defensible today — the docs UI has
 * no space-before/space-after control, so only `lineHeight` is ever authored
 * interactively — but "that case is unreachable from the UI" is exactly the
 * argument that produced the bug this marker exists to fix. Three keys need no
 * such argument and the codec derives them from this one table.
 */
export const AUTHORED_SPACING_ATTRS = {
  marginTop: 'authoredMarginTop',
  marginBottom: 'authoredMarginBottom',
  lineHeight: 'authoredLineHeight',
} as const;

/** The `BlockStyle` marker keys, in the order of the fields they describe. */
export const AUTHORED_SPACING_FIELDS = Object.values(
  AUTHORED_SPACING_ATTRS,
) as ReadonlyArray<'authoredMarginTop' | 'authoredMarginBottom' | 'authoredLineHeight'>;

/** Whether `kind` is one the word processor keeps; the others are for presentations. */
export function isDocumentJustifyKind(kind: unknown): kind is 'distribute' | 'divide' {
  return kind === 'distribute' || kind === 'divide';
}

/**
 * Encode a block style as Tree attributes.
 *
 * `BlockStyle` is a full shape in the model but a *partial* on the wire: the
 * v1 content PUT API accepts `style: {}`, and older documents predate fields
 * added since. Writing an absent field unconditionally would persist
 * `alignment: undefined` and the literal string `"undefined"` for every
 * number, which the reader turns into `NaN` and the layout engine turns into
 * an unrenderable block. So each attribute is emitted only when it carries a
 * value the reader can invert: an alignment the renderer knows, and a finite
 * number for the geometry. Anything omitted falls back to
 * `DEFAULT_BLOCK_STYLE` on read, which is what an unspecified field means.
 */
export function serializeBlockStyleAttrs(
  style: Partial<BlockStyle> | undefined,
): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (isBlockAlignment(style?.alignment)) attrs.alignment = style.alignment;
  for (const field of BLOCK_STYLE_NUMERIC_FIELDS) {
    const raw = style?.[field];
    if (raw === undefined || raw === null) continue;
    const value = Number(raw);
    if (Number.isFinite(value)) attrs[field] = String(value);
  }
  // Empty clears it: attributes merge.
  if (isPageOrientation(style?.pageOrientation)) attrs.pageOrientation = style.pageOrientation;
  else if (style && 'pageOrientation' in style) attrs.pageOrientation = '';
  // Empty clears it: attributes merge.
  if (isDocumentJustifyKind(style?.justifyKind)) attrs.justifyKind = style.justifyKind;
  else if (style && 'justifyKind' in style) attrs.justifyKind = '';
  const tabStops = serializeTabStops(style?.tabStops);
  if (tabStops !== undefined) attrs.tabStops = tabStops;
  // Authored-spacing markers. An absent marker emits nothing — absence is the
  // legacy "no information" state and must stay distinguishable from `false`.
  //
  // `false` is emitted as the literal `"0"` rather than by *omitting* the
  // attribute, because `Tree.styleByPath` merges and does not replace: a clear
  // that worked by omission would need a matching `removeStyleByPath` at every
  // CRDT write site (three today — `setBlockType`'s `toRemove`,
  // `writeStylesAndRematerialize`'s `edits`, and `splitBlock`'s `afterAttrs` —
  // and every future one), and a writer that forgot would silently resurrect
  // the marker. Riding this serializer, which every writer already calls, makes
  // the clear impossible to forget. Cost: a materialized block carries three
  // redundant `"0"` attributes.
  // The flags share the encoding, and so the way to clear one.
  for (const field of [...AUTHORED_SPACING_FIELDS, ...BLOCK_STYLE_FLAGS]) {
    const raw = style?.[field];
    if (raw === undefined || raw === null) continue;
    attrs[field] = raw ? '1' : '0';
  }
  return attrs;
}

/**
 * Invert `serializeBlockStyleAttrs`.
 *
 * An attribute the writer above would never emit — a non-finite number, an
 * alignment outside {@link BLOCK_ALIGNMENTS} — reads as the default rather
 * than reaching the layout engine: `normalizeBlockStyle` is a bare spread and
 * would keep whatever it is handed. That keeps the v1 REST endpoint's `GET` →
 * `PUT` identity intact: a `GET` never emits a value this reader drops, so
 * putting a body back unchanged changes nothing.
 *
 * The write validator is *not* the exact inverse of this reader, and the
 * difference is `lineHeight`: `assertValidBlockStyle`
 * (`api/v1/docs-content.controller.ts`) accepts any finite number, while the
 * band below admits only `(0, MAX_LINE_HEIGHT]`. So a `PUT` of
 * `lineHeight: 1e9` is accepted and then read *clamped* to
 * `MAX_LINE_HEIGHT`, and one of `0` or `-2` is accepted and then read as
 * absent — a `GET` after either does not echo what was `PUT`. Deliberately
 * not reconciled at the writer: that one validator also guards *slides* text-body
 * blocks, which are persisted as plain JSON and never pass through this
 * codec, so rejecting the value there would refuse a paragraph the slides
 * renderer honours. Read-side banding is the narrower half.
 */
export function parseBlockStyleAttrs(
  attrs: Record<string, string> | undefined,
): BlockStyle {
  if (!attrs) return { ...DEFAULT_BLOCK_STYLE };
  const partial: Partial<BlockStyle> = {};
  if (isBlockAlignment(attrs.alignment)) partial.alignment = attrs.alignment;
  if (isDocumentJustifyKind(attrs.justifyKind)) partial.justifyKind = attrs.justifyKind;
  if (isPageOrientation(attrs.pageOrientation)) partial.pageOrientation = attrs.pageOrientation;
  for (const field of BLOCK_STYLE_NUMERIC_FIELDS) {
    if (!(field in attrs)) continue;
    const value = Number(attrs[field]);
    if (Number.isFinite(value)) partial[field] = value;
  }
  // `lineHeight` needs more than finiteness, because it is a *multiplier*
  // rather than an offset: it scales every font size in the paragraph into a
  // line height, a table cell's line heights are summed into the row height,
  // and the paginator splits an oversized row one page per loop iteration. A
  // finite `1e9` here is the same million-page allocation a poisoned
  // `rowHeights` entry produces, so it is clamped to `MAX_LINE_HEIGHT` — large
  // still renders large. A non-finite or non-positive multiple is nothing to
  // clamp towards, so it is dropped and the block falls back to its resolved
  // default spacing. *Which* default is decided by the other peer-writable
  // attribute read below, not by this one: `effectiveBlockSpacing` consults
  // the named style only while the spacing reads as inherited, and
  // `authoredLineHeight === '1'` makes it read as authored — so a dropped
  // multiple on a marked block resolves the hardcoded
  // `DEFAULT_BLOCK_STYLE.lineHeight` (1.5) and the named style is never
  // consulted. See `normalizeLineHeight`.
  if (partial.lineHeight !== undefined) {
    const banded = normalizeLineHeight(partial.lineHeight);
    if (banded === undefined) delete partial.lineHeight;
    else partial.lineHeight = banded;
  }
  for (const [field, read] of [['markFontSize', normalizeFontSize], ['defaultTab', readDefaultTab], ['spaceSqueeze', normalizeSpaceSqueeze]] as const) {
    if (partial[field] === undefined) continue;
    const banded = read(partial[field]);
    if (banded === undefined) delete partial[field];
    else partial[field] = banded;
  }
  if (attrs.tabStops) {
    const tabStops = parseTabStops(attrs.tabStops);
    if (tabStops) partial.tabStops = tabStops;
  }
  // A stored `0` is a cleared pitch and reads as absent.
  for (const field of ['lineHeightPt', 'minLineHeightPt'] as const) {
    if (partial[field] === undefined) continue;
    const banded = normalizeLineHeightPt(partial[field]);
    if (banded === undefined) delete partial[field];
    else partial[field] = banded;
  }
  // An absent marker attribute stays `undefined` on the model (the legacy "no
  // information" state); anything present is read as a boolean, so a
  // hand-edited `"true"`/`""` degrades to `false` — "the style supplies it" —
  // rather than reaching layout as a non-boolean. `normalizeBlockStyle` is a
  // bare spread over `DEFAULT_BLOCK_STYLE`, which carries no marker keys, so a
  // parsed `false` survives and an absent one stays absent.
  for (const field of AUTHORED_SPACING_FIELDS) {
    if (!(field in attrs)) continue;
    partial[field] = attrs[field] === '1';
  }
  for (const field of BLOCK_STYLE_FLAGS) {
    if (attrs[field] === '1') partial[field] = true;
  }
  // The one flag whose `false` says something.
  if (attrs.hangulWidths === '0') partial.hangulWidths = false;
  return normalizeBlockStyle(partial);
}

/** A bullet is one character; the room is for a joined emoji. */
const MAX_MARKER_CHAR_LENGTH = 16;

/**
 * Encode `Block.marker` as `marker.*` attributes, one per field so peers
 * changing different fields do not overwrite each other. A colour is stored
 * as the plain string every docs colour is; one bound to a slide theme has no
 * meaning in a document and is left out, as it is for runs.
 */
export function serializeMarkerAttrs(marker: BlockMarker | undefined): Record<string, string> {
  const attrs: Record<string, string> = {};
  if (!marker) return attrs;
  const set = (key: string, value: unknown) => {
    if (value !== undefined && value !== null && value !== '') attrs[key] = String(value);
  };
  const color = marker.color ? defaultColorResolver(marker.color) : undefined;
  set('marker.fontFamily', marker.fontFamily);
  set('marker.fontSize', normalizeFontSize(marker.fontSize));
  if (typeof color === 'string') set('marker.color', color);
  set('marker.char', marker.char);
  set('marker.marginLevel', marker.marginLevel);
  set('marker.numbering', marker.numbering);
  set('marker.startAt', marker.startAt);
  set('marker.sizeShare', marker.sizeShare);
  set('marker.textRoom', marker.textRoom);
  return attrs;
}

/** Every attribute {@link serializeMarkerAttrs} may write. */
export const MARKER_ATTRS: readonly string[] = [
  'marker.fontFamily', 'marker.fontSize', 'marker.color', 'marker.char', 'marker.marginLevel',
  'marker.numbering', 'marker.startAt', 'marker.sizeShare', 'marker.textRoom',
];

/**
 * Invert {@link serializeMarkerAttrs}, banding like the block's own
 * `fontSize` and `listLevel`. A block without the attributes has no marker.
 */
export function parseMarkerAttrs(
  attrs: Record<string, string> | undefined,
): BlockMarker | undefined {
  if (!attrs) return undefined;
  const marker: BlockMarker = {};
  if (attrs['marker.fontFamily']) marker.fontFamily = attrs['marker.fontFamily'];
  const fontSize = normalizeFontSize(Number(attrs['marker.fontSize']));
  if (fontSize !== undefined) marker.fontSize = fontSize;
  if (attrs['marker.color']) marker.color = attrs['marker.color'];
  const char = attrs['marker.char'];
  if (char && char.length <= MAX_MARKER_CHAR_LENGTH) marker.char = char;
  const level = attrs['marker.marginLevel'];
  // Its presence alone changes the list's geometry, so junk is dropped, not
  // read as level 0.
  if (level && Number.isFinite(Number(level))) marker.marginLevel = normalizeListLevel(Number(level));
  const numbering = attrs['marker.numbering'];
  if (isListNumbering(numbering)) marker.numbering = numbering;
  if (attrs['marker.startAt']) marker.startAt = normalizeListStart(Number(attrs['marker.startAt']));
  const share = Number(attrs['marker.sizeShare']);
  if (share > 0 && Number.isFinite(share)) marker.sizeShare = share;
  const textRoom = Number(attrs['marker.textRoom']);
  if (textRoom > 0 && Number.isFinite(textRoom)) marker.textRoom = textRoom;
  return Object.keys(marker).length > 0 ? marker : undefined;
}

/**
 * Same contract as {@link serializeBlockStyleAttrs} for the header/footer
 * `marginFromEdge` attribute: it is optional on the wire
 * (`{ header: { blocks: [] } }` is a valid PUT body), and writing it
 * unconditionally would persist the literal string `"undefined"` that the
 * reader below turns into `NaN` — an unrenderable header offset.
 */
export function serializeMarginFromEdgeAttrs(
  marginFromEdge: number | undefined,
): Record<string, string> {
  if (marginFromEdge === undefined || marginFromEdge === null) return {};
  const value = Number(marginFromEdge);
  return Number.isFinite(value) ? { marginFromEdge: String(value) } : {};
}

/**
 * Invert `serializeMarginFromEdgeAttrs`. A non-finite attribute (a legacy
 * document written before the guard above, a hand-edited CRDT) reads as
 * `DEFAULT_HEADER_MARGIN_FROM_EDGE` rather than poisoning the header layout
 * with `NaN`.
 */
export function parseMarginFromEdgeAttr(value: string | undefined): number {
  if (value === undefined) return DEFAULT_HEADER_MARGIN_FROM_EDGE;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : DEFAULT_HEADER_MARGIN_FROM_EDGE;
}
