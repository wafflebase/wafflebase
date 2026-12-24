import { newDeckFonts, normalizeDeckFonts, type DeckFont } from '@wafflebase/slides';

/**
 * Append embedded fonts to the live `meta` of a deck or a board, inside a
 * `doc.update`: the families it lacks, within the cap (see `newDeckFonts`).
 */
export function appendDeckFonts(
  meta: { fonts?: DeckFont[] },
  fonts: readonly DeckFont[],
): void {
  // Read by index: a live array proxy throws on `toJSON` inside an update.
  const stored: unknown[] = [];
  for (let i = 0; i < (meta.fonts?.length ?? 0); i++) {
    const { family, src, weight, style } = meta.fonts![i] ?? {};
    stored.push({ family, src, weight, style });
  }
  const added = newDeckFonts(normalizeDeckFonts(stored), fonts);
  if (added.length === 0) return;
  // Pushed, so entries two peers add at once both survive.
  if (meta.fonts) for (const font of added) meta.fonts.push(font);
  else meta.fonts = added;
}
