/**
 * PPTX group + element dispatch serializer.
 *
 * `elementToXml` dispatches every element type to its dedicated serializer.
 * `groupToXml` emits a `<p:grpSp>` with the standard OOXML group transform
 * (`<a:xfrm>` with `<a:off>/<a:ext>/<a:chOff>/<a:chExt>`).
 *
 * chOff / chExt semantics (confirmed against src/import/pptx/shape.ts
 * `parseGrpSp` and src/import/pptx/group.ts `composeGroupTransform`):
 *   - Children are stored in group-local coords (0..refSize.w × 0..refSize.h).
 *   - `chOff` = (0, 0) — the local origin is never shifted relative to itself.
 *   - `chExt` = refSize ?? frame.{w,h} — the denominator of the
 *     local-to-world scale. The importer derives scale as ext/chExt, so
 *     setting chExt = refSize and ext = frame.{w,h} reproduces the
 *     original scale factor on re-import.
 *
 * Group effects follow the transform in `<p:grpSpPr>`.
 */
import type {
  ChartElement,
  Element,
  GroupElement,
  ImageElement,
  TextElement,
} from '../../model/element.js';
import type { ConnectorElement } from '../../model/connector.js';
import { pxToEmuX, pxToEmuY, radToRot60k } from './units.js';
import { shapeToXml, textElementToXml } from './shape.js';
import { effectsToXml } from './effects.js';
import { imageToXml, pictureFrame, type MediaRIds } from './image.js';
import { canFrameObject, objectFrameXml } from './ole.js';
import { readEmbeddedObject, type EmbeddedObjectFile } from '../../model/embedded-object.js';
import type { MediaSize, PictureResolver } from './picture.js';
import { tableToXml } from './table.js';
import { connectorToXml, type ConnectorBox, type ConnectorGlueRefs } from './connector.js';
import { chartFrameToXml } from './chart.js';
import { withElementLink, type HyperlinkRIdResolver } from './link.js';
import { escapeXmlAttr } from './xml.js';

export interface ElementXmlCtx {
  /**
   * Resolve the relationship ID for an image element's embedded media, or
   * `null` when the image was dropped (its bytes could not be fetched and the
   * caller opted into surviving that) and the element must be omitted.
   */
  resolveImageRId(el: ImageElement): string | null;
  /**
   * The same for the picture of a background or a fill, by its `src`.
   * Optional: absent ⇒ those export their color alone.
   */
  resolvePicture?: PictureResolver;
  /**
   * The image's natural pixel size, read from its fetched bytes, so
   * `imageToXml` can bake `data.fit` into OOXML. `null` when unknown.
   */
  resolveImageSize?(el: ImageElement): MediaSize | null;
  /** The video or sound of a picture, once its file is in the archive. Optional: absent ⇒ posters only. */
  resolveMediaRIds?(el: ImageElement): MediaRIds | null;
  /** Compute the bounding frame for a connector (from its start/end endpoints). */
  connectorFrame(el: ConnectorElement): ConnectorBox;
  /** What its ends are attached to. Optional: absent ⇒ written as free. */
  connectorGlue?(el: ConnectorElement): ConnectorGlueRefs;
  /**
   * The text box a labelled connector exports alongside itself (PPTX
   * connectors carry no text), or null. Optional: absent ⇒ labels drop.
   */
  connectorLabel?(el: ConnectorElement): TextElement | null;
  /**
   * Write the chart part of a chart element and return its relationship ID;
   * `null` when it has no series. Optional: absent ⇒ charts drop.
   */
  addChart?(el: ChartElement): string | null;
  /** Write the file of an embedded object and return its relationship ID. */
  addObject?(object: EmbeddedObjectFile): string;
  /** Told of an object of which only the picture is written. */
  onObjectDropped?(): void;
  /**
   * Resolve the link of a text run or an element to a slide-local relationship
   * ID for `<a:hlinkClick>`. Threaded into every text-bearing serializer
   * (shape, text box, table cell).
   */
  resolveHyperlinkRId: HyperlinkRIdResolver;
}

/**
 * Dispatch a single element to its dedicated PPTX serializer.
 *
 * `text` elements are serialized via `textElementToXml` which emits
 * `<p:cNvSpPr txBox="1"/>` — the OOXML marker that causes the importer
 * to reconstruct a `TextElement` (not a `ShapeElement`) on re-import.
 */
export function elementToXml(el: Element, ctx: ElementXmlCtx): string {
  const playsMedia = el.type === 'image' && !!ctx.resolveMediaRIds?.(el);
  return withElementLink(bareElementToXml(el, ctx), el.type === 'connector' ? el : el.data, ctx.resolveHyperlinkRId, playsMedia);
}

function bareElementToXml(el: Element, ctx: ElementXmlCtx): string {
  switch (el.type) {
    case 'text':
      return textElementToXml(el, ctx.resolveHyperlinkRId, ctx.resolvePicture);
    case 'shape':
      return shapeToXml(el, ctx.resolveHyperlinkRId, ctx.resolvePicture);
    case 'image': {
      // A dropped image is skipped the way a chart without data is: the
      // element disappears, the rest of the slide still exports.
      const rId = ctx.resolveImageRId(el);
      if (!rId) return '';
      const pic = imageToXml(el, rId, ctx.resolveImageSize?.(el), ctx.resolveMediaRIds?.(el), ctx.resolvePicture);
      const object = ctx.addObject && readEmbeddedObject(el.data.object);
      if (!object) return pic;
      const objectRId = canFrameObject(el) ? ctx.addObject!(object) : undefined;
      if (objectRId === undefined) ctx.onObjectDropped?.();
      return objectRId === undefined ? pic : objectFrameXml(el, pictureFrame(el, ctx.resolveImageSize?.(el)), pic, object, objectRId);
    }
    case 'table':
      return tableToXml(el, ctx.resolveHyperlinkRId, ctx.resolvePicture);
    case 'connector': {
      const label = ctx.connectorLabel?.(el) ?? null;
      return (
        connectorToXml(el, ctx.connectorFrame(el), ctx.connectorGlue?.(el)) +
        (label ? textElementToXml(label, ctx.resolveHyperlinkRId) : '')
      );
    }
    case 'group':
      return groupToXml(el, ctx);
    case 'chart': {
      const rId = ctx.addChart?.(el);
      return rId ? chartFrameToXml(el, rId) : '';
    }
  }
}

/**
 * Serialize a {@link GroupElement} to a `<p:grpSp>` element.
 *
 * The OOXML group transform carries four boxes:
 *   `<a:off>`   — group position in the parent (world) coordinate space
 *   `<a:ext>`   — group size in the parent (world) coordinate space
 *   `<a:chOff>` — local-space origin (always 0, 0 in our model)
 *   `<a:chExt>` — local-space extent = refSize (the denominator for child scaling)
 *
 * Children are recursed through `elementToXml`, which handles arbitrary
 * nesting depth.
 */
export function groupToXml(el: GroupElement, ctx: ElementXmlCtx): string {
  const { frame, data } = el;
  const ref = data.refSize ?? { w: frame.w, h: frame.h };

  const rot = frame.rotation ? ` rot="${radToRot60k(frame.rotation)}"` : '';
  const fh = frame.flipH ? ' flipH="1"' : '';
  const fv = frame.flipV ? ' flipV="1"' : '';
  const xfrm =
    `<a:xfrm${rot}${fh}${fv}>` +
    `<a:off x="${pxToEmuX(frame.x)}" y="${pxToEmuY(frame.y)}"/>` +
    `<a:ext cx="${pxToEmuX(frame.w)}" cy="${pxToEmuY(frame.h)}"/>` +
    `<a:chOff x="0" y="0"/>` +
    `<a:chExt cx="${pxToEmuX(ref.w)}" cy="${pxToEmuY(ref.h)}"/>` +
    `</a:xfrm>`;

  const nv =
    `<p:nvGrpSpPr>` +
    `<p:cNvPr id="0" name="${escapeXmlAttr(el.id)}"/>` +
    `<p:cNvGrpSpPr/>` +
    `<p:nvPr/>` +
    `</p:nvGrpSpPr>`;

  const children = data.children.map((c) => elementToXml(c, ctx)).join('');

  // Every child serialized away (dropped images, charts without data). A
  // `<p:grpSp>` with no shape children is not valid OOXML — PowerPoint
  // rejects the part rather than ignoring the empty group. Drop the group
  // itself, the same way its children were dropped; a group that carries
  // nothing renders nothing.
  if (!children) return '';

  return `<p:grpSp>${nv}<p:grpSpPr>${xfrm}${effectsToXml(data.effects, { group: true })}</p:grpSpPr>${children}</p:grpSp>`;
}
