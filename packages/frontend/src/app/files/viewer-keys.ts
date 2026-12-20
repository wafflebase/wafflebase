import { useEffect, useRef } from "react";
import {
  isEditableTarget,
  isImeKeyEvent,
  matchesCombo,
} from "@wafflebase/core/keymap";

/**
 * Shared key guards for the file viewers (image, PDF, generic file): the
 * page-level keys they bind — arrows, PageUp/PageDown, Esc to leave — must
 * stay out of text fields, IME compositions and any overlay opened on top.
 */

/**
 * Markup Radix renders for an open dismissable layer: the header's
 * ShareDialog, the mobile sidebar Sheet, the notification Popover, any
 * dropdown/select content. Every one of them closes on Esc from a
 * *document*-level listener and none stops propagation, so an Esc meant for
 * the overlay would otherwise also reach the viewer's key handler and
 * navigate the user out from behind the closing overlay.
 */
const OPEN_OVERLAY_SELECTOR = [
  '[role="dialog"][data-state="open"]',
  '[role="alertdialog"][data-state="open"]',
  '[role="menu"][data-state="open"]',
  '[role="listbox"][data-state="open"]',
  // Anything else Radix hosts in a popper (hover card, combobox content).
  // Matched on the *content* element, never the wrapper: the wrapper is also
  // what a tooltip mounts into, and tooltips open on plain hover or keyboard
  // focus — including the sidebar's nav tooltips, which stay invisible on an
  // expanded desktop sidebar (`hidden` on TooltipContent) — so keying off the
  // wrapper would let a hovered nav item silently kill Esc and prev/next.
  // Requiring `data-state="open"` excludes them twice over: a tooltip reports
  // `instant-open`/`delayed-open`, never `open`. It also disarms the guard as
  // soon as a real overlay starts closing, instead of holding it through the
  // exit animation.
  '[data-radix-popper-content-wrapper] > [data-state="open"]:not([data-slot="tooltip-content"])',
].join(",");

export function hasOpenOverlay(): boolean {
  return document.querySelector(OPEN_OVERLAY_SELECTOR) !== null;
}

/**
 * Whether a keydown is the viewer's to act on: nothing handled it yet, it is
 * not part of an IME composition, it was not typed into a text field, and no
 * dialog, menu or popover sits over the viewer. Listen in the window capture
 * phase so an overlay is still recognisably open when Esc reaches here.
 */
export function isViewerKey(e: KeyboardEvent): boolean {
  return (
    !e.defaultPrevented &&
    !isImeKeyEvent(e) &&
    !isEditableTarget(e.target) &&
    !hasOpenOverlay()
  );
}

/**
 * Esc leaves a viewer that binds no other keys (the generic file card), the
 * way it leaves the image viewer. Inert while `onClose` is undefined.
 */
export function useViewerEscape(onClose: (() => void) | undefined): void {
  const ref = useRef(onClose);
  ref.current = onClose;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!matchesCombo(e, { key: "Escape" }) || !isViewerKey(e)) return;
      if (!ref.current) return;
      e.preventDefault();
      ref.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
}
