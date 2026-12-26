import { useSyncExternalStore } from "react";

/**
 * The app's text size, in percent of the default. It scales the root font
 * size, which every `rem` in the interface follows, so it enlarges the
 * chrome (menus, lists, dialogs, chat) and leaves document content to the
 * editors' own zoom. The iOS app locks page zoom, so this is how its text
 * reaches the 200% WCAG 1.4.4 asks for; it is offered everywhere.
 *
 * index.html applies the stored value before first paint and mirrors the key
 * and the steps (`tests/index-html-viewport.test.ts` keeps them equal).
 */
export const TEXT_SIZES = [100, 115, 130, 150, 175, 200] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export const DEFAULT_TEXT_SIZE: TextSize = 100;
export const TEXT_SIZE_STORAGE_KEY = "wb-text-size";

const CHANGE_EVENT = "wafflebase-text-size-change";

/** Set only when persisting failed: the choice then lasts the session. */
let memorySize: TextSize | null = null;

function isTextSize(value: number): value is TextSize {
  return (TEXT_SIZES as readonly number[]).includes(value);
}

export function getTextSize(): TextSize {
  if (memorySize !== null) return memorySize;
  try {
    const stored = Number(localStorage.getItem(TEXT_SIZE_STORAGE_KEY));
    if (isTextSize(stored)) return stored;
  } catch {
    // Blocked storage throws on access; this runs during render.
  }
  return DEFAULT_TEXT_SIZE;
}

function apply(size: TextSize): void {
  document.documentElement.style.fontSize =
    size === DEFAULT_TEXT_SIZE ? "" : `${size}%`;
}

export function setTextSize(size: TextSize): void {
  try {
    localStorage.setItem(TEXT_SIZE_STORAGE_KEY, String(size));
    memorySize = null;
  } catch {
    memorySize = size;
  }
  apply(size);
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

function subscribe(onChange: () => void): () => void {
  // Another tab changed it: this one has the old size on its root.
  const onStorage = () => {
    apply(getTextSize());
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, onChange);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(CHANGE_EVENT, onChange);
    window.removeEventListener("storage", onStorage);
  };
}

export function useTextSize(): TextSize {
  return useSyncExternalStore(subscribe, getTextSize, () => DEFAULT_TEXT_SIZE);
}
