/**
 * Lengths a paragraph gives in characters or lines instead of twips, and the
 * settings of the file they and its tabs depend on.
 */
import { readDefaultTab } from '../model/tab-stops.js';
import type { Inline, InlineStyle } from '../model/types.js';
import { lineGrid } from './docx-line-grid.js';
import type { DocxStyles } from './docx-styles.js';
import { W, childNamed, childVal, intOr, wAttr } from './docx-xml.js';
import { twipsToPx } from './units.js';

export interface ParagraphGeometry {
  /** Distance between default tab stops (`w:defaultTabStop`), in px. */
  defaultTab: number;
  /** Height of the line `w:beforeLines` counts, in points. */
  linePt: number;
  /** What the document grid adds to the width of a character, in points. */
  charSpacePt: number;
  /** Width of the text column in px; unknown without a page. */
  textWidth?: number;
}

export const DEFAULT_GEOMETRY: ParagraphGeometry = { defaultTab: 48, linePt: 12, charSpacePt: 0 };

/** 22 inches, the most Word takes for an indent or a gap. */
const MAX_TWIPS = 31680;

export function paragraphGeometry(
  sectPr: Element | undefined, settings: Element | null, textWidth: number | undefined,
): ParagraphGeometry {
  const grid = childNamed(sectPr, 'docGrid');
  const byChars = ['linesAndChars', 'snapToChars'].includes(wAttr(grid, 'type') ?? '');
  return {
    defaultTab: readDefaultTab(twipsToPx(intOr(childVal(settings, 'defaultTabStop'), 720))) ?? DEFAULT_GEOMETRY.defaultTab,
    linePt: lineGrid(sectPr, settings)?.pitchPt ?? DEFAULT_GEOMETRY.linePt,
    charSpacePt: byChars ? intOr(wAttr(grid, 'charSpace'), 0) / 4096 : 0,
    textWidth,
  };
}

/**
 * Write the lengths `pPr` gives in hundredths of a character or a line as
 * twips, which they win over; 0 leaves the twips alone. What a character is
 * was read off files in which Word stored both:
 *
 * - at the sides, the size of the default paragraph style;
 * - at the first line, that of the text it starts with, with its scale and
 *   twice its letter spacing.
 *
 * A left indent in characters is that of the first line where a hanging
 * indent goes with it, so the hang comes on top.
 */
export function resolveRelativeLengths(
  pPr: Element, geometry: ParagraphGeometry, firstText: InlineStyle, styles: DocxStyles,
): void {
  const ind = childNamed(pPr, 'ind');
  const chars = (name: string) => intOr(wAttr(ind, `${name}Chars`), 0) / 100;
  const first = chars('firstLine') - chars('hanging');
  const left = chars('left') || chars('start');
  const right = chars('right') || chars('end');
  if (ind && (first || left || right)) {
    const sideTwips = Math.max(0, styles.defaultFontSize() + geometry.charSpacePt) * 20;
    const { fontSize = 10, charScale = 1, letterSpacing = 0 } = firstText;
    const lineTwips = Math.max(0, fontSize * charScale + 2 * letterSpacing + geometry.charSpacePt) * 20;
    if (first) {
      set(ind, first > 0 ? 'firstLine' : 'hanging', Math.abs(first) * lineTwips);
      ind.removeAttributeNS(W, first > 0 ? 'hanging' : 'firstLine');
    }
    if (left) set(ind, 'left', left * sideTwips + Math.max(0, intOr(wAttr(ind, 'hanging'), 0)));
    if (right) set(ind, 'right', right * sideTwips);
  }
  const spacing = childNamed(pPr, 'spacing');
  for (const side of ['before', 'after']) {
    const lines = intOr(wAttr(spacing, `${side}Lines`), 0) / 100;
    if (lines > 0) set(spacing!, side, lines * geometry.linePt * 20);
  }
}

function set(el: Element, name: string, twips: number): void {
  el.setAttributeNS(W, `w:${name}`, String(Math.round(Math.max(-MAX_TWIPS, Math.min(MAX_TWIPS, twips)))));
}

/**
 * The size of a paragraph mark that has the last line of `inlines` to itself.
 * Next to text it adds no height, however large it is.
 */
export function shownMarkSize(inlines: readonly Inline[], { fontSize }: InlineStyle): number | undefined {
  const alone = inlines[inlines.length - 1].text.endsWith('\n');
  return alone && fontSize !== inlines[0].style.fontSize ? fontSize : undefined;
}
