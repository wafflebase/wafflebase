export function escapeXmlText(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

export function escapeXmlAttr(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * `s` without the characters XML 1.0 cannot hold, escaped or not: one of them,
 * or half a surrogate pair, makes the whole part unreadable.
 */
export function xmlChars(s: string): string {
  // eslint-disable-next-line no-control-regex
  return s.replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '');
}

/** Build an attribute string ` k="v"` (escaped), or '' when value is undefined. */
export function attr(name: string, value: string | number | undefined): string {
  if (value === undefined) return '';
  return ` ${name}="${escapeXmlAttr(String(value))}"`;
}

/**
 * Serialize OOXML-style adjustments into an `<a:avLst>`, under the `names` the
 * preset gives them: PowerPoint ignores `adj1` where it calls its only one
 * `adj`. An empty or absent array emits `<a:avLst/>`.
 */
export function avLstXml(adj: number[] | undefined, names: readonly string[]): string {
  const gds = names
    .map((name, i) => ({ name, value: adj?.[i] }))
    .filter(({ value }) => Number.isFinite(value))
    .map(({ name, value }) => `<a:gd name="${name}" fmla="val ${Math.round(value!)}"/>`)
    .join('');
  return gds ? `<a:avLst>${gds}</a:avLst>` : '<a:avLst/>';
}
