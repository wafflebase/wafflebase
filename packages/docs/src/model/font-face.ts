/** Never part of a family name: importers and editors store printable ones. */
const FACE_MARK = '\u0001';

/**
 * `family` as a layout input that is drawn with the font registered in the
 * page as `face`, falling back to the family's usual stack. The slides engine
 * uses it for fonts embedded in a deck: they are registered under private
 * names, because `document.fonts` is shared by everything on the page.
 *
 * View-only, for the blocks handed to `computeLayout`. Never store the result.
 */
export function withFontFace(family: string, face: string): string {
  return splitFontFace(family).family + FACE_MARK + face;
}

/** The parts {@link withFontFace} joined; `face` is absent for a plain family. */
export function splitFontFace(value: string): { family: string; face?: string } {
  const at = value.indexOf(FACE_MARK);
  if (at < 0) return { family: value };
  return { family: value.slice(0, at), face: value.slice(at + 1) };
}
