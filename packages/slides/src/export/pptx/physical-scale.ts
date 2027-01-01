import {
  blockTextIndents,
  DEFAULT_INLINE_STYLE,
  listMarkerX,
  normalizeBlockStyle,
  normalizeListLevel,
  withListIndentSteps,
  type Block,
} from '@wafflebase/docs';
import { scaleBlocks } from '../../model/autofit.js';
import type { TextInset } from '../../model/element.js';
import {
  deckFontScale,
  DOCS_PX_PER_PT,
  SLIDE_PX_PER_PT,
  type SlidesDocument,
} from '../../model/presentation.js';

/**
 * The deck re-expressed at the exported page's physical scale.
 *
 * Text sizes are stored in points and painted at `deckFontScale(meta)` ×
 * the docs canvas's 96 DPI. The exporter writes those points verbatim onto
 * a page that runs at {@link SLIDE_PX_PER_PT}, so a deck authored in
 * wafflebase (no `pxPerPt`) opened in PowerPoint with every run 1.5× too
 * large. This applies the renderer's own `scaleBlocks` — font sizes, letter
 * spacing, exact line pitches, paragraph margins, indents and list markers —
 * to every text body by the ratio of the two scales, so
 * the file shows what wafflebase painted. A deck imported from PPTX already
 * runs at 2 and is returned unchanged.
 *
 * The factor is read through `deckFontScale`, so an absent, unusable or
 * oversized `pxPerPt` is interpreted exactly as the renderer interprets it.
 *
 * Returns a copy; the input is not modified.
 */
export function toExportScale(deck: SlidesDocument): SlidesDocument {
  const factor = exportTextScale(deck);
  if (Math.abs(factor - 1) < 1e-9) return deck;
  const scaled = structuredClone(deck);
  forEachTextBody(scaled, (body) => {
    // Normalize first, as the renderer does (`prepareBlocksForLayout`):
    // `scaleBlocks` multiplies every margin, so a sparse style would
    // otherwise come out as NaN.
    body.blocks = scaleBlocks(body.blocks.map(normalizeBlock), factor);
  });
  scaled.meta = { ...scaled.meta, pxPerPt: SLIDE_PX_PER_PT };
  return scaled;
}

/** Points on the exported page per point stored in `deck`. */
export function exportTextScale(deck: SlidesDocument): number {
  return (deckFontScale(deck.meta) * DOCS_PX_PER_PT) / SLIDE_PX_PER_PT;
}

const ZERO_INSET: TextInset = { left: 0, top: 0, right: 0, bottom: 0 };

/**
 * The deck with the defaults wafflebase paints spelled out, so a receiving
 * app cannot substitute its own:
 *
 * - A run without `fontFamily` is painted in the docs default
 *   (`Theme.defaultFontFamily`, which `DEFAULT_INLINE_STYLE.fontFamily`
 *   mirrors — read here because the view theme is browser-only and this
 *   exporter runs in Node), but would be exported with no `<a:latin>`,
 *   so PowerPoint and Keynote substitute the theme font instead — a
 *   different face — and Keynote also drops the bold of such runs.
 * - A text element without `inset` is painted with zero insets, but would be
 *   exported with no `lIns/tIns/rIns/bIns`, so the receiving app applies the
 *   OOXML defaults (0.1in / 0.05in) and the text re-wraps inside a narrower
 *   box than the one wafflebase painted.
 *
 * Applies to decks authored in wafflebase (no usable `meta.pxPerPt`, read
 * the way `deckFontScale` reads it) only. An
 * imported deck's font-less runs and inset-less boxes came from a PPTX that
 * inherited the theme font and the default insets on purpose; spelling them
 * out there would change the original, not preserve it.
 *
 * Returns a copy when anything changes; the input is not modified.
 */
export function withPaintedDefaults(deck: SlidesDocument): SlidesDocument {
  if (hasDeckScale(deck.meta.pxPerPt)) return deck;
  const family = DEFAULT_INLINE_STYLE.fontFamily;
  let changed = false;
  const copy = structuredClone(deck);
  forEachTextBody(copy, (body, owner) => {
    if (family) {
      for (const b of body.blocks) {
        for (const inl of b.inlines) {
          if (!inl.style?.fontFamily) {
            inl.style = { ...inl.style, fontFamily: family };
            changed = true;
          }
        }
      }
    }
    if (owner?.type === 'text' && !body.inset) {
      body.inset = { ...ZERO_INSET };
      changed = true;
    }
  });
  return changed ? copy : deck;
}

/**
 * Whether the deck carries a usable `pxPerPt` — the field only the PPTX
 * importer writes. Mirrors `deckFontScale`'s guard, so a deck the renderer
 * paints at the docs default is the deck treated as native here.
 */
function hasDeckScale(pxPerPt: number | undefined): boolean {
  return pxPerPt != null && Number.isFinite(pxPerPt) && pxPerPt > 0;
}

/**
 * Whether a list came with an imported deck: it names its bullet or numbering
 * scheme, which one made in wafflebase does not. If it has no margins either,
 * its file had none.
 */
function namesItsMarker({ marker }: Block): boolean {
  return Boolean(marker?.char || marker?.numbering || marker?.image);
}

/**
 * The deck with the built-in list indent written out as authored margins:
 * without `marL`, PowerPoint gives a list none at all. The indent
 * depends on the size text is painted at, so this goes before `toExportScale`.
 * Lists added to an imported deck need it too; those of its file do not.
 *
 * Returns a copy when anything changes; the input is not modified.
 */
export function withPaintedListIndents(deck: SlidesDocument): SlidesDocument {
  const scale = deckFontScale(deck.meta);
  const imported = hasDeckScale(deck.meta.pxPerPt);
  let changed = false;
  const copy = structuredClone(deck);
  forEachTextBody(copy, (body) => {
    const painted = withListIndentSteps(scaleBlocks(body.blocks.map(normalizeBlock), scale));
    body.blocks = body.blocks.map((b, i) => {
      if (b.type !== 'list-item' || b.marker?.marginLevel !== undefined) return b;
      if (imported && namesItsMarker(b)) return b;
      changed = true;
      const block = normalizeBlock(b);
      const { marginLeft } = blockTextIndents(painted[i]);
      return {
        ...block,
        style: {
          ...block.style,
          marginLeft: marginLeft / scale,
          textIndent: (listMarkerX(painted[i]) - marginLeft) / scale,
        },
        marker: { ...block.marker, marginLevel: normalizeListLevel(block.listLevel) },
      };
    });
  });
  return changed ? copy : deck;
}

/** A block with a complete style and a style object on every run. */
function normalizeBlock(b: Block): Block {
  return {
    ...b,
    style: normalizeBlockStyle(b.style ?? {}),
    inlines: b.inlines.map((inl) => (inl.style ? inl : { ...inl, style: {} })),
  };
}

type MutableTextBody = { blocks: Block[]; inset?: TextInset };

/**
 * Calls `fn` on every painted text body of the deck's slides, layouts and
 * masters: text element data, shape text, table cell bodies and placeholder
 * bodies — anything shaped `{ blocks: Block[] }`. `owner` is the element
 * whose `data` the body is, when it is one. Speaker notes are a bare
 * `Block[]` on the slide and are not painted on the canvas, so they are left
 * alone.
 */
function forEachTextBody(
  deck: SlidesDocument,
  fn: (body: MutableTextBody, owner: { type?: unknown } | undefined) => void,
): void {
  const walk = (node: unknown, parent: Record<string, unknown> | undefined): void => {
    if (Array.isArray(node)) {
      for (const n of node) walk(n, undefined);
      return;
    }
    if (!node || typeof node !== 'object') return;
    const o = node as Record<string, unknown>;
    if (Array.isArray(o.blocks) && o.blocks.every(isBlock)) {
      fn(o as MutableTextBody, parent && parent.data === o ? parent : undefined);
    }
    for (const [k, v] of Object.entries(o)) {
      if (k !== 'blocks' && k !== 'notes') walk(v, o);
    }
  };
  walk(deck.slides, undefined);
  walk(deck.layouts, undefined);
  walk(deck.masters, undefined);
}

function isBlock(b: unknown): boolean {
  return !!b && typeof b === 'object' && Array.isArray((b as Block).inlines);
}
