import { SELECTION_COLOR } from './chrome-colors';
import type { Slide, SlidesDocument } from '../../model/presentation';
import { SLIDE_WIDTH, deckSlideHeight } from '../../model/presentation';
import { planSlideStep, sectionAt, sectionSpans, type SectionSpan } from '../../model/sections';
import { untitledSectionName } from '../../model/messages';
import type { SlidesStore } from '../../store/store';
import type { SlidesEditor } from './editor';
import { renderThumbnail, ThumbnailScheduler } from '../canvas/thumbnail';
import { isCoarsePointer, showContextMenu, type ContextMenuItem } from './context-menu';
import { showLayoutPicker } from './layout-picker';
import { slidesEditorMessages } from './messages';
import { FILMSTRIP_ATTR } from './interactions/keyboard';
import { LONG_PRESS_DELAY_MS, LONG_PRESS_TOLERANCE_PX } from './interactions/drag';
import { isImeKeyEvent, matchesAny } from '@wafflebase/core/keymap';

// Debounce window for asset-load triggered repaints. Tight enough that
// users perceive thumbnails filling in promptly, loose enough that a
// burst of N image-load callbacks in the same frame coalesces into one
// repaint per affected thumb.
const ASSET_LOAD_DEBOUNCE_MS = 100;

// IntersectionObserver rootMargin around the scrollable panel. ~1 thumb
// of buffer above + below the viewport so the next slide is painted
// before the user scrolls onto it. 200px is comfortably more than the
// MAX_THUMB_W (320 * 9/16 ≈ 180) thumbnail height, so the prefetch
// horizon is always at least one full thumb out.
const IO_ROOT_MARGIN_PX = 200;

// How many thumbs the render loop builds per animation frame. The first
// chunk runs synchronously so the user immediately sees the panel start
// to fill in; subsequent chunks yield to the event loop between frames
// so a 100-slide deck doesn't block the main thread for ~hundreds of ms
// on mount. 20 is large enough to cover one viewport at the default
// thumb size (panel-width ≈ 192, thumb ≈ 109px tall → ~7-8 visible at
// 800px panel height) with a comfortable buffer; smaller decks finish
// in this single sync chunk and never schedule a follow-up rAF.
const RENDER_CHUNK_SIZE = 20;

// Per-thumbnail mount state. Held in a panel-lifetime map so the
// scheduler's onFlush can look up the latest canvas/ctx for a given
// slide id even after the panel has been rebuilt — a late-arriving
// image load for a since-rebuilt panel paints the new canvas (or
// no-ops if the slide is gone from the store).
type ThumbState = {
  /** The `role="option"` row: number gutter + bordered frame. */
  item: HTMLDivElement;
  /** Bordered box around the canvas — carries the current-slide color. */
  frame: HTMLDivElement;
  /** Visible slide number left of the frame (aria-hidden; the row's
   * accessible name already says "Slide n of N"). */
  number: HTMLSpanElement;
  /** 1-based position and deck size this row's name was built from. */
  position: number;
  total: number;
  canvas: HTMLCanvasElement;
  /** Null when the host has no 2D context. The row still exists — it
   * is a listbox option — so it keeps its highlight and ARIA sync and
   * only skips painting. */
  ctx: CanvasRenderingContext2D | null;
  slide: Slide;
  doc: SlidesDocument;
  dims: ThumbDims;
  dpr: number;
  painted: boolean;
};

// Thumbnails preserve the deck's slide aspect (16:9 by default, taller
// for a 4:3 import) and scale to fit the container's measured width.
// Floor/ceiling keep them legible on a very narrow panel and from
// ballooning on a very wide one.
const THUMB_ASPECT = 16 / 9;
// Floor for the whole row (number gutter + thumb), not the thumb alone:
// the floor has to bound what the row occupies, or a narrow panel gets a
// row wider than itself and the thumb pokes past the right edge.
const MIN_ROW_W = 80;
const MAX_THUMB_W = 320;
const FALLBACK_THUMB_W = 192;
// Border width is constant across selection states (only the color
// changes) so the inner canvas size doesn't jump when the user
// switches the current slide. 1px on each side = 2px reserved.
const BORDER_PX = 1;
// The current slide adds an outer ring (box-shadow) around its border,
// for a 3px syrup frame that stays findable on a ~80px thumb. A shadow
// takes no layout space, so the ring room is reserved as a margin on
// every frame instead: no state shifts layout, and the ring never
// reaches the scroll parent's overflow edge (the host has no top
// padding, so a bare ring on the first row would be clipped).
const RING_PX = 2;
// Gap between consecutive frames. The row's bottom margin gives back
// the two ring margins that already sit between them.
const ROW_GAP_PX = 8;
// Column left of each thumb that holds its visible slide number, Google
// Slides style. Wide enough for three tabular digits at 12px (~21px)
// plus the gap to the frame; the thumb gets the rest of the width.
const NUMBER_COL_PX = 22;
const NUMBER_GAP_PX = 6;
const NUMBER_GUTTER_PX = NUMBER_COL_PX + NUMBER_GAP_PX;
// Accessible-name cap for the slide title suffix. A title is a heading,
// but an imported deck can put a paragraph in the title slot.
const MAX_TITLE_CHARS = 80;

// Per-mount prefix for option ids (aria-activedescendant needs ids that
// are unique in the document, and a page can mount more than one panel).
let mountSeq = 0;

/**
 * Plain text of the slide's first title placeholder, or '' when it has
 * none (or it is empty). Feeds the thumbnail's accessible name so a
 * screen reader says "Slide 2 of 5: Quarterly results", not just a
 * number. Top-level elements only — the layouts that create a title
 * placeholder never group it.
 */
function slideTitleText(slide: Slide): string {
  const title = slide.elements.find(
    (el) => el.placeholderRef?.type === 'title',
  );
  if (!title) return '';
  const blocks =
    title.type === 'text'
      ? title.data.blocks
      : title.type === 'shape'
        ? title.data.text?.blocks
        : undefined;
  if (!blocks) return '';
  const text = blocks
    .map((b) => (b.inlines ?? []).map((i) => i.text).join(''))
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > MAX_TITLE_CHARS
    ? `${text.slice(0, MAX_TITLE_CHARS - 1).trimEnd()}\u2026`
    : text;
}

/** "Slide n of N", plus ": <title>" when the slide has one. */
function slideOptionLabel(slide: Slide, position: number, total: number): string {
  const t = slidesEditorMessages();
  const label = t.slideOption(position, total, slideTitleText(slide));
  return slide.hidden ? t.hiddenSlideOption(label) : label;
}

/** A slide the slideshow skips is dimmed, number included, as in PowerPoint. */
function applyHiddenState(canvas: HTMLElement, number: HTMLElement, slide: Slide): void {
  canvas.style.opacity = slide.hidden ? '0.4' : '';
  number.style.textDecoration = slide.hidden ? 'line-through' : '';
}

const CURRENT_FRAME_COLOR = `var(--primary, ${SELECTION_COLOR})`;

// Current slide: syrup border + syrup ring. Every other slide: a hairline
// and no ring. Only paint properties change, never the box.
function applyFrameState(frame: HTMLElement, isCurrent: boolean): void {
  frame.style.borderColor = isCurrent
    ? CURRENT_FRAME_COLOR
    : 'var(--border, #444)';
  frame.style.boxShadow = isCurrent
    ? `0 0 0 ${RING_PX}px ${CURRENT_FRAME_COLOR}`
    : 'none';
}

// Muted for every slide, full foreground for the current one — the
// number restates the frame highlight without adding a second color.
function numberColor(isCurrent: boolean): string {
  return isCurrent
    ? 'var(--foreground, #18181b)'
    : 'var(--muted-foreground, #71717a)';
}

/** A row of the panel: the header of a section, or a slide and its index. */
type PanelRow = { section: SectionSpan } | { slide: Slide; index: number };

/** The rows of `doc`, without the slides of `collapsed` sections. */
function panelRows(doc: SlidesDocument, collapsed: ReadonlySet<string>): PanelRow[] {
  const slideRows = doc.slides.map((slide, index) => ({ slide, index }));
  const spans = sectionSpans(doc);
  if (spans.length === 0) return slideRows;
  return spans.flatMap((section): PanelRow[] => [
    { section },
    ...(collapsed.has(section.id) ? [] : slideRows.slice(section.start, section.start + section.count)),
  ]);
}

/** What the panel's DOM was built from; it is rebuilt when this changes. */
function rowsKey(rows: readonly PanelRow[]): string {
  return JSON.stringify(
    rows.map((r) => ('section' in r ? [r.section.id, r.section.name, r.section.count] : r.slide.id)),
  );
}

const SVG_NS = 'http://www.w3.org/2000/svg';

/** Tabler's `IconChevronDown`, turned to the right for a collapsed section. */
function createChevron(collapsed: boolean): SVGSVGElement {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', '14');
  svg.setAttribute('height', '14');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.flex = '0 0 auto';
  if (collapsed) svg.style.transform = 'rotate(-90deg)';
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', 'M6 9l6 6l6 -6');
  svg.appendChild(path);
  return svg;
}

interface ThumbDims {
  /** Outer item box (border-box). */
  outerW: number;
  outerH: number;
  /** Inner canvas box — derived to be EXACTLY the deck aspect so the
   * slide-renderer (which letterboxes via Math.min(scaleX, scaleY)) fills
   * the canvas end-to-end with no background gap. */
  innerW: number;
  innerH: number;
}

function computeThumbDims(
  containerWidth: number,
  aspect: number = THUMB_ASPECT,
): ThumbDims {
  // Clamp the measured width first, then take the number gutter out of
  // it — clamping after the subtraction would let the gutter push the
  // row past the panel. The fallback is already a thumb width, so it is
  // used as-is.
  const outerW =
    containerWidth > 0
      ? Math.min(
          MAX_THUMB_W,
          Math.max(MIN_ROW_W, Math.floor(containerWidth)) -
            NUMBER_GUTTER_PX -
            RING_PX * 2,
        )
      : FALLBACK_THUMB_W;
  const innerW = outerW - BORDER_PX * 2;
  // Round innerH so the inner box stays as close to the deck aspect as
  // integer pixels allow. The outer height absorbs the rounding.
  const innerH = Math.round(innerW / aspect);
  const outerH = innerH + BORDER_PX * 2;
  return { outerW, outerH, innerW, innerH };
}

/** The deck's slide aspect (`SLIDE_WIDTH / height`) for thumbnail boxes. */
function deckThumbAspect(store: SlidesStore): number {
  return SLIDE_WIDTH / deckSlideHeight(store.read().meta);
}

export interface ThumbnailPanelHandle {
  /**
   * Structural re-render — rebuilds the entire panel DOM from the
   * current store. Use ONLY when the slide list itself changed (added,
   * removed, reordered). Wipes innerHTML, so it costs a frame of
   * "blank canvases" until IntersectionObserver fires; call sites that
   * only need to reflect a content edit should use `refreshContent`
   * instead.
   */
  refresh(): void;
  /**
   * Repaint already-painted thumbs in place — no DOM rebuild, no
   * observer churn. Reads the latest doc from the store and updates
   * each thumb's cached slide / doc references so subsequent lazy
   * paints use the fresh state. The right call after a non-structural
   * store change (frame drag, color edit, text edit) — it's what keeps
   * the thumbnail in sync with the main canvas without flickering the
   * whole panel.
   */
  refreshContent(): void;
  /** Detach editor subscriptions. The DOM is left in place. */
  dispose(): void;
  /**
   * The set of slide ids the user has shift-clicked into a multi-
   * selection in the panel. Distinct from `editor.getCurrentSlideId()`,
   * which is the single rendered slide. T4's right-click bulk-delete
   * reads this list.
   */
  getSelectedSlideIds(): readonly string[];
}

export interface MountThumbnailPanelOptions {
  /**
   * Disable every mutating thumbnail interaction. The panel still
   * renders thumbs and routes click + ArrowUp/Down to
   * `editor.setCurrentSlide`, but drag-reorder, the right-click bulk
   * context menu, and the draggable cursor are all suppressed. Used
   * by viewer-role share links.
   */
  readOnly?: boolean;
}

/**
 * Mount a slide thumbnail panel into `container`. Each slide gets a
 * mini-canvas rendered via `renderThumbnail`; clicking a thumbnail
 * switches the editor's current slide; shift-click toggles slide-level
 * multi-selection (held locally in the panel — separate from element
 * selection); HTML5 drag-and-drop reorders via `store.moveSlide`. New
 * slides are added from the formatting toolbar's split-button, not
 * from this panel.
 */
export function mountThumbnailPanel(
  container: HTMLElement,
  store: SlidesStore,
  editor: SlidesEditor,
  options: MountThumbnailPanelOptions = {},
): ThumbnailPanelHandle {
  const readOnly = options.readOnly === true;
  let selectedSlideIds: string[] = [];
  /** Collapsed sections: this viewer's own view, never stored. */
  const collapsedSections = new Set<string>();
  /** The section whose name is being typed; a re-render keeps the field. */
  let renaming: { id: string; value: string; fresh: boolean } | null = null;
  /** The section whose button gets the focus once it is built. */
  let focusSection: string | null = null;
  /** Whether a mouse button, or the finger of a tap, is down on the list. */
  let mouseDown = false;
  /** {@link rowsKey} of the rows on screen. */
  let renderedKey = '';
  /** Where a Shift+↑/↓ range started; reset by any non-range move. */
  let rangeAnchorId: string | null = null;
  let disposed = false;
  const idPrefix = `wfb-slides-thumb-${++mountSeq}-`;

  // Per-mount thumbnail state, rebuilt by render() but shared across
  // renders via this mutable ref. The scheduler closes over `state` so
  // a late-arriving image-load callback after render() rebuilt the DOM
  // either paints the new canvas (slide still present) or no-ops
  // (slide removed since the load fired).
  const state = new Map<string, ThumbState>();

  // Scheduler debounce groups bursts of `onAssetLoad` callbacks from
  // `image-cache.ts` (one image load can resolve N pending thumbnails
  // at once when the same src is shared) into a single repaint per
  // affected thumb. The 100ms window is invisible to the user but
  // collapses sub-frame storms into one ctx.drawImage cycle each.
  const scheduler = new ThumbnailScheduler(
    ASSET_LOAD_DEBOUNCE_MS,
    (ids) => {
      if (disposed) return;
      for (const id of ids) {
        const s = state.get(id);
        if (!s) continue;
        paintThumb(id, s);
      }
    },
  );

  // The active IntersectionObserver — recreated on every render() so
  // each observation tracks the latest scroll parent / item DOM. Null
  // in jsdom (and any other host that lacks the global) so the
  // fallback path can paint synchronously.
  let intersectionObserver: IntersectionObserver | null = null;

  // Chunked-render bookkeeping. `activeRenderToken` is bumped on every
  // render() start; in-flight chunk callbacks bail out as soon as they
  // see the token has moved on, so a follow-up render() (or dispose)
  // never lets a stale chunk append items / paint into the new state
  // map. `pendingChunkRAF` is the next-frame handle so we can cancel it
  // outright instead of relying on the token check alone.
  let activeRenderToken = 0;
  let pendingChunkRAF: number | null = null;
  const cancelPendingChunk = (): void => {
    if (pendingChunkRAF !== null) {
      if (typeof cancelAnimationFrame !== 'undefined') {
        cancelAnimationFrame(pendingChunkRAF);
      }
      pendingChunkRAF = null;
    }
  };

  // Cheap update for highlight-only changes (current-slide switch).
  // Touches className + frame paint on existing items; the canvas
  // bitmaps and IntersectionObserver state are left intact, which
  // avoids both wasted repaints and the one-frame "blank canvas"
  // flicker that a full render() would cause via the async IO fire.
  // No-op when `state` is empty (initial mount before render runs) or
  // when the new current id doesn't exist in the map yet (a deletion
  // flow that fires onCurrentSlideChange before its follow-up render).
  const syncCurrentHighlight = (): void => {
    const currentId = editor.getCurrentSlideId();
    for (const [id, s] of state) {
      const isCurrent = id === currentId;
      s.item.classList.toggle('current', isCurrent);
      applyFrameState(s.frame, isCurrent);
      s.number.style.color = numberColor(isCurrent);
    }
    syncSelectionAria();
  };

  // Listbox selection state. `aria-selected` covers the current slide
  // plus the shift-click set (the bulk context-menu targets), so what a
  // screen reader reports selected is what a right-click would act on.
  // `aria-activedescendant` names the current slide, which is where the
  // arrow keys move from — the listbox container keeps DOM focus.
  const syncSelectionAria = (): void => {
    const currentId = editor.getCurrentSlideId();
    for (const [id, s] of state) {
      const selected = id === currentId || selectedSlideIds.includes(id);
      s.item.setAttribute('aria-selected', String(selected));
    }
    const current = currentId ? state.get(currentId) : undefined;
    if (current) {
      container.setAttribute('aria-activedescendant', current.item.id);
    } else {
      container.removeAttribute('aria-activedescendant');
    }
  };

  const paintThumb = (id: string, s: ThumbState): void => {
    if (disposed || !s.ctx) return;
    renderThumbnail(
      s.ctx,
      s.slide,
      s.doc,
      { hostWidth: s.dims.innerW, hostHeight: s.dims.innerH, dpr: s.dpr },
      () => {
        // Async image (background or element) finished loading. Re-run
        // paintThumb for this slide via the scheduler so concurrent
        // loads coalesce instead of triggering N draws this frame.
        if (disposed) return;
        scheduler.schedule(id);
      },
    );
    s.painted = true;
    // INVARIANT: once `painted` is set, the IO callback's "skip if
    // already painted" gate (see :393) relies on `refreshContent`
    // keeping `s.slide` / `s.doc` fresh whenever the store changes.
    // Otherwise scrolling an off-screen-since-edit thumb back into
    // view would paint stale content. Don't relax `refreshContent`
    // to skip invisible thumbs without also clearing this flag.
    //
    // Debug + test signal: number of paint cycles this canvas has gone
    // through since it was created. Lets DevTools spot a thumbnail that
    // is silently never repainting, and lets unit tests assert async-
    // image and lazy-paint flow without instrumenting the renderer.
    const prev = Number(s.canvas.dataset.paintCount ?? '0');
    s.canvas.dataset.paintCount = String(prev + 1);
  };

  // Block deleting the entire deck — the editor's `render()` bails out
  // when no current slide exists, leaving a blank canvas. Matches Google
  // Slides, which keeps at least one slide.
  const canDeleteSlides = (targetIds: readonly string[]): boolean =>
    store.read().slides.length > targetIds.length;

  // Remove `targetIds`, shared by the context menu and Delete/Backspace.
  // `anchorSlideId` is the slide the user acted on, which decides the
  // survivor that becomes current.
  const deleteSlides = (targetIds: readonly string[], anchorSlideId: string): void => {
    if (!canDeleteSlides(targetIds)) return;
    const doc = store.read();
    const targetSet = new Set(targetIds);
    const currentId = editor.getCurrentSlideId();
    // If the current slide is being deleted, pick a survivor: first
    // slide after the last-deleted index, or fall back to the slide just
    // before. The deck-wipe case is gated above.
    let nextCurrent: string | undefined = currentId;
    if (currentId && targetSet.has(currentId)) {
      const surviving = doc.slides.filter((s) => !targetSet.has(s.id));
      const anchorIdx = doc.slides.findIndex((s) => s.id === anchorSlideId);
      // Prefer the first surviving slide after the anchor, else the last
      // surviving slide before it.
      nextCurrent =
        surviving.find(
          (s) => doc.slides.indexOf(s) > anchorIdx,
        )?.id ?? surviving[surviving.length - 1]?.id;
    }
    store.batch(() => store.removeSlides([...targetIds]));
    if (nextCurrent && nextCurrent !== currentId) {
      editor.setCurrentSlide(nextCurrent);
    }
    selectedSlideIds = [];
    rangeAnchorId = null;
    render();
  };

  // Whether `ids` can step one slot `direction`: not when the block
  // already touches that end of the deck.
  const canMoveSlides = (ids: readonly string[], direction: 'up' | 'down'): boolean =>
    planSlideStep(store.read(), ids, direction) !== undefined;

  const startRename = (id: string): void => {
    const section = store.read().sections?.find((s) => s.id === id);
    if (!section) return;
    renaming = { id, value: section.name, fresh: true };
    render();
  };

  const finishRename = (keep: boolean): void => {
    if (!renaming) return;
    const { id, value } = renaming;
    renaming = null;
    const section = store.read().sections?.find((s) => s.id === id);
    const name = value.trim();
    if (keep && section && name && name !== section.name) {
      store.batch(() => store.renameSection(id, name));
    }
    render();
  };

  const addSectionAt = (slideId: string): void => {
    let id = '';
    store.batch(() => {
      id = store.addSection(slideId, untitledSectionName());
    });
    if (id) startRename(id);
  };

  // The menu outlives the deck it was opened on: a peer can remove the
  // section meanwhile, so each action looks it up again.
  const buildSectionMenuItems = (sectionId: string): ContextMenuItem[] => {
    const t = slidesEditorMessages();
    const position = () => (store.read().sections ?? []).findIndex((s) => s.id === sectionId);
    const edit = (fn: () => void): void => {
      if (position() === -1) return;
      store.batch(fn);
      render();
    };
    return [
      { label: t.renameSection, run: () => startRename(sectionId) },
      {
        label: t.moveSectionUp,
        disabled: position() <= 0,
        run: () => edit(() => store.moveSection(sectionId, Math.max(0, position() - 1))),
      },
      {
        label: t.moveSectionDown,
        disabled: position() === (store.read().sections?.length ?? 0) - 1,
        run: () => edit(() => store.moveSection(sectionId, position() + 1)),
      },
      { label: '---', run: () => undefined },
      { label: t.removeSection, run: () => edit(() => store.removeSection(sectionId)) },
    ];
  };

  // Build the right-click menu for the given selection. `anchorSlideId`
  // is the slide the user actually right-clicked — used as the
  // single-target for `Change layout…` and as the insertion anchor for
  // `New slide`. `event` is forwarded so the layout picker can anchor
  // off the click position.
  const buildContextMenuItems = (
    targetIds: readonly string[],
    anchorSlideId: string,
    event: { clientX: number; clientY: number },
  ): ContextMenuItem[] => {
    const isMulti = targetIds.length > 1;
    const t = slidesEditorMessages();
    return [
      {
        label: t.newSlide,
        run: () => {
          const doc = store.read();
          const anchorIndex = doc.slides.findIndex((s) => s.id === anchorSlideId);
          let newId = '';
          store.batch(() => {
            newId = store.addSlide('blank', anchorIndex + 1);
          });
          if (newId) editor.setCurrentSlide(newId);
          selectedSlideIds = newId ? [newId] : [];
          render();
        },
      },
      {
        label: t.duplicateSlides(targetIds.length),
        run: () => {
          const newIds: string[] = [];
          store.batch(() => {
            for (const id of targetIds) newIds.push(store.duplicateSlide(id));
          });
          // Anchor follow-up: switch current to the duplicate of the
          // right-clicked slide so the editor's main canvas tracks the
          // user's intent (matches Cmd+D's "duplicate moves the cursor
          // to the new slide" feel).
          const anchorIdx = targetIds.indexOf(anchorSlideId);
          const focusId = anchorIdx >= 0 ? newIds[anchorIdx] : newIds[0];
          if (focusId) editor.setCurrentSlide(focusId);
          selectedSlideIds = newIds;
          render();
        },
      },
      // A finger has no native drag here (see the pointerdown handler),
      // so the menu is its reorder path; the shortcuts are Mod+↑/↓.
      ...(['up', 'down'] as const).map((direction): ContextMenuItem => ({
        label: direction === 'up' ? t.moveSlidesUp : t.moveSlidesDown,
        disabled: !canMoveSlides(targetIds, direction),
        run: () => moveSlides(targetIds, direction, false),
      })),
      {
        label: t.deleteSlides(targetIds.length),
        shortcut: 'Delete',
        disabled: !canDeleteSlides(targetIds),
        run: () => deleteSlides(targetIds, anchorSlideId),
      },
      { label: '---', run: () => undefined },
      {
        label: t.addSection,
        run: () => {
          // From the first of the slides acted on that is still there.
          const first = store.read().slides.find((s) => targetIds.includes(s.id));
          if (first) addSectionAt(first.id);
        },
      },
      {
        label: t.changeLayout,
        // Layout change only makes sense for one slide at a time —
        // mass-applying a Title layout to a 30-slide deck is almost
        // never what the user wants. Google Slides also limits this
        // entry point to single-slide.
        disabled: isMulti,
        run: () => {
          const doc = store.read();
          const targetSlide = doc.slides.find((s) => s.id === anchorSlideId);
          if (!targetSlide) return;
          showLayoutPicker(document.body, {
            store,
            anchor: { x: event.clientX, y: event.clientY },
            slideId: targetSlide.id,
            selectedLayoutId: targetSlide.layoutId,
            onPick: (layoutId) => {
              store.batch(() => store.applyLayout(anchorSlideId, layoutId));
              render();
            },
            onClose: () => {},
          });
        },
      },
    ];
  };

  // Walk up to the closest scrollable ancestor so we can capture and
  // restore its scrollTop across the innerHTML wipe. Without this the
  // browser clamps scrollTop to 0 the instant the wiped children leave
  // scrollHeight smaller than the current scroll offset — every click
  // would otherwise snap the panel back to the first slide.
  const findScrollParent = (
    el: HTMLElement | null,
  ): HTMLElement | null => {
    for (let n: HTMLElement | null = el; n; n = n.parentElement) {
      const overflowY =
        typeof getComputedStyle === 'function'
          ? getComputedStyle(n).overflowY
          : n.style.overflowY;
      if (overflowY === 'auto' || overflowY === 'scroll') return n;
    }
    return null;
  };

  const render = (): void => {
    const scrollParent = findScrollParent(container);
    const savedScrollTop = scrollParent?.scrollTop ?? 0;
    // Before the wipe: a rename field that goes with it fires `blur`, which
    // must not count as the end of the rename.
    activeRenderToken += 1;
    const myToken = activeRenderToken;
    container.innerHTML = '';
    // Disconnect the previous observer + cancel any in-flight chunk
    // build before we wipe state. Without the chunk cancel, a follow-up
    // render() during a long deck's chunked load would race the prior
    // chunks into appending stale items.
    intersectionObserver?.disconnect();
    intersectionObserver = null;
    cancelPendingChunk();
    state.clear();

    const dims = computeThumbDims(container.clientWidth, deckThumbAspect(store));
    // Read DPR per render so a window dragged between Retina and a
    // non-Retina monitor mid-session also re-paints at the right density.
    const dpr =
      typeof window !== 'undefined' && window.devicePixelRatio
        ? window.devicePixelRatio
        : 1;
    const doc = store.read();
    const currentId = editor.getCurrentSlideId();
    const slides = doc.slides;
    const rows = panelRows(doc, collapsedSections);
    renderedKey = rowsKey(rows);

    // Set up the IntersectionObserver ONCE for this render. Items get
    // observed as they're appended chunk-by-chunk, so the observer's
    // initial-fire on the first batch starts painting visible thumbs
    // even before the rest of the deck has finished laying out.
    const useIO = typeof IntersectionObserver !== 'undefined';
    if (useIO) {
      intersectionObserver = new IntersectionObserver(
        (entries) => {
          // Token guard: an in-flight observer from a previous render()
          // could fire here if disconnect() raced the entry queue.
          if (disposed || activeRenderToken !== myToken) return;
          for (const entry of entries) {
            if (!entry.isIntersecting) continue;
            const id = (entry.target as HTMLElement).dataset.slideId;
            if (!id) continue;
            const s = state.get(id);
            // `painted` keeps a thumb stable once drawn — scrolling
            // it back out and in again doesn't repaint (the canvas
            // bitmap stays valid for the entire panel mount). A
            // re-render via render() resets state.painted by rebuilding
            // the map.
            if (!s || s.painted) continue;
            paintThumb(id, s);
          }
        },
        {
          // Per IntersectionObserver spec, `root: null` (passed when
          // `findScrollParent` doesn't find an overflow ancestor) means
          // observe against the document viewport. That's the right
          // behavior when the panel's overflow lives outside this
          // package's reach — slides-view's flex layout, for example,
          // keeps scrolling at body level. The rootMargin band gives
          // us a ~1-thumb prefetch horizon regardless of which root
          // was picked.
          root: scrollParent,
          rootMargin: `${IO_ROOT_MARGIN_PX}px`,
          threshold: 0,
        },
      );
    }

    // Per-slide DOM construction. Pulled out of the loop so the chunked
    // build path below can call it from both the synchronous first
    // chunk and the rAF-driven follow-ups without copy/paste. Captures
    // `dims`, `dpr`, `doc`, `currentId` from the render() closure so the
    // chunked tail sees the same snapshot the head started with.
    const buildItem = (slide: Slide, index: number): void => {
      const item = document.createElement('div');
      item.dataset.slideId = slide.id;
      const isCurrent = slide.id === currentId;
      item.className = 'wfb-slides-thumb' + (isCurrent ? ' current' : '');
      item.id = idPrefix + slide.id;
      item.setAttribute('role', 'option');
      item.setAttribute(
        'aria-label',
        slideOptionLabel(slide, index + 1, slides.length),
      );
      item.setAttribute(
        'aria-selected',
        String(isCurrent || selectedSlideIds.includes(slide.id)),
      );
      item.style.display = 'flex';
      item.style.alignItems = 'flex-start';
      item.style.gap = `${NUMBER_GAP_PX}px`;
      item.style.cursor = 'pointer';
      item.style.marginBottom = `${ROW_GAP_PX - RING_PX * 2}px`;

      // Visible slide number, muted, top-aligned with the frame like
      // Google Slides. aria-hidden: the option's name already carries it.
      const number = document.createElement('span');
      number.className = 'wfb-slides-thumb-number';
      number.setAttribute('aria-hidden', 'true');
      number.textContent = String(index + 1);
      number.style.flex = `0 0 ${NUMBER_COL_PX}px`;
      number.style.textAlign = 'right';
      number.style.font = '500 12px/16px system-ui, -apple-system, sans-serif';
      number.style.fontVariantNumeric = 'tabular-nums';
      number.style.color = numberColor(isCurrent);
      number.style.userSelect = 'none';
      // Matches the frame's ring margin so the digit stays level with
      // the frame's top edge.
      number.style.marginTop = `${RING_PX}px`;
      item.appendChild(number);

      const frame = document.createElement('div');
      frame.className = 'wfb-slides-thumb-frame';
      frame.style.width = `${dims.outerW}px`;
      frame.style.height = `${dims.outerH}px`;
      frame.style.boxSizing = 'border-box';
      frame.style.flex = '0 0 auto';
      // A constant-width border plus, on the current slide, an outer
      // ring drawn inside the frame's reserved margin. The ring is a
      // box-shadow rather than a thicker border so the inner canvas
      // size never jumps when the current slide changes, and it stays
      // inside the item so the panel's overflow box can't clip it at
      // the top/left edge. Theme tokens follow the host frontend's
      // light/dark mode (fallbacks for theme-less hosts like jsdom).
      frame.style.margin = `${RING_PX}px`;
      frame.style.border = `${BORDER_PX}px solid`;
      applyFrameState(frame, isCurrent);
      // Read-only viewers keep the click-to-navigate affordance but
      // never see a drag cursor — drag-reorder handlers are skipped
      // below too.
      item.draggable = !readOnly;

      const canvas = document.createElement('canvas');
      canvas.setAttribute('aria-hidden', 'true');
      // Backing store at device pixels; CSS box at logical pixels.
      // Without the dpr multiplier on width/height, Retina renders a
      // half-resolution bitmap that the browser stretches → blurry.
      canvas.width = Math.round(dims.innerW * dpr);
      canvas.height = Math.round(dims.innerH * dpr);
      canvas.style.width = `${dims.innerW}px`;
      canvas.style.height = `${dims.innerH}px`;
      canvas.style.display = 'block';
      applyHiddenState(canvas, number, slide);
      // Stash state but DON'T paint yet — the IntersectionObserver
      // decides which thumbs warrant a paint right now. Off-screen
      // thumbs paint lazily as the user scrolls. The fallback (jsdom
      // or any host without IntersectionObserver) paints every state
      // entry synchronously once chunk-building completes so the
      // existing assertions still hold. Registered even without a 2D
      // context: the highlight and listbox ARIA sync walk this map.
      state.set(slide.id, {
        item, frame, number, position: index + 1, total: slides.length,
        canvas, ctx: canvas.getContext('2d'), slide, doc, dims, dpr,
        painted: false,
      });
      frame.appendChild(canvas);
      item.appendChild(frame);

      // Touch: a finger that lands on a thumbnail is as likely to be
      // scrolling the panel as picking a slide, so a touch press selects
      // on the click a tap ends in (a scroll ends in none), and a held
      // press opens the thumbnail menu — iOS fires no `contextmenu` for
      // it. Android fires one too; `hold.fired` makes them open it once.
      let hold: {
        x: number; y: number; timer: ReturnType<typeof setTimeout> | null; fired: boolean;
      } | null = null;
      const cancelHold = (): void => {
        if (hold?.timer) clearTimeout(hold.timer);
        if (hold) hold.timer = null;
      };
      const selectSlide = (): void => {
        selectedSlideIds = [slide.id];
        rangeAnchorId = null;
        // Focus the panel so subsequent ArrowUp/ArrowDown navigate
        // slides. preventScroll avoids the browser auto-scrolling the
        // panel to the focused element — we manage scroll explicitly.
        container.focus({ preventScroll: true });
        editor.setCurrentSlide(slide.id);
      };
      item.addEventListener('pointermove', (e) => {
        if (!hold?.timer) return;
        if (Math.hypot(e.clientX - hold.x, e.clientY - hold.y) >= LONG_PRESS_TOLERANCE_PX) cancelHold();
      });
      item.addEventListener('pointerup', cancelHold);
      // The panel claiming the finger for a scroll cancels the pointer.
      item.addEventListener('pointercancel', cancelHold);
      item.addEventListener('click', (e) => {
        if (!hold) return;
        const fired = hold.fired;
        hold = null;
        // The click a held finger ends in belongs to the menu it opened.
        if (!fired && !e.shiftKey) selectSlide();
      });

      item.addEventListener('pointerdown', (e) => {
        cancelHold();
        hold = null;
        // A native drag on a held finger (iOS lift, Chrome's touch drag)
        // would race the hold; a finger reorders through the menu's
        // Move up / Move down instead.
        item.draggable = !readOnly && e.pointerType !== 'touch';
        if (e.pointerType === 'touch' && !e.shiftKey) {
          const h = { x: e.clientX, y: e.clientY, timer: null as ReturnType<typeof setTimeout> | null, fired: false };
          // A viewer has no menu to hold for; the tap still navigates.
          if (!readOnly) {
            h.timer = setTimeout(() => {
              h.timer = null;
              // A re-render or dispose mid-hold took this row away.
              if (disposed || !item.isConnected) return;
              h.fired = true;
              openMenu(h.x, h.y);
            }, LONG_PRESS_DELAY_MS);
          }
          hold = h;
          return;
        }
        if (e.shiftKey) {
          // Toggle slide-level multi-selection. Shift-click does NOT
          // change the rendered slide — that's handled by plain click.
          // No render() needed: selectedSlideIds has no visual
          // treatment (only `isCurrent` styles the border), so re-
          // building the DOM would just cost a paint flicker.
          const idx = selectedSlideIds.indexOf(slide.id);
          if (idx === -1) selectedSlideIds.push(slide.id);
          else            selectedSlideIds.splice(idx, 1);
          syncSelectionAria();
          return;
        }
        selectSlide();
      });

      // Right-click, or a held finger: the thumbnail menu at the point.
      const openMenu = (clientX: number, clientY: number): void => {
        // If the right-clicked slide isn't already in the shift-selected
        // set, replace selection with just that slide. Matches the
        // canvas right-click semantics in editor.ts (right-click selects
        // what was clicked before opening the menu) — without this, a
        // user could right-click a slide they hadn't selected and end
        // up with a Delete that nukes a different slide.
        const targetIds = selectedSlideIds.includes(slide.id)
          ? [...selectedSlideIds]
          : [slide.id];
        if (!selectedSlideIds.includes(slide.id)) {
          // Visual treatment for selectedSlideIds is not implemented
          // (only `isCurrent` styles the border); only the listbox's
          // aria-selected state follows the new target set.
          selectedSlideIds = [slide.id];
          syncSelectionAria();
        }
        const items = buildContextMenuItems(targetIds, slide.id, { clientX, clientY });
        showContextMenu(document.body, items, clientX, clientY);
      };

      // HTML5 drag-and-drop reorder. jsdom only partially implements
      // dataTransfer, so unit-level coverage is skipped; T6 visual
      // verifies the path. Skipped entirely for read-only viewers —
      // every handler below mutates the store.
      if (!readOnly) {
        item.addEventListener('dragstart', (e) => {
          if (e.dataTransfer) {
            e.dataTransfer.setData('text/plain', slide.id);
            e.dataTransfer.effectAllowed = 'move';
          }
        });
        item.addEventListener('dragover', (e) => {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
        });
        item.addEventListener('drop', (e) => {
          e.preventDefault();
          const sourceId = e.dataTransfer?.getData('text/plain');
          if (!sourceId || sourceId === slide.id) return;
          const targetIndex = doc.slides.findIndex((s) => s.id === slide.id);
          const sectionId = sectionAt(sectionSpans(doc), targetIndex)?.id;
          store.batch(() => store.moveSlide(sourceId, targetIndex, sectionId));
          render();
        });


        item.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          if (hold) {
            // Android's own hold: the first of it and the timer wins.
            if (hold.fired) return;
            cancelHold();
            hold.fired = true;
          }
          openMenu(e.clientX, e.clientY);
        });
      }

      container.appendChild(item);
      if (intersectionObserver) intersectionObserver.observe(item);
    };

    // A section's row. The button folds it; a right-click, the menu key or a
    // held finger opens its menu.
    const buildSectionHeader = (section: SectionSpan): void => {
      const t = slidesEditorMessages();
      const collapsed = collapsedSections.has(section.id);
      const header = document.createElement('div');
      header.className = 'wfb-slides-section';
      header.dataset.sectionId = section.id;
      header.setAttribute('role', 'presentation');
      header.style.margin = `${ROW_GAP_PX / 2}px 0 ${ROW_GAP_PX / 2}px`;

      if (renaming?.id === section.id) {
        const input = document.createElement('input');
        input.type = 'text';
        input.value = renaming.value;
        input.setAttribute('aria-label', t.sectionName);
        input.style.width = '100%';
        input.style.boxSizing = 'border-box';
        input.style.height = isCoarsePointer() ? '44px' : '28px';
        input.style.padding = '0 6px';
        // 16px keeps iOS from zooming in on the field.
        input.style.font = `500 ${isCoarsePointer() ? 16 : 12}px system-ui, -apple-system, sans-serif`;
        input.style.color = 'var(--foreground, #18181b)';
        input.style.background = 'var(--background, #ffffff)';
        input.style.border = '1px solid var(--input-border, #8a8a93)';
        input.style.borderRadius = 'calc(var(--radius, 0.3rem) - 2px)';
        input.addEventListener('input', () => {
          if (renaming) renaming.value = input.value;
        });
        input.addEventListener('keydown', (e) => {
          // Neither the filmstrip's keys nor the editor's act on typing.
          e.stopPropagation();
          if (isImeKeyEvent(e)) return;
          if (e.key !== 'Enter' && e.key !== 'Escape') return;
          e.preventDefault();
          finishRename(e.key === 'Enter');
          container.focus({ preventScroll: true });
        });
        // Not when a re-render took the field away, focus included.
        input.addEventListener('blur', () => {
          if (activeRenderToken !== myToken || disposed) return;
          if (!mouseDown) return finishRename(true);
          // The press that took the focus is still to click something here. A
          // render now would take that away: wait for the click, or a release
          // without one.
          const finish = (): void => {
            container.removeEventListener('click', finish, true);
            container.removeEventListener('dragend', finish, true);
            if (!disposed) finishRename(true);
          };
          container.addEventListener('click', finish, true);
          container.addEventListener('dragend', finish, true);
          ownerDoc.addEventListener('mouseup', () => setTimeout(finish), { once: true, capture: true });
        });
        header.appendChild(input);
        container.appendChild(header);
        input.focus({ preventScroll: true });
        if (renaming.fresh) input.select();
        renaming.fresh = false;
        return;
      }

      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-expanded', String(!collapsed));
      button.setAttribute('aria-label', t.sectionLabel(section.name, section.count));
      button.title = section.name;
      button.style.display = 'flex';
      button.style.alignItems = 'center';
      button.style.gap = '6px';
      button.style.width = '100%';
      button.style.minHeight = isCoarsePointer() ? '44px' : '28px';
      button.style.padding = '0 4px';
      button.style.border = '0';
      button.style.borderRadius = 'calc(var(--radius, 0.3rem) - 2px)';
      button.style.background = 'transparent';
      button.style.color = 'var(--muted-foreground, #71717a)';
      button.style.font = '500 12px/16px system-ui, -apple-system, sans-serif';
      button.style.textAlign = 'left';
      button.style.cursor = 'pointer';
      const name = document.createElement('span');
      name.textContent = section.name;
      name.style.flex = '1 1 auto';
      name.style.minWidth = '0';
      name.style.overflow = 'hidden';
      name.style.textOverflow = 'ellipsis';
      name.style.whiteSpace = 'nowrap';
      const count = document.createElement('span');
      count.textContent = String(section.count);
      count.style.fontVariantNumeric = 'tabular-nums';
      button.append(createChevron(collapsed), name, count);
      const paintHover = (on: boolean): void => {
        button.style.background = on ? 'var(--accent, #f4f4f5)' : 'transparent';
      };
      button.addEventListener('pointerenter', () => paintHover(true));
      button.addEventListener('pointerleave', () => paintHover(false));

      let held = false;
      button.addEventListener('click', () => {
        // The click a held finger ends in belongs to the menu it opened.
        if (held) {
          held = false;
          return;
        }
        if (collapsed) collapsedSections.delete(section.id);
        else collapsedSections.add(section.id);
        focusSection = section.id;
        render();
      });
      // Enter and Space press the button; Delete must not take a slide along.
      button.addEventListener('keydown', (e) => {
        if (['Enter', ' ', 'Delete', 'Backspace'].includes(e.key)) e.stopPropagation();
      });
      header.appendChild(button);
      container.appendChild(header);
      if (focusSection === section.id) {
        focusSection = null;
        // A long list is built over several frames; the focus may have moved on.
        const active = ownerDoc.activeElement;
        if (!active || active === ownerDoc.body || container.contains(active) || active === container) {
          button.focus({ preventScroll: true });
        }
      }
      if (readOnly) return;

      const openMenu = (x: number, y: number): void =>
        showContextMenu(document.body, buildSectionMenuItems(section.id), x, y);
      let press: { x: number; y: number; timer: ReturnType<typeof setTimeout> } | null = null;
      const cancelPress = (): void => {
        if (press) clearTimeout(press.timer);
        press = null;
      };
      button.addEventListener('pointerdown', (e) => {
        held = false;
        if (e.pointerType !== 'touch') return;
        const { clientX: x, clientY: y } = e;
        press = {
          x,
          y,
          timer: setTimeout(() => {
            press = null;
            if (disposed || !button.isConnected) return;
            held = true;
            openMenu(x, y);
          }, LONG_PRESS_DELAY_MS),
        };
      });
      button.addEventListener('pointermove', (e) => {
        if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) >= LONG_PRESS_TOLERANCE_PX) cancelPress();
      });
      button.addEventListener('pointerup', cancelPress);
      button.addEventListener('pointercancel', cancelPress);
      button.addEventListener('contextmenu', (e) => {
        e.preventDefault();
        // Android fires this for the hold the timer has already served.
        if (held) return;
        if (press) held = true;
        cancelPress();
        // The menu key reports no point of its own.
        const r = button.getBoundingClientRect();
        const pointed = e.clientX !== 0 || e.clientY !== 0;
        openMenu(pointed ? e.clientX : r.left, pointed ? e.clientY : r.bottom);
      });

      // A slide dropped on the row goes first in the section.
      header.addEventListener('dragover', (e) => {
        e.preventDefault();
        if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
      });
      header.addEventListener('drop', (e) => {
        e.preventDefault();
        const sourceId = e.dataTransfer?.getData('text/plain');
        const live = store.read();
        const from = live.slides.findIndex((s) => s.id === sourceId);
        const span = sectionSpans(live).find((s) => s.id === section.id);
        if (!sourceId || from === -1 || !span) return;
        const to = from < span.start ? span.start - 1 : span.start;
        store.batch(() => store.moveSlide(sourceId, to, section.id));
        render();
      });
    };

    let cursor = 0;
    const buildChunk = (): void => {
      // Token / dispose guard: a follow-up render() (or dispose) since
      // this chunk was scheduled means the panel is already on a new
      // generation; bail before mutating anything.
      if (disposed || activeRenderToken !== myToken) return;
      pendingChunkRAF = null;
      const end = Math.min(cursor + RENDER_CHUNK_SIZE, rows.length);
      for (; cursor < end; cursor++) {
        const row = rows[cursor];
        if ('section' in row) buildSectionHeader(row.section);
        else buildItem(row.slide, row.index);
      }
      // Point aria-activedescendant at the current slide once its row
      // exists — on a long deck it can land in a later chunk.
      syncSelectionAria();
      // Re-apply savedScrollTop only when the browser has clamped it
      // BELOW the target — i.e., scrollHeight was still smaller than
      // savedScrollTop when the previous chunk landed. If the user
      // scrolled past savedScrollTop during a between-chunk rAF gap on
      // a long deck (~80ms of multi-chunk build for 100+ slides), an
      // unconditional restore would snap them back on every frame. The
      // `<` check leaves user-initiated scrolls intact while still
      // letting the original position creep up as height grows.
      if (scrollParent && scrollParent.scrollTop < savedScrollTop) {
        scrollParent.scrollTop = savedScrollTop;
      }
      if (cursor < rows.length) {
        // More chunks remain. Defer via rAF so the browser gets to
        // paint between batches and the main thread stays responsive
        // (input, scroll, repainting the rest of the editor).
        if (typeof requestAnimationFrame !== 'undefined') {
          pendingChunkRAF = requestAnimationFrame(buildChunk);
        } else {
          // No rAF available — degrade to a tight loop. Keeps the
          // single-batch test environments deterministic.
          buildChunk();
        }
        return;
      }
      // All chunks done. The IO-less fallback path paints synchronously
      // here because there is no observer to drive lazy paints. Done
      // once at the tail so the no-IO env still sees every thumb
      // painted before mount returns to the caller.
      if (!intersectionObserver) {
        for (const [id, s] of state) paintThumb(id, s);
      }
    };

    // First chunk runs synchronously so the panel is non-empty by the
    // time mount() returns and the next animation frame paints. Without
    // this, very small decks would still incur a frame of empty panel.
    buildChunk();
  };

  // Current-slide change is highlight-only — flip the `.current` class
  // and border color on existing items. Avoids a full render() (which
  // would wipe innerHTML, dispose every painted canvas, and cause a
  // one-frame blank flash before IntersectionObserver re-fires). The
  // panel used to subscribe to onSelectionChange as a proxy, but that
  // fired on every element click on the canvas, causing wasted renders
  // and (with the old non-scroll-preserving render) a snap-to-top each
  // time selection cleared.
  // A slide in a collapsed section opens the section when it becomes current.
  const off = editor.onCurrentSlideChange(() => {
    if (collapsedSections.size > 0) {
      const doc = store.read();
      const at = doc.slides.findIndex((s) => s.id === editor.getCurrentSlideId());
      const section = sectionAt(sectionSpans(doc), at);
      if (section && collapsedSections.delete(section.id)) render();
    }
    syncCurrentHighlight();
  });

  // Make the panel a keyboard-focusable host so ArrowUp/Down navigate
  // slides when the user clicks a thumbnail or tabs in. No visible
  // focus ring on the container itself — the `.current` thumb already
  // shows where we are.
  if (!container.hasAttribute('tabindex')) container.tabIndex = 0;
  container.style.outline = 'none';
  // Listbox semantics: each thumb is an option named "Slide n of N".
  // Multi-select only where shift-click selection exists (editors).
  // FILMSTRIP_ATTR keeps the editor's shortcuts live while focus parks
  // here — the keyboard rules otherwise skip any listbox target.
  container.setAttribute('role', 'listbox');
  container.setAttribute('aria-label', slidesEditorMessages().slidesPanel);
  container.setAttribute(FILMSTRIP_ATTR, '');
  if (readOnly) container.removeAttribute('aria-multiselectable');
  else container.setAttribute('aria-multiselectable', 'true');
  // Make `id` current, select `ids`, and scroll its row into view. The
  // row is looked up in the row map, not by an attribute selector: slide
  // ids are CRDT content any collaborator can write, and a `"` or `]` in
  // one would make the selector throw on every keypress. scrollIntoView
  // is missing from jsdom; the optional chain keeps unit tests happy.
  const focusSlide = (id: string, ids: string[]): void => {
    selectedSlideIds = ids;
    editor.setCurrentSlide(id);
    // The current-slide listener has synced the highlight; sync again in
    // case the selection set changed without the current id moving.
    syncSelectionAria();
    state.get(id)?.item?.scrollIntoView?.({ block: 'nearest' });
  };

  // The slides a Delete or a move acts on: the multi-selection when it
  // holds the current slide, else the current slide alone.
  const targetSlideIds = (currentId: string): string[] =>
    selectedSlideIds.includes(currentId) ? [...selectedSlideIds] : [currentId];

  // Move `ids` (kept in deck order) one step up / down, or to the start /
  // end — Google Slides' Ctrl+↑/↓ and Ctrl+Shift+↑/↓.
  const moveSlides = (
    ids: readonly string[],
    direction: 'up' | 'down',
    toEnd: boolean,
  ): void => {
    // Planned on the live deck: the menu that offered the move may predate a
    // collaborator's reorder.
    const step = planSlideStep(store.read(), ids, direction, toEnd);
    if (!step) return;
    store.batch(() => store.moveSlides(step.slideIds, step.toIndex, step.sectionId));
    render();
  };

  // Filmstrip keys, Google Slides' set: ↑/↓ step, Home/End jump,
  // Shift+↑/↓ extend the selection, Mod+↑/↓ move the selected slides
  // (with Shift, to the start / end), Delete/Backspace remove them.
  // Every key defers to the canvas rules (interactions/keyboard.ts) when
  // the user has a canvas selection: after clicking a thumbnail the panel
  // keeps focus (the canvas isn't focusable, so selecting an element does
  // not move focus away), and without this gate ↑/↓ would steal the
  // user's nudge and Delete would remove a slide instead of the element.
  //
  // The panel keeps focus after a canvas click too, so focus alone does not
  // say the user is working in the filmstrip: click a thumbnail, click a
  // shape, Esc, Backspace would delete the slide. `filmstripActive` tracks
  // where the user last acted — a pointer press inside the panel, focus
  // entering it, or filmstrip key navigation arms it; a pointer press
  // anywhere else disarms it. The destructive keys (Delete, Mod+↑/↓)
  // require it.
  let filmstripActive = true;
  const ownerDoc = container.ownerDocument;
  const onDocPointerDown = (e: PointerEvent): void => {
    filmstripActive = e.target instanceof Node && container.contains(e.target);
  };
  ownerDoc.addEventListener('pointerdown', onDocPointerDown, true);
  container.addEventListener('mousedown', () => {
    mouseDown = true;
    ownerDoc.addEventListener('mouseup', () => (mouseDown = false), { once: true, capture: true });
  }, true);
  container.addEventListener('focusin', () => {
    filmstripActive = true;
  });

  container.addEventListener('keydown', (e) => {
    if (isImeKeyEvent(e)) return;
    if (editor.getSelection().length > 0) return;
    const slides = store.read().slides;
    if (slides.length === 0) return;
    const currentId = editor.getCurrentSlideId();
    const idx = slides.findIndex((s) => s.id === currentId);
    if (idx === -1 || !currentId) return;

    if (matchesAny(e, ['ArrowUp', 'ArrowDown', 'Home', 'End'])) {
      const nextIdx =
        e.key === 'Home' ? 0
          : e.key === 'End' ? slides.length - 1
            : e.key === 'ArrowUp' ? Math.max(0, idx - 1)
              : Math.min(slides.length - 1, idx + 1);
      if (nextIdx === idx) return;
      e.preventDefault();
      filmstripActive = true;
      rangeAnchorId = null;
      focusSlide(slides[nextIdx].id, [slides[nextIdx].id]);
      return;
    }

    if (matchesAny(e, ['Shift+ArrowUp', 'Shift+ArrowDown'])) {
      const nextIdx =
        e.key === 'ArrowUp' ? Math.max(0, idx - 1) : Math.min(slides.length - 1, idx + 1);
      e.preventDefault();
      filmstripActive = true;
      if (nextIdx === idx) return;
      if (rangeAnchorId === null || !slides.some((s) => s.id === rangeAnchorId)) {
        rangeAnchorId = currentId;
      }
      const anchorIdx = slides.findIndex((s) => s.id === rangeAnchorId);
      const lo = Math.min(anchorIdx, nextIdx);
      const hi = Math.max(anchorIdx, nextIdx);
      focusSlide(
        slides[nextIdx].id,
        slides.slice(lo, hi + 1).map((s) => s.id),
      );
      return;
    }

    if (readOnly || !filmstripActive) return;

    if (
      matchesAny(e, [
        'Mod+ArrowUp',
        'Mod+ArrowDown',
        'Mod+Shift+ArrowUp',
        'Mod+Shift+ArrowDown',
      ])
    ) {
      e.preventDefault();
      moveSlides(targetSlideIds(currentId), e.key === 'ArrowUp' ? 'up' : 'down', e.shiftKey);
      return;
    }

    if (matchesAny(e, ['Delete', 'Backspace'])) {
      e.preventDefault();
      deleteSlides(targetSlideIds(currentId), currentId);
    }
  });

  // Re-render when the panel's host element changes width (user drags
  // the column resizer in slides-view.tsx). Skip the no-op tick where
  // the computed thumb size hasn't actually moved off the last value,
  // so editor selection changes that happen to coincide don't render
  // twice. ResizeObserver isn't in jsdom by default — fall through to
  // a one-shot render in that case so the panel still mounts.
  let lastOuterW = -1;
  let resizeObserver: ResizeObserver | null = null;
  const renderIfSizeChanged = (): void => {
    const { outerW } = computeThumbDims(container.clientWidth);
    if (outerW === lastOuterW) return;
    lastOuterW = outerW;
    render();
  };
  if (typeof ResizeObserver !== 'undefined') {
    resizeObserver = new ResizeObserver(() => renderIfSizeChanged());
    resizeObserver.observe(container);
  }

  // Seed lastOuterW so the observer's first synchronous fire is a
  // no-op (it would otherwise paint the same frame twice on mount).
  lastOuterW = computeThumbDims(container.clientWidth).outerW;
  render();

  // Lightweight repaint path for content-only store changes (frame
  // drag, color tweak, text edit). Walks the existing state map,
  // re-snapshots each thumb's slide + doc to the latest store read so
  // subsequent lazy paints see fresh data, and schedules a repaint
  // for thumbs that have already been painted at least once. Unpainted
  // (off-screen) thumbs intentionally aren't repainted here — they'll
  // pick up the fresh state when their IntersectionObserver entry
  // fires.
  //
  // Routes repaints through `ThumbnailScheduler` instead of calling
  // `paintThumb` synchronously. Without this, a peer's drag commits
  // (or a local burst of edits) firing N onChange events per frame
  // would each trigger M synchronous paints — O(N×M). The scheduler
  // collapses bursts into one paint per affected thumb per debounce
  // window.
  //
  // Falls back to a full structural `render()` when the rows on screen
  // diverge from the store's — that means a slide was added, removed, or
  // reordered, or a section changed (remote peer most likely). The
  // panel's caller only fires `refresh()` on count changes, so without
  // this fallback a remote reorder with the same count would silently
  // leave the DOM order pointing at the wrong slides.
  const refreshContent = (): void => {
    if (renderedKey === '') return;
    const doc = store.read();
    if (rowsKey(panelRows(doc, collapsedSections)) !== renderedKey) {
      render();
      return;
    }
    for (const [id, s] of state) {
      const slide = doc.slides.find((sl) => sl.id === id);
      // Guarded above by the rows' key; defensive only.
      if (!slide) continue;
      s.slide = slide;
      s.doc = doc;
      // A title edit (local or remote) renames the option. Order and
      // count are unchanged here, so position / total still hold.
      const label = slideOptionLabel(slide, s.position, s.total);
      if (s.item.getAttribute('aria-label') !== label) {
        s.item.setAttribute('aria-label', label);
      }
      applyHiddenState(s.canvas, s.number, slide);
      if (s.painted) scheduler.schedule(id);
    }
  };

  return {
    refresh: render,
    refreshContent,
    dispose: () => {
      // Order matters: flip `disposed` first so any pending scheduler
      // tick OR chunked-render rAF that fires between the disconnects
      // below and GC bails out before touching torn-down canvas state.
      disposed = true;
      off();
      ownerDoc.removeEventListener('pointerdown', onDocPointerDown, true);
      resizeObserver?.disconnect();
      intersectionObserver?.disconnect();
      intersectionObserver = null;
      cancelPendingChunk();
      // Drop the scheduler's pending timer outright. The disposed-flag
      // guard inside the onFlush would also catch this, but explicit
      // cancel keeps the lifecycle from depending on that guard.
      scheduler.cancel();
      state.clear();
    },
    getSelectedSlideIds: () => [...selectedSlideIds],
  };
}
