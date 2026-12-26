/** Below this font size iOS Safari zooms the page when a field is focused. */
export const MinTouchFontPx = 16;

/** Whether the primary pointer is a finger rather than a mouse. */
export function isCoarsePointer(): boolean {
  return (
    typeof window !== 'undefined' &&
    !!window.matchMedia &&
    window.matchMedia('(pointer: coarse)').matches
  );
}

/**
 * On a coarse pointer, raise an engine-built field to 16px; desktop keeps
 * the compact size the panel was laid out with.
 */
export function fitTouchInputFont(el: HTMLElement): void {
  if (isCoarsePointer()) {
    el.style.fontSize = `${MinTouchFontPx}px`;
  }
}

/** On a coarse pointer, floor a control at the 44px touch target. */
export function fitTouchTarget(el: HTMLElement): void {
  if (isCoarsePointer()) {
    el.style.minHeight = '44px';
    el.style.minWidth = '44px';
  }
}
