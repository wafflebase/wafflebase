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
