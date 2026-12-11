import type { SkinTone } from "frimousse";

/*
 * The picker's default skin tone: a per-viewer convenience in
 * `localStorage`, which can be missing or throw (a private window, blocked
 * site data), so every access is guarded and losing it costs one click.
 */

const KEY = "wafflebase.chat.skinTone";
const TONES: readonly SkinTone[] = [
  "none",
  "light",
  "medium-light",
  "medium",
  "medium-dark",
  "dark",
];

export function loadSkinTone(): SkinTone {
  try {
    const stored = localStorage.getItem(KEY);
    return TONES.includes(stored as SkinTone) ? (stored as SkinTone) : "none";
  } catch {
    return "none";
  }
}

export function saveSkinTone(tone: SkinTone): void {
  try {
    localStorage.setItem(KEY, tone);
  } catch {
    // A convenience only.
  }
}
