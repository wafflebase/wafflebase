import type { ChartMark, Rect, TextStyle } from './chart-layout';
import { LINE_HEIGHT } from './chart-layout';

/** The box around `marks`, turned text and the width of lines included; `undefined` when nothing is drawn. */
export function markBounds(marks: readonly ChartMark[], measure: (text: string, style: TextStyle) => number): Rect | undefined {
  let [left, top, right, bottom] = [Infinity, Infinity, -Infinity, -Infinity];
  const cover = (x: number, y: number, dx = 0, dy = dx) => {
    left = Math.min(left, x - dx);
    right = Math.max(right, x + dx);
    top = Math.min(top, y - dy);
    bottom = Math.max(bottom, y + dy);
  };
  for (const mark of marks) {
    if (mark.kind === 'text') {
      const w = measure(mark.text, mark.style);
      const from = mark.align === 'left' ? 0 : mark.align === 'right' ? -w : -w / 2;
      const half = (mark.style.px * LINE_HEIGHT) / 2;
      const rad = ((mark.rotation ?? 0) * Math.PI) / 180;
      const [cos, sin] = [Math.cos(rad), Math.sin(rad)];
      for (const dx of [from, from + w]) {
        for (const dy of [-half, half]) cover(mark.x + dx * cos - dy * sin, mark.y + dx * sin + dy * cos);
      }
      continue;
    }
    const half = (mark.line?.width ?? 0) / 2;
    for (const c of mark.path) {
      if (c.c === 'Z') continue;
      // The whole ellipse of an arc: here only round markers have one.
      if (c.c === 'A') cover(c.cx, c.cy, c.rx + half, c.ry + half);
      else {
        cover(c.x, c.y, half);
        if (c.c === 'C') {
          cover(c.x1, c.y1, half);
          cover(c.x2, c.y2, half);
        }
      }
    }
  }
  return left <= right && top <= bottom ? { x: left, y: top, w: right - left, h: bottom - top } : undefined;
}
