import { hasUrlAlteringChars } from '@wafflebase/core/url';
import type { ConnectorElement } from '../model/connector';
import type { Element } from '../model/element';
import { buildElementWorldLookup } from '../model/group';
import { readLink } from '../model/links';
import {
  connectorExportFrame,
  connectorGlue,
  connectorTargets,
  groupRotation,
} from './pptx/connector-frame';
import { elementToXml, type ElementXmlCtx } from './pptx/group';
import { withEmuPerPx } from './pptx/units';
import { escapeXmlAttr, xmlChars } from './pptx/xml';

/** Sheets lay out in CSS px. */
const EMU_PER_CSS_PX = 9525;

const NAMESPACES =
  'xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"' +
  ' xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"' +
  ' xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';

/**
 * Writes an element as the `<xdr:sp>`, `<xdr:cxnSp>` or `<xdr:grpSp>` of an
 * `.xlsx` drawing part: the inverse of `parseXlsxDrawingObject`, over the PPTX
 * serializers. `undefined` for what has no such form.
 *
 * Two things only the writer of the drawing part can settle:
 * - Object ids count from 1 here. It shifts them, and the ids of `<a:stCxn>`
 *   and `<a:endCxn>`, past those in use.
 * - `r:id` of a link holds the address, to be replaced by a relationship id.
 */
export function serializeXlsxDrawingObject(
  element: Element,
  { name }: { name?: string } = {},
): string | undefined {
  const root = drawable(element);
  if (!root) return undefined;
  const xml = withEmuPerPx(EMU_PER_CSS_PX, () => elementToXml(root, contextOf([root])));
  if (!xml) return undefined;
  return numbered(xmlChars(xml), name)
    .replace(/<p:nvPr\/>/g, '')
    .replace(/<(\/?)p:/g, '<$1xdr:')
    // A jump between slides, which leads nowhere here.
    .replace(/<a:(hlink\w+) r:id=""[^>]*?(?:\/>|>.*?<\/a:\1>)/gs, '')
    .replace(/^<xdr:\w+/, `$& ${NAMESPACES}`);
}

/** `el` without the pictures, tables and charts in it. */
function drawable(el: Element): Element | undefined {
  if (el.type === 'group') {
    const children = el.data.children.flatMap((c) => drawable(c) ?? []);
    return children.length > 0 ? { ...el, data: { ...el.data, children } } : undefined;
  }
  return el.type === 'shape' || el.type === 'text' || el.type === 'connector' ? el : undefined;
}

/**
 * As for the links of cells: none with a user name, which can make one host look
 * like another, and none a reader could take for another address.
 */
function isPlainAddress(href: string): boolean {
  if (hasUrlAlteringChars(href) || readLink(href)?.kind !== 'url') return false;
  const { username, password } = new URL(href);
  return !username && !password;
}

function contextOf(elements: Element[]): ElementXmlCtx {
  const world = buildElementWorldLookup(elements);
  const targets = (el: ConnectorElement) => connectorTargets(el, elements, world);
  return {
    resolveImageRId: () => null,
    connectorFrame: (el) => ({
      ...connectorExportFrame(el, targets(el)),
      groupRotation: groupRotation(el, elements),
    }),
    connectorGlue: (el) => connectorGlue(el, targets(el)),
    resolveHyperlinkRId: (href) => (isPlainAddress(href) ? href : null),
  };
}

function numbered(xml: string, rootName: string | undefined): string {
  const ids = new Map<string, number>();
  let count = 0;
  return xml
    .replace(/<p:cNvPr id="0" name="([^"]*)"/g, (_, elementId: string) => {
      count += 1;
      ids.set(elementId, count);
      const name = count === 1 && rootName ? escapeXmlAttr(xmlChars(rootName)) : elementId;
      return `<p:cNvPr id="${count}" name="${name}"`;
    })
    .replace(/<a:(stCxn|endCxn) id="([^"]*)" (idx="\d+"\/>)/g, (_, tag: string, elementId: string, rest: string) =>
      ids.has(elementId) ? `<a:${tag} id="${ids.get(elementId)}" ${rest}` : '',
    );
}
