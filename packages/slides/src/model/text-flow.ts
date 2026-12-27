import { readTextWarp, warpWraps } from '../view/canvas/shapes/text-warp';
import { MAX_TEXT_COLUMNS, SLIDES_LAYOUT_OPTIONS, type LayoutOptions } from '@wafflebase/docs';
import type { Frame, TextBody, TextDirection, VerticalAnchorMode } from './element';

type Rect = Pick<Frame, 'x' | 'y' | 'w' | 'h'>;

/**
 * The box text is laid out in: `frame` itself for horizontal text, else a box
 * with the sides swapped, turned about the same centre so it covers `frame`
 * exactly. The renderer paints through it and the in-place editor mounts on
 * it, so both put every glyph in the same place.
 */
export function textFlowFrame(frame: Frame, direction: TextDirection | undefined): Frame {
  if (!direction) return frame;
  return {
    x: frame.x + (frame.w - frame.h) / 2,
    y: frame.y + (frame.h - frame.w) / 2,
    w: frame.h,
    h: frame.w,
    rotation: frame.rotation + (direction === 'vert270' ? -Math.PI / 2 : Math.PI / 2),
  };
}

/** How a body sits in its box, besides its direction. */
export type TextPlacement = Pick<TextBody, 'direction' | 'rotation' | 'upright'>;

/**
 * `body.columns` when it can be laid out: 2 to 16 columns and a finite gap.
 * The field may come from a peer or the content API.
 */
export function readTextColumns(raw: unknown): TextBody['columns'] {
  const { count, gap, rtl } = (raw ?? {}) as Partial<NonNullable<TextBody['columns']>>;
  if (typeof count !== 'number' || !(count >= 2)) return undefined;
  return {
    count: Math.min(MAX_TEXT_COLUMNS, Math.floor(count)),
    gap: typeof gap === 'number' && gap >= 0 && gap < 1e6 ? gap : 0,
    ...(rtl === true && { rtl: true }),
  };
}

/** Whether a turn by `angle` leaves a box closer to lying on its side. */
function sideways(angle: number): boolean {
  const eighths = (((angle / (Math.PI / 4)) % 4) + 4) % 4;
  return eighths >= 1 && eighths < 3;
}

/**
 * The box `body` is laid out in when its shape gives it `frame`:
 * {@link textFlowFrame}, plus the body's own turn. An `upright` body undoes
 * `shapeRotation`, which `frame` is already painted under or carries itself,
 * and takes the box as it then stands: with the sides swapped once the shape
 * lies closer to its side.
 */
export function textBodyFrame(
  frame: Frame,
  body: TextPlacement,
  shapeRotation: number = frame.rotation,
): Frame {
  let box = frame;
  if (body.upright === true && shapeRotation) {
    const rotation = frame.rotation - shapeRotation;
    box = sideways(shapeRotation)
      ? {
          x: frame.x + (frame.w - frame.h) / 2,
          y: frame.y + (frame.h - frame.w) / 2,
          w: frame.h,
          h: frame.w,
          rotation,
        }
      : { ...frame, rotation };
  }
  if (typeof body.rotation === 'number' && Number.isFinite(body.rotation) && body.rotation !== 0) {
    box = { ...box, rotation: box.rotation + body.rotation };
  }
  return textFlowFrame(box, body.direction);
}

/** Whether a body's box may follow the height of its text. Warped text follows its box. */
export function growsWithText(body: TextPlacement & Pick<TextBody, 'columns' | 'warp'>): boolean {
  return !body.warp && !body.direction && !body.rotation && !body.upright && !readTextColumns(body.columns);
}

/** The bounding box of a rect in `flow`'s own coordinates, in those `flow` sits in. */
export function flowRectBounds(rect: Rect, flow: Frame): Rect {
  const [cos, sin] = [Math.cos(flow.rotation), Math.sin(flow.rotation)];
  const x = rect.x + rect.w / 2 - flow.w / 2;
  const y = rect.y + rect.h / 2 - flow.h / 2;
  const w = Math.abs(rect.w * cos) + Math.abs(rect.h * sin);
  const h = Math.abs(rect.w * sin) + Math.abs(rect.h * cos);
  return {
    x: flow.x + flow.w / 2 + x * cos - y * sin - w / 2,
    y: flow.y + flow.h / 2 + x * sin + y * cos - h / 2,
    w,
    h,
  };
}

/** Kinds whose columns run left to right, so up the flow box. */
function columnsFromLeft(direction: TextDirection | undefined): boolean {
  return direction === 'mongolianVert' || direction === 'wordArtVert';
}

/**
 * The side of the flow box a turned body's `verticalAnchor` means. Its top is
 * where the first column starts; for the kinds whose columns run left to right
 * that is the left edge of the shape, the *bottom* of the flow box.
 */
export function flowAnchor(
  anchor: VerticalAnchorMode,
  direction: TextDirection | undefined,
): VerticalAnchorMode {
  if (!columnsFromLeft(direction)) return anchor;
  return anchor === 'top' ? 'bottom' : anchor === 'bottom' ? 'top' : 'middle';
}

function uprightGlyphs(direction: TextDirection | undefined): LayoutOptions['vertical'] {
  switch (direction) {
    case 'eaVert':
    case 'mongolianVert':
      return 'mixed';
    case 'wordArtVert':
    case 'wordArtVertRtl':
      return 'upright';
    default:
      return undefined;
  }
}

/**
 * Layout options every slides text body is laid out with, plus its own.
 * `height` is that of the box the lines go in, which columns are filled to.
 * Text bent along a path does not wrap at its box.
 */
export function textLayoutOptions(
  body: Pick<TextBody, 'warp' | 'wrap' | 'direction' | 'columns' | 'anchorCenter' | 'fontBaseline'>,
  height: number,
): LayoutOptions {
  const vertical = uprightGlyphs(body.direction);
  const columns = readTextColumns(body.columns);
  const centerText = body.anchorCenter === true;
  const fontBaseline = body.fontBaseline === true;
  const warp = readTextWarp(body.warp);
  const wrap = warp && !warpWraps(warp) ? 'none' : body.wrap;
  if (!wrap && !vertical && !columns && !centerText && !fontBaseline) return SLIDES_LAYOUT_OPTIONS;
  return {
    ...SLIDES_LAYOUT_OPTIONS,
    ...(wrap && { wrap }),
    ...(vertical && { vertical }),
    ...(columns && { columns: { ...columns, height } }),
    ...(centerText && { centerText }),
    ...(fontBaseline && { fontBaseline }),
    ...(columnsFromLeft(body.direction) && { reverseLines: true }),
  };
}
