import { typography } from '@wafflebase/core/tokens';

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

const foldName = (name: string) =>
  name.trim().replace(/\s+/g, ' ').toUpperCase().toLowerCase();

/** Families the app's own menus and dialogs are drawn in. */
const UI_FAMILIES = new Set(
  Object.values(typography).flatMap((stack) =>
    stack.split(',').map((name) => foldName(name.replace(/"/g, ''))),
  ),
);

/**
 * Whether a deck may register a font under `family`. Registered faces are
 * page-wide and beat stylesheet ones, so a deck that brought its own "Inter"
 * would redraw the app's menus and dialogs, with any glyphs it liked. CSS
 * syntax characters are refused too: escapes and quotes spell the same name
 * another way.
 */
export function isDeckFontFamily(family: string): boolean {
  return (
    family.trim() !== '' &&
    family.length <= MAX_FAMILY_LENGTH &&
    // eslint-disable-next-line no-control-regex
    !/["'\\/*;{}\u0000-\u001f]/.test(family) &&
    !UI_FAMILIES.has(foldName(family))
  );
}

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
    if (typeof family !== 'string' || !isDeckFontFamily(family)) continue;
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

/** The entries of `fonts` for the given families; CSS ignores their case. */
export function deckFontsFor(
  fonts: readonly DeckFont[] | undefined,
  families: Iterable<string>,
): DeckFont[] {
  const wanted = new Set([...families].map((f) => f.toLowerCase()));
  return (fonts ?? []).filter((f) => wanted.has(f.family.toLowerCase()));
}

/**
 * The entries of untrusted `incoming` to append to a deck that has `current`.
 * A family the deck already has is left alone, since another file under the
 * same name would redraw its existing text. The rest are taken as whole
 * families, one entry per face, while they fit in {@link MAX_DECK_FONTS}.
 */
export function newDeckFonts(
  current: readonly DeckFont[] | undefined,
  incoming: unknown,
): DeckFont[] {
  const known = new Set((current ?? []).map((f) => f.family.toLowerCase()));
  const families = new Map<string, Map<string, DeckFont>>();
  for (const font of normalizeDeckFonts(incoming)) {
    const family = font.family.toLowerCase();
    if (known.has(family)) continue;
    const faces = families.get(family) ?? new Map<string, DeckFont>();
    families.set(family, faces);
    const face = JSON.stringify([font.weight, font.style]);
    if (!faces.has(face)) faces.set(face, font);
  }
  const out: DeckFont[] = [];
  for (const faces of families.values()) {
    if ((current?.length ?? 0) + out.length + faces.size > MAX_DECK_FONTS) continue;
    out.push(...faces.values());
  }
  return out;
}
