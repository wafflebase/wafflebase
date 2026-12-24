import { freeformEnds } from '../../model/arrowhead';
import type { FontAliases } from '../../model/deck-fonts';
import type { ImageClip, ShapeElement, ShapeKind, Stroke, TextInset } from '../../model/element';
import { applyShade, representativeColor, resolveColor, type Theme } from '../../model/theme';
import { readPicture } from '../../model/picture';
import { paintFill } from './picture-renderer';
import { drawActionButton } from './shape-special';
import { drawLineWithHeads } from './arrowhead-renderer';
import { applyStroke, resetStroke, resolveFillStyle, type Outline, type PaintBox } from './render-context';
import {
  FACE_BUILDERS,
  LEADER_BUILDERS,
  OUTLINE_BUILDERS,
  PATH_BUILDERS,
} from './shapes';
import { isActionButton } from './shapes/action-buttons';
import type { FrameSize } from './shapes/builder';
import { buildFreeformPath } from './shapes/freeform';
import { GENERATED_SHAPE_TEXT_RECTS } from './shapes/shape-text-rects.generated';
import { paintTextBody } from './text-renderer';

export type { FrameSize } from './shapes/builder';
// `TextInset` lives in the model layer (used by `TextBody.inset`); re-exported
// here so existing view/editor callers keep importing it from the renderer.
export type { TextInset } from '../../model/element';

/**
 * Insets (in deck-canvas px at the default 1920×1080 size) applied when
 * painting a shape's `data.text`. Mirrors PowerPoint's default
 * `<a:bodyPr lIns="91440" tIns="45720">` — 0.1" / 0.05" — converted at
 * the deck scale (91440 EMU × 1920 / 12192000 EMU = 14.4 px;
 * 45720 EMU × 1920 / 12192000 EMU = 7.2 px). These match what an
 * unmodified shape in PowerPoint / Google Slides shows so inserted
 * shapes look right out of the box.
 *
 * Exported so the editor's `enterEditMode` can inset the in-place
 * text-box editing frame by the same amount — the user's caret and
 * glyphs while editing land where the committed paint will, without
 * a visible "shift" on commit.
 */
export const SHAPE_TEXT_PADDING = { x: 14.4, y: 7.2 } as const;

/**
 * Per-`ShapeKind` text rectangle from the OOXML preset geometry's
 * `<rect l t r b>` element, as fractions of the frame (0..1). PowerPoint
 * lays a shape's text inside this rectangle — for non-rectangular shapes
 * it is meaningfully inset from the bounding box so glyphs stay clear of
 * the silhouette's curves. Only kinds whose preset rect differs from the
 * full frame appear; kinds absent here use the full frame.
 *
 * The table is generated from the canonical `presetShapeDefinitions.xml`
 * (see `scripts/gen-shape-text-rects.mjs`); the chosen rect is composed
 * with the default `SHAPE_TEXT_PADDING` (PowerPoint's default `bodyPr`
 * inset, applied *inside* the preset rect) at the use sites in
 * {@link shapeTextInset}.
 */
export const SHAPE_TEXT_RECTS: Partial<
  Record<ShapeKind, { l: number; t: number; r: number; b: number }>
> = GENERATED_SHAPE_TEXT_RECTS;

/**
 * Text inset (px per side) for a shape's inline text: the kind's preset
 * text rectangle (if any) plus the default `SHAPE_TEXT_PADDING`. Shapes
 * without a preset rect fall back to a uniform `SHAPE_TEXT_PADDING` on
 * every side — i.e. the historical full-frame-minus-padding box.
 */
// Known limitation: for shapes with a very narrow preset rect (e.g.
// `leftRightRibbon`, `lightningBolt`), the composed inset can drive the inner
// text box to zero width/height at small frame sizes — `paintTextBody` clamps
// to `Math.max(0, …)`, so text simply doesn't render, matching PowerPoint's own
// confinement of inline text to that narrow band rather than overflowing.
// `pad` overrides the default `SHAPE_TEXT_PADDING` term when supplied — used
// to honor a shape's imported `<a:bodyPr>` insets (`data.text.inset`) while
// still composing them with the kind's preset text rectangle.
export function shapeTextInset(
  kind: ShapeKind,
  w: number,
  h: number,
  pad?: TextInset,
): TextInset {
  const p = pad ?? {
    left: SHAPE_TEXT_PADDING.x,
    top: SHAPE_TEXT_PADDING.y,
    right: SHAPE_TEXT_PADDING.x,
    bottom: SHAPE_TEXT_PADDING.y,
  };
  const rect = SHAPE_TEXT_RECTS[kind];
  if (!rect) {
    return { ...p };
  }
  return {
    left: rect.l * w + p.left,
    top: rect.t * h + p.top,
    right: (1 - rect.r) * w + p.right,
    bottom: (1 - rect.b) * h + p.bottom,
  };
}

/**
 * The inset text frame for a shape, in the same coordinate space as the
 * passed frame. Used by the editor so the in-place editing box and caret
 * land exactly where {@link paintShapeText} paints the committed glyphs.
 */
export function shapeTextFrame(
  kind: ShapeKind,
  frame: { x: number; y: number; w: number; h: number; rotation: number },
  pad?: TextInset,
): { x: number; y: number; w: number; h: number; rotation: number } {
  const ins = shapeTextInset(kind, frame.w, frame.h, pad);
  return {
    x: frame.x + ins.left,
    y: frame.y + ins.top,
    w: Math.max(0, frame.w - ins.left - ins.right),
    h: Math.max(0, frame.h - ins.top - ins.bottom),
    rotation: frame.rotation,
  };
}

const placeholderWarned = new Set<string>();

/**
 * Shape kinds whose path geometry depends on the `evenodd` fill rule.
 * The dispatcher passes `'evenodd'` to `ctx.fill(path, ...)` for these
 * kinds so concentric counter-clockwise sub-paths punch holes (donut)
 * rather than filling the whole interior. `noSmoking` also relies on
 * even-odd because its inner holes are C-shaped sub-paths whose CCW
 * winding would otherwise need real winding-rule support to register
 * as holes in the JSDOM test shim.
 */
export const EVENODD_KINDS: ReadonlySet<ShapeKind> = new Set([
  'donut',
  'noSmoking',
]);

/**
 * Shape kinds whose `PathBuilder` returns an open (un-`closePath`'d)
 * polyline. Stroking traces just the visible outline as intended,
 * but `ctx.fill()` auto-closes the path with a straight line —
 * producing a misleading filled shape (e.g. an open `leftBracket`
 * fills as a C-rect rather than a thin bracket outline).
 *
 * Brackets and braces are the only such kinds today: OOXML defines
 * them with separate fill / stroke paths that we collapse into a
 * single stroke-oriented polyline. Real-world PPTX usage is
 * overwhelmingly `<a:noFill/>` (the user-supplied Yorkie deck has
 * stroke-only brackets), but a future deck with a filled bracket
 * would silently render incorrectly without this guard.
 */
export const OPEN_PATH_KINDS: ReadonlySet<ShapeKind> = new Set([
  'leftBracket',
  'rightBracket',
  'leftBrace',
  'rightBrace',
  'bracketPair',
  'bracePair',
]);

/**
 * Draw a shape's geometry (fill + stroke / action-button body) into
 * element-local coordinates (top-left at 0,0). The caller is
 * responsible for the frame transform (translate + rotate + flip) AND
 * for calling `paintShapeText` separately — text painting is split out
 * so the caller can wrap it in a counter-flip transform to keep glyphs
 * readable when the shape is flipped (PowerPoint / Google Slides
 * behavior).
 *
 * Action buttons are special-cased (body + glyph). All other kinds
 * resolve through PATH_BUILDERS; unknown kinds fall back to a
 * placeholder rectangle so the slide always renders.
 */
export function drawShape(
  ctx: CanvasRenderingContext2D,
  size: FrameSize,
  data: ShapeElement['data'],
  theme: Theme,
): void {
  if (isActionButton(data.kind)) {
    drawActionButton(ctx, size, data, theme);
    return;
  }

  // Freeform (`<a:custGeom>`) — geometry is data-driven, not parametric.
  // Fall back to a placeholder rect if the path is somehow missing so the
  // slide still renders something at the frame. Filled with the default
  // nonzero winding rule, matching PowerPoint's custGeom rendering.
  if (data.kind === 'freeform') {
    if (!data.path) {
      drawPlaceholderRect(ctx, size, data, theme);
      return;
    }
    const { path, stroke } = data;
    const outlinePath = buildFreeformPath(size, path);
    const outline = shapeOutline(data, outlinePath);
    const draw = () => paintFillStroke(ctx, outlinePath, data, theme, size);
    // Line ends of an open path (`<a:headEnd>` / `<a:tailEnd>`), as on connectors.
    if (data.arrowheads && stroke) {
      drawLineWithHeads(
        ctx, freeformEnds(path, size), data.arrowheads, stroke.width,
        () => resolveFillStyle(ctx, stroke.color, theme, size.w, size.h, 0, 0, outline), draw,
      );
    } else {
      draw();
    }
    return;
  }

  const builder = PATH_BUILDERS.get(data.kind);
  if (!builder) {
    if (!placeholderWarned.has(data.kind)) {
      placeholderWarned.add(data.kind);
      console.warn(
        `slides: no path builder registered for shape kind "${data.kind}"; ` +
          `falling back to placeholder rect`,
      );
    }
    drawPlaceholderRect(ctx, size, data, theme);
    return;
  }
  // Multi-fill 3D-look / folded shapes (cube, can, bevel, ribbons,
  // scrolls): paint each shaded face from the single fill color, then
  // stroke the union silhouette once.
  const faceBuilder = FACE_BUILDERS.get(data.kind);
  if (faceBuilder) {
    paintFaces(ctx, faceBuilder(size, data.adjustments), data, theme, size);
    if (data.stroke) {
      const path = builder(size, data.adjustments);
      strokeShapePath(ctx, data.stroke, path, theme, { ...size, outline: shapeOutline(data, path) });
    }
    return;
  }

  const outlineBuilder = OUTLINE_BUILDERS.get(data.kind);
  paintFillStroke(ctx, builder(size, data.adjustments), data, theme, size, {
    skipFill: OPEN_PATH_KINDS.has(data.kind),
    fillRule: EVENODD_KINDS.has(data.kind) ? 'evenodd' : 'nonzero',
    strokePath: outlineBuilder?.(size, data.adjustments),
  });
  // Border callouts: stroke the separate `fill="none"` leader polyline on
  // top of the filled body, matching the OOXML two-path geometry.
  const leaderBuilder = LEADER_BUILDERS.get(data.kind);
  if (leaderBuilder && data.stroke) {
    strokeShapePath(ctx, data.stroke, leaderBuilder(size, data.adjustments), theme, size);
  }
}

/** What a `shape` gradient on this geometry follows; nothing for a rectangle. */
export function shapeOutline(geom: Pick<ImageClip, 'kind' | 'adjustments' | 'path'>, path: Path2D): Outline | undefined {
  if (geom.kind === 'rect') return undefined;
  return {
    path,
    rule: EVENODD_KINDS.has(geom.kind) ? 'evenodd' : 'nonzero',
    key: () => JSON.stringify([geom.kind, geom.adjustments, geom.kind === 'freeform' && geom.path]),
  };
}

/**
 * Stroke `path` with a shape's {@link Stroke}. Joins default to round (they
 * keep concave corners — plus / mathPlus inner notches — from sprouting
 * miter spikes).
 *
 * The line state is reset afterward. That reset is load-bearing,
 * not hygiene: `element-renderer` paints a shape's inline text inside the
 * same `save()` scope as its geometry, so a leaked pattern would dash the
 * text's underline and strikethrough.
 */
export function strokeShapePath(
  ctx: CanvasRenderingContext2D,
  stroke: Stroke,
  path: Path2D,
  theme: Theme,
  box: PaintBox,
): void {
  applyStroke(ctx, stroke, theme, box, 'round');
  ctx.stroke(path);
  resetStroke(ctx);
}

/**
 * Paint the shaded faces of a multi-fill shape. Each face is filled with
 * the shape's resolved fill color, lightened/darkened by its `shade`
 * delta. No fill ⇒ no-op (a stroke-only 3D shape shows just its
 * silhouette outline, stroked by the caller).
 */
function paintFaces(
  ctx: CanvasRenderingContext2D,
  faces: ReadonlyArray<{ path: Path2D; shade?: number }>,
  data: ShapeElement['data'],
  theme: Theme,
  size: FrameSize,
): void {
  if (!data.fill) return;
  if (readPicture(data.fill)) {
    for (const { path, shade } of faces) {
      paintFill(ctx, data.fill, theme, size, path, 'nonzero', shade);
    }
    return;
  }
  // 3D faces are lightened/darkened from ONE base color, so a gradient fill
  // collapses to its representative solid here (gradient-shaded 3D shapes
  // are out of scope).
  const base = resolveColor(representativeColor(data.fill), theme);
  for (const face of faces) {
    ctx.fillStyle = face.shade ? applyShade(base, face.shade) : base;
    ctx.fill(face.path);
  }
}

/**
 * Paint a path's fill + stroke from a shape's `data`, the one place that
 * maps `data.fill`/`data.stroke` onto the canvas for every Path2D-based
 * kind (parametric and freeform). `skipFill` suppresses the auto-closing
 * fill for open-path kinds (brackets/braces); `fillRule` selects even-odd
 * winding for kinds with real holes (donut/noSmoking).
 */
function paintFillStroke(
  ctx: CanvasRenderingContext2D,
  path: Path2D,
  data: ShapeElement['data'],
  theme: Theme,
  size: FrameSize,
  opts?: {
    skipFill?: boolean;
    fillRule?: CanvasFillRule;
    /**
     * Separate perimeter path to stroke instead of `path`. Used by
     * kinds whose filled geometry is a multi-sub-path union (curved
     * arrows) so the body/curl seam is not stroked across the shape.
     */
    strokePath?: Path2D;
  },
): void {
  const outline = shapeOutline(data, path);
  if (data.fill && !opts?.skipFill) {
    paintFill(ctx, data.fill, theme, { ...size, outline, overhang: /^(wedge\w*|cloud)Callout$/.test(data.kind) }, path, opts?.fillRule);
  }
  if (data.stroke) {
    strokeShapePath(ctx, data.stroke, opts?.strokePath ?? path, theme, { ...size, outline });
  }
}

function drawPlaceholderRect(
  ctx: CanvasRenderingContext2D,
  { w, h }: FrameSize,
  data: ShapeElement['data'],
  theme: Theme,
): void {
  if (data.fill) {
    paintFill(ctx, data.fill, theme, { w, h });
  }
  if (data.stroke) {
    applyStroke(ctx, data.stroke, theme, { w, h });
    ctx.strokeRect(0, 0, w, h);
    resetStroke(ctx);
  }
}

/**
 * Paint a shape's optional inline text body on top of its fill/stroke,
 * using PowerPoint-default insets and a `'middle'` vertical anchor
 * default (matches what PowerPoint / Google Slides do when a shape is
 * created and the user types into it without changing alignment).
 *
 * No-op when `data.text` is absent. Exported so `element-renderer` can
 * orchestrate the geometry → text paint sequence and wrap text in a
 * counter-flip transform.
 */
export function paintShapeText(
  ctx: CanvasRenderingContext2D,
  size: FrameSize,
  data: ShapeElement['data'],
  theme: Theme,
  fontScale?: number,
  fonts?: FontAliases,
): void {
  if (!data.text) return;
  paintTextBody(ctx, size, data.text, theme, {
    // A shape's imported `<a:bodyPr>` insets (if any) replace the default
    // per-kind padding while still composing with the preset text rect.
    inset: shapeTextInset(data.kind, size.w, size.h, data.text.inset),
    defaultVerticalAnchor: 'middle',
    fontScale,
    fonts,
  });
}
