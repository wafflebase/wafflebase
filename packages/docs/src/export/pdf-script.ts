// Apart from `pdf-style-map.ts` because the font scan needs it, which the
// browser entry loads without pdf-lib.

// "Latin-safe" character class: code points pdf-lib's WinAnsi-encoded
// StandardFonts (Helvetica, Times, Courier) can encode without throwing.
// Everything outside this set — Korean, Japanese, Chinese, CJK punctuation
// like ※, 「」, geometric shapes (●○■), etc. — must route through the
// embedded Korean font that carries those glyphs.
//
// Coverage: Basic Latin + Latin-1 Supplement (U+0000–U+00FF) plus the
// individual code points WinAnsi additionally encodes via the standard
// PDF text-state encoding table.
//
// The U+2018–U+201E quote block is enumerated as U+2018–U+201A and
// U+201C–U+201E so U+201B (reversed-9 quote) is *excluded*: CP1252 has no
// slot for it, so the StandardFonts throw on it — it must route to the
// embedded Korean font instead.
/** What WinAnsi has beyond Latin-1. */
export const LATIN_SPECIAL_CHARS = '\\u0152\\u0153\\u0160\\u0161\\u017D\\u017E\\u0192\\u02C6\\u02DC\\u2013\\u2014\\u2018-\\u201A\\u201C-\\u201E\\u2020-\\u2022\\u2026\\u2030\\u2039\\u203A\\u20AC\\u2122';
const LATIN_SAFE_CHARS = `\\u0000-\\u00FF${LATIN_SPECIAL_CHARS}`;
export const NEEDS_CJK_FONT = new RegExp(`[^${LATIN_SAFE_CHARS}]`);
const SCRIPT_SPLIT = new RegExp(
  `[^${LATIN_SAFE_CHARS}]+|[${LATIN_SAFE_CHARS}]+`,
  'g',
);
export interface ScriptSegment {
  text: string;
  /**
   * True when this segment must be drawn with the embedded Korean font
   * because at least one character is outside pdf-lib's WinAnsi-encoded
   * StandardFonts. Despite the name, this also covers Cyrillic, Arabic,
   * emoji, etc. — anything not in Latin-1 + WinAnsi specials. Those
   * scripts will render as `.notdef` glyphs (boxes) since Noto KR only
   * carries Korean + CJK + basic Latin; full Unicode coverage is a
   * separate font-strategy task.
   */
  needsCustomFont: boolean;
}

/**
 * Split a string into runs that need the CJK-capable embedded font vs
 * those the WinAnsi-encoded StandardFonts can render. The classification
 * key is whether each character can be encoded by Helvetica/Times — not
 * a strict "is this Hangul" check — so CJK punctuation (※, 「」) and
 * geometric shapes (●○■) route correctly.
 *
 * C0 control characters (\n, \r, \t, etc.), DEL, and the C1 controls
 * (U+0080–U+009F) are stripped: WinAnsi has no encoding for them and they
 * have no visual representation at draw time. The C1 block sits inside the
 * "Latin-safe" U+0000–U+00FF range, so without this strip a pasted C1 byte
 * would route to a StandardFont and throw "WinAnsi cannot encode" — taking
 * the whole export down. Layout/pagination already breaks lines at logical
 * boundaries, so any control char surviving into a `LayoutRun.text` is a
 * paste-time artifact we can drop without losing meaning.
 *
 * IMPORTANT: U+FFFC (Object Replacement Character) is the placeholder
 * text for image inlines and MUST NOT be added to the strip range here.
 * Image runs are handled in `pdf-painter.ts:paintRun` before
 * `splitMixedScript` is called, but the `LayoutRun.text` for an image
 * still carries U+FFFC, and stripping it here would shift width
 * measurements and run advance calculations.
 *
 * `hangul` is for a document imported from Hangul, whose text is placed by its
 * layout, so characters can be left out or drawn as others (`drawableHangul`).
 */
export function splitMixedScript(text: string, hangul = false): ScriptSegment[] {
  if (!text) return [];
  // eslint-disable-next-line no-control-regex
  let cleaned = text.replace(/[\u0000-\u001F\u007F-\u009F]/g, '')
    // Hangul types ranges ("6∼8만원") with U+223C, which the embedded Noto KR
    // subset has no glyph for; it drew a box. ASCII tilde looks the same.
    .replace(/\u223C/g, '~');
  if (hangul) cleaned = drawableHangul(cleaned);
  if (!cleaned) return [];
  const segments: ScriptSegment[] = [];
  for (const match of cleaned.matchAll(SCRIPT_SPLIT)) {
    const seg = match[0];
    segments.push({ text: seg, needsCustomFont: NEEDS_CJK_FONT.test(seg) });
  }
  return segments;
}

const LETTER = '[\\p{Script=Hangul}\\p{Script=Han}]';
/**
 * A one-dot leader that is a middle dot, as Hangul's faces draw it ("굴취․채취",
 * "임반(林班)․"): beside a syllable or a hanja and no other dot. A row of dots
 * leads to a page number and stays at the foot of the line. A dot between
 * spaces does too: its row comes here one dot at a time.
 */
const MIDDLE_LEADER = new RegExp(
  `(?<=${LETTER}[)\\]〉》」』】〕]?)\\u2024(?![ \\u00A0\\u2024])|(?<!\\u2024)\\u2024(?=${LETTER})`, 'gu',
);

/** `text` of a Hangul document in characters the embedded fonts can draw. */
function drawableHangul(text: string): string {
  return text
    // Characters without a glyph, which a font draws as a hyphen or a box.
    .replace(/[\u00AD\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]/g, '')
    // Spaces the Korean fonts have no glyph for.
    .replace(/[\u2000\u2001\u2004-\u200A\u202F\u205F]/g, ' ')
    // The full stop looks the same as the other one-dot leaders, the small triangle as
    // a triangular bullet and the middle dot as a bullet operator.
    .replace(MIDDLE_LEADER, '\u00B7')
    .replace(/\u2024/g, '.')
    .replace(/\u2023/g, '\u25B8')
    .replace(/[\u2219\u22C5\u0387\u2E31]/g, '\u00B7');
}
