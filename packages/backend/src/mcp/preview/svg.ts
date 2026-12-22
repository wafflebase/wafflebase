/**
 * Tiny SVG string helpers for the preview renderer (docs/design/mcp-preview.md).
 * The renderer builds markup as strings: no DOM exists on the server.
 */

/**
 * Escape text for an SVG text node or a double-quoted attribute (the only
 * quoting this renderer emits, so `'` stays literal).
 * Also drops what XML 1.0 forbids outright, which would make the whole
 * document unparseable for resvg: control characters other than tab / LF /
 * CR, lone UTF-16 surrogates, and the noncharacters U+FFFE / U+FFFF. (With
 * the `u` flag a well-formed surrogate pair is one code point, so the
 * surrogate range only matches unpaired halves.)
 */
export function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\p{Cc}\uD800-\uDFFF\uFFFE\uFFFF]/gu, (c) =>
      c === '\t' || c === '\n' || c === '\r' ? c : '',
    );
}

/** A coordinate rounded to 0.01 px (keeps markup short and stable in tests). */
export function n(value: number): string {
  if (!Number.isFinite(value)) return '0';
  const r = Math.round(value * 100) / 100;
  return Object.is(r, -0) ? '0' : String(r);
}

/** `key="value"` pairs, skipping undefined values. */
export function attrs(
  map: Record<string, string | number | undefined | null>,
): string {
  const out: string[] = [];
  for (const [key, value] of Object.entries(map)) {
    if (value === undefined || value === null || value === '') continue;
    out.push(
      `${key}="${typeof value === 'number' ? n(value) : esc(String(value))}"`,
    );
  }
  return out.join(' ');
}

/** Font stack used for every text run: the authored family first, then fonts the rasterizer ships. */
export const FALLBACK_FONTS =
  "'Pretendard', 'Noto Sans KR', 'Noto Sans CJK KR', 'Apple SD Gothic Neo', 'Malgun Gothic', sans-serif";

/** Longest authored family name kept; real names are far shorter. */
const MAX_FAMILY_LENGTH = 100;

/**
 * The `font-family` value for an authored family: the name as one quoted
 * CSS string, then {@link FALLBACK_FONTS}. Document text is untrusted, so
 * the name loses every character that could end the quoted string or the
 * declaration (quotes, backslash escapes, `;`, markup characters, control
 * characters) and is capped in length; {@link attrs} then XML-escapes the
 * whole value.
 */
export function fontStack(family: string | undefined): string {
  const clean = (family ?? '')
    .replace(/["'<>&;\\\p{Cc}]/gu, '')
    .slice(0, MAX_FAMILY_LENGTH)
    .trim();
  return clean ? `'${clean}', ${FALLBACK_FONTS}` : FALLBACK_FONTS;
}

/** Wrap content in a root `<svg>` sized `width`×`height` showing `viewBox`. */
export function svgDocument(
  viewBox: { x: number; y: number; w: number; h: number },
  width: number,
  height: number,
  body: string,
): string {
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" ` +
    `${attrs({ width: Math.round(width), height: Math.round(height) })} ` +
    `viewBox="${n(viewBox.x)} ${n(viewBox.y)} ${n(viewBox.w)} ${n(viewBox.h)}">` +
    body +
    '</svg>'
  );
}
