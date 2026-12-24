import { DEFAULT_INLINE_STYLE, withFontFace, type Block } from '@wafflebase/docs';

/**
 * A font file that travels with the deck (PPTX `<p:embeddedFont>`), used for
 * the text runs that name its family.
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

/**
 * Whether a deck may bring a font for `family`. The name only labels the font
 * (see {@link deckFontAliases}), so any will do, the app's own UI families
 * included. CSS syntax characters never occur in a real one.
 */
export function isDeckFontFamily(family: string): boolean {
  return (
    family.trim() !== '' &&
    family.length <= MAX_FAMILY_LENGTH &&
    // eslint-disable-next-line no-control-regex
    !/["'\\/*;{}\u0000-\u001f]/.test(family)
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

/** Lower-cased family → the private name its faces are registered under. */
export type FontAliases = ReadonlyMap<string, string>;

const NO_ALIASES: FontAliases = new Map();
/** Private name per distinct set of faces, for the life of the page. */
const aliasNames = new Map<string, string>();
const aliasesByList = new WeakMap<readonly unknown[], FontAliases>();

/**
 * The private names a deck's `meta.fonts` are registered and drawn under.
 *
 * `document.fonts` is shared by the whole page while a family name is unique
 * only within its deck: registered as "Inter", a deck's font would redraw the
 * app's menus and every other document. The name stands for the files, so
 * decks with the same files share a registration and any other two never meet.
 * The stored family does not change.
 */
export function deckFontAliases(fonts: unknown): FontAliases {
  if (!Array.isArray(fonts) || fonts.length === 0) return NO_ALIASES;
  const memo = aliasesByList.get(fonts);
  if (memo) return memo;
  const faces = new Map<string, Set<string>>();
  // Any `src` will do here: one the loader refuses is never registered, and
  // its text falls through to the family's usual stack.
  for (const { family, src, weight, style } of normalizeDeckFonts(fonts, () => true)) {
    const key = family.toLowerCase();
    const own = faces.get(key) ?? new Set<string>();
    faces.set(key, own.add(JSON.stringify([src, weight, style])));
  }
  const aliases = new Map<string, string>();
  for (const [family, own] of faces) {
    const key = [...own].sort().join();
    let name = aliasNames.get(key);
    if (!name) aliasNames.set(key, (name = `wafflebase-deck-font-${aliasNames.size + 1}`));
    aliases.set(family, name);
  }
  aliasesByList.set(fonts, aliases);
  return aliases;
}

/** `family` as drawn in a deck with `aliases`. A layout input, never stored. */
export function aliasFontFamily(family: string, aliases: FontAliases | undefined): string {
  const face = aliases?.get(family.toLowerCase());
  return face ? withFontFace(family, face) : family;
}

/**
 * `blocks` with every family the deck embeds pointed at the deck's own faces.
 * Like `scaleBlocks`, a step between the stored blocks and their layout.
 */
export function aliasBlockFonts(blocks: Block[], aliases: FontAliases | undefined): Block[] {
  if (!aliases?.size) return blocks;
  const base = DEFAULT_INLINE_STYLE.fontFamily ?? '';
  return blocks.map((block) => ({
    ...block,
    ...(block.marker?.fontFamily && {
      marker: { ...block.marker, fontFamily: aliasFontFamily(block.marker.fontFamily, aliases) },
    }),
    inlines: block.inlines.map((inline) => {
      const { fontFamily, eaFontFamily, csFontFamily } = inline.style;
      const family = fontFamily ?? base;
      const own = {
        ...(eaFontFamily && { eaFontFamily: aliasFontFamily(eaFontFamily, aliases) }),
        ...(csFontFamily && { csFontFamily: aliasFontFamily(csFontFamily, aliases) }),
      };
      const drawn = aliasFontFamily(family, aliases);
      return drawn === family && own.eaFontFamily === eaFontFamily && own.csFontFamily === csFontFamily
        ? inline
        : { ...inline, style: { ...inline.style, fontFamily: drawn, ...own } };
    }),
  }));
}
