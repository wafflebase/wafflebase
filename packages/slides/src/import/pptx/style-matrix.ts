import type { ImageParseContext } from './image';
import { attr, attrInt, NS } from './xml';

/**
 * A theme's fill styles, which `<a:fillRef>` and `<p:bgRef>` point into. Each
 * entry is an ordinary fill element whose `phClr` colors stand for the color
 * of the reference.
 */
export interface FillStyles {
  /** `<a:fillStyleLst>`, for `idx` 1 and up. */
  fills: Element[];
  /** `<a:bgFillStyleLst>`, for `idx` 1001 and up. */
  backgrounds: Element[];
  /** Resolves the images of picture entries: the theme part's own rels. */
  imageCtx: ImageParseContext;
}

/** Child elements of `el`, in order. */
export function elementChildren(el: Element): Element[] {
  return Array.from(el.childNodes).filter((n): n is Element => n.nodeType === 1);
}

/**
 * The fill `ref` points at with its own color filled in, inside a host element
 * the ordinary fill parsers can read. `undefined` when it points at nothing.
 */
export function styledFill(ref: Element, styles: FillStyles | undefined): Element | undefined {
  const idx = attrInt(ref, 'idx') ?? 0;
  const entry = idx > 1000 ? styles?.backgrounds[idx - 1001] : styles?.fills[idx - 1];
  if (!entry) return undefined;
  const host = entry.ownerDocument.createElementNS(NS.A, 'a:spPr');
  host.appendChild(tinted(entry, ref));
  return host;
}

/**
 * The entry of a line or effect style list `ref` (`<a:lnRef>`,
 * `<a:effectRef>`) points at, with the reference's color filled in.
 */
export function styledEntry(ref: Element | undefined, entries: Element[] | undefined): Element | undefined {
  const entry = ref && entries?.[(attrInt(ref, 'idx') ?? 0) - 1];
  return entry && tinted(entry, ref);
}

function tinted(entry: Element, ref: Element): Element {
  const own = entry.cloneNode(true) as Element;
  const color = elementChildren(ref)[0];
  if (color) replacePlaceholderColor(own, color);
  return own;
}

function replacePlaceholderColor(el: Element, color: Element): void {
  for (const c of elementChildren(el)) {
    if (c.localName === 'schemeClr' && attr(c, 'val') === 'phClr') {
      const own = el.ownerDocument.importNode(color, true);
      // The entry's transforms apply to the color the reference made.
      for (const modifier of elementChildren(c)) own.appendChild(modifier.cloneNode(true));
      el.replaceChild(own, c);
    } else {
      replacePlaceholderColor(c, color);
    }
  }
}
