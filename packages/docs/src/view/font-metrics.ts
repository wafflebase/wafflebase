import type { SingleLineMetrics, SingleLineMetricsFn } from '../model/line-metrics.js';
import { FONT_LINE_METRICS, NAMED_FONT_LINE_METRICS } from './font-metrics.data.js';
import { fontFamilyCandidates, isKoreanFaceName } from './fonts.js';

/**
 * Arial's line, for a family the table does not know. Arial is the default
 * font, and Hangul typed in an unknown or Latin-only family still takes that
 * family's line in Google Docs (measured), not its fallback glyph's.
 */
const FALLBACK: SingleLineMetrics = toMetrics(FONT_LINE_METRICS.arial);

/** Hanyang's and Hancom's faces all have the frame of the Windows ones. */
const KOREAN_FALLBACK: SingleLineMetrics = toMetrics(NAMED_FONT_LINE_METRICS.batang);

/**
 * `Map`s, not the generated objects, because the key is a peer-written
 * `fontFamily`: indexing a plain object with `constructor` or `__proto__`
 * walks the prototype chain and hands back a function, which would throw on
 * every layout pass of the document.
 */
const PAINTED = toMap(FONT_LINE_METRICS);
const NAMED = toMap({ ...FONT_LINE_METRICS, ...NAMED_FONT_LINE_METRICS });

/**
 * What stored documents were laid out with for families whose substitute, or
 * having one at all, changed since. HWP imports solved their line spacing for
 * these, so they stay.
 */
for (const family of ['malgun gothic', 'hy헤드라인m']) PAINTED.set(family, toMetrics(FONT_LINE_METRICS['noto sans kr']));
for (const family of [
  'gulim', 'gulimche', 'dotum', 'dotumche', 'batangche', 'gungsuh', 'gungsuhche',
  'hcr batang', 'hcr dotum', 'nanumgothic', 'nanummyeongjo', 'hyheadline m',
  'arial black', 'nanumbarungothic', 'bm jua', 'bm dohyeon',
]) PAINTED.set(family, FALLBACK);
/** Their substitute is of the same width, not of the same height. */
NAMED.set('arial black', FALLBACK);
for (const family of ['nanumbarungothic', 'bm jua', 'bm dohyeon']) NAMED.set(family, KOREAN_FALLBACK);

function toMap(table: Readonly<Record<string, readonly [number, number]>>): Map<string, SingleLineMetrics> {
  return new Map(Object.entries(table).map(([family, entry]) => [family, toMetrics(entry)]));
}

function toMetrics([above, below]: readonly [number, number]): SingleLineMetrics {
  return { above, below };
}

/** The first family of a CSS-style list, unquoted. */
function primaryFamily(fontFamily: string): string {
  const first = fontFamily.split(',')[0] ?? '';
  return first.trim().replace(/^["']|["']$/g, '');
}

/**
 * Memo per stored family string. The input set is a document's distinct
 * `fontFamily` values, and this runs once per run per line on every layout,
 * so the alias walk is paid once per family rather than per run.
 */
const RESOLVED = { painted: new Map<string, SingleLineMetrics>(), named: new Map<string, SingleLineMetrics>() };
const RESOLVED_LIMIT = 512;

/**
 * Google Docs' single line for a family: its normal line height (CJK fonts
 * 1.3× that), from the build-time table in `font-metrics.data.ts`. The table
 * rather than a runtime `measureText()` read because the docs layout runs in
 * the browser, in Node and before web fonts finish loading, and all three must
 * agree on where a page breaks.
 *
 * With `named`, the line of the face that is named even where another one is
 * painted, as Word has it (`BlockStyle.namedFontLines`).
 */
export const docsSingleLineMetrics: SingleLineMetricsFn = (fontFamily, named) => {
  if (!fontFamily) return FALLBACK;
  const resolved = named ? RESOLVED.named : RESOLVED.painted;
  const memo = resolved.get(fontFamily);
  if (memo) return memo;
  // The same alias and suffix resolution the painter's font stack goes
  // through, so a stored `'Gothic A1 Bold'` or `'맑은 고딕'` sizes from the
  // face that is drawn rather than from Arial.
  const family = primaryFamily(fontFamily);
  const table = named ? NAMED : PAINTED;
  let found = named && isKoreanFaceName(family) ? KOREAN_FALLBACK : FALLBACK;
  for (const name of fontFamilyCandidates(family)) {
    const m = table.get(name.toLowerCase());
    if (m) {
      found = m;
      break;
    }
  }
  // Bounded: family strings come from peers, and a document that cycled
  // through unbounded distinct names must not grow this without limit.
  if (resolved.size >= RESOLVED_LIMIT) resolved.clear();
  resolved.set(fontFamily, found);
  return found;
};

/** Whether the line of `fontFamily` differs from that of the face painted for it. */
export function hasOwnLine(fontFamily: string | undefined): boolean {
  const named = docsSingleLineMetrics(fontFamily, true);
  const painted = docsSingleLineMetrics(fontFamily);
  return named.above !== painted.above || named.below !== painted.below;
}

/** Korean faces PowerPoint has itself; all share one frame, 0.859 em over 0.141. */
const WINDOWS_KOREAN = /^(?:(?:굴림|돋움|바탕|궁서)체?|(?:gulim|dotum|batang|gungsuh)(?:che)?|HY견고딕)$/i;

/**
 * Descent, as a share of the font's height, of a face PowerPoint has and we
 * paint another one for. Its lines stand on the face that is named.
 */
export function namedDescentShare(fontFamily: string | undefined): number | undefined {
  return fontFamily && WINDOWS_KOREAN.test(primaryFamily(fontFamily)) ? 0.141 : undefined;
}
