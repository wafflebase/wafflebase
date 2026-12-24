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

/** Build an attribute string ` k="v"` (escaped), or '' when value is undefined. */
export function attr(name: string, value: string | number | undefined): string {
  if (value === undefined) return '';
  return ` ${name}="${escapeXmlAttr(String(value))}"`;
}

/**
 * Serialize OOXML-style adjustments into an `<a:avLst>`.
 *
 * Each entry becomes a `<a:gd name="adjN" fmla="val NNN"/>` where N
 * is 1-based.  An empty or absent array emits `<a:avLst/>`.
 */
export function avLstXml(adj: number[] | undefined): string {
  if (!adj || adj.length === 0) return '<a:avLst/>';
  const gds = adj
    .map((v, i) => `<a:gd name="adj${i + 1}" fmla="val ${Math.round(v)}"/>`)
    .join('');
  return `<a:avLst>${gds}</a:avLst>`;
}
