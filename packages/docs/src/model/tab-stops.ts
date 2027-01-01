/**
 * Tab stops of a paragraph (PPTX `<a:tabLst>` and `defTabSz`, DOCX `w:tabs` and
 * `w:defaultTabStop`).
 *
 * A block carrying neither `tabStops` nor `defaultTab` keeps the word
 * processor's behaviour: a tab is measured like any other character.
 */
import type { Block, BlockStyle } from './types.js';

export type TabAlign = 'left' | 'center' | 'right' | 'decimal';

/** What fills the gap a tab leaves. */
export type TabLeader = 'dot' | 'hyphen' | 'underscore';

export interface TabStop {
  /** Distance from the text box's inner left edge, in px. */
  pos: number;
  align: TabAlign;
  /** Word processor only. */
  leader?: TabLeader;
}

/** `ST_TextTabStopList` allows 32 stops. */
export const MAX_TAB_STOPS = 32;
/** One inch in the slide's px (`914400 / 9525`), OOXML's `defTabSz`. */
export const DEFAULT_TAB_PX = 96;
const MAX_TAB_POS = 100_000;
const ALIGNS: ReadonlySet<unknown> = new Set<TabAlign>(['left', 'center', 'right', 'decimal']);
const LEADERS: ReadonlySet<unknown> = new Set<TabLeader>(['dot', 'hyphen', 'underscore']);

/**
 * `raw` as a sorted, bounded list of usable stops, or `undefined`. Peers and
 * API callers write the field, so every reader goes through here.
 */
export function readTabStops(raw: unknown): TabStop[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const stops: TabStop[] = [];
  for (const item of raw.slice(0, MAX_TAB_STOPS)) {
    const { pos, align, leader } = (item ?? {}) as Partial<TabStop>;
    if (typeof pos !== 'number' || !(pos >= 0 && pos <= MAX_TAB_POS)) continue;
    stops.push({
      pos,
      align: ALIGNS.has(align) ? (align as TabAlign) : 'left',
      ...(LEADERS.has(leader) && { leader }),
    });
  }
  return stops.sort((a, b) => a.pos - b.pos);
}

/** Whether `raw` is a list of stops as {@link readTabStops} returns them. */
export function isTabStops(raw: unknown): raw is TabStop[] {
  const read = readTabStops(raw);
  return read !== undefined && read.length === (raw as unknown[]).length
    && (raw as TabStop[]).every((s) => ALIGNS.has(s.align) && (s.leader == null || LEADERS.has(s.leader)));
}

/** `raw` as a Tree attribute: `12.5 left;600 right dot`. */
export function serializeTabStops(raw: unknown): string | undefined {
  return readTabStops(raw)
    ?.map(({ pos, align, leader }) => `${Math.round(pos * 100) / 100} ${align}${leader ? ` ${leader}` : ''}`)
    .join(';');
}

/** Invert {@link serializeTabStops}; `undefined` without a usable stop. */
export function parseTabStops(attr: string): TabStop[] | undefined {
  const stops = readTabStops(attr.split(';', MAX_TAB_STOPS).map((item) => {
    const [pos, align, leader] = item.split(' ', 3);
    return { pos: pos ? Number(pos) : NaN, align, leader };
  }));
  return stops?.length ? stops : undefined;
}

/** `raw` as a default tab distance that always makes progress, or `undefined`. */
export function readDefaultTab(raw: unknown): number | undefined {
  return typeof raw === 'number' && raw >= 1 && raw <= MAX_TAB_POS ? raw : undefined;
}

/** The tab fields of `style` at `scale`, for a layout whose text is scaled. */
export function scaleTabStops(style: Partial<BlockStyle>, scale: number): Partial<BlockStyle> {
  const stops = readTabStops(style.tabStops);
  const every = readDefaultTab(style.defaultTab);
  if (!stops && every === undefined) return {};
  return {
    ...(stops && { tabStops: stops.map((s) => ({ ...s, pos: s.pos * scale })) }),
    defaultTab: Math.max(1, (every ?? DEFAULT_TAB_PX) * scale),
  };
}

export interface TabRuler {
  /** `BlockStyle.wordTabs`. */
  word: boolean;
  /** The first stop past `x`. */
  next(x: number): TabStop;
}

/** The stops `block` lays its tabs out with, or `undefined` when it has none. */
export function tabRuler(block: Block): TabRuler | undefined {
  const style: Partial<BlockStyle> = block.style;
  const stops = readTabStops(style.tabStops);
  const every = readDefaultTab(style.defaultTab);
  if (!stops && every === undefined) return undefined;
  const step = every ?? DEFAULT_TAB_PX;
  // The text of a hanging paragraph lines up with the tab after its label, except in Hangul.
  const hang = (style.textIndent ?? 0) < 0 && !style.hangulWidths ? (style.marginLeft ?? 0) : 0;
  return {
    word: style.wordTabs === true,
    next(x) {
      // Rounding must not find the stop the text already stands on.
      const past = x + 0.01;
      const authored = stops?.find((s) => s.pos > past);
      if (hang > past && !(authored && authored.pos < hang)) return { pos: hang, align: 'left' };
      return authored ?? { pos: (Math.floor(past / step) + 1) * step, align: 'left' };
    },
  };
}
