import { useEffect, useRef } from "react";
import { isMac } from "@/components/text-formatting/platform";
import type { ZoomController } from "./zoom-controller";

export type ZoomShortcutAction = "in" | "out" | "reset";

type ChordInput = Pick<KeyboardEvent, "key" | "code" | "metaKey" | "ctrlKey" | "altKey">;

/**
 * The zoom action a keystroke asks for, or `null`. `Mod` is ⌘ on Apple
 * platforms and Ctrl elsewhere — the other modifier does not count, so
 * Ctrl+= on a Mac stays the system's. Alt never matches: `Mod+Alt+=/-/0`
 * is the Tauri app's page zoom. Matched on `code` as well as `key` so
 * `Mod+Shift+=` (`+`), the numpad and layouts that move `=` / `-` work.
 */
export function zoomShortcutAction(e: ChordInput, isApple: boolean): ZoomShortcutAction | null {
  const mod = isApple ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
  if (!mod || e.altKey) return null;
  if (e.key === "=" || e.key === "+" || e.code === "Equal" || e.code === "NumpadAdd") return "in";
  if (e.key === "-" || e.key === "_" || e.code === "Minus" || e.code === "NumpadSubtract") return "out";
  if (e.key === "0" || e.code === "Digit0" || e.code === "Numpad0") return "reset";
  return null;
}

const TEXT_ENTRY = 'input, textarea, [contenteditable]:not([contenteditable="false"])';

/**
 * Whether a zoom chord aimed at `target` belongs to the document. Text
 * entry OUTSIDE every `[data-zoom-surface]` — a title field, a comment
 * box, the chat composer — keeps the browser's behaviour; text entry
 * INSIDE one is the editor's own hidden input (the docs IME textarea, the
 * sheet cell editor, CodeMirror) and zooms like the canvas does.
 */
export function isZoomShortcutTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return true;
  if (!target.closest(TEXT_ENTRY)) return true;
  return target.closest("[data-zoom-surface]") !== null;
}

export interface ZoomShortcutOptions {
  /** Off while e.g. a presentation owns the screen. Default `true`. */
  enabled?: boolean;
  /** ⌘ vs Ctrl. Defaults to the platform sniff; tests pin it. */
  isApple?: boolean;
  /**
   * A host's own gate for a mode this hook cannot see (a board image crop
   * owns the keyboard). Read per keystroke; `false` leaves the key alone.
   */
  shouldHandle?: (e: KeyboardEvent) => boolean;
}

/**
 * `Mod+=` / `Mod+-` / `Mod+0` drive `controller` while the calling editor
 * route is mounted. Ownership is per route, never per focus: the listener
 * sits on `window` in the capture phase, so the document zooms wherever
 * focus is (the toolbar, the body, the editor's hidden input) except text
 * entry outside the zoom surface ({@link isZoomShortcutTarget}). A
 * handled key is `preventDefault()`ed, which cancels the browser's page
 * zoom — the chrome never scales. Auto-repeat steps keep stepping;
 * a held `Mod+0` resets once.
 */
export function useZoomShortcuts(
  controller: ZoomController | null | undefined,
  { enabled = true, isApple = isMac, shouldHandle }: ZoomShortcutOptions = {},
): void {
  const shouldHandleRef = useRef(shouldHandle);
  shouldHandleRef.current = shouldHandle;
  useEffect(() => {
    if (!controller || !enabled) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      const action = zoomShortcutAction(e, isApple);
      if (!action || !isZoomShortcutTarget(e.target)) return;
      if (shouldHandleRef.current && !shouldHandleRef.current(e)) return;
      // Nothing of ours to reset: let the browser reset a page zoom (a
      // ctrl+scroll over the toolbar zooms the whole app).
      if (action === "reset" && controller.get() === controller.resetTo) return;
      e.preventDefault();
      if (action === "in") controller.zoomIn("shortcut");
      else if (action === "out") controller.zoomOut("shortcut");
      else if (!e.repeat) controller.reset("shortcut");
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [controller, enabled, isApple]);
}
