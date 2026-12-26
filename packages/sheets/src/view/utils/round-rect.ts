/**
 * `roundRectPath` adds a rounded rectangle to the current path, or a square one
 * where the canvas has no `roundRect` (Safari before 16.4). A throw there would
 * lose the rest of the paint.
 */
export function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  width: number,
  height: number,
  radius: number,
): void {
  if (typeof ctx.roundRect === 'function') {
    ctx.roundRect(x, y, width, height, radius);
  } else {
    ctx.rect(x, y, width, height);
  }
}
