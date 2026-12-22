/**
 * Tiny SVG string helpers for the preview renderer (docs/design/mcp-preview.md).
 * The renderer builds markup as strings: no DOM exists on the server.
 */

/** Escape text for an SVG text node or a double-quoted attribute. */
export function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/[\p{Cc}]/gu, (c) =>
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

export function fontStack(family: string | undefined): string {
  const clean = (family ?? '').replace(/["'<>&;]/g, '').trim();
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
