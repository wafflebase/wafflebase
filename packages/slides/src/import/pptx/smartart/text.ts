import { presetAdjustmentNames, presetTextRect } from '../../../view/canvas/shapes/preset';
import { prstToShapeKind } from '../geometry';
import { attr, attrInt, child, children, textOf } from '../xml';
import type { Point } from './data';
import type { Box } from './layout';

const PT_PER_MM = 72 / 25.4;
/** Of a line to its font size, before `lnSpPar` narrows it. */
const LINE_HEIGHT = 1.2;

export interface Paragraph {
  el: Element;
  /** 0 is the first level of the box. */
  level: number;
  text: string;
}

/** The paragraphs a box shows. */
export function paragraphsOf(box: Box): Paragraph[] {
  const points = box.textPoints ?? [];
  const top = Math.min(...points.map((p) => p.depth));
  return points.flatMap((point: Point) =>
    point.text
      ? children(point.text, 'p').map((el) => ({
          el,
          level: Math.min(8, point.depth - top + (point.type === 'doc' ? 0 : attrLevel(el))),
          text: textOf(el),
        }))
      : [],
  );
}
const attrLevel = (p: Element): number => {
  const pPr = children(p, 'pPr')[0];
  return Math.max(0, (pPr && attrInt(pPr, 'lvl')) ?? 0);
};

export const percent = (box: Box, name: string, absent: number): number => {
  const v = Number(box.params.get(name) ?? absent);
  return Number.isFinite(v) ? Math.max(0, Math.min(500, v)) / 100 : absent / 100;
};

/** The level bullets start at, 1 being the first; 0 is none. */
export const bulletLevel = (box: Box): number => Number(box.params.get('stBulletLvl') ?? 2) || 0;
export const isListed = (box: Box, level: number): boolean => bulletLevel(box) > 0 && level + 1 >= bulletLevel(box);

/** What a layout says of a preset shape's form, in the units of `<a:gd>`. */
export function adjustmentsOf(box: Box, type: string): Array<number | undefined> {
  const list = child(box.shape!, 'adjLst');
  const out: Array<number | undefined> = presetAdjustmentNames(type).map(() => undefined);
  for (const el of list ? children(list, 'adj') : []) {
    const [at, v] = [(attrInt(el, 'idx') ?? 1) - 1, Number(attr(el, 'val'))];
    // Angles come in degrees, the rest as a share.
    if (at in out && Number.isFinite(v)) out[at] = Math.abs(v) > 5 ? v * 60_000 : v * 100_000;
  }
  const inset = box.values.get('pyramidInset');
  if (type === 'trapezoid' && inset !== undefined) out[0] ??= (inset / Math.min(box.w, box.h)) * 100_000;
  return out;
}

/** Where the text of a box goes, in mm from its corner. */
function textRoom(box: Box): { w: number; h: number } {
  const type = (box.shape && attr(box.shape, 'type')) ?? '';
  const kind = prstToShapeKind(type);
  // One that is not stated has its default, which a hole in the list is read as.
  const adjustments = kind ? (adjustmentsOf(box, type) as number[]) : [];
  const rect = kind ? presetTextRect(kind, { w: box.w, h: box.h }, adjustments) : { l: 0, t: 0, r: box.w, b: box.h };
  const margin = (side: string): number => (box.values.get(side) ?? 0) / PT_PER_MM;
  return { w: rect.r - rect.l - margin('lMarg') - margin('rMarg'), h: rect.b - rect.t - margin('tMarg') - margin('bMarg') };
}

/**
 * Width of a word in ems. There is nothing here to measure text with, so this
 * goes by the kind of each character, a little wide so that text stays inside.
 */
function widthOf(word: string): number {
  let sum = 0;
  for (const c of word) {
    if (c > '\u2e7f') sum += 1;
    else if (/[mwMW@%]/.test(c)) sum += 0.92;
    else if (/[A-Z]/.test(c)) sum += 0.72;
    else if (/[iljtf.,:;'|! ()]/.test(c)) sum += 0.3;
    else sum += 0.56;
  }
  return sum;
}

/** A paragraph with the widths of its words. */
export type Measured = Paragraph & { words: number[] };
export const measure = (box: Box): Measured[] =>
  paragraphsOf(box)
    .filter((p) => p.text.trim())
    .map((p) => ({ ...p, words: p.text.slice(0, 5000).split(/\s+/).filter(Boolean).map(widthOf) }));

/** Whether the text of a box fits it at these sizes. */
export function fits(box: Box, paragraphs: readonly Measured[], prim: number, sec: number): boolean {
  const room = textRoom(box);
  const [width, height] = [room.w * PT_PER_MM, room.h * PT_PER_MM];
  let used = 0;
  paragraphs.forEach(({ level, words }, i) => {
    const size = level === 0 ? prim : sec;
    const line = width - level * size * 0.75;
    let [lines, at] = [1, 0];
    for (const word of words) {
      const w = word * size;
      // One too long for a line is broken, which nobody wants.
      if (w > line) used = Infinity;
      if (at > 0 && at + 0.3 * size + w > line) [lines, at] = [lines + 1, w];
      else at += (at > 0 ? 0.3 * size : 0) + w;
    }
    used += lines * size * LINE_HEIGHT * percent(box, level === 0 ? 'lnSpPar' : 'lnSpCh', 90);
    if (i < paragraphs.length - 1) used += size * percent(box, level === 0 ? 'lnSpAfParP' : 'lnSpAfChP', level === 0 ? 35 : 15);
  });
  return used <= height;
}
