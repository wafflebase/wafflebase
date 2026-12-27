/** Small WordprocessingML DOM helpers shared by the DOCX import modules. */

export const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** Direct element children. */
export function childElements(parent: Element | null | undefined): Element[] {
  const out: Element[] = [];
  for (let n = parent?.firstChild ?? null; n; n = n.nextSibling) {
    if (n.nodeType === 1) out.push(n as Element);
  }
  return out;
}

/** First direct child with this local name; never a nested block's. */
export function childNamed(parent: Element | null | undefined, name: string): Element | null {
  return childElements(parent).find((el) => el.localName === name) ?? null;
}

export function wAttr(el: Element | null | undefined, name: string): string | null {
  return el ? el.getAttributeNS(W, name) || el.getAttribute(`w:${name}`) || null : null;
}

/** `w:val` of a direct child. */
export function childVal(parent: Element | null | undefined, name: string): string | null {
  return wAttr(childNamed(parent, name), 'val');
}

export function intOr<T>(raw: string | null, fallback: T): number | T {
  const n = parseInt(raw ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * An on/off property: present without a value, or with any value but off,
 * which is how a run or style clears what it would inherit.
 */
export function isOn(el: Element | null): boolean {
  return !!el && !['0', 'false', 'off'].includes(wAttr(el, 'val') ?? '');
}

/** `table[key]` for a key from the file: `constructor` and the like are not in it. */
export function own<T>(table: Record<string, T>, key: string | null | undefined): T | undefined {
  return key != null && Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;
}
