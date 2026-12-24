import { slidesEditorMessages } from './messages';
import { SELECTION_COLOR } from './chrome-colors';
import { BUILT_IN_LAYOUTS } from '../../model/layout';
import { masterIdForLayout, slideMaster, slideTheme } from '../../model/presentation';
import { slidesModelMessages } from '../../model/messages';
import { renderLayoutPreview } from '../canvas/layout-preview';
import type { SlidesStore } from '../../store/store';

const PREVIEW_W = 160;
const PREVIEW_H = 90;
// Each cell wraps the preview canvas with a small padding for
// breathing room. The grid column track must absorb this padding,
// otherwise the canvas (PREVIEW_W wide) gets pushed past the cell's
// right outline by exactly `CELL_PAD` pixels.
const CELL_PAD = 4;
const CELL_W = PREVIEW_W + CELL_PAD * 2;

export interface LayoutPickerOptions {
  store: SlidesStore;
  /** When set, the matching cell is outlined. Omit when inserting a new slide. */
  selectedLayoutId?: string;
  /**
   * The slide the pick applies to, or the one a new slide follows. Its master
   * and theme are what the previews show. Omit for the deck's own.
   */
  slideId?: string;
  /** Top-left anchor in viewport coords (clientX/clientY). */
  anchor: { x: number; y: number };
  /**
   * The element that opened the picker (e.g. a toolbar split-button
   * chevron). When set, mousedown on this element will NOT trigger
   * the outside-click close path — letting the trigger itself toggle
   * the picker via the close handle returned from `showLayoutPicker`,
   * without the capture-phase race where mousedown closes and the
   * follow-up click immediately reopens.
   */
  trigger?: HTMLElement | null;
  onPick: (layoutId: string) => void;
  onClose: () => void;
}

/**
 * Mount a vanilla-DOM layout picker popover into `host`. The popover
 * shows a 4-column grid of canvas previews (one per BUILT_IN_LAYOUTS
 * entry, then the deck's own decorated layouts) and resolves through `onPick` on cell click. Outside-click
 * and Escape both call `onClose` only.
 *
 * Returns a `close` function so callers can dismiss the popover
 * programmatically (e.g. on host unmount or to toggle from the same
 * trigger element). The returned function is idempotent.
 */
export function showLayoutPicker(
  host: HTMLElement,
  opts: LayoutPickerOptions,
): () => void {
  const popover = document.createElement('div');
  popover.className = 'wfb-slides-layout-picker';
  popover.setAttribute('role', 'listbox');
  popover.setAttribute('aria-label', slidesEditorMessages().chooseLayout);
  popover.style.position = 'fixed';
  popover.style.left = `${opts.anchor.x}px`;
  popover.style.top = `${opts.anchor.y}px`;
  // Theme tokens from shadcn (frontend's index.css) so the picker
  // follows light/dark mode. Fallbacks keep jsdom + theme-less hosts
  // (Storybook, isolated demos) on a sensible dark surface.
  popover.style.background = 'var(--popover, #2a2a2a)';
  popover.style.color = 'var(--popover-foreground, #ddd)';
  popover.style.border = '1px solid var(--border, #444)';
  popover.style.borderRadius = '6px';
  popover.style.padding = '8px';
  popover.style.zIndex = '9999';
  popover.style.boxShadow = '0 6px 24px rgba(0, 0, 0, 0.25)';
  popover.style.display = 'grid';
  popover.style.gridTemplateColumns = `repeat(4, ${CELL_W}px)`;
  popover.style.gap = '8px';

  const doc = opts.store.read();
  const current = doc.slides.find((s) => s.id === opts.slideId)?.masterId;

  // The picker lists the shared built-ins, not the deck's own copies, so
  // their names are UI here: show them in the UI language. Layouts an import
  // added for their decoration follow, under their own names.
  const layoutNames = slidesModelMessages().layoutNames;
  const imported = doc.layouts.filter((l) => l.staticElements?.length || l.hideMasterShapes);
  for (const layout of [...BUILT_IN_LAYOUTS, ...imported]) {
    const name = layoutNames[layout.id] ?? layout.name;
    const cell = document.createElement('div');
    cell.dataset.layoutId = layout.id;
    cell.tabIndex = 0;
    cell.setAttribute('role', 'option');
    cell.setAttribute('aria-label', name);
    cell.setAttribute(
      'aria-selected',
      String(layout.id === opts.selectedLayoutId),
    );
    cell.style.cursor = 'pointer';
    cell.style.boxSizing = 'border-box';
    cell.style.padding = `${CELL_PAD}px`;
    cell.style.borderRadius = '4px';
    if (layout.id === opts.selectedLayoutId) {
      cell.dataset.selected = 'true';
      cell.style.outline = `2px solid var(--primary, ${SELECTION_COLOR})`;
    } else {
      cell.style.outline = '1px solid var(--border, #444)';
    }
    const on = { masterId: masterIdForLayout(layout, current, doc) };
    const theme = slideTheme(on, doc) ?? doc.themes[0];
    const master = slideMaster(on, doc) ?? doc.masters[0];
    const canvas = renderLayoutPreview(layout, theme, master, {
      w: PREVIEW_W,
      h: PREVIEW_H,
    });
    cell.appendChild(canvas);
    const label = document.createElement('div');
    label.textContent = name;
    label.style.fontSize = '12px';
    label.style.color = 'var(--popover-foreground, #ddd)';
    label.style.marginTop = '4px';
    label.style.textAlign = 'center';
    cell.appendChild(label);
    cell.addEventListener('click', () => {
      opts.onPick(layout.id);
      close();
    });
    cell.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        opts.onPick(layout.id);
        close();
      }
    });
    popover.appendChild(cell);
  }

  // Guard against double-close: the returned handle may be invoked
  // by a useEffect cleanup at the same time the popover is closing
  // through Escape / outside-click / pick. Without the flag,
  // opts.onClose would fire twice and removeEventListener calls would
  // hit already-removed listeners (no-op but noisy).
  let closed = false;
  function close(): void {
    if (closed) return;
    closed = true;
    document.removeEventListener('keydown', onKey, true);
    document.removeEventListener('pointerdown', onOutside, true);
    popover.remove();
    opts.onClose();
  }

  function onKey(e: KeyboardEvent): void {
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    }
  }
  function onOutside(e: MouseEvent): void {
    const target = e.target as Node;
    if (popover.contains(target)) return;
    // Skip when the click is on the registered trigger — let the
    // trigger's own click handler toggle the picker via `close`.
    // Without this, the capture-phase mousedown closes the popover
    // and the follow-up click immediately re-opens it.
    if (opts.trigger && opts.trigger.contains(target)) return;
    close();
  }
  document.addEventListener('keydown', onKey, true);
  document.addEventListener('pointerdown', onOutside, true);

  host.appendChild(popover);

  // Clamp to viewport so the grid is never clipped on right/bottom edges.
  const rect = popover.getBoundingClientRect();
  if (rect.right > window.innerWidth) {
    popover.style.left = `${Math.max(8, window.innerWidth - rect.width - 8)}px`;
  }
  if (rect.bottom > window.innerHeight) {
    popover.style.top = `${Math.max(8, window.innerHeight - rect.height - 8)}px`;
  }

  // Move keyboard focus into the popover so screen readers and
  // keyboard-only users can drive the picker. Prefer the currently
  // selected cell; otherwise focus the first cell.
  const focusTarget =
    popover.querySelector<HTMLElement>('[data-selected="true"]')
    ?? popover.querySelector<HTMLElement>('[tabindex="0"]');
  focusTarget?.focus();

  return close;
}
