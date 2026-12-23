/**
 * A font file that travels with the deck (PPTX `<p:embeddedFont>`), registered
 * under the family name its text runs use.
 */
export type DeckFont = {
  family: string;
  /** `/fonts/<uuid>.<ext>` on our backend; nothing else is ever loaded. */
  src: string;
  /** CSS `font-weight` descriptor, e.g. `700` or `1 1000`. Absent = normal. */
  weight?: string;
  style?: 'italic';
};

/** Most embedded faces kept per deck. */
export const MAX_DECK_FONTS = 64;
const MAX_FAMILY_LENGTH = 200;

const STORED_FONT_SRC =
  /^\/fonts\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:ttf|otf)$/i;

/** True for the only `src` a stored deck may name: our own font route. */
export function isStoredFontSrc(src: string): boolean {
  return STORED_FONT_SRC.test(src);
}

/**
 * The valid entries of a stored `meta.fonts`. The list is written by peers
 * and by `PUT .../content`, so a `src` failing `acceptSrc` is dropped rather
 * than fetched. `acceptSrc` is replaceable for offline tools only.
 */
export function normalizeDeckFonts(
  raw: unknown,
  acceptSrc: (src: string) => boolean = isStoredFontSrc,
): DeckFont[] {
  if (!Array.isArray(raw)) return [];
  const out: DeckFont[] = [];
  for (const entry of raw) {
    if (out.length >= MAX_DECK_FONTS) break;
    const { family, src, weight, style } = (entry ?? {}) as Record<string, unknown>;
    if (typeof family !== 'string' || !family || family.length > MAX_FAMILY_LENGTH) continue;
    if (typeof src !== 'string' || !acceptSrc(src)) continue;
    out.push({
      family,
      src,
      ...(typeof weight === 'string' && /^\d{1,4}(?: \d{1,4})?$/.test(weight) && { weight }),
      ...(style === 'italic' && { style }),
    });
  }
  return out;
}
