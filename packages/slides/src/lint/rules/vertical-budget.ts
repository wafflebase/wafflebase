/**
 * `vertical-budget` — the slide's content is taller than its safe area, so
 * something is crammed against an edge, running into the footer band or off
 * the slide: too much for one slide.
 *
 * The safe area is the slide inside the edge margin (0.5 in) at the top and
 * the bottom — what a built-in layout's placeholders span, so a body filled
 * to its frame is within budget. Content is the set `empty-region` measures
 * (`isContent`: painted elements, text by its ink, minus
 * backgrounds, thin decoration, footer-like text and full-height panels),
 * narrowed to what is read: text, tables, charts and pictures — so a
 * full-bleed photo, a side bar or an accent shape bleeding off the slide
 * never counts. The stack — topmost content
 * edge to bottommost — is compared with the safe height: text that outgrew
 * its frame (a `grow` box, or `none` with too much text) counts at the
 * height it paints, which per-element `overflow` cannot see as a slide-wide
 * problem.
 *
 * `warning`: split the slide, cut text or shrink the type. Overflowing by
 * less than `boundsTolerance` is ignored.
 */
import type { Slide } from '../../model/presentation';
import { fmt, hasText, paintedBox, PX_PER_INCH, type DeckContext, type PlacedElement } from '../context';
import type { Finding } from '../types';
import { isContent } from './empty-region';

const FULL_HEIGHT = 0.8;

function isBudgeted(p: PlacedElement, ctx: DeckContext): boolean {
  if (hasText(p.el)) return true;
  if (p.el.type === 'shape' || p.el.type === 'group') return false;
  return p.box.h < ctx.slideH * FULL_HEIGHT;
}

export function checkVerticalBudget(
  slide: Slide,
  slideIndex: number,
  placed: PlacedElement[],
  ctx: DeckContext,
): Finding[] {
  // What is budgeted is what the reader reads: text, tables, charts and
  // pictures. A text-less shape is decoration — an accent circle that bleeds
  // off the bottom on purpose, a band — and a full-height picture (the
  // image-text layout's half-slide photo) is a design edge; neither makes a
  // slide "too full".
  const content = placed.filter((p) => isContent(p, ctx) && isBudgeted(p, ctx));
  if (content.length === 0) return [];
  const safeTop = ctx.opts.edgeMarginInches * PX_PER_INCH;
  const safeBottom = ctx.slideH - safeTop;
  const safeH = safeBottom - safeTop;
  if (safeH <= 0) return [];

  const boxes = content.map((p) => paintedBox(p, ctx));
  const top = Math.min(...boxes.map((b) => b.y));
  const bottom = Math.max(...boxes.map((b) => b.y + b.h));
  const height = bottom - top;
  const over = height - safeH;
  if (over <= ctx.opts.boundsTolerance) return [];
  return [
    {
      rule: 'vertical-budget',
      severity: 'warning',
      slideId: slide.id,
      slideIndex,
      message:
        `content stacks ${fmt(height)}px tall (y=${fmt(top)}–${fmt(bottom)}px) but the ` +
        `safe area is ${fmt(safeH)}px; ${fmt(over)}px too much — split the slide, ` +
        `cut text or reduce the font size`,
    },
  ];
}
