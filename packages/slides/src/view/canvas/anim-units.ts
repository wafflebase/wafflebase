import type { LayoutBlock } from '@wafflebase/docs';
import type { Rect } from '@wafflebase/core/geometry';
import { composeAnimStates, type AnimState, type AnimUnits } from '../../anim/state';
import { resolveColor, type Theme, type ThemeColor } from '../../model/theme';
import { textUnits, paragraphText, type TextUnit } from '../../model/text-units';
import { recolored } from './anim-look';
import { withAnimState } from './anim-paint';
import { createLayer, drawLayer, type PaintLayer } from './paint-layer';

/** One word or letter, or the part of it on one line. */
interface Piece {
  index: number;
  start: number;
  box: Rect;
  /** Goes on over the space after it, for an underline. */
  clip: Rect;
  color: unknown;
}

/** Glyphs may leave their line by this share of its height. */
const OVERHANG = 0.3;

function piecesOf(block: LayoutBlock, origin: { x: number; y: number }, by: TextUnit): Piece[] {
  const units = textUnits(paragraphText(block.block), by);
  const offsets: number[] = [];
  let length = 0;
  for (const inline of block.block.inlines) {
    offsets.push(length);
    length += inline.text.length;
  }
  const out: Piece[] = [];
  let u = 0;
  for (const line of block.lines) {
    const top = origin.y + block.y + line.y;
    const left = origin.x + block.x + (line.x ?? 0);
    const onLine: Piece[] = [];
    for (const run of line.runs) {
      const start = (offsets[run.inlineIndex] ?? 0) + run.charStart;
      for (let i = 0; i < run.text.length; i++) {
        const at = start + i;
        while (u < units.length - 1 && units[u][1] <= at) u++;
        while (u > 0 && units[u][0] > at) u--;
        const [from, to] = [i > 0 ? run.charOffsets[i - 1] : 0, run.charOffsets[i] ?? run.width];
        const x = left + run.x + (run.rtl ? run.width - to : from);
        const w = to - from;
        const unit = units[u];
        const known = onLine.find((p) => p.index === u);
        if (!unit || at < unit[0] || at >= unit[1]) {
          // White space belongs to what is before it.
          const last = onLine.at(-1);
          if (last && !run.rtl) last.clip.w = Math.max(last.clip.w, x + w - last.clip.x);
        } else if (known) {
          const right = Math.max(known.box.x + known.box.w, x + w);
          known.box.x = Math.min(known.box.x, x);
          known.box.w = right - known.box.x;
          known.clip = { ...known.clip, x: known.box.x, w: known.box.w };
        } else {
          const box = { x, y: top, w, h: line.height };
          const pad = line.height * OVERHANG;
          // Not into the next line, whose words may go elsewhere.
          const above = line === block.lines[0] ? pad : 0;
          const below = line === block.lines.at(-1) ? pad : 0;
          const clip = { x, y: top - above, w, h: line.height + above + below };
          onLine.push({ index: u, start: unit[0], box, clip, color: run.inline.style.color });
        }
      }
    }
    // A bullet comes with what follows it.
    if (line === block.lines[0] && onLine[0] && !line.bidi) {
      const { clip } = onLine[0];
      const gutter = clip.x - origin.x;
      onLine[0].clip = { ...clip, x: clip.x - gutter, w: clip.w + gutter };
    }
    out.push(...onLine);
  }
  return out;
}

const isStill = (s: AnimState): boolean =>
  !s.hidden && s.opacity === 1 && !s.atBox && !s.masks && !s.look && !s.window;

/**
 * Paint a paragraph word by word or letter by letter. It is painted once, and
 * each piece of that picture put where its state has it.
 */
export function paintUnits(
  ctx: CanvasRenderingContext2D,
  block: LayoutBlock,
  origin: { x: number; y: number },
  units: readonly AnimUnits[],
  theme: Theme,
  paint: (target: CanvasRenderingContext2D) => void,
): void {
  const by: TextUnit = units.some((u) => u.by === 'letter') ? 'letter' : 'word';
  const pieces = piecesOf(block, origin, by);
  const words = by === 'letter' && units.some((u) => u.by === 'word')
    ? textUnits(paragraphText(block.block), 'word')
    : undefined;
  const wordAt = (start: number): number => Math.max(0, words?.findIndex(([, end]) => start < end) ?? 0);
  const states = pieces.map((p) =>
    composeAnimStates(units.map((u) => u.at(u.by === by ? p.index : wordAt(p.start)))),
  );
  if (states.every(isStill)) return paint(ctx);
  if (states.every((s) => s.hidden)) return;

  const area = { x: origin.x, y: origin.y + block.y, w: block.x + block.width, h: block.height };
  const pad = Math.max(...block.lines.map((l) => l.height), 0) * OVERHANG;
  const layer = createLayer(ctx, area, pad);
  if (layer) paint(layer.ctx);
  let tint: PaintLayer | undefined;
  pieces.forEach((piece, i) => {
    const state = states[i];
    withAnimState(ctx, state, piece.box, () => {
      const { x, y, w, h } = piece.clip;
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      const color = recolored(piece.color as ThemeColor, state.look?.colors, 'text', theme);
      if (layer && color && (tint ??= createLayer(layer.ctx, area, pad))) {
        const { ctx: to } = tint;
        to.save();
        to.beginPath();
        to.rect(x, y, w, h);
        to.clip();
        to.clearRect(x, y, w, h);
        drawLayer(to, layer);
        to.globalCompositeOperation = 'source-in';
        to.fillStyle = resolveColor(color, theme);
        to.fillRect(x, y, w, h);
        to.restore();
        drawLayer(ctx, tint);
      } else if (layer) drawLayer(ctx, layer);
      else paint(ctx);
      ctx.restore();
    });
  });
}
