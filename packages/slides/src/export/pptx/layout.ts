import { builtInLayoutId } from '../../model/layout.js';
import { LAYOUT_NAME_PREFIX } from '../../import/pptx/layout.js';
import type { Layout } from '../../model/presentation.js';
import type { ElementXmlCtx } from './group.js';
import { backgroundToXml, EMPTY_SP_TREE, spTreeXml } from './slide.js';
import { escapeXmlAttr } from './xml.js';

/**
 * Built-in layout id → `ST_SlideLayoutType`, the closest there is. Several of
 * ours share one, so `matchingName` tells them apart when we read the file
 * again. That attribute (19.3.1.39) is the name a layout goes by when
 * PowerPoint looks for its counterpart in another template.
 *
 * A `Map`, not an object literal: `layout.id` is persisted JSON — custom
 * layouts carry arbitrary ids and the content PUT API lets a caller store any
 * string — and an object lookup consults the prototype chain, so an id of
 * `constructor` / `toString` would resolve to an inherited `Object.prototype`
 * member, survive the `?? 'blank'` fallback and be stringified into the
 * `type` attribute. `Map.get` only ever returns an own entry.
 */
const BUILT_IN_TO_TYPE = new Map<string, string>([
  ['title-slide', 'title'],
  ['section-header', 'secHead'],
  ['title-body', 'obj'],
  ['title-two-columns', 'twoColTx'],
  ['title-only', 'titleOnly'],
  ['one-column-text', 'objOnly'],
  ['blank', 'blank'],
  ['main-point', 'titleOnly'],
  ['section-title-description', 'obj'],
  ['caption', 'objTx'],
  ['big-number', 'blank'],
  ['quote', 'title'],
  ['image-text', 'picTx'],
]);

/**
 * Serialize a `Layout` to `ppt/slideLayouts/slideLayoutN.xml` content.
 *
 * Emits `type` and `matchingName` so that `import/pptx/layout.ts`
 * `parseLayout` can re-derive the same built-in layout id on round-trip.
 *
 * The background is written when the layout has one of its own.
 *
 * The decoration (`staticElements`) becomes the layout's shapes; it needs
 * `ctx` to wire its images and links, and is left out without one. Placeholders
 * are not written: their geometry is derived from BUILT_IN_LAYOUTS at import
 * time, not from the XML.
 */
export function layoutToXml(layout: Layout, index: number, ctx?: ElementXmlCtx): string {
  const id = builtInLayoutId(layout.id);
  const type = BUILT_IN_TO_TYPE.get(id);
  const nameAttr = escapeXmlAttr(layout.name ?? `Layout${index}`);

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sldLayout` +
    ` xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
    (type ? ` matchingName="${LAYOUT_NAME_PREFIX}${id}"` : '') +
    ` type="${type ?? 'blank'}"${layout.hideMasterShapes ? ' showMasterSp="0"' : ''}` +
    `>` +
    `<p:cSld name="${nameAttr}">` +
    backgroundToXml(layout.background, ctx) +
    (ctx ? spTreeXml(layout.staticElements ?? [], ctx).xml : EMPTY_SP_TREE) +
    `</p:cSld>` +
    `</p:sldLayout>`
  );
}
