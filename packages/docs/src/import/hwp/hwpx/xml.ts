/**
 * Minimal DOM helpers for the HWPX reader.
 *
 * HWPX parts use prefixed OWPML namespaces (`hp:`, `hh:`, `hc:`…), but real
 * files also re-declare them under generated prefixes (`ns1:p`), so every
 * lookup here goes by local name only. Only basic DOM APIs are used
 * (childNodes, attributes, localName) so the same code runs on the browser
 * `DOMParser` and on `@xmldom/xmldom` in Node.
 */
import { HwpImportError } from '../limits.js';

const ELEMENT_NODE = 1;
const TEXT_NODE = 3;
const CDATA_SECTION_NODE = 4;

/** Parse one XML part; throws `HwpImportError('invalid')` when malformed. */
export function parseXml(text: string, part: string): Element {
  const source = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text;
  let doc: Document;
  try {
    doc = new DOMParser().parseFromString(source, 'application/xml');
  } catch {
    throw new HwpImportError('invalid', `Malformed XML in ${part}`);
  }
  const root = doc?.documentElement;
  if (!root || localName(root) === 'parsererror' || doc.getElementsByTagName('parsererror').length > 0) {
    throw new HwpImportError('invalid', `Malformed XML in ${part}`);
  }
  return root;
}

/** Local (unprefixed) name of a node. */
export function localName(node: Node): string {
  const ln = (node as Element).localName;
  if (ln) return ln;
  const name = node.nodeName;
  const i = name.indexOf(':');
  return i >= 0 ? name.slice(i + 1) : name;
}

export function isElement(node: Node): node is Element {
  return node.nodeType === ELEMENT_NODE;
}

export function isText(node: Node): boolean {
  return node.nodeType === TEXT_NODE || node.nodeType === CDATA_SECTION_NODE;
}

/** Element children in document order. */
export function elementChildren(el: Element): Element[] {
  const out: Element[] = [];
  const nodes = el.childNodes;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (isElement(n)) out.push(n);
  }
  return out;
}

/** First element child with the given local name. */
export function child(el: Element, name: string): Element | undefined {
  const nodes = el.childNodes;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i];
    if (isElement(n) && localName(n) === name) return n;
  }
  return undefined;
}

/** All element children with the given local name. */
export function children(el: Element, name: string): Element[] {
  return elementChildren(el).filter((c) => localName(c) === name);
}

/** First descendant (depth-first, document order) with the given local name. */
export function descendant(el: Element, name: string): Element | undefined {
  const stack: Element[] = [el];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur !== el && localName(cur) === name) return cur;
    const kids = elementChildren(cur);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return undefined;
}

/** All descendants with the given local name, in document order. */
export function descendants(el: Element, name: string): Element[] {
  const out: Element[] = [];
  const stack: Element[] = [el];
  while (stack.length > 0) {
    const cur = stack.pop()!;
    if (cur !== el && localName(cur) === name) out.push(cur);
    const kids = elementChildren(cur);
    for (let i = kids.length - 1; i >= 0; i--) stack.push(kids[i]);
  }
  return out;
}

/** Attribute value by local name (prefix ignored); undefined when absent. */
export function attr(el: Element, name: string): string | undefined {
  const attrs = el.attributes;
  if (!attrs) return undefined;
  for (let i = 0; i < attrs.length; i++) {
    const a = attrs[i];
    if (a.name === name || localName(a) === name) return a.value;
  }
  return undefined;
}

/** Integer attribute; `fallback` when absent or not a number. */
export function intAttr(el: Element | undefined, name: string, fallback = 0): number {
  if (!el) return fallback;
  const v = attr(el, name);
  if (v === undefined) return fallback;
  const n = Number.parseInt(v, 10);
  return Number.isFinite(n) ? n : fallback;
}

/**
 * Signed 32-bit integer attribute. HWPX writes some signed lengths as their
 * unsigned bit pattern (`4294966548` = -748).
 */
export function signedAttr(el: Element | undefined, name: string, fallback = 0): number {
  const n = intAttr(el, name, fallback);
  return n > 0x7fffffff && n <= 0xffffffff ? n - 0x100000000 : n;
}

/** Float attribute; `fallback` when absent or not a number. */
export function numAttr(el: Element | undefined, name: string, fallback = 0): number {
  if (!el) return fallback;
  const v = attr(el, name);
  if (v === undefined) return fallback;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : fallback;
}

/** OWPML boolean (`1`/`true`). */
export function boolAttr(el: Element | undefined, name: string): boolean {
  if (!el) return false;
  const v = attr(el, name);
  return v === '1' || v === 'true' || v === 'TRUE';
}

/**
 * Normalize an OWPML color (`#RRGGBB`, `#AARRGGBB`, `none`) to lowercase
 * `#rrggbb`; `undefined` for none/transparent/unparseable.
 */
export function parseColor(value: string | undefined): string | undefined {
  if (!value) return undefined;
  const v = value.trim();
  if (v === '' || v.toLowerCase() === 'none') return undefined;
  const hex = v.startsWith('#') ? v.slice(1) : v;
  if (!/^[0-9a-fA-F]+$/.test(hex)) return undefined;
  if (hex.length === 6) return `#${hex.toLowerCase()}`;
  if (hex.length === 8) {
    // AARRGGBB; 0xFFFFFFFF is HWP's "no color".
    if (hex.toLowerCase() === 'ffffffff') return undefined;
    return `#${hex.slice(2).toLowerCase()}`;
  }
  return undefined;
}

/** Concatenated text of all descendant text nodes. */
export function textOf(el: Element): string {
  let out = '';
  const walk = (cur: Node) => {
    const nodes = cur.childNodes;
    for (let i = 0; i < nodes.length; i++) {
      const n = nodes[i];
      if (isText(n)) out += n.nodeValue ?? '';
      else if (isElement(n)) walk(n);
    }
  };
  walk(el);
  return out;
}

/**
 * Pick the branch of an `hp:switch`: the first `hp:case` whose
 * `required-namespace` the caller accepts, else `hp:default`.
 */
export function pickSwitchBranch(sw: Element, accept: (ns: string) => boolean): Element | undefined {
  for (const c of children(sw, 'case')) {
    if (accept(attr(c, 'required-namespace') ?? '')) return c;
  }
  return child(sw, 'default');
}
