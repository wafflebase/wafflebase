import { createContext, useContext, useEffect, useState } from "react";
import { isColorThemeId, type ColorThemeId } from "@wafflebase/core/tokens";
import { isTheme, type Theme } from "@/lib/theme-mode";

type ResolvedTheme = "dark" | "light";

type ThemeProviderProps = {
  children: React.ReactNode;
  defaultTheme?: Theme;
  storageKey?: string;
};

type ThemeProviderState = {
  theme: Theme;
  resolvedTheme: ResolvedTheme;
  setTheme: (theme: Theme) => void;
  colorTheme: ColorThemeId;
  setColorTheme: (colorTheme: ColorThemeId) => void;
};

/**
 * The color theme (docs/design/color-themes.md) lives under its own key,
 * independent of the mode: every theme has a light and a dark variant.
 * `index.html` reads the same key before first paint; keep the two in step.
 */
const COLOR_THEME_STORAGE_KEY = "wb-color-theme";
const DEFAULT_COLOR_THEME: ColorThemeId = "maple";


/**
 * `localStorage` is not merely empty in Safari private mode, with blocked
 * third-party storage, or in a sandboxed iframe — touching it throws
 * SecurityError. This provider wraps the whole app, and the read below runs
 * during render, so an unguarded throw would blank every route instead of
 * losing a theme preference.
 *
 * The value is validated rather than cast: the key is shared with older builds,
 * extensions, and anything else on the origin, and an arbitrary string reaches
 * `classList.add(theme)` below — which throws `InvalidCharacterError` on an
 * empty or whitespace-containing token, again blanking every route. Anything
 * unrecognized is treated as absent.
 */
function readStoredTheme(storageKey: string): Theme | null {
  try {
    const stored = localStorage.getItem(storageKey);
    return isTheme(stored) ? stored : null;
  } catch {
    return null;
  }
}

function writeStoredTheme(storageKey: string, theme: Theme): void {
  try {
    localStorage.setItem(storageKey, theme);
  } catch {
    // Same environments as above, plus a full quota. The theme still applies
    // for this session; it just does not survive a reload.
  }
}

/**
 * Same guards as `readStoredTheme`: the value reaches `setAttribute`, and an
 * unknown id (a theme removed in a later build, or anything else on the
 * origin) falls back to Maple rather than leaving the sidebar unstyled.
 */
function readStoredColorTheme(): ColorThemeId {
  try {
    const stored = localStorage.getItem(COLOR_THEME_STORAGE_KEY);
    return isColorThemeId(stored) ? stored : DEFAULT_COLOR_THEME;
  } catch {
    return DEFAULT_COLOR_THEME;
  }
}

function writeStoredColorTheme(colorTheme: ColorThemeId): void {
  try {
    localStorage.setItem(COLOR_THEME_STORAGE_KEY, colorTheme);
  } catch {
    // As `writeStoredTheme`: applies for this session only.
  }
}

const initialState: ThemeProviderState = {
  theme: "system",
  resolvedTheme: "light",
  setTheme: () => null,
  colorTheme: DEFAULT_COLOR_THEME,
  setColorTheme: () => null,
};

export const ThemeProviderContext =
  createContext<ThemeProviderState>(initialState);

/**
 * Renders the ThemeProvider component.
 */
export function ThemeProvider({
  children,
  defaultTheme = "system",
  storageKey = "vite-ui-theme",
  ...props
}: ThemeProviderProps) {
  const isIframe = window.self !== window.top;
  const [theme, setThemeState] = useState<Theme>(() => {
    const params = new URLSearchParams(window.location.search);
    const urlTheme = params.get("theme");
    if (urlTheme === "light" || urlTheme === "dark") return urlTheme;
    return readStoredTheme(storageKey) ?? defaultTheme;
  });
  // Embeds (iframes driven by `?theme=` / postMessage) have no sidebar of
  // their own and always render Maple, whatever the host page stored.
  const [colorTheme, setColorThemeState] = useState<ColorThemeId>(() =>
    isIframe ? DEFAULT_COLOR_THEME : readStoredColorTheme(),
  );
  // From the chosen mode, not the OS alone: an explicit light/dark choice
  // must hold on the first render too (the Settings previews read it).
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() =>
    theme === "system"
      ? window.matchMedia("(prefers-color-scheme: dark)").matches
        ? "dark"
        : "light"
      : theme
  );

  useEffect(() => {
    const root = window.document.documentElement;
    root.classList.remove("light", "dark");

    let newResolvedTheme: ResolvedTheme;

    if (theme === "system") {
      const systemTheme = window.matchMedia("(prefers-color-scheme: dark)")
        .matches
        ? "dark"
        : "light";

      newResolvedTheme = systemTheme;
      root.classList.add(systemTheme);
    } else {
      newResolvedTheme = theme as ResolvedTheme;
      root.classList.add(theme);
    }

    setResolvedTheme(newResolvedTheme);
  }, [theme]);

  useEffect(() => {
    // Maple is the absence of the attribute, so `tokens.css` needs no block
    // for it and the default cannot drift from `:root` / `.dark`.
    const root = window.document.documentElement;
    if (colorTheme === DEFAULT_COLOR_THEME) {
      root.removeAttribute("data-color-theme");
    } else {
      root.setAttribute("data-color-theme", colorTheme);
    }
  }, [colorTheme]);

  useEffect(() => {
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");

    const handleChange = () => {
      if (theme === "system") {
        const root = window.document.documentElement;
        const systemTheme: ResolvedTheme = mediaQuery.matches
          ? "dark"
          : "light";

        root.classList.remove("light", "dark");
        root.classList.add(systemTheme);
        setResolvedTheme(systemTheme);
      }
    };

    mediaQuery.addEventListener("change", handleChange);
    return () => mediaQuery.removeEventListener("change", handleChange);
  }, [theme]);

  useEffect(() => {
    const handler = (e: MessageEvent) => {
      if (e.origin !== window.location.origin) return;
      if (e.data?.type === "theme-change") {
        const t = e.data.theme;
        if (t === "light" || t === "dark") {
          setThemeState(t);
        }
      }
    };
    window.addEventListener("message", handler);
    return () => window.removeEventListener("message", handler);
  }, []);

  const value = {
    theme,
    resolvedTheme,
    setTheme: (newTheme: Theme) => {
      if (!isIframe) {
        writeStoredTheme(storageKey, newTheme);
      }
      setThemeState(newTheme);
    },
    colorTheme,
    setColorTheme: (newColorTheme: ColorThemeId) => {
      if (isIframe) return;
      writeStoredColorTheme(newColorTheme);
      setColorThemeState(newColorTheme);
    },
  };

  return (
    <ThemeProviderContext.Provider {...props} value={value}>
      {children}
    </ThemeProviderContext.Provider>
  );
}

/**
 * Reads the current theme context.
 */
export const useTheme = () => {
  const context = useContext(ThemeProviderContext);

  if (context === undefined)
    throw new Error("useTheme must be used within a ThemeProvider");

  return context;
};
