import type { ConnectorElement } from '../../model/connector.js';
import { PRESET_SLACK, movePresetLeg, presetBox } from '../../model/connector-preset.js';
import type { Element, Frame, GroupElement } from '../../model/element.js';
import { pathCurves, type Point } from '../../view/canvas/routing.js';
import { applyInverseMatrix, composeAncestorTransform, findElementPath } from '../../model/group.js';
import { exportedSiteIndex } from '../../view/canvas/connection-sites/index.js';
import type { ConnectorBox, ConnectorGlueRefs } from './connector.js';
import {
  activeConnectorPreset,
  buildConnectorPath,
  computeConnectorFrame,
  resolveEndpoint,
} from '../../view/canvas/connector-frame.js';

/**
 * The elements `el` is attached to, by id, placed in the coordinates its free
 * ends and `<a:xfrm>` are in: those of its group. `world` has every element of
 * `elements` where it stands on the slide.
 */
export function connectorTargets(
  el: ConnectorElement,
  elements: Element[],
  world: ReadonlyMap<string, Element>,
): ReadonlyMap<string, Element> {
  const groups = (findElementPath(elements, el.id) ?? []).slice(0, -1) as GroupElement[];
  if (groups.length === 0 || (el.start.kind === 'free' && el.end.kind === 'free')) return world;
  const transform = composeAncestorTransform(groups);
  const targets = new Map<string, Element>();
  for (const end of [el.start, el.end]) {
    const target = end.kind === 'attached' ? world.get(end.elementId) : undefined;
    if (!target) continue;
    // A group without a width or height shows nothing of the connector.
    const flat = Math.abs(transform.a * transform.d - transform.b * transform.c) < 1e-9;
    targets.set(target.id, flat ? target : { ...target, frame: applyInverseMatrix(target.frame, transform) });
  }
  return targets;
}

/** How far the groups around `el` turn it, in radians. */
export function groupRotation(el: ConnectorElement, elements: Element[]): number {
  let sum = 0;
  let sense = 1;
  for (const { frame } of (findElementPath(elements, el.id) ?? []).slice(0, -1)) {
    sum += sense * frame.rotation;
    if (Boolean(frame.flipH) !== Boolean(frame.flipV)) sense = -sense;
  }
  return sum;
}

export function connectorGlue(el: ConnectorElement, targets: ReadonlyMap<string, Element>): ConnectorGlueRefs {
  const glue: ConnectorGlueRefs = {};
  for (const side of ['start', 'end'] as const) {
    const end = el[side];
    const target = end.kind === 'attached' ? targets.get(end.elementId) : undefined;
    const idx = target && end.kind === 'attached' ? exportedSiteIndex(target, end.siteIndex) : undefined;
    if (idx !== undefined) glue[side] = { elementId: target!.id, idx };
  }
  return glue;
}

/**
 * The `<a:xfrm>` box of a connector for PPTX export: the rendered path's
 * bounding box (without the stroke padding the canvas frame carries), plus
 * `flipH` / `flipV` when the start endpoint lies right of / below the end.
 *
 * OOXML draws a connector from its box's top-left to its bottom-right and
 * mirrors that by the flips; the importer resolves free endpoints the same
 * way (`resolveEndpoint` in `import/pptx/shape.ts`). The bbox alone loses
 * the direction, so an arrow drawn right-to-left came back pointing
 * left-to-right.
 *
 * An elbow or curve gets the frame of the preset it was imported with, or of
 * the one its route looks like, turned when it leaves up or down.
 */
export function connectorExportFrame(
  el: ConnectorElement,
  lookup: ReadonlyMap<string, Element>,
): ConnectorBox {
  const bent = bentBox(el, lookup);
  if (bent) return bent;
  const padded = computeConnectorFrame(el, lookup);
  // `computeConnectorFrame` pads the box by half the stroke width so the
  // canvas stroke stays inside the cached frame. OOXML draws the line
  // corner to corner of `<a:ext>`, so the pad would tilt a horizontal
  // connector by its stroke width; export the path's own bounds.
  const pad = (el.stroke?.width ?? 1) / 2;
  const frame: Frame = {
    x: padded.x + pad,
    y: padded.y + pad,
    w: Math.max(0, padded.w - pad * 2),
    h: Math.max(0, padded.h - pad * 2),
    rotation: 0,
  };
  const a = resolveEndpoint(el.start, lookup);
  const b = resolveEndpoint(el.end, lookup);
  // A sub-pixel difference is a straight horizontal/vertical line; flipping
  // it would only churn the XML.
  const flipH = a.x - b.x > 0.5;
  const flipV = a.y - b.y > 0.5;
  return {
    ...frame,
    ...(flipH ? { flipH: true } : {}),
    ...(flipV ? { flipV: true } : {}),
  };
}

type Preset = Parameters<typeof presetBox>[0];

function bentBox(el: ConnectorElement, lookup: ReadonlyMap<string, Element>): ConnectorBox | undefined {
  if (el.routing !== 'elbow' && el.routing !== 'curved') return undefined;
  const stored = activeConnectorPreset(el, lookup);
  if (stored) {
    const glued = el.start.kind === 'attached' || el.end.kind === 'attached';
    return presetBox(stored.preset, stored.start, stored.end, glued ? PRESET_SLACK : undefined);
  }

  const path = buildConnectorPath(el, lookup);
  const curve = pathCurves(path)?.[0];
  if (curve) {
    const { p0, c1, c2, p1 } = curve;
    const flat = (from: Point, to: Point) => Math.abs(to.x - from.x) >= Math.abs(to.y - from.y);
    const across = flat(p0, c1);
    if (across !== flat(p1, c2)) return routed(2, across, p0, p1, []);
    // The far point of the curve is where the preset's middle leg goes.
    return routed(3, across, p0, p1, [
      { x: (p0.x + 3 * c1.x + 3 * c2.x + p1.x) / 8, y: (p0.y + 3 * c1.y + 3 * c2.y + p1.y) / 8 },
    ]);
  }
  if (!('points' in path)) return undefined;
  const pts = path.points;
  const [a, b] = [pts[0], pts[pts.length - 1]];
  if (pts.length === 3) return routed(2, pts[1].y === a.y, a, b, []);
  const across = pts[1].x === pts[2].x;
  // `routeElbow`'s 5-point U runs past the end and back: a bentConnector5
  // whose last leg has no length.
  return routed(pts.length === 5 ? 5 : 3, across, a, b, pts.slice(1, pts.length - 1));
}

/** The box of a preset leaving along x (`across`) or y, one point per leg. */
function routed(bends: Preset['bends'], across: boolean, a: Point, b: Point, legs: Point[]): ConnectorBox {
  let preset: Preset = {
    bends,
    adj: Array.from({ length: bends - 2 }, () => 50000),
    angle: across ? 0 : Math.PI / 2,
    span: { x: b.x - a.x, y: b.y - a.y },
  };
  preset.adj.forEach((_, i) => {
    preset = { ...preset, ...movePresetLeg(preset, a, b, i, legs[i]) } as Preset;
  });
  return presetBox(preset, a, b);
}
