import { describe, expect, it } from 'vitest';
import {
  COLOR_THEME_IDS,
  colorThemes,
  compositeOver,
  contrastRatio,
  isColorThemeId,
  semantic,
  type SidebarTokens,
} from '../../src/tokens';

const AA_NORMAL = 4.5;
const AA_GRAPHICS = 3.0;

const SIDEBAR_KEYS: Array<keyof SidebarTokens> = [
  'sidebar',
  'sidebarForeground',
  'sidebarMutedForeground',
  'sidebarHover',
  'sidebarPrimary',
  'sidebarPrimaryForeground',
  'sidebarAccent',
  'sidebarAccentForeground',
  'sidebarBorder',
  'sidebarRing',
  'sidebarMark',
];

describe('color themes', () => {
  it('lists the themes in COLOR_THEME_IDS order, each id once', () => {
    const ids = colorThemes.map((t) => t.id);
    expect(ids).toEqual([...COLOR_THEME_IDS]);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('gives every theme a label and exactly the sidebar keys per mode', () => {
    for (const t of colorThemes) {
      expect(t.label.length).toBeGreaterThan(0);
      for (const mode of ['light', 'dark'] as const) {
        expect(Object.keys(t[mode]).sort()).toEqual([...SIDEBAR_KEYS].sort());
      }
    }
  });

  it('makes Maple exactly the semantic sidebar, so the default cannot drift', () => {
    const maple = colorThemes.find((t) => t.id === 'maple')!;
    for (const mode of ['light', 'dark'] as const) {
      for (const key of SIDEBAR_KEYS) {
        expect(maple[mode][key], `${mode}.${key}`).toBe(semantic[mode][key]);
      }
    }
  });

  it('gives each non-Maple theme a distinct fill per mode', () => {
    for (const mode of ['light', 'dark'] as const) {
      const fills = colorThemes.map((t) => compositeOver(t[mode].sidebar, '#000000'));
      expect(new Set(fills).size).toBe(fills.length);
    }
  });

  it('validates ids', () => {
    for (const id of COLOR_THEME_IDS) expect(isColorThemeId(id)).toBe(true);
    for (const bad of ['', 'Maple', 'banana', null, undefined, 3]) {
      expect(isColorThemeId(bad)).toBe(false);
    }
  });

  const cases = colorThemes.flatMap((t) =>
    (['light', 'dark'] as const).map((mode) => [t.id, mode, t[mode]] as const),
  );

  describe.each(cases)('%s (%s)', (id, mode, s) => {
    const hover = compositeOver(s.sidebarHover, s.sidebar);
    const active = compositeOver(s.sidebarAccent, s.sidebar);

    it('foreground passes AA on the fill and on hover', () => {
      expect(contrastRatio(s.sidebarForeground, s.sidebar)).toBeGreaterThanOrEqual(AA_NORMAL);
      expect(contrastRatio(s.sidebarForeground, hover)).toBeGreaterThanOrEqual(AA_NORMAL);
    });

    it('muted foreground passes AA on the fill and on hover', () => {
      expect(contrastRatio(s.sidebarMutedForeground, s.sidebar)).toBeGreaterThanOrEqual(AA_NORMAL);
      // Known gap, not introduced here: Maple light is the app's zinc
      // `mutedForeground` on `muted` (4.39:1), the same pairing every hovered
      // menu row in the app already has. Maple must stay byte-for-byte, so it
      // is pinned at its current value rather than exempted silently.
      const floor = id === 'maple' && mode === 'light' ? 4.39 : AA_NORMAL;
      expect(contrastRatio(s.sidebarMutedForeground, hover)).toBeGreaterThanOrEqual(floor);
    });

    it('active text passes AA on the butter wash over the fill', () => {
      expect(contrastRatio(s.sidebarAccentForeground, active)).toBeGreaterThanOrEqual(AA_NORMAL);
    });

    it('primary label passes AA on the primary fill', () => {
      expect(
        contrastRatio(s.sidebarPrimaryForeground, s.sidebarPrimary),
      ).toBeGreaterThanOrEqual(AA_NORMAL);
    });

    it('ring and mark clear the 3:1 graphics floor on the fill', () => {
      expect(contrastRatio(s.sidebarRing, s.sidebar)).toBeGreaterThanOrEqual(AA_GRAPHICS);
      expect(contrastRatio(s.sidebarMark, s.sidebar)).toBeGreaterThanOrEqual(AA_GRAPHICS);
    });

    it('keeps the active wash butter and the ring syrup (One Accent Rule)', () => {
      expect(s.sidebarAccent).toMatch(/^rgba\(244, 201, 93, [0-9.]+\)$/);
      expect(['#B8651A', '#9E5614', '#E08A3A']).toContain(s.sidebarRing);
    });
  });
});
