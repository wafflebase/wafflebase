import type { FormFontPairing, FormTheme, FormThemePresetId } from './types';

/**
 * A theme's resolved tokens. These color the respondent page and the builder
 * preview only; editor chrome never takes a form theme color.
 */
export type ResolvedFormTheme = {
  preset: FormThemePresetId;
  /** Header band fill when there is no header image. */
  header: string;
  /** Text on the header band. */
  onHeader: string;
  /** Buttons, selected radios and checkboxes, the progress bar. */
  accent: string;
  /** Label on an accent fill. */
  onAccent: string;
  /** Page background behind the form column. */
  background: string;
  /** Form column surface. */
  surface: string;
  fonts: FormFontPairing;
  headerImage?: string;
};

type Preset = Omit<ResolvedFormTheme, 'preset' | 'fonts' | 'headerImage'> & {
  tinted: string;
  fonts: FormFontPairing;
};

/**
 * Built-in presets. Every accent clears 4.5:1 under `onAccent` and 3:1 on
 * `surface`; `onHeader` clears 4.5:1 on `header`.
 */
export const FORM_THEME_PRESETS: Record<FormThemePresetId, Preset> = {
  maple: {
    header: '#9E5614',
    onHeader: '#FFFFFF',
    accent: '#9E5614',
    onAccent: '#FFFFFF',
    background: '#FFFFFF',
    tinted: '#FBF6EC',
    surface: '#FFFFFF',
    fonts: 'sans',
  },
  denim: {
    header: '#2F5D8A',
    onHeader: '#FFFFFF',
    accent: '#2F5D8A',
    onAccent: '#FFFFFF',
    background: '#FFFFFF',
    tinted: '#EEF3F8',
    surface: '#FFFFFF',
    fonts: 'serif-title',
  },
  leaf: {
    header: '#4A6830',
    onHeader: '#FFFFFF',
    accent: '#4A6830',
    onAccent: '#FFFFFF',
    background: '#FFFFFF',
    tinted: '#F1F5EC',
    surface: '#FFFFFF',
    fonts: 'sans',
  },
  berry: {
    header: '#A63B40',
    onHeader: '#FFFFFF',
    accent: '#A63B40',
    onAccent: '#FFFFFF',
    background: '#FFFFFF',
    tinted: '#FAEFEF',
    surface: '#FFFFFF',
    fonts: 'serif-title',
  },
  charcoal: {
    header: '#27272A',
    onHeader: '#FFFFFF',
    accent: '#27272A',
    onAccent: '#FFFFFF',
    background: '#FFFFFF',
    tinted: '#F4F4F5',
    surface: '#FFFFFF',
    fonts: 'sans',
  },
  plain: {
    header: '#F4F4F5',
    onHeader: '#09090B',
    accent: '#3F3F46',
    onAccent: '#FFFFFF',
    background: '#FFFFFF',
    tinted: '#FAFAFA',
    surface: '#FFFFFF',
    fonts: 'sans',
  },
};

export const FORM_THEME_PRESET_IDS = Object.keys(
  FORM_THEME_PRESETS,
) as FormThemePresetId[];

/**
 * Accents an author may pick over a preset. All clear 4.5:1 under white and
 * 3:1 on white, so no choice can make the form's buttons unreadable.
 */
export const FORM_ACCENTS: readonly string[] = [
  '#9E5614',
  '#2F5D8A',
  '#4A6830',
  '#A63B40',
  '#1F6F6B',
  '#27272A',
];

/** Resolves a stored theme, ignoring values outside the allowed sets. */
export function resolveFormTheme(theme: FormTheme | undefined): ResolvedFormTheme {
  const presetId: FormThemePresetId =
    theme && theme.preset in FORM_THEME_PRESETS ? theme.preset : 'maple';
  const preset = FORM_THEME_PRESETS[presetId];
  const accent =
    theme?.accent && FORM_ACCENTS.includes(theme.accent.toUpperCase())
      ? theme.accent.toUpperCase()
      : preset.accent;
  // `serif` (body in serif too) predates bundled fonts; it now reads as
  // Editorial, which keeps body and inputs in the sans for legibility.
  const fonts: FormFontPairing =
    theme?.fonts === 'serif'
      ? 'serif-title'
      : theme?.fonts === 'sans' || theme?.fonts === 'serif-title' || theme?.fonts === 'rounded'
        ? theme.fonts
        : preset.fonts;
  return {
    preset: presetId,
    header: preset.header,
    onHeader: preset.onHeader,
    accent,
    onAccent: '#FFFFFF',
    background: theme?.background === 'tinted' ? preset.tinted : preset.background,
    surface: preset.surface,
    fonts,
    headerImage: theme?.headerImage,
  };
}
