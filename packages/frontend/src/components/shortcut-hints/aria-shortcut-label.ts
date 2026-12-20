import { formatCombo } from "@wafflebase/core/keymap";

/**
 * Display text for an `aria-keyshortcuts` value, for the hold-Mod hint
 * badges (docs/design/keyboard-shortcuts.md, "Hold-modifier hints").
 *
 * `aria-keyshortcuts` lists space-separated shortcuts in DOM key names
 * (`Meta+Shift+Z Control+Y`). The badge shows the first one that uses the
 * platform modifier (⌘ on a Mac, Ctrl elsewhere) — the key the user is
 * holding — and leaves that modifier out, since the hold already says it:
 * `Meta+Shift+Z` reads `⇧Z` on a Mac, `Control+Shift+Z` reads `Shift+Z`
 * elsewhere. Returns null when no shortcut uses the platform modifier.
 */
export function ariaShortcutLabel(value: string, mac: boolean): string | null {
  for (const shortcut of value.trim().split(/\s+/)) {
    const combo = toHeldCombo(shortcut, mac);
    if (combo !== null) return formatCombo(combo, mac);
  }
  return null;
}

/**
 * One aria shortcut as a core combo string without the platform modifier
 * (`Meta+Shift+Z` → `Shift+Z` on a Mac), or null when it does not use the
 * platform modifier or names a modifier this platform does not have.
 */
function toHeldCombo(shortcut: string, mac: boolean): string | null {
  const parts = shortcut.split("+");
  // `Meta++`: a trailing empty part means the key itself is `+`.
  let key = parts.pop() ?? "";
  if (key === "" && parts[parts.length - 1] === "") {
    parts.pop();
    key = "+";
  }
  if (!key) return null;

  let held = false;
  const mods = new Set<string>();
  for (const part of parts) {
    if (part === "Meta") {
      if (!mac) return null;
      held = true;
    } else if (part === "Control") {
      if (mac) mods.add("Ctrl");
      else held = true;
    } else if (part === "Alt") {
      mods.add("Alt");
    } else if (part === "Shift") {
      mods.add("Shift");
    } else {
      return null;
    }
  }
  if (!held) return null;
  return [...mods, key].join("+");
}
