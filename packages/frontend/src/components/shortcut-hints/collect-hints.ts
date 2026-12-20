import { ariaShortcutLabel } from "./aria-shortcut-label";

/** One badge to draw: where its element sits and what it says. */
export type HintTarget = {
  label: string;
  rect: { left: number; top: number; width: number; height: number };
};

/**
 * Every element on screen that announces a platform-modifier shortcut and
 * could take it right now: visible, inside the viewport, enabled, and not
 * covered by something else (a modal's overlay, a popover). The markup is
 * the registry — whatever carries `aria-keyshortcuts` for screen readers
 * also gets a hint (docs/design/keyboard-shortcuts.md).
 */
export function collectHintTargets(doc: Document, mac: boolean): HintTarget[] {
  const view = doc.defaultView;
  if (!view) return [];
  const vw = view.innerWidth;
  const vh = view.innerHeight;
  const out: HintTarget[] = [];

  for (const el of doc.querySelectorAll<HTMLElement>("[aria-keyshortcuts]")) {
    const label = ariaShortcutLabel(el.getAttribute("aria-keyshortcuts") ?? "", mac);
    if (label === null) continue;
    if (isDisabled(el) || isHidden(el, view)) continue;

    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) continue;
    if (rect.right <= 0 || rect.bottom <= 0 || rect.left >= vw || rect.top >= vh) {
      continue;
    }
    if (isCovered(el, rect, doc)) continue;

    out.push({
      label,
      rect: { left: rect.left, top: rect.top, width: rect.width, height: rect.height },
    });
  }
  return out;
}

function isDisabled(el: HTMLElement): boolean {
  if (el.matches(":disabled")) return true;
  return el.closest('[aria-disabled="true"]') !== null;
}

function isHidden(el: HTMLElement, view: Window): boolean {
  // `aria-hidden` covers what Radix hides behind an open modal; `inert`
  // covers native modal dialogs.
  if (el.closest('[hidden], [aria-hidden="true"], [inert]')) return true;
  if (typeof el.checkVisibility === "function") {
    return !el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  }
  const style = view.getComputedStyle(el);
  return (
    style.display === "none" ||
    style.visibility === "hidden" ||
    style.opacity === "0"
  );
}

/**
 * Whether something else is drawn over the element's center. jsdom and
 * some embedded webviews lack `elementFromPoint`; there nothing counts as
 * covered.
 */
function isCovered(el: HTMLElement, rect: DOMRect, doc: Document): boolean {
  if (typeof doc.elementFromPoint !== "function") return false;
  const hit = doc.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
  return hit !== null && !el.contains(hit);
}
