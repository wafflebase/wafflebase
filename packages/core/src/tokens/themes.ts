/**
 * Color themes — a personality layer that recolors the sidebar only.
 *
 * A theme is picked independently of the light/dark mode, so each one ships
 * a light and a dark variant. Everything outside the sidebar (editor chrome,
 * the syrup accent, every Canvas engine) keeps following plain light/dark.
 * Design: `docs/design/color-themes.md`.
 *
 * What a theme changes is the fill, text, hover and border. The interaction
 * signals stay the brand's in every theme (the One Accent Rule): the active
 * item is the butter `selected` wash, `sidebarPrimary` / `sidebarRing` are
 * syrup. Every pairing below is asserted for every theme × mode in
 * `test/tokens/themes.test.ts`.
 */
import { palette } from './palette';
import { semantic } from './semantic';

export const COLOR_THEME_IDS = [
  'maple',
  'plum',
  'blueberry',
  'lagoon',
  'matcha',
  'mint',
  'honey',
  'cinnamon',
  'strawberry',
  'lavender',
  'espresso',
  'earl-grey',
  'midnight',
] as const;

export type ColorThemeId = (typeof COLOR_THEME_IDS)[number];

export function isColorThemeId(value: unknown): value is ColorThemeId {
  return (
    typeof value === 'string' &&
    (COLOR_THEME_IDS as ReadonlyArray<string>).includes(value)
  );
}

/** The sidebar subset of the semantic tokens — what a theme may override. */
export type SidebarTokens = {
  sidebar: string;
  sidebarForeground: string;
  sidebarMutedForeground: string;
  sidebarHover: string;
  sidebarPrimary: string;
  sidebarPrimaryForeground: string;
  sidebarAccent: string;
  sidebarAccentForeground: string;
  sidebarBorder: string;
  sidebarRing: string;
  sidebarMark: string;
};

export type ColorTheme = {
  id: ColorThemeId;
  label: string;
  light: SidebarTokens;
  dark: SidebarTokens;
};

function sidebarOf(mode: 'light' | 'dark'): SidebarTokens {
  const m = semantic[mode];
  return {
    sidebar: m.sidebar,
    sidebarForeground: m.sidebarForeground,
    sidebarMutedForeground: m.sidebarMutedForeground,
    sidebarHover: m.sidebarHover,
    sidebarPrimary: m.sidebarPrimary,
    sidebarPrimaryForeground: m.sidebarPrimaryForeground,
    sidebarAccent: m.sidebarAccent,
    sidebarAccentForeground: m.sidebarAccentForeground,
    sidebarBorder: m.sidebarBorder,
    sidebarRing: m.sidebarRing,
    sidebarMark: m.sidebarMark,
  };
}

const butterWash = (alpha: number) => `rgba(${palette.butterRgb}, ${alpha})`;
const ON_DEEP_TEXT = 'oklch(0.985 0 0)';

/**
 * A deep, saturated fill with light text (every light-mode theme except the
 * three light fills). Syrup-bright carries the ring, mark and primary — base
 * syrup is under 3:1 on a deep fill — and every fill is dark enough that
 * syrup-bright clears 3:1 on it. The active item is a 24% butter wash; its
 * text is butter where butter clears 4.5:1 on the composite, otherwise
 * `sidebarForeground`.
 */
function deepFill(
  hue: number,
  sidebar: string,
  activeText: 'butter' | 'foreground',
): SidebarTokens {
  return {
    sidebar,
    sidebarForeground: ON_DEEP_TEXT,
    sidebarMutedForeground: `oklch(0.88 0.03 ${hue})`,
    sidebarHover: 'oklch(1 0 0 / 9%)',
    sidebarPrimary: palette.syrupBright,
    sidebarPrimaryForeground: palette.neutrals.dark.bg, // 6.71:1
    sidebarAccent: butterWash(0.24),
    sidebarAccentForeground:
      activeText === 'butter' ? palette.butter : ON_DEEP_TEXT,
    sidebarBorder: 'oklch(1 0 0 / 12%)',
    sidebarRing: palette.syrupBright,
    sidebarMark: palette.syrupBright,
  };
}

/**
 * A light fill with dark text (Mint, Honey, Lavender in light mode, whose
 * character is a pale hue). Base syrup misses 3:1 on Honey and Lavender, so
 * ring and mark take syrup-strong (the Maple light primary) on all three.
 * The active item is Maple's: butter wash under syrup-deep text, with the
 * wash deepened where the fill is close to butter itself.
 */
function lightFill(
  hue: number,
  sidebar: string,
  washAlpha: number,
): SidebarTokens {
  return {
    sidebar,
    sidebarForeground: `oklch(0.22 0.03 ${hue})`,
    sidebarMutedForeground: `oklch(0.42 0.04 ${hue})`,
    sidebarHover: 'oklch(0 0 0 / 6%)',
    sidebarPrimary: palette.syrupStrong,
    sidebarPrimaryForeground: '#FFFAF0', // 5.32:1
    sidebarAccent: butterWash(washAlpha),
    sidebarAccentForeground: palette.syrupDeep,
    sidebarBorder: 'oklch(0 0 0 / 10%)',
    sidebarRing: palette.syrupStrong,
    sidebarMark: palette.syrupStrong,
  };
}

/**
 * Dark mode: the hue darker and far less saturated than in light mode, so
 * the sidebar sits beside the zinc canvas (#09090b) without glowing. The
 * rest is Maple dark — butter wash and butter text, syrup-bright ring.
 */
function darkFill(hue: number, sidebar: string): SidebarTokens {
  return {
    sidebar,
    sidebarForeground: 'oklch(0.985 0 0)',
    sidebarMutedForeground: `oklch(0.78 0.025 ${hue})`,
    sidebarHover: 'oklch(1 0 0 / 7%)',
    sidebarPrimary: palette.syrupBright,
    sidebarPrimaryForeground: palette.neutrals.dark.bg, // 6.71:1
    sidebarAccent: butterWash(0.18),
    sidebarAccentForeground: palette.butter,
    sidebarBorder: 'oklch(1 0 0 / 10%)',
    sidebarRing: palette.syrupBright,
    sidebarMark: palette.syrupBright,
  };
}

/*
 * Ratios per theme, light / dark: `fg` = foreground on fill, `ring` =
 * syrup-bright (or syrup-strong on a light fill) on fill, `active` = active
 * text on the butter wash composited over the fill.
 */
export const colorThemes: ReadonlyArray<ColorTheme> = [
  {
    id: 'maple',
    label: 'Maple',
    light: sidebarOf('light'),
    dark: sidebarOf('dark'),
  },
  {
    id: 'plum',
    label: 'Plum',
    // #521856 — fg 12.40, ring 4.85, active butter 4.89.
    light: deepFill(325, 'oklch(0.33 0.12 325)', 'butter'),
    // #311A33 — fg 15.18, ring 5.94, active 6.60.
    dark: darkFill(325, 'oklch(0.26 0.055 325)'),
  },
  {
    id: 'blueberry',
    label: 'Blueberry',
    // #1F3C86 — fg 9.84, ring 3.85, active white 6.19 (butter 4.11).
    light: deepFill(265, 'oklch(0.38 0.13 265)', 'foreground'),
    // #152341 — fg 14.97, ring 5.85, active 6.59.
    dark: darkFill(265, 'oklch(0.26 0.06 265)'),
  },
  {
    id: 'lagoon',
    label: 'Lagoon',
    // #005163 — fg 8.58, ring 3.36, active white 5.67 (butter 3.76).
    light: deepFill(220, 'oklch(0.40 0.075 220)', 'foreground'),
    // #052B36 — fg 14.27, ring 5.58, active 6.30.
    dark: darkFill(220, 'oklch(0.27 0.045 220)'),
  },
  {
    id: 'matcha',
    label: 'Matcha',
    // #1F542E — fg 8.48, ring 3.32, active white 5.38 (butter 3.58).
    light: deepFill(150, 'oklch(0.40 0.085 150)', 'foreground'),
    // #152D17 — fg 14.20, ring 5.55, active 6.12.
    dark: darkFill(145, 'oklch(0.27 0.05 145)'),
  },
  {
    id: 'mint',
    label: 'Mint',
    // #B0EED7 — fg 13.08, ring 4.22, active syrup-deep 4.83.
    light: lightFill(170, 'oklch(0.9 0.07 170)', 0.35),
    // #15342D — fg 12.83, ring 5.02, active 5.64.
    dark: darkFill(175, 'oklch(0.30 0.04 175)'),
  },
  {
    id: 'honey',
    label: 'Honey',
    // #FDE6AF — fg 14.09, ring 4.50, active syrup-deep 4.91. The fill is
    // butter's own hue, so the wash is 50% to stay visible on it.
    light: lightFill(88, 'oklch(0.93 0.075 88)', 0.5),
    // #36290E — fg 13.55, ring 5.30, active 5.79.
    dark: darkFill(85, 'oklch(0.29 0.045 85)'),
  },
  {
    id: 'cinnamon',
    label: 'Cinnamon',
    // #7D2D05 — fg 8.91, ring 3.48, active white 5.55 (butter 3.68).
    light: deepFill(42, 'oklch(0.41 0.12 42)', 'foreground'),
    // #3A1A0E — fg 15.13, ring 5.92, active 6.53.
    dark: darkFill(40, 'oklch(0.26 0.055 40)'),
  },
  {
    id: 'strawberry',
    label: 'Strawberry',
    // #811733 — fg 9.51, ring 3.72, active white 6.13 (butter 4.07).
    light: deepFill(12, 'oklch(0.40 0.14 12)', 'foreground'),
    // #3C161D — fg 15.22, ring 5.95, active 6.60.
    dark: darkFill(10, 'oklch(0.26 0.06 10)'),
  },
  {
    id: 'lavender',
    label: 'Lavender',
    // #E0D2FD — fg 12.34, ring 3.92, active syrup-deep 4.65.
    light: lightFill(300, 'oklch(0.89 0.06 300)', 0.3),
    // #322843 — fg 13.27, ring 5.19, active 5.73.
    dark: darkFill(300, 'oklch(0.30 0.05 300)'),
  },
  {
    id: 'espresso',
    label: 'Espresso',
    // #432D1F — fg 12.28, ring 4.80, active butter 4.56.
    light: deepFill(55, 'oklch(0.32 0.04 55)', 'butter'),
    // #281D15 — fg 15.82, ring 6.19, active 6.76.
    dark: darkFill(55, 'oklch(0.24 0.022 55)'),
  },
  {
    id: 'earl-grey',
    label: 'Earl Grey',
    // #3E4955 — fg 8.80, ring 3.44, active white 5.41 (butter 3.59).
    light: deepFill(250, 'oklch(0.40 0.025 250)', 'foreground'),
    // #25292F — fg 13.96, ring 5.46, active 6.01.
    dark: darkFill(250, 'oklch(0.28 0.012 250)'),
  },
  {
    id: 'midnight',
    label: 'Midnight',
    // #0F1932 — fg 16.64, ring 6.51, active butter 6.21.
    light: deepFill(265, 'oklch(0.22 0.05 265)', 'butter'),
    // #0A1121 — fg 18.04, ring 7.06, active 8.15.
    dark: darkFill(265, 'oklch(0.18 0.035 265)'),
  },
];
