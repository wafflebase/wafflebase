import { MAX_TAB_STOPS, readTabStops, type TabAlign, type TabLeader, type TabStop } from '../model/tab-stops.js';
import type { BlockStyle, Inline } from '../model/types.js';
import type { ParagraphGeometry } from './docx-geometry.js';
import { childElements, childNamed, intOr, own, wAttr } from './docx-xml.js';
import { twipsToPx } from './units.js';

/** The `ST_TabJc` that are not plain left stops, as `num` of Word 97 is. */
const ALIGNS: Record<string, TabAlign> = {
  center: 'center', right: 'right', end: 'right', decimal: 'decimal',
};
const LEADERS: Record<string, TabLeader> = {
  dot: 'dot', middleDot: 'dot', hyphen: 'hyphen', underscore: 'underscore', heavy: 'underscore',
};

/** Tabs read from one `w:tabs`: Word allows 64, and as many to clear. */
const MAX_TABS_READ = 128;

const tabsOf = (el: Element | null) => childElements(el).slice(0, MAX_TABS_READ);

/** Put the tabs of `lower` under those of `upper` that say nothing about the same place. */
export function overlayTabs(lower: Element, upper: Element): void {
  const said = new Set(tabsOf(upper).map((tab) => wAttr(tab, 'pos')));
  const kept = tabsOf(lower).filter((tab) => !said.has(wAttr(tab, 'pos')));
  const all = [...kept, ...tabsOf(upper).filter((tab) => wAttr(tab, 'val') !== 'clear')];
  // Not `replaceChildren`: the CLI's parser (xmldom) has DOM level 2 only.
  while (lower.firstChild) lower.removeChild(lower.firstChild);
  for (const tab of all) lower.appendChild(tab);
}

function readTabs(pPr: Element): TabStop[] {
  return tabsOf(childNamed(pPr, 'tabs')).flatMap((tab) => {
    const val = wAttr(tab, 'val') ?? '';
    // A bar draws a line and stops nothing.
    if (val === 'clear' || val === 'bar') return [];
    return { pos: twipsToPx(intOr(wAttr(tab, 'pos'), -1)), align: own(ALIGNS, val) ?? 'left', ...leaderOf(tab) };
  });
}

function leaderOf(tab: Element): Pick<TabStop, 'leader'> {
  const leader = own(LEADERS, wAttr(tab, 'leader'));
  return leader ? { leader } : {};
}

/** The stops of `w:ptab`, which stand in the middle and at the end of the text column. */
function alignmentStops(tabs: readonly Element[], width: number): TabStop[] {
  const stops = new Map<string, TabStop>();
  for (const tab of tabs) {
    const align = wAttr(tab, 'alignment');
    if (align === 'center' || align === 'right') {
      stops.set(align, { pos: align === 'center' ? width / 2 : width, align, ...leaderOf(tab) });
    }
  }
  return [...stops.values()];
}

/**
 * The tab fields of a paragraph: none for one that has no tab, no stop and no
 * number with a tab after it.
 */
export function tabStyle(
  pPr: Element,
  inlines: readonly Inline[],
  alignmentTabs: readonly Element[],
  { defaultTab, textWidth }: ParagraphGeometry,
  numbered: boolean,
): Pick<BlockStyle, 'tabStops' | 'defaultTab' | 'wordTabs'> {
  const count = inlines.reduce((sum, { text }) => sum + text.split('\t').length - 1, 0);
  const stated = readTabs(pPr);
  if (count === 0 && stated.length === 0 && !numbered) return {};
  const aligned = textWidth === undefined ? [] : alignmentStops(alignmentTabs, textWidth);
  // `w:ptab` passes the paragraph's own stops by.
  const stops = aligned.length > 0 && count === alignmentTabs.length ? aligned : [...stated, ...aligned];
  // The nearest ones, should there be more than the model takes.
  const tabStops = readTabStops(stops.sort((a, b) => a.pos - b.pos).filter((s) => s.pos >= 0).slice(0, MAX_TAB_STOPS));
  return { wordTabs: true, defaultTab, ...(tabStops?.length && { tabStops }) };
}
