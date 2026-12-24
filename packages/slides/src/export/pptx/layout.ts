import { builtInLayoutId } from '../../model/layout.js';
import type { Layout } from '../../model/presentation.js';
import type { ElementXmlCtx } from './group.js';
import { backgroundToXml, EMPTY_SP_TREE, spTreeXml } from './slide.js';
import { escapeXmlAttr } from './xml.js';

/**
 * Built-in layout id → OOXML `<p:sldLayout type>` value.
 *
 * This is the inverse of `import/pptx/layout.ts` `TYPE_TO_BUILT_IN`.
 * The importer maps many-to-one (multiple OOXML types collapse to one
 * built-in id); the exporter picks the canonical primary type so that a
 * round-trip `export → import` re-derives the same built-in layout id.
 *
 * Canonical mapping (first/most-common type for each built-in):
 *   title-slide        ← title  (ctrTitle also maps here; title is primary)
 *   section-header     ← secHead
 *   title-body         ← obj    (tx/body also map here; obj is OOXML primary)
 *   title-two-columns  ← twoColTx
 *   title-only         ← titleOnly
 *   one-column-text    ← body
 *   blank              ← blank
 *   main-point, section-title-description, caption, big-number, quote,
 *   image-text
 *                      → no exact OOXML token; use 'blank' so a re-import
 *                        still produces a valid layout rather than crashing.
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
  ['one-column-text', 'body'],
  ['blank', 'blank'],
  // Wafflebase-specific layouts with no exact OOXML equivalent — use the
  // closest approximation so the importer still produces a valid result:
  //   main-point, caption, big-number → 'blank'
  //   section-title-description       → 'obj' (title+body is the closest match)
  ['main-point', 'blank'],
  ['section-title-description', 'obj'],
  ['caption', 'blank'],
  ['big-number', 'blank'],
  ['quote', 'blank'],
  ['image-text', 'blank'],
]);

/**
 * Serialize a `Layout` to `ppt/slideLayouts/slideLayoutN.xml` content.
 *
 * Emits the OOXML `type` attribute so that `import/pptx/layout.ts`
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
  const ooxmlType = BUILT_IN_TO_TYPE.get(builtInLayoutId(layout.id)) ?? 'blank';
  const nameAttr = escapeXmlAttr(layout.name ?? `Layout${index}`);

  return (
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<p:sldLayout` +
    ` xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main"` +
    ` xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"` +
    ` xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"` +
    ` type="${ooxmlType}"${layout.hideMasterShapes ? ' showMasterSp="0"' : ''}` +
    `>` +
    `<p:cSld name="${nameAttr}">` +
    backgroundToXml(layout.background, ctx) +
    (ctx ? spTreeXml(layout.staticElements ?? [], ctx).xml : EMPTY_SP_TREE) +
    `</p:cSld>` +
    `</p:sldLayout>`
  );
}
