import type { CSSProperties } from "react";
import {
  resolveFormTheme,
  type FormFontPairing,
  type FormTheme,
} from "@wafflebase/core/forms";

/**
 * Text color on every form surface. The presets' surfaces are all white, so
 * one ink clears 4.5:1 everywhere; secondary text and rules are mixed from it
 * rather than taken from a gray, so they follow the surface.
 */
const INK = "#1C1B19";
/** Error text and the required mark: 6.5:1 on white. */
const ERROR = "#B42318";

const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", "Apple SD Gothic Neo", "Noto Sans KR", sans-serif';
const SERIF = 'ui-serif, Georgia, "Times New Roman", "Apple SD Gothic Neo", "Noto Serif KR", serif';

function fonts(pairing: FormFontPairing): { title: string; body: string } {
  switch (pairing) {
    case "serif":
      return { title: SERIF, body: SERIF };
    case "serif-title":
      return { title: SERIF, body: SANS };
    default:
      return { title: SANS, body: SANS };
  }
}

/**
 * The CSS variables a form surface reads (`--form-*`), from the form's
 * theme. Form colors never leave the element carrying this style: editor
 * chrome around the builder preview keeps its own tokens.
 */
export function formThemeStyle(theme: FormTheme | undefined): CSSProperties {
  const resolved = resolveFormTheme(theme);
  const pair = fonts(resolved.fonts);
  return {
    "--form-header": resolved.header,
    "--form-on-header": resolved.onHeader,
    "--form-accent": resolved.accent,
    "--form-on-accent": resolved.onAccent,
    "--form-bg": resolved.background,
    "--form-surface": resolved.surface,
    "--form-ink": INK,
    "--form-sub": `color-mix(in srgb, ${INK} 72%, ${resolved.surface})`,
    "--form-rule": `color-mix(in srgb, ${INK} 14%, ${resolved.surface})`,
    "--form-edge": `color-mix(in srgb, ${INK} 45%, ${resolved.surface})`,
    "--form-wash": `color-mix(in srgb, ${resolved.accent} 8%, ${resolved.surface})`,
    "--form-ring": `color-mix(in srgb, ${resolved.accent} 35%, transparent)`,
    "--form-selection": `color-mix(in srgb, ${resolved.accent} 22%, transparent)`,
    "--form-error": ERROR,
    "--form-title-font": pair.title,
    "--form-body-font": pair.body,
    colorScheme: "light",
  } as CSSProperties;
}
