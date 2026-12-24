import type { FontScheme } from '../../model/theme';
import { attr, child, children } from './xml';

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


/** What `<a:majorFont>` / `<a:minorFont>` say besides their Latin face. */
export interface ScriptFaces {
  ea?: string;
  cs?: string;
  /** `<a:font script>`: the face per ISO 15924 script. */
  scripts: ReadonlyMap<string, string>;
}

export interface ThemeScriptFonts {
  major: ScriptFaces;
  minor: ScriptFaces;
}

const typefaceOf = (el: Element | undefined): string | undefined =>
  (el && attr(el, 'typeface'))?.trim() || undefined;

export function parseScriptFaces(font: Element | undefined): ScriptFaces {
  const scripts = new Map<string, string>();
  for (const el of font ? children(font, 'font') : []) {
    const face = typefaceOf(el);
    const script = attr(el, 'script');
    if (face && script) scripts.set(script, face);
  }
  return {
    ea: typefaceOf(font && child(font, 'ea')),
    cs: typefaceOf(font && child(font, 'cs')),
    scripts,
  };
}

/** The script a run's characters are in, from the text and then its language. */
function scriptOf(slot: 'ea' | 'cs', text: string, lang: string): string | undefined {
  if (slot === 'ea') {
    if (/\p{Script=Hangul}/u.test(text)) return 'Hang';
    if (/[\p{Script=Hiragana}\p{Script=Katakana}]/u.test(text)) return 'Jpan';
    if (/^ko\b/i.test(lang)) return 'Hang';
    if (/^ja\b/i.test(lang)) return 'Jpan';
    if (/^zh-(TW|HK|MO|Hant)\b/i.test(lang)) return 'Hant';
    return /^zh\b/i.test(lang) ? 'Hans' : undefined;
  }
  if (/\p{Script=Arabic}/u.test(text)) return 'Arab';
  if (/\p{Script=Hebrew}/u.test(text)) return 'Hebr';
  return /\p{Script=Thai}/u.test(text) ? 'Thai' : undefined;
}

/**
 * The East-Asian (`ea`) or complex-script (`cs`) face of a run. A theme
 * reference takes the theme's face for the slot, else the one it lists for the
 * script the run is written in.
 */
export function resolveScriptFace(
  rPr: Element,
  slot: 'ea' | 'cs',
  text: string,
  fonts: { theme?: FontScheme; scripts?: ThemeScriptFonts },
): string | undefined {
  const face = typefaceOf(child(rPr, slot));
  if (!face?.startsWith('+')) return face;
  const [, role, kind] = /^\+(mj|mn)-(lt|ea|cs)$/.exec(face) ?? [];
  if (!role) return undefined;
  if (kind === 'lt') return resolveTypeface(face, fonts.theme);
  const faces = role === 'mj' ? fonts.scripts?.major : fonts.scripts?.minor;
  const script = scriptOf(slot, text, attr(rPr, 'lang') ?? '');
  return faces?.[kind as 'ea' | 'cs'] ?? (script && faces?.scripts.get(script));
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
