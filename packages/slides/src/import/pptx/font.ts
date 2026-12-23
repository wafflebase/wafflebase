import type { FontScheme } from '../../model/theme';
import { attr, child } from './xml';

/**
 * Pull the primary typeface from a `<a:majorFont>` / `<a:minorFont>` /
 * `<a:rPr>` container. We use the Latin face as the primary `family` —
 * our `FontScheme` and `ThemeFont` slots hold a single string and East
 * Asian / complex-script disambiguation is handled at render time by
 * the font registry (Noto Sans KR for Hangul, etc.).
 *
 * Returns `undefined` if no `<a:latin typeface>` is set. The placeholder
 * value `typeface=""` is treated as "no override" — that's how OOXML
 * exporters represent "inherit" inside `<a:minorFont>` aliases.
 */
export function parsePrimaryTypeface(container: Element): string | undefined {
  const latin = child(container, 'latin');
  if (!latin) return undefined;
  const face = attr(latin, 'typeface');
  if (face == null) return undefined;
  // Treat whitespace-only typefaces the same as the empty string —
  // they're an "inherit" sentinel, not a real font family name.
  const trimmed = face.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}


/**
 * Resolve a theme font reference to its family: `+mj-lt` is the heading font
 * and `+mn-lt` the body font. The `-ea` / `-cs` variants share the same slot,
 * since a `FontScheme` keeps one family per role. Other names pass through; a
 * reference with no theme to resolve it is dropped, as it names no real font.
 */
export function resolveTypeface(
  face: string | undefined,
  fonts: FontScheme | undefined,
): string | undefined {
  if (!face?.startsWith('+')) return face || undefined;
  if (face.startsWith('+mj')) return fonts?.heading;
  if (face.startsWith('+mn')) return fonts?.body;
  return undefined;
}
