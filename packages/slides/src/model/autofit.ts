import { scaleReflection } from './effects';
import type { SavedAutofit } from './element';
import {
  computeLayout,
  DEFAULT_INLINE_STYLE,
  normalizeBlockStyle,
  scaleTabStops,
  SLIDES_LAYOUT_OPTIONS,
  type Block,
  type DocumentLayout,
  type LayoutOptions,
  type TextEffects,
  type TextMeasurer,
} from '@wafflebase/docs';

/**
 * Lay out a slide text body. Every slides path that measures or paints text
 * goes through here, so all of them agree on where lines break; the in-place
 * editor passes the same `SLIDES_LAYOUT_OPTIONS` to docs' text-box editor.
 */
export function layoutSlideText(
  blocks: Block[],
  measurer: TextMeasurer,
  width: number,
  options: LayoutOptions = SLIDES_LAYOUT_OPTIONS,
): DocumentLayout {
  return computeLayout(
    blocks, measurer, width,
    undefined, undefined, undefined, undefined,
    options,
  ).layout;
}

type Size = { w: number; h: number };

/** Lowest font scale shrink will ever apply (matches the box-protect intent). */
const SHRINK_FLOOR = 0.1;
/** Binary-search iterations; ~8 lands within ~0.4% of the true fit. */
const SEARCH_STEPS = 8;

/**
 * Multiply every inline font size and letter spacing, block vertical margin,
 * exact line pitch (`lineHeightPt`) AND horizontal indent by `scale`. Pure: returns new objects but preserves block/inline
 * identity (id, type, text, ordering, counts) so a `Cursor`/`Selection`
 * keyed by (blockId, offset) stays valid against the scaled layout.
 * `lineHeight` is a ratio and is intentionally left unscaled. A stored block
 * may lack inlines or styles; the server previews it all the same.
 *
 * Horizontal fields (`marginLeft`, `textIndent`) ride along so the
 * bullet → text hang indent stays proportional to font size in both
 * directions:
 * - Shrink: at a 0.7 font scale, the bullet sits closer to the body
 *   text instead of carrying a body-sized gap into the shrunken layout.
 * - Deck-DPI (slides `deckFontScale`): at a 2× scale, the imported
 *   PPTX hang indent (e.g. 36 px from a `-342900` EMU `<a:indent>`)
 *   doubles to 72 px so the bullet → text gap matches PowerPoint at
 *   the deck's actual physical resolution.
 */
// Note on the docs named-style seam: this scales `block.style.margin*`
// *before* `computeLayout` resolves it through `effectiveBlockSpacing`. Inert
// today because slides passes no `DocStyles`, so every block maps to `normal`
// and resolves to itself; if slides ever grows its own style registry the
// scale would land on the pre-resolution value and would have to move after
// resolution instead.
export function scaleBlocks(blocks: Block[], scale: number): Block[] {
  if (scale === 1) return blocks;
  return blocks.map((b) => ({
    ...b,
    style: {
      ...b.style,
      ...(b.style.lineHeightPt ? { lineHeightPt: b.style.lineHeightPt * scale } : {}),
      ...(b.style.markFontSize ? { markFontSize: b.style.markFontSize * scale } : {}),
      marginTop: b.style.marginTop * scale,
      marginBottom: b.style.marginBottom * scale,
      marginLeft: b.style.marginLeft * scale,
      textIndent: b.style.textIndent * scale,
      ...scaleTabStops(b.style, scale),
    },
    inlines: (b.inlines ?? []).map((inl) => ({
      ...inl,
      style: {
        ...inl.style,
        fontSize: (inl.style?.fontSize ?? DEFAULT_INLINE_STYLE.fontSize ?? 11) * scale,
        // A size too: the text keeps its kerning however large it is painted.
        ...(typeof inl.style?.kerning === 'number' ? { kerning: inl.style.kerning * scale } : {}),
        ...(inl.style?.letterSpacing ? { letterSpacing: inl.style.letterSpacing * scale } : {}),
        ...(inl.style?.underlineWidth ? { underlineWidth: inl.style.underlineWidth * scale } : {}),
        ...(inl.style?.textEffects ? { textEffects: scaleTextEffects(inl.style.textEffects, scale) } : {}),
      },
    })),
    // Scale the marker font size in lockstep with inline runs so the
    // bullet glyph stays proportional to the body text after shrink.
    // Without this, an authored `marker.fontSize` (from PPTX
    // `<a:buSzPts>`) would stay at 18pt while inlines drop to 12pt,
    // leaving an oversized marker beside shrunken text. `marker.color`
    // and `marker.fontFamily` are not size-dependent and pass through.
    ...(b.marker?.fontSize != null
      ? { marker: { ...b.marker, fontSize: b.marker.fontSize * scale } }
      : {}),
  }));
}

/** `effects` for text `scale` times as large. */
export function scaleTextEffects(effects: TextEffects, scale: number): TextEffects {
  const { outline, shadow, glow, innerShadow, softEdge, reflection, ...rest } = effects;
  const scaleShadow = (s: NonNullable<TextEffects['shadow']>) => ({
    ...s,
    blur: s.blur * scale,
    dx: s.dx * scale,
    dy: s.dy * scale,
  });
  return {
    ...rest,
    ...(outline && { outline: { ...outline, width: outline.width * scale } }),
    ...(shadow && { shadow: scaleShadow(shadow) }),
    ...(innerShadow && { innerShadow: scaleShadow(innerShadow) }),
    ...(softEdge && { softEdge: { radius: softEdge.radius * scale } }),
    ...(reflection && { reflection: scaleReflection(reflection, scale) }),
    ...(glow && { glow: { ...glow, radius: glow.radius * scale } }),
  };
}

/** `min` as a usable floor; it may come from stored content. */
function shrinkFloor(min: number | undefined): number {
  return min !== undefined && min > 0 ? Math.min(1, Math.max(SHRINK_FLOOR, min)) : SHRINK_FLOOR;
}

/** Rounded, as a stored number may lose digits. */
const near = (v: number | undefined): string => (v ? v.toFixed(2) : '');

/**
 * Hash of the text and of the styles that decide its width and height, which
 * autofit fits. Styles are read as layout reads them, so that a default that
 * is spelled out changes nothing. Fields are left out: their text is not stored.
 */
function fitKey(blocks: readonly Block[]): string {
  let text = '';
  for (const block of blocks) {
    const b = normalizeBlockStyle(block.style ?? {});
    text += `\0${[b.lineHeight, b.lineHeightPt, b.marginTop, b.marginBottom, b.marginLeft, b.textIndent].map(near).join()}${b.tightLines ? 't' : ''}`;
    text += `${block.type === 'list-item' ? `${block.listKind}${block.listLevel ?? 0}` : ''}\0`;
    let look: string | undefined;
    for (const { text: run, style: s } of block.inlines ?? []) {
      if (!run || s?.field) continue;
      const own = [
        near(s?.fontSize), s?.fontFamily, s?.bold ? 'b' : '', s?.italic ? 'i' : '', near(s?.letterSpacing), s?.caps,
        s?.superscript || s?.subscript ? 's' : '', near(s?.charScale),
      ].join();
      if (own !== look) text += `\0${(look = own)}\0`;
      text += run;
    }
    text += '\n';
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(36);
}

/** Records that `blocks` are at the size PowerPoint fitted into a `size` box. */
export function savedAutofit(blocks: readonly Block[], size: Size, min: number): SavedAutofit {
  return { key: fitKey(blocks), w: size.w, h: size.h, min };
}

/**
 * The `min` for `computeAutofitScale`: 1 while the text is the one PowerPoint
 * fitted and its box is no smaller, the saved limit once it is not, and
 * `undefined` for text with no saved fit.
 */
export function autofitLimit(
  saved: SavedAutofit | undefined,
  blocks: readonly Block[],
  size: Size,
): number | undefined {
  if (!saved) return undefined;
  const untouched = size.w >= saved.w - 0.5 && size.h >= saved.h - 0.5 && fitKey(blocks) === saved.key;
  return untouched ? 1 : saved.min;
}

/**
 * The blocks a shrinking body has to fit. PowerPoint leaves blank paragraphs at
 * the end out of it, so imported text (`min` set) does too.
 */
export function blocksToFit(blocks: Block[], min: number | undefined): Block[] {
  if (min === undefined) return blocks;
  let end = blocks.length;
  while (end > 1 && !blocks[end - 1].inlines?.some((i) => i.text?.trim())) end--;
  return end === blocks.length ? blocks : blocks.slice(0, end);
}

/**
 * Largest font scale in [floor, 1] whose laid-out height fits the box. The
 * floor is `min` (`autofitLimit`), else `SHRINK_FLOOR`. It is
 * inclusive: it is returned when even the smallest probe overflows, or when
 * the box has no usable height.
 * Height is non-linear in scale (smaller fonts wrap differently), so this
 * binary-searches, re-laying-out per probe. Returns 1 when the content
 * already fits — shrink never enlarges past authored size.
 */
export function computeAutofitScale(
  blocks: Block[],
  measurer: TextMeasurer,
  frameW: number,
  frameH: number,
  padding: number,
  layoutOptions?: LayoutOptions,
  min?: number,
): number {
  const floor = shrinkFloor(min);
  if (floor === 1) return 1;
  const avail = frameH - 2 * padding;
  if (avail <= 0) return floor;
  const fitted = blocksToFit(blocks, min);
  if (layoutHeight(fitted, measurer, frameW, layoutOptions) <= avail) return 1;

  let lo = floor;
  let hi = 1;
  for (let i = 0; i < SEARCH_STEPS; i++) {
    const mid = (lo + hi) / 2;
    const h = layoutHeight(scaleBlocks(fitted, mid), measurer, frameW, layoutOptions);
    if (h <= avail) lo = mid;
    else hi = mid;
  }
  return lo;
}

function layoutHeight(
  blocks: Block[],
  measurer: TextMeasurer,
  width: number,
  options?: LayoutOptions,
): number {
  return layoutSlideText(blocks, measurer, width, options).totalHeight;
}
