import { scaleReflection } from './effects';
import {
  computeLayout,
  DEFAULT_INLINE_STYLE,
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

/**
 * Largest font scale in [FLOOR, 1] whose laid-out height fits the box.
 * (FLOOR is inclusive: it is returned when even the smallest probe
 * overflows, or when the box has no usable height.)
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
): number {
  const avail = frameH - 2 * padding;
  if (avail <= 0) return SHRINK_FLOOR;
  if (layoutHeight(blocks, measurer, frameW, layoutOptions) <= avail) return 1;

  let lo = SHRINK_FLOOR;
  let hi = 1;
  for (let i = 0; i < SEARCH_STEPS; i++) {
    const mid = (lo + hi) / 2;
    const h = layoutHeight(scaleBlocks(blocks, mid), measurer, frameW, layoutOptions);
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
