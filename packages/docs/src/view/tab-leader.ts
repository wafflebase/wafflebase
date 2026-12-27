import type { TabLeader } from '../model/tab-stops.js';
import type { LayoutRun } from './layout.js';

const CHARS: Record<TabLeader, string> = { dot: '.', hyphen: '-', underscore: '_' };

/** A line of a page has far fewer; a tiny font on a wide page does not. */
const MAX_LEADER_LENGTH = 1000;

/**
 * The characters that fill the gap of a tab, and where they start in the line.
 * They sit on a grid that is the same for every line, so that the dots of a
 * table of contents stand in columns. `widthOf` measures in the run's font, px.
 */
export function tabLeaderText(
  run: Pick<LayoutRun, 'x' | 'width' | 'tabStop'>,
  widthOf: (char: string) => number,
): { text: string; x: number } | undefined {
  const leader = run.tabStop?.leader;
  if (!leader) return undefined;
  const char = CHARS[leader];
  const step = widthOf(char);
  if (!(step > 0)) return undefined;
  const first = Math.ceil(run.x / step - 0.01);
  const count = Math.min(MAX_LEADER_LENGTH, Math.floor((run.x + run.width) / step + 0.01) - first);
  return count > 0 ? { text: char.repeat(count), x: first * step } : undefined;
}
