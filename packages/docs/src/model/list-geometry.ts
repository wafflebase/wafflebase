/**
 * Where a list item's marker and text sit, and what its marker says.
 *
 * Shared by every layout, painter, caret and exporter so the gutter the text
 * is laid out with is the gutter the marker is drawn in.
 */
import { splitFontFace } from './font-face.js';
import { LIST_INDENT_PX, UNORDERED_MARKERS, type Block } from './types.js';
import { normalizeListLevel } from './list-level.js';
import { normalizeFontSize } from './numeric-attrs.js';

const PX_PER_PT = 96 / 72;
const DEFAULT_FONT_PT = 11;

/** Marker size over text size (`BlockMarker.sizeShare`), bounded; 1 when unset. */
export function markerShare(block: Block): number {
  const share = block.marker?.sizeShare;
  return typeof share === 'number' && share > 0 ? Math.min(4, Math.max(0.25, share)) : 1;
}

/**
 * Size of a list item's marker, in points: its own, or its share of the
 * item's text.
 */
export function markerFontSize(block: Block, defaultPt = DEFAULT_FONT_PT): number {
  return block.marker?.fontSize ?? (block.inlines?.[0]?.style.fontSize ?? defaultPt) * markerShare(block);
}

/**
 * One level of the built-in indent of a list in a presentation, in em: 36px at
 * the 11pt Docs writes in, and room for "10.".
 */
const LIST_INDENT_EM = 2.4;

/** A symbol, so that no stored or pasted block can carry one. */
const INDENT_STEP = Symbol('listIndentStep');
type SteppedBlock = Block & { [INDENT_STEP]?: number };

/** One level of a list item's built-in indent, in px. */
export function listIndentStep(block: Block): number {
  return (block as SteppedBlock)[INDENT_STEP] ?? LIST_INDENT_PX;
}

/** Whether a list item takes the built-in indent, not margins of its own. */
function hasBuiltInIndent(block: Block): boolean {
  return block.type === 'list-item' && typeof block.marker?.marginLevel !== 'number';
}

/**
 * `blocks` with the built-in indent of each list grown to its text. A marker is
 * as large as its text, and at the sizes of a slide 36px does not hold it. A
 * list takes one step for all its items, that of its largest marker, so items
 * of one level line up and a smaller nested item stays inside its parent.
 * Goes after any scaling of the text. Docs does not do this.
 */
export function withListIndentSteps(blocks: Block[]): Block[] {
  let out = blocks;
  for (let start = 0; start < blocks.length; start++) {
    let end = start;
    let step = LIST_INDENT_PX;
    for (; end < blocks.length && hasBuiltInIndent(blocks[end]); end++) {
      // Stored content may hold anything for a size.
      const pt = normalizeFontSize(markerFontSize(blocks[end])) ?? DEFAULT_FONT_PT;
      step = Math.max(step, LIST_INDENT_EM * pt * PX_PER_PT);
    }
    for (; start < end; start++) {
      if (listIndentStep(blocks[start]) === step) continue;
      if (out === blocks) out = [...blocks];
      const stepped: SteppedBlock = { ...blocks[start], [INDENT_STEP]: step };
      out[start] = stepped;
    }
  }
  return out;
}

/**
 * How far a block whose margins were authored (`BlockMarker.marginLevel`) has
 * been moved since by indent / outdent, in px. `undefined` when the block
 * takes the built-in list indent instead.
 */
function authoredShift(block: Block): number | undefined {
  const authored = block.marker?.marginLevel;
  if (block.type !== 'list-item' || typeof authored !== 'number') return undefined;
  return LIST_INDENT_PX * (normalizeListLevel(block.listLevel) - normalizeListLevel(authored));
}

/**
 * The left margin and first-line indent a block's *text* is laid out with.
 *
 * - Not a list item: its own style.
 * - List item: its own margin plus one {@link listIndentStep} per level.
 * - List item with authored margins (`BlockMarker.marginLevel`): the margin
 *   alone. The negative indent places the marker, so the first line starts at
 *   the margin like every other line, or `BlockMarker.textRoom` after the
 *   marker. An indent that leaves no gutter puts the text one em after it.
 */
export function blockTextIndents(block: Block): { marginLeft: number; textIndent: number } {
  const marginLeft = block.style.marginLeft ?? 0;
  const textIndent = block.style.textIndent ?? 0;
  if (block.type !== 'list-item') return { marginLeft, textIndent };
  const shift = authoredShift(block);
  if (shift === undefined) {
    return {
      marginLeft: marginLeft + listIndentStep(block) * (normalizeListLevel(block.listLevel) + 1),
      textIndent,
    };
  }
  const em = markerFontSize(block) * PX_PER_PT;
  const room = block.marker?.textRoom;
  const hanging = typeof room === 'number' && room > 0 ? textIndent + Math.min(room, 4) * em : 0;
  return {
    marginLeft: Math.max(0, marginLeft + shift),
    textIndent: textIndent < 0 ? hanging : textIndent + em,
  };
}

/** Where an empty line's caret goes: where the text typed there will start. */
export function emptyLineCaretX(block: Block): number {
  const { marginLeft, textIndent } = blockTextIndents(block);
  return block.type === 'list-item' ? marginLeft + textIndent : marginLeft;
}

/** `block` with {@link blockTextIndents} written into its style. */
export function withTextIndents(block: Block): Block {
  if (block.type !== 'list-item') return block;
  return { ...block, style: { ...block.style, ...blockTextIndents(block) } };
}

/**
 * The left margin a list item's own style would need to look the same at its
 * current level — what an exporter writes for a block that was indented after
 * its margins were authored.
 */
export function authoredMarginLeft(block: Block): number {
  const shift = authoredShift(block) ?? 0;
  return Math.max(0, (block.style.marginLeft ?? 0) + shift);
}

/**
 * Room between the left edges of an authored marker and of its text, in px.
 * `undefined` for a list with the built-in indent.
 */
export function markerRoom(block: Block): number | undefined {
  if (authoredShift(block) === undefined) return undefined;
  return blockTextIndents(block).textIndent - (block.style.textIndent ?? 0);
}

/**
 * X of a list item's marker, relative to the block's left edge. `firstRunX` is
 * where alignment put the first line's text: an authored marker keeps its
 * distance to it, so it follows centred and right-aligned text. `pushed` is
 * how far the marker moved that text (`LayoutLine.markerShift`).
 */
export function listMarkerX(block: Block, firstRunX?: number, pushed = 0): number {
  const room = markerRoom(block);
  if (room === undefined) {
    // 14px into a step of 36.
    return listIndentStep(block) * (normalizeListLevel(block.listLevel) + 7 / 18);
  }
  const text = blockTextIndents(block);
  return (firstRunX ?? text.marginLeft + text.textIndent + pushed) - pushed - room;
}

/**
 * Whether an empty item's marker is hidden: its line is pinned to an exact
 * pitch that shows next to nothing of a glyph. Word cuts text to such a line;
 * we only do it where no text of the author's is lost.
 */
export function isMarkerCollapsed(block: Block): boolean {
  const pitch = block.style?.lineHeightPt;
  return typeof pitch === 'number' && pitch > 0 && pitch < markerFontSize(block) / 4
    && !block.inlines?.some((inline) => inline.text !== '');
}

/** A list item without any text, which PowerPoint neither marks nor counts. */
export function isEmptyListItem(block: Block): boolean {
  return block.type === 'list-item' && !block.inlines?.some((inline) => inline.text !== '');
}

/**
 * Bullets authored in a symbol font are code points of that font, not of
 * Unicode: `§` in Wingdings is a small square. The common ones, mapped to the
 * characters they look like so they survive a fallback face.
 */
const SYMBOL_BULLETS = new Map<string, Map<string, string>>([
  ['wingdings', new Map([
    ['§', '▪'], ['l', '●'], ['n', '■'], ['q', '❑'], ['u', '◆'], ['v', '❖'],
    ['w', '⬥'], ['Ø', '➢'], ['à', '→'], ['ü', '✓'], ['o', '□'], ['\u00A8', '◻'],
  ])],
  ['symbol', new Map([['·', '•']])],
]);

/**
 * The text of a list item's marker. `orderedLabel` is the number
 * `computeListCounters` gave it.
 */
export function listMarkerText(block: Block, orderedLabel?: string): string {
  if (block.listKind !== 'unordered') return orderedLabel ?? '1.';
  const char = block.marker?.char;
  if (typeof char === 'string' && char !== '') {
    const font = splitFontFace(block.marker?.fontFamily ?? '').family.toLowerCase();
    // Office also stores symbol-font characters at U+F000 + code.
    const code = char.charCodeAt(0);
    const plain = code >= 0xf000 && code <= 0xf0ff ? String.fromCharCode(code - 0xf000) : char;
    return SYMBOL_BULLETS.get(font)?.get(plain) ?? char;
  }
  return UNORDERED_MARKERS[normalizeListLevel(block.listLevel) % UNORDERED_MARKERS.length];
}
