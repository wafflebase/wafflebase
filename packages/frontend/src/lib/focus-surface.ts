/**
 * An `onOpenAutoFocus` handler for a dialog, sheet or popover: focus goes to
 * the surface itself, not to its first field, whose focus would raise a touch
 * keyboard over what the surface was opened to show.
 */
export function focusSurface(e: Event): void {
  e.preventDefault();
  (e.currentTarget as HTMLElement).focus();
}
