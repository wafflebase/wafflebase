import type { Frame, ShapeElement, ShapeKind, Stroke, TextElement } from '../../model/element.js';
import { OPEN_KIND_ENDS } from '../../model/arrowhead.js';
import { pxToEmuX, pxToEmuY, radToRot60k } from './units.js';
import { fillXml } from './color.js';
import { areaFillXml, type PictureResolver } from './picture.js';
import { textBodyToXml } from './text.js';
import type { HyperlinkRIdResolver } from './link.js';
import { effectsToXml } from './effects.js';
import { freeformToCustGeom } from './freeform.js';
import { arrowXml, capAttr, dashXml, joinXml } from './connector.js';
import { avLstXml, attr, escapeXmlAttr } from './xml.js';
import { presetAdjustmentNames, presetDefinition } from '../../view/canvas/shapes/preset.js';

/**
 * Map a `ShapeKind` to the OOXML `prst` attribute value: the same name, but
 * for `pentagonArrow`, which is `homePlate`.
 *
 * `ShapeKind` is a *type-only* union: `data.kind` is whatever JSON was
 * persisted, and the v1 content PUT API lets an authenticated caller store an
 * arbitrary string there. Interpolating that straight into the `prst`
 * attribute would let it close the attribute and inject its own DrawingML into
 * any `.pptx` a victim later exports. So whatever has no preset definition
 * degrades to `rect` — a valid file rather than a corrupt or attacker-shaped
 * one.
 */
export function kindToPrst(kind: ShapeKind): string {
  if (kind === 'pentagonArrow') return 'homePlate';
  return presetDefinition(kind) ? kind : 'rect';
}

/**
 * Serialize a {@link Frame} to an `<a:xfrm>` element.
 *
 * **Rotation units:** `Frame.rotation` is stored in radians (set by
 * `rotEmuToRad` during PPTX import). `radToRot60k` converts to OOXML
 * 60 000ths-of-a-degree.
 *
 * `flipH` / `flipV` are optional on Frame; omitting them when
 * falsy keeps the attribute list compact and round-trip stable.
 */
export function xfrmXml(frame: Frame): string {
  const rot = frame.rotation ? ` rot="${radToRot60k(frame.rotation)}"` : '';
  const fh = frame.flipH ? ' flipH="1"' : '';
  const fv = frame.flipV ? ' flipV="1"' : '';
  return (
    `<a:xfrm${rot}${fh}${fv}>` +
    `<a:off x="${pxToEmuX(frame.x)}" y="${pxToEmuY(frame.y)}"/>` +
    `<a:ext cx="${pxToEmuX(frame.w)}" cy="${pxToEmuY(frame.h)}"/>` +
    `</a:xfrm>`
  );
}

/**
 * Serialize a {@link Stroke} to an `<a:ln>` element, or `''` if absent.
 *
 * `arrowheads` (freeform line ends) map to `<a:headEnd>`/`<a:tailEnd>`,
 * inverse of the importer — see {@link arrowXml}. Emitted only when a
 * stroke is present, since arrowheads have no meaning without a line.
 */
export function lineXml(
  stroke: Stroke | undefined,
  arrowheads?: ShapeElement['data']['arrowheads'],
): string {
  if (!stroke) return '';
  const w = pxToEmuX(stroke.width);
  const fill = fillXml(stroke.color);
  const dash = dashXml(stroke.dash, stroke.dashes);
  const head = arrowXml('headEnd', arrowheads?.start);
  const tail = arrowXml('tailEnd', arrowheads?.end);
  return `<a:ln w="${w}"${capAttr(stroke)}>${fill}${dash}${joinXml(stroke)}${head}${tail}</a:ln>`;
}

/**
 * Serialize a {@link ShapeElement} to a `<p:sp>` element.
 *
 * - Preset geometry uses `<a:prstGeom prst="...">` with an `<a:avLst>`
 *   carrying OOXML-style adjustment values.
 * - `kind === 'freeform'` emits `<a:custGeom>` from the stored path.
 * - Text body uses `<p:txBody>` (the PPTX namespace for shapes), not
 *   `<a:txBody>` (the DrawingML namespace used in table cells).
 * - The `id` attribute on `<p:cNvPr>` is set to `"0"`; the
 *   PPTX-level shape-id is assigned by the slide assembly layer.
 */
export function shapeToXml(
  el: ShapeElement,
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
): string {
  const { data, frame } = el;

  // For freeform with a path → custGeom; freeform without path → rect fallback
  // (prst="freeform" is not valid OOXML and causes PowerPoint to reject the file).
  const geom =
    data.kind === 'freeform' && data.path
      ? freeformToCustGeom(data.path, frame)
      : data.kind === 'freeform'
        ? `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>`
        : // `kindToPrst` already closes this to a known preset name; the
          // escape is belt-and-braces at the attribute sink itself.
          `<a:prstGeom prst="${escapeXmlAttr(kindToPrst(data.kind))}">${avLstXml(data.adjustments, presetAdjustmentNames(data.kind))}</a:prstGeom>`;

  const fill = data.fill ? areaFillXml(data.fill, resolvePicture) : '<a:noFill/>';

  const spPr =
    `<p:spPr>` +
    xfrmXml(frame) +
    geom +
    fill +
    // Only freeforms and the presets with loose ends draw arrowheads; don't
    // emit head/tailEnd onto another shape's line even if the field were set.
    lineXml(
      data.stroke,
      data.kind === 'freeform' || OPEN_KIND_ENDS.has(data.kind) ? data.arrowheads : undefined,
    ) +
    effectsToXml(data.effects) +
    `</p:spPr>`;

  const txBody = data.text
    ? textBodyToXml(
        // The renderer centers shape text that sets no anchor; OOXML's
        // default is the top.
        { ...data.text, verticalAnchor: data.text.verticalAnchor ?? 'middle' },
        'p:txBody',
        resolveHyperlinkRId,
        resolvePicture,
        el.frame,
      )
    : `<p:txBody><a:bodyPr/><a:p/></p:txBody>`;

  const descrAttr = attr('descr', data.alt);
  const nv =
    `<p:nvSpPr>` +
    `<p:cNvPr id="0" name="${escapeXmlAttr(el.id)}"${descrAttr}/>` +
    `<p:cNvSpPr/>` +
    `<p:nvPr/>` +
    `</p:nvSpPr>`;

  return `<p:sp>${nv}${spPr}${txBody}</p:sp>`;
}

/**
 * Serialize a {@link TextElement} to a `<p:sp>` element with `txBox="1"`.
 *
 * A text element is a standalone text box — it maps to an OOXML `<p:sp>`
 * with `<p:cNvSpPr txBox="1"/>`. Without the `txBox="1"` marker the
 * PPTX importer would re-read it as a `ShapeElement` (kind: 'rect'), not
 * a `TextElement`, so round-trip type fidelity requires emitting it.
 *
 * Text elements carry no geometry fill (just an optional stroke/fill on the
 * box border), so `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` is used
 * as the mandatory geometry placeholder alongside `<a:noFill/>` (unless an
 * explicit fill is present).
 */
export function textElementToXml(
  el: TextElement,
  resolveHyperlinkRId?: HyperlinkRIdResolver,
  resolvePicture?: PictureResolver,
): string {
  const { data, frame } = el;

  const fill = data.fill ? areaFillXml(data.fill, resolvePicture) : '<a:noFill/>';

  const spPr =
    `<p:spPr>` +
    xfrmXml(frame) +
    `<a:prstGeom prst="rect"><a:avLst/></a:prstGeom>` +
    fill +
    lineXml(data.stroke) +
    effectsToXml(data.effects) +
    `</p:spPr>`;

  const txBody = textBodyToXml(
    {
      blocks: data.blocks,
      autofit: data.autofit,
      autofitSaved: data.autofitSaved,
      verticalAnchor: data.verticalAnchor,
      ...(data.inset ? { inset: data.inset } : {}),
      direction: data.direction,
      wrap: data.wrap,
      columns: data.columns,
      anchorCenter: data.anchorCenter,
      rotation: data.rotation,
      upright: data.upright,
      warp: data.warp,
      threeD: data.threeD,
    },
    'p:txBody',
    resolveHyperlinkRId,
    resolvePicture,
    frame,
  );

  const descrAttr = attr('descr', data.alt);
  const nv =
    `<p:nvSpPr>` +
    `<p:cNvPr id="0" name="${escapeXmlAttr(el.id)}"${descrAttr}/>` +
    `<p:cNvSpPr txBox="1"/>` +
    `<p:nvPr/>` +
    `</p:nvSpPr>`;

  return `<p:sp>${nv}${spPr}${txBody}</p:sp>`;
}
