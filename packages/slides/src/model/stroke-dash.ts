/**
 * OOXML preset dashes (`ST_PresetLineDashVal`) as alternating on / off
 * lengths, in multiples of the line width. Measured in PowerPoint.
 */
const PRESETS = {
  dot: [1, 3],
  dash: [4, 3],
  lgDash: [8, 3],
  dashDot: [4, 3, 1, 3],
  lgDashDot: [8, 3, 1, 3],
  lgDashDotDot: [8, 3, 1, 3, 1, 3],
  sysDash: [3, 1],
  sysDot: [1, 1],
  sysDashDot: [3, 1, 1, 1],
  sysDashDotDot: [3, 1, 1, 1, 1, 1],
} as const;

export type PresetDash = keyof typeof PRESETS;

/**
 * How a stroke is broken up. `'dashed'` / `'dotted'` are what the toolbar
 * writes; the preset names come from PPTX and keep PowerPoint's own pattern.
 */
export type StrokeDash = 'solid' | 'dashed' | 'dotted' | 'custom' | PresetDash;

/** Lengths past these are junk; PowerPoint itself writes at most eight. */
const MAX_DASHES = 64;
const MAX_DASH = 1000;

/** The stored lengths of a `'custom'` dash, checked. `undefined` ⇒ a continuous line. */
export function readDashes(value: unknown): number[] | undefined {
  if (!Array.isArray(value) || value.length < 2 || value.length > MAX_DASHES || value.length % 2) return undefined;
  const valid = value.every((v) => typeof v === 'number' && v >= 0 && v <= MAX_DASH);
  return valid && value.some((v) => v > 0) ? value : undefined;
}

// A `Map`, as the key is persisted JSON: an object lookup would resolve
// `"constructor"` through the prototype chain.
const PATTERNS = new Map<string, readonly number[]>(Object.entries(PRESETS));

/** The preset's pattern, or `undefined` when `dash` is not an OOXML preset. */
export function presetDashPattern(dash: string | undefined): readonly number[] | undefined {
  return dash === undefined ? undefined : PATTERNS.get(dash);
}

export function isPresetDash(dash: string | undefined): dash is PresetDash {
  return presetDashPattern(dash) !== undefined;
}

/** The toolbar style a dash belongs to: the presets fold onto the three it offers. */
export function dashFamily(dash: string | undefined): 'solid' | 'dashed' | 'dotted' {
  if (dash === 'dotted' || dash === 'dot' || dash === 'sysDot') return 'dotted';
  return dash === 'dashed' || dash === 'custom' || isPresetDash(dash) ? 'dashed' : 'solid';
}
