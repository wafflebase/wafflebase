import type { AnimState } from '../../anim/state';
import { freeformEnds, OPEN_KIND_ENDS } from '../../model/arrowhead';
import type { FontAliases } from '../../model/deck-fonts';
import type { FreeformPath, Frame, ImageClip, ShapeElement, ShapeKind, TextInset } from '../../model/element';
import { freeformParts, freeformSubpaths } from '../../model/freeform-parts';
import { readPicture } from '../../model/picture';
import type { Theme } from '../../model/theme';
import { paintFill } from './picture-renderer';
import { drawLineWithHeads } from './arrowhead-renderer';
import { applyStroke, resetStroke, resolveFillStyle, type Outline } from './render-context';
import { strokeShapePath } from './stroke-renderer';
import type { FrameSize } from './shapes/builder';
import { buildFreeformPath } from './shapes/freeform';
import { presetDefinition, presetLayers, presetPath, presetTextInset } from './shapes/preset';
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
 * Text inset (px per side) for a shape's inline text: the text rectangle of
 * the preset or freeform at the shape's size and adjustments, plus `pad`, which is the
 * shape's imported `<a:bodyPr>` insets or the default `SHAPE_TEXT_PADDING`.
 */
export function shapeTextInset(
  kind: ShapeKind,
  w: number,
  h: number,
  pad?: TextInset,
  adjustments?: number[],
  flip?: Pick<Frame, 'flipH' | 'flipV'>,
  path?: FreeformPath,
): TextInset {
  const { x, y } = SHAPE_TEXT_PADDING;
  return presetTextInset(kind, { w, h }, pad ?? { left: x, top: y, right: x, bottom: y }, adjustments, flip, path);
}

/**
 * The inset text frame for a shape, in the same coordinate space as the
 * passed frame. Used by the editor so the in-place editing box and caret
 * land exactly where {@link paintShapeText} paints the committed glyphs.
 */
export function shapeTextFrame(
  kind: ShapeKind,
  frame: Frame,
  pad?: TextInset,
  adjustments?: number[],
  path?: FreeformPath,
): { x: number; y: number; w: number; h: number; rotation: number } {
  const ins = shapeTextInset(kind, frame.w, frame.h, pad, adjustments, frame, path);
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
 * Brackets and braces: a line with nothing drawn between its ends. They do
 * have an area, which an explicit fill paints, but unfilled ones let clicks
 * and connectors through to what they enclose.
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
 * Presets paint the layers of their definition in order; an unknown kind
 * falls back to a placeholder rectangle so the slide always renders.
 */
export function drawShape(
  ctx: CanvasRenderingContext2D,
  size: FrameSize,
  data: ShapeElement['data'],
  theme: Theme,
): void {
  // Freeform (`<a:custGeom>`) — geometry is data-driven, not parametric.
  // Fall back to a placeholder rect if the path is somehow missing so the
  // slide still renders something at the frame.
  if (data.kind === 'freeform') {
    if (!data.path) {
      drawPlaceholderRect(ctx, size, data, theme);
      return;
    }
    drawFreeform(ctx, size, data, data.path, theme);
    return;
  }

  const layers = presetLayers(data.kind, size, data.adjustments);
  if (!layers) {
    if (!placeholderWarned.has(data.kind)) {
      placeholderWarned.add(data.kind);
      console.warn(`slides: unknown shape kind "${data.kind}"; falling back to placeholder rect`);
    }
    drawPlaceholderRect(ctx, size, data, theme);
    return;
  }
  const outline = shapeOutline(data, presetPath(data.kind, 'fill', size, data.adjustments));
  const fillBox = { ...size, outline, overhang: /^(wedge\w*|cloud)Callout$/.test(data.kind) };
  const { stroke, arrowheads } = data;
  const draw = () => {
    for (const layer of layers) {
      const { path, shade, open } = layer;
      if (layer.fill && data.fill) paintFill(ctx, data.fill, theme, fillBox, path, 'nonzero', shade);
      if (layer.stroke && stroke) strokeShapePath(ctx, stroke, path, theme, { ...size, outline }, { open, kind: data.kind });
    }
  };
  const ends = OPEN_KIND_ENDS.get(data.kind);
  if (ends && stroke && arrowheads) {
    drawLineWithHeads(
      ctx, ends(size, data.adjustments), arrowheads, stroke.width,
      () => resolveFillStyle(ctx, stroke.color, theme, size.w, size.h, 0, 0, outline), draw,
    );
  } else {
    draw();
  }
}

/** Whether {@link drawShape} paints the shape with one drawing call. */
export function isSingleDraw(data: ShapeElement['data']): boolean {
  if (data.fill && data.stroke) return false;
  const paths = presetDefinition(data.kind)?.paths ?? [];
  return (
    paths.filter((p) => (data.fill ? p.fill !== 'none' : p.stroke)).length <= 1 &&
    !data.arrowheads &&
    !data.path?.parts &&
    !readPicture(data.fill)
  );
}

/**
 * Fill and stroke the parts of a freeform one after the other, as PowerPoint
 * does its `<a:path>`s: two of them never cut a hole into each other.
 */
function drawFreeform(
  ctx: CanvasRenderingContext2D,
  size: FrameSize,
  data: ShapeElement['data'],
  path: FreeformPath,
  theme: Theme,
): void {
  const outline = shapeOutline(data, buildFreeformPath(size, path));
  const box = { ...size, outline };
  const rule = path.rule === 'evenodd' ? 'evenodd' : 'nonzero';
  for (const part of freeformParts(path)) {
    const stroke = part.stroke ? data.stroke : undefined;
    const fill = part.fill ? data.fill : undefined;
    if (!fill && !stroke) continue;
    const commands = [...part.commands];
    const open = freeformSubpaths(commands).some((s) => !s.closed);
    const partPath = buildFreeformPath(size, { commands });
    const draw = () => {
      if (fill) paintFill(ctx, fill, theme, box, partPath, rule, part.shade);
      if (stroke) strokeShapePath(ctx, stroke, partPath, theme, box, { open, rule, kind: data.kind });
    };
    // Line ends of an open path (`<a:headEnd>` / `<a:tailEnd>`), as on connectors.
    if (data.arrowheads && stroke) {
      drawLineWithHeads(
        ctx, freeformEnds({ commands }, size), data.arrowheads, stroke.width,
        () => resolveFillStyle(ctx, stroke.color, theme, size.w, size.h, 0, 0, outline), draw,
      );
    } else {
      draw();
    }
  }
}

/** What a `shape` gradient on this geometry follows; nothing for a rectangle. */
export function shapeOutline(geom: Pick<ImageClip, 'kind' | 'adjustments' | 'path'>, path: Path2D): Outline | undefined {
  if (geom.kind === 'rect') return undefined;
  return {
    path,
    key: () => JSON.stringify([geom.kind, geom.adjustments, geom.kind === 'freeform' && geom.path]),
  };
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
  flip?: Pick<Frame, 'flipH' | 'flipV'>,
  /** Rotation the context already has for this shape. */
  rotation?: number,
  paragraphs?: ReadonlyMap<number, AnimState>,
): void {
  if (!data.text) return;
  paintTextBody(ctx, size, data.text, theme, {
    // A shape's imported `<a:bodyPr>` insets (if any) replace the default
    // per-kind padding while still composing with the preset text rect.
    inset: shapeTextInset(data.kind, size.w, size.h, data.text.inset, data.adjustments, flip, data.path),
    defaultVerticalAnchor: 'middle',
    fontScale,
    fonts,
    rotation,
    paragraphs,
  });
}
