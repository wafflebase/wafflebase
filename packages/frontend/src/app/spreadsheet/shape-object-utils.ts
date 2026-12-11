import type { SheetShape } from "@wafflebase/sheets";
import type { Element } from "@wafflebase/slides";

/**
 * Pure helpers for `shape-object-layer`. A {@link SheetShape} stores a slides
 * element whose frame sits at `(0, 0, width, height)`; these keep that true
 * as the shape is resized and decide how far its painting may spill.
 *
 * Type-only slides imports on purpose: this module must not pull the slides
 * engine into whatever chunk imports it.
 */

/**
 * Margin painted around the shape box, in CSS px at zoom 1, so strokes,
 * arrowheads and shadows that straddle the frame edge are not clipped.
 */
export const SHAPE_PAINT_BLEED = 16;

type Endpoint = { kind: string; x?: number; y?: number };

/**
 * The element to paint in a `width` × `height` box: its frame moved to the
 * origin and sized to the box. A group pins its child space (`refSize`) to
 * the size it had so its children scale with it, and a connector — painted
 * from its endpoints, not its frame — scales its free endpoints instead.
 *
 * Returns the input when it already fits, and never mutates it: it may be a
 * live CRDT value.
 */
export function fitShapeElement(
  element: Element,
  width: number,
  height: number,
): Element {
  const frame = element.frame;
  if (!frame) return element;
  if (
    frame.x === 0 &&
    frame.y === 0 &&
    frame.w === width &&
    frame.h === height
  ) {
    return element;
  }
  const fitted = { ...frame, x: 0, y: 0, w: width, h: height };

  if (element.type === "connector") {
    // A flat connector has a zero-size axis; leave that axis unscaled.
    const sx = frame.w > 0 ? width / frame.w : 1;
    const sy = frame.h > 0 ? height / frame.h : 1;
    const scale = <T extends Endpoint>(endpoint: T): T =>
      endpoint.kind === "free"
        ? { ...endpoint, x: (endpoint.x ?? 0) * sx, y: (endpoint.y ?? 0) * sy }
        : endpoint;
    return {
      ...element,
      frame: fitted,
      start: scale(element.start),
      end: scale(element.end),
    };
  }

  if (element.type === "group") {
    return {
      ...element,
      frame: fitted,
      data: {
        ...element.data,
        refSize: element.data.refSize ?? { w: frame.w, h: frame.h },
      },
    };
  }

  return { ...element, frame: fitted } as Element;
}

/**
 * How far, in CSS px at zoom 1, a shape's canvas extends past its box on
 * each side: the fixed bleed plus whatever a rotation pushes the shape's
 * bounding box beyond the unrotated one.
 */
export function shapePaintPadding(
  width: number,
  height: number,
  rotation = 0,
): { x: number; y: number } {
  const cos = Math.abs(Math.cos(rotation));
  const sin = Math.abs(Math.sin(rotation));
  const boundsW = width * cos + height * sin;
  const boundsH = width * sin + height * cos;
  return {
    x: SHAPE_PAINT_BLEED + Math.max(0, (boundsW - width) / 2),
    y: SHAPE_PAINT_BLEED + Math.max(0, (boundsH - height) / 2),
  };
}

/**
 * Backing-store limits for one shape canvas. iOS Safari refuses a canvas over
 * 16,777,216 pixels and paints nothing; browsers also cap each side.
 */
export const SHAPE_CANVAS_MAX_AREA = 16_777_216;
export const SHAPE_CANVAS_MAX_SIDE = 8192;

/**
 * Device pixels per CSS px for a shape canvas of `cssWidth` × `cssHeight`:
 * the device pixel ratio, lowered so a large shape at high zoom stays within
 * the canvas limits and renders softer instead of blank.
 */
export function shapeCanvasScale(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
): number {
  let scale = dpr;
  if (cssWidth > 0 && cssHeight > 0) {
    scale = Math.min(
      scale,
      Math.sqrt(SHAPE_CANVAS_MAX_AREA / (cssWidth * cssHeight)),
    );
  }
  if (cssWidth > 0) scale = Math.min(scale, SHAPE_CANVAS_MAX_SIDE / cssWidth);
  if (cssHeight > 0) scale = Math.min(scale, SHAPE_CANVAS_MAX_SIDE / cssHeight);
  return scale;
}

/**
 * A Yorkie object (or plain value) as a JSON string. Its proxies serialize
 * through `toJSON()`, which returns a string, so spreading or
 * `JSON.stringify`-ing one directly would copy proxies or double-encode.
 */
export function shapeElementJson(value: unknown): string {
  if (value == null) return "null";
  const toJSON = (value as { toJSON?: () => unknown }).toJSON;
  if (typeof toJSON === "function") {
    const out = toJSON.call(value);
    return typeof out === "string" ? out : JSON.stringify(out);
  }
  return JSON.stringify(value);
}

/**
 * Write a move or resize onto `shape` (a Yorkie proxy inside `doc.update`).
 * A size change also refits the stored element so its frame stays at
 * `(0, 0, width, height)`, the invariant every reader of `SheetShape` relies
 * on.
 */
export function applyShapePatch(
  shape: SheetShape,
  patch: Partial<Pick<SheetShape, "anchor" | "offsetX" | "offsetY" | "width" | "height">>,
): void {
  if (patch.anchor !== undefined) shape.anchor = patch.anchor;
  if (patch.offsetX !== undefined) shape.offsetX = patch.offsetX;
  if (patch.offsetY !== undefined) shape.offsetY = patch.offsetY;

  const width = patch.width ?? shape.width;
  const height = patch.height ?? shape.height;
  if (width === shape.width && height === shape.height) return;
  shape.width = width;
  shape.height = height;
  const element = JSON.parse(shapeElementJson(shape.element)) as Element;
  shape.element = fitShapeElement(
    element,
    width,
    height,
  ) as unknown as SheetShape["element"];
}

/**
 * The stored element as a paintable slides element, or `null` when it is
 * missing or malformed (no `type`), so one bad record renders nothing instead
 * of taking the sheet view down.
 */
export function parseShapeElement(json: string): Element | null {
  let value: unknown;
  try {
    value = JSON.parse(json);
  } catch {
    return null;
  }
  if (
    !value ||
    typeof value !== "object" ||
    typeof (value as { type?: unknown }).type !== "string"
  ) {
    return null;
  }
  return value as Element;
}
