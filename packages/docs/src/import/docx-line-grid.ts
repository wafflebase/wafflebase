import type { Block } from '../model/types.js';
import { docsSingleLineMetrics } from '../view/font-metrics.js';
import { childNamed, intOr, isOn, wAttr } from './docx-xml.js';

/** The document grid (`w:docGrid`) that lines of text snap to. */
export interface LineGrid {
  pitchPt: number;
  /** Lines in tables follow it too (`w:adjustLineHeightInTable`). */
  inTables: boolean;
}

/**
 * The grid of a section, if it has one: only the types with a line grid count
 * (ECMA-376 17.18.14). Word writes `w:linePitch` even where the grid is off.
 */
export function lineGrid(sectPr: Element | undefined, settings: Element | null): LineGrid | undefined {
  const el = childNamed(sectPr, 'docGrid');
  if (!['lines', 'linesAndChars'].includes(wAttr(el, 'type') ?? '')) return undefined;
  const pitchPt = intOr(wAttr(el, 'linePitch'), 0) / 20;
  if (pitchPt <= 0) return undefined;
  return {
    pitchPt,
    inTables: isOn(childNamed(childNamed(settings, 'compat'), 'adjustLineHeightInTable')),
  };
}

/**
 * Whether the lines of a paragraph follow the grid: not with
 * `w:snapToGrid` off, nor at a height given in points.
 */
export function followsGrid(pPr: Element): boolean {
  const snap = childNamed(pPr, 'snapToGrid');
  const rule = wAttr(childNamed(pPr, 'spacing'), 'lineRule') ?? 'auto';
  return (!snap || isOn(snap)) && rule === 'auto';
}

/**
 * Give each line whole steps of the pitch, as many as its text needs, times
 * the line spacing. The tallest text of the paragraph sets the steps of all.
 */
export function snapToGrid(block: Block, pitchPt: number): void {
  const { style } = block;
  const single = Math.max(...block.inlines.map(({ style: { fontFamily, fontSize } }) => {
    const { above, below } = docsSingleLineMetrics(fontFamily, true);
    return (above + below) * (fontSize ?? 11);
  }));
  style.minLineHeightPt = Math.ceil(single / pitchPt - 0.001) * pitchPt * style.lineHeight;
}
