import type { Element, Frame } from '../../../model/element';
import type { SlidesStore } from '../../../store/store';
import type { InsertKind, SlidesEditorOptions } from '../editor';
import type { Selection } from '../selection';
import { copyText } from '@wafflebase/core/clipboard';
import {
  isEditableTarget as isTextEntryTarget,
  matchesAny,
} from '@wafflebase/core/keymap';
import type { KeyRule } from '../keymap';
import { applyInversePoint, findElementPath } from '../../../model/group';

/**
 * Look up an element anywhere in `slide.elements` (including nested
 * group children). The slide-wide rules (F2/Enter to enter edit,
 * printable-key type-to-edit) need this so they fire on a drilled-in
 * grouped element — `Array.prototype.find` would only see top-level
 * elements and the rules would silently no-op against grouped text.
 */
function findElementInTree(
  elements: readonly Element[], id: string,
): Element | undefined {
  const path = findElementPath(elements as Element[], id);
  return path === null ? undefined : path[path.length - 1];
}

/**
 * The sibling list the selection lives in: the slide root, or — drilled
 * into a group — that group's children. Selection ids are always members
 * of this list, so every rule that maps ids to elements, cycles through
 * them or reorders them must read it instead of top-level
 * `slide.elements`.
 */
function scopeElements(
  slide: { elements: readonly Element[] },
  scope: readonly string[],
): readonly Element[] {
  if (scope.length === 0) return slide.elements;
  const group = findElementInTree(slide.elements, scope[scope.length - 1]);
  return group?.type === 'group' ? group.data.children : [];
}

/**
 * True when `el`, or any descendant nested inside a group, is of the
 * given element `type`. Used by the Cmd+C/Cmd+V/Cmd+D paste paths to
 * keep a `'table'` element from ever landing on a board: the shared
 * clipboard MIME type (`MIME_TYPE`) lets a table copied from a Slides
 * deck be pasted into a board tab, and `YorkieBoardStore`'s table
 * methods all throw `notSupported()` the moment the board's editor
 * tries to edit that table's cells/rows/columns.
 */
function containsElementType(el: Element, type: Element['type']): boolean {
  if (el.type === type) return true;
  if (el.type === 'group') {
    return el.data.children.some((c) => containsElementType(c, type));
  }
  return false;
}
import { deckFontsFor, type DeckFont } from '../../../model/deck-fonts';
import { collectElementFontFamilies } from '../../../model/font-usage';
import { toWorldFrame, fromWorldFrame, scopeAncestorTransform } from '../frame-space';
import {
  MIME_TYPE,
  serializeElements,
  deserializeClipboard,
} from './clipboard';
import { commitTranslate } from './drag';
import { pasteElements } from './paste';

export interface KeyboardContext {
  store: SlidesStore;
  selection: Selection;
  currentSlideId(): string | undefined;
  /** Switch to the given slide. Used by Page Up / Page Down and Cmd+M. */
  setCurrentSlide(id: string): void;
  /**
   * Enter text-edit mode on the given element. Used by F2 / Enter and
   * (with `initialText`) by the printable-key type-to-edit rule.
   */
  enterEditMode(
    slideId: string,
    elementId: string,
    options?: { initialText?: string },
  ): void;
  requestRender(): void;
  /** Optional callbacks wired by the host shell. No-op if absent. */
  onStartPresentation?: (from: 'current' | 'first') => void;
  onShowShortcutsHelp?: () => void;
  /**
   * Current insert mode (shape kind, `'text'`, or `null`). Read by the
   * Escape rule so it can disarm an active insert without affecting
   * other Escape consumers (e.g. closing context menus).
   */
  getInsertMode(): InsertKind | null;
  /** Called by the Escape rule to disarm a shape/text insert. */
  setInsertMode(kind: InsertKind | null): void;
  /** Group the current selection. No-op when fewer than 2 elements selected. */
  group(): void;
  /** Ungroup the currently selected group element. No-op when selection is not a single group. */
  ungroup(): void;
  /**
   * Rotate the selection about its own centre (Alt+←/→). Optional so a
   * host without rotation simply leaves the chord to the browser.
   */
  rotateBy?(radians: number): void;
  /** Whether the editor is currently waiting for a format-paint drop. */
  isPaintingFormat(): boolean;
  /** Cancel a staged format-paint snapshot. */
  cancelFormatPaint(): void;
  /**
   * Copy the single selected element's style (Mod+Alt+C). Returns false
   * when nothing eligible is selected, leaving the chord to the browser.
   * Optional: a host without it leaves the chord alone.
   */
  copyStyle?(): boolean;
  /** Paste the copied style onto the selection (Mod+Alt+V). */
  pasteStyle?(): boolean;
  /**
   * Live cell-range selection inside a table, or `null` when none is
   * set. Read by the Escape rule (peel cell-range first) and by the
   * Backspace / Delete rule (clear cell contents when a range is
   * active, instead of removing the entire table element).
   */
  getCellSelection(): {
    tableId: string;
    r0: number;
    c0: number;
    r1: number;
    c1: number;
  } | null;
  /** Clear the cell-range selection. No-op when no range is set. */
  clearCellSelection(): void;
  /**
   * Mirrors `SlidesEditorOptions.suppressSlideChrome` (see `editor.ts`).
   * When true, the underlying `SlidesStore` is a board (`YorkieBoardStore`)
   * whose slide/theme/layout/animation/table methods all throw
   * `notSupported()` — a board has no slides to add/duplicate/remove and
   * no table concept. Every rule below that would otherwise call one of
   * those methods directly (bypassing the context-menu-level suppression
   * in `editor.ts`'s `canvasContextItems()`) checks this flag first and
   * no-ops instead. Default false/undefined keeps the slides editor's
   * keyboard behavior unchanged.
   */
  suppressSlideChrome?: boolean;
  /**
   * Mirrors `SlidesEditorOptions.pasteOffset`: where a Cmd+V / Cmd+D copy
   * lands, given the pasted elements' world bounding box. Absent ⇒ the
   * slides `(10, 10)` offset.
   */
  pasteOffset?: (
    bounds: Frame,
    kind: 'paste' | 'duplicate',
  ) => { dx: number; dy: number };
  /** Mirrors `SlidesEditorOptions.getCompanionMoveIds`, for arrow nudge. */
  getCompanionMoveIds?: SlidesEditorOptions['getCompanionMoveIds'];
  /** Mirrors `SlidesEditorOptions.getUnselectableIds`, for Mod+A. */
  getUnselectableIds?: SlidesEditorOptions['getUnselectableIds'];
}

/** The slides paste / duplicate offset: just off the source. */
const PASTE_NUDGE = 10;

/** Union of the elements' axis-aligned frames (rotation ignored). */
function unionFrame(elements: readonly Element[]): Frame {
  let x0 = Infinity;
  let y0 = Infinity;
  let x1 = -Infinity;
  let y1 = -Infinity;
  for (const el of elements) {
    x0 = Math.min(x0, el.frame.x);
    y0 = Math.min(y0, el.frame.y);
    x1 = Math.max(x1, el.frame.x + el.frame.w);
    y1 = Math.max(y1, el.frame.y + el.frame.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0, rotation: 0 };
}

/** The offset a paste / duplicate of `sources` applies. */
function pasteOffsetFor(
  ctx: KeyboardContext,
  sources: readonly Element[],
  kind: 'paste' | 'duplicate',
): { dx: number; dy: number } {
  if (!ctx.pasteOffset || sources.length === 0) {
    return { dx: PASTE_NUDGE, dy: PASTE_NUDGE };
  }
  return ctx.pasteOffset(unionFrame(sources), kind);
}

const NUDGE = 1;
const NUDGE_SHIFT = 10;

/**
 * Build the keyboard rules for the editor. T1 covers nudge + undo/redo;
 * T2 appends the clipboard / duplicate / z-order rules to the same array.
 */
export function buildKeyRules(ctx: KeyboardContext): KeyRule[] {
  return [
    // Escape — disarm a shape / text insert mode and return to select
    // mode. No-op when insert mode is already null (so other future
    // Escape consumers, e.g. closing a popover, can layer on top).
    // Skipped while the user is typing in an editable target so
    // Escape inside the text-box editor still cancels the IME /
    // exits edit mode through the docs editor's own handler.
    {
      match: (e) =>
        is(e, 'Escape') &&
        ctx.getInsertMode() !== null &&
        !isEditableTarget(e.target),
      run: (e) => {
        e.preventDefault();
        ctx.setInsertMode(null);
      },
    },

    // Escape — cancel a staged format-paint snapshot. Separate rule
    // from the insert-mode Escape so the two states are independent:
    // the user can begin paint with no insert active and Esc out of
    // paint without affecting any other mode.
    {
      match: (e) =>
        is(e, 'Escape') &&
        ctx.isPaintingFormat() &&
        !isEditableTarget(e.target),
      run: (e) => {
        e.preventDefault();
        ctx.cancelFormatPaint();
      },
    },

    // Undo / Redo (Mod+Z, Mod+Shift+Z and Mod+Y) — listed before the
    // arrow rules so a stray Z key doesn't fall through. Skipped in a
    // text field (the header rename input, the speaker notes, a text box
    // being edited): those own their undo, and the deck undoing too would
    // revert two things for one keystroke.
    {
      match: (e) => is(e, 'Mod+Z') && !isEditableTarget(e.target),
      run: (e) => { e.preventDefault(); ctx.store.undo(); ctx.requestRender(); },
    },
    {
      match: (e) =>
        is(e, 'Mod+Shift+Z', 'Mod+Y') && !isEditableTarget(e.target),
      run: (e) => { e.preventDefault(); ctx.store.redo(); ctx.requestRender(); },
    },

    // Delete / Backspace with a live cell-range selection — clear the
    // body of each non-covered cell in the range, leave the table
    // structure (row / column counts, merges, styles) intact. The
    // cell-range stays selected so the user can immediately type to
    // refill. Runs BEFORE the element-delete rule below so Backspace
    // on a cell range doesn't accidentally remove the whole table.
    {
      match: (e) =>
        is(e, 'Delete', 'Backspace') &&
        !isEditableTarget(e.target) &&
        ctx.getCellSelection() !== null,
      run: (e) => {
        e.preventDefault();
        const sel = ctx.getCellSelection();
        if (sel === null) return;
        const slide = currentSlide(ctx);
        if (!slide) return;
        const table = slide.elements.find((el) => el.id === sel.tableId);
        if (!table || table.type !== 'table') return;
        const rmin = Math.min(sel.r0, sel.r1);
        const rmax = Math.max(sel.r0, sel.r1);
        const cmin = Math.min(sel.c0, sel.c1);
        const cmax = Math.max(sel.c0, sel.c1);
        ctx.store.batch(() => {
          for (let r = rmin; r <= rmax; r++) {
            for (let c = cmin; c <= cmax; c++) {
              const cell = table.data.rows[r]?.cells[c];
              if (!cell) continue;
              if (cell.gridSpan === 0 || cell.rowSpan === 0) continue;
              ctx.store.withTableCellBody(
                slide.id,
                sel.tableId,
                r,
                c,
                () => [],
              );
            }
          }
        });
        ctx.requestRender();
      },
    },

    // Delete / Backspace — remove selected elements. Skipped while the
    // user is typing in a textarea/input/contenteditable so Backspace
    // inside the inline text-box editor still deletes characters.
    {
      match: (e) =>
        is(e, 'Delete', 'Backspace') &&
        !isEditableTarget(e.target),
      run: (e) => {
        const ids = ctx.selection.get();
        if (ids.length === 0) return;
        const slide = currentSlide(ctx);
        if (!slide) return;
        e.preventDefault();
        ctx.store.batch(() =>
          ctx.store.removeElements(slide.id, [...ids]),
        );
        ctx.selection.clear();
        ctx.requestRender();
      },
    },

    // Arrow nudge — only when something is selected and no modifier
    // but Shift (Alt+Arrow rotates, Mod+Arrow reorders).
    // Skipped while the user is typing in a textarea/input/contenteditable
    // so Arrow keys inside the inline text-box editor move the text caret
    // instead of nudging the surrounding shape.
    ...(['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'] as const).map(
      (key): KeyRule => ({
        match: (e) =>
          is(e, key, `Shift+${key}`) && !isEditableTarget(e.target),
        run: (e) => {
          if (ctx.selection.get().length === 0) return;
          e.preventDefault();
          const step = e.shiftKey ? NUDGE_SHIFT : NUDGE;
          const worldDx = key === 'ArrowLeft' ? -step : key === 'ArrowRight' ? step : 0;
          const worldDy = key === 'ArrowUp'   ? -step : key === 'ArrowDown'  ? step : 0;
          const slideId = ctx.currentSlideId();
          if (!slideId) return;
          const scope = ctx.selection.getScope();
          // Host companions (a board section's contents) nudge with the
          // selection, in the same batch. Root scope only, as for drag.
          const moving = [...ctx.selection.get()];
          if (scope.length === 0 && ctx.getCompanionMoveIds) {
            const root = ctx.store.read().slides.find((s) => s.id === slideId);
            if (root) {
              for (const id of ctx.getCompanionMoveIds(moving, root)) {
                if (!moving.includes(id)) moving.push(id);
              }
            }
          }
          ctx.store.batch(() => {
            for (const id of moving) {
              const slide = ctx.store.read().slides.find((s) => s.id === slideId);
              if (!slide) continue;
              // Find element anywhere in the tree (supports drilled-in scope).
              const path = findElementPath(slide.elements, id);
              if (!path) continue;
              const el = path[path.length - 1];
              if (el.type === 'connector') {
                // Connector endpoints are stored in world coords, so
                // the world delta applies directly via `commitTranslate`.
                // The store rejects `updateElementFrame` for connectors
                // because their `frame` is derived from `start`/`end`.
                commitTranslate(ctx.store, slideId, el, worldDx, worldDy);
                continue;
              }
              // Non-connector: apply the nudge delta in world space,
              // then convert back to the element's parent-local space
              // for storage. For scope = [] world == local, so this is
              // a no-op conversion.
              const worldFrame = toWorldFrame(el.frame, scope, slide);
              const newWorldFrame = { ...worldFrame, x: worldFrame.x + worldDx, y: worldFrame.y + worldDy };
              const localFrame = fromWorldFrame(newWorldFrame, scope, slide);
              ctx.store.updateElementFrame(slideId, id, localFrame);
            }
          });
          ctx.requestRender();
        },
      }),
    ),

    // Alt+← / Alt+→ — rotate the selection 15° counter-clockwise /
    // clockwise; with Shift, 1° (Google Slides). Only claims the chord
    // with a selection, so Alt+← stays the browser's Back otherwise.
    {
      match: (e) =>
        ctx.rotateBy !== undefined &&
        is(
          e,
          'Alt+ArrowLeft',
          'Alt+ArrowRight',
          'Alt+Shift+ArrowLeft',
          'Alt+Shift+ArrowRight',
        ) &&
        !isEditableTarget(e.target),
      run: (e) => {
        if (ctx.selection.get().length === 0 || !ctx.rotateBy) return;
        e.preventDefault();
        const degrees = (e.shiftKey ? 1 : 15) * (e.key === 'ArrowLeft' ? -1 : 1);
        ctx.rotateBy((degrees * Math.PI) / 180);
      },
    },

    // --- T2: clipboard / duplicate / z-order ---
    //
    // The clipboard / duplicate rules below operate on the SELECTED
    // element(s). While the user is typing in a text-box, the editing
    // element is in `selection`, so an unguarded rule would copy / cut /
    // duplicate the whole element instead of the selected text — and the
    // `e.preventDefault()` would also swallow the textarea's own native
    // cut/copy/paste. Cmd+X in particular would delete the text-box the
    // user is editing. Every rule therefore gates on
    // `!isEditableTarget(e.target)` so the shortcut falls through to the
    // textarea default while editing, matching the nudge / delete rules.

    // Cmd+C — copy selected elements via custom MIME.
    {
      match: (e) =>
        is(e, 'Mod+C') &&
        !isEditableTarget(e.target),
      run: async (e) => {
        const ids = ctx.selection.get();
        if (ids.length === 0) return;
        const slide = currentSlide(ctx);
        if (!slide) return;
        const selected = selectedForClipboard(ctx, slide, ids);
        if (selected.length === 0) return;
        e.preventDefault();
        await writeClipboard(selected, ctx.store.readMeta().fonts);
      },
    },

    // Cmd+X — cut: copy then remove.
    {
      match: (e) =>
        is(e, 'Mod+X') &&
        !isEditableTarget(e.target),
      run: async (e) => {
        const ids = ctx.selection.get();
        if (ids.length === 0) return;
        const slide = currentSlide(ctx);
        if (!slide) return;
        const selected = selectedForClipboard(ctx, slide, ids);
        if (selected.length === 0) return;
        e.preventDefault();
        await writeClipboard(selected, ctx.store.readMeta().fonts);
        ctx.store.batch(() => ctx.store.removeElements(slide.id, [...ids]));
        ctx.selection.clear();
        ctx.requestRender();
      },
    },

    // Cmd+V — paste from clipboard. Offsets each pasted element by
    // (10, 10) so the copy doesn't overlap the source exactly.
    {
      match: (e) =>
        is(e, 'Mod+V', 'Mod+Shift+V') &&
        !isEditableTarget(e.target),
      run: async (e) => {
        const slide = currentSlide(ctx);
        if (!slide) return;
        const clip = await readClipboard();
        if (clip === null) return;
        e.preventDefault();
        pasteClipboard(ctx, slide.id, clip);
      },
    },

    // Cmd+D — duplicate selected elements (or the current slide if no
    // element is selected).
    {
      match: (e) =>
        is(e, 'Mod+D') &&
        !isEditableTarget(e.target),
      run: (e) => {
        e.preventDefault();
        const slide = currentSlide(ctx);
        if (!slide) return;
        const ids = ctx.selection.get();
        if (ids.length === 0) {
          // No selection: the slides parity behavior duplicates the
          // current slide. A board has no slides — `duplicateSlide()`
          // throws `notSupported()` on `YorkieBoardStore` — so this is a
          // no-op on a board instead of falling back to that throw.
          if (ctx.suppressSlideChrome) return;
          ctx.store.batch(() => ctx.store.duplicateSlide(slide.id));
        } else {
          // Drilled in, the copies stay in the same group (frames are
          // already group-local), so the selection stays in scope.
          const scope = ctx.selection.getScope();
          const parentGroupId = scope.length > 0 ? scope[scope.length - 1] : undefined;
          const selected = scopeElements(slide, scope).filter((el) => ids.includes(el.id));
          if (selected.length === 0) return;
          // See the Cmd+V rule above: a table can only be selected on a
          // board if one slipped in via a cross-doc paste before that
          // guard existed, but filter here too for defense in depth.
          const pasteSources = ctx.suppressSlideChrome
            ? selected.filter((el) => !containsElementType(el, 'table'))
            : selected;
          // `pasteOffset` judges visibility against the world viewport,
          // so ask it with world frames, then map the world delta back
          // into the group's local space the copies are stored in.
          const world = pasteOffsetFor(
            ctx, toWorldSources(pasteSources, scope, slide), 'duplicate',
          );
          const { dx, dy } = worldDeltaToScope(world, scope, slide);
          let newIds: string[] = [];
          ctx.store.batch(() => {
            newIds = pasteElements(ctx.store, slide.id, pasteSources, dx, dy, parentGroupId);
          });
          ctx.selection.set(newIds);
        }
        ctx.requestRender();
      },
    },

    // Cmd+Alt+C / Cmd+Alt+V — copy / paste style (Google Slides). In a
    // text box the docs editor owns the same chords for text formatting.
    {
      match: (e) =>
        ctx.copyStyle !== undefined &&
        is(e, 'Mod+Alt+C') &&
        !isEditableTarget(e.target),
      run: (e) => {
        if (ctx.copyStyle?.()) e.preventDefault();
      },
    },
    {
      match: (e) =>
        ctx.pasteStyle !== undefined &&
        is(e, 'Mod+Alt+V') &&
        !isEditableTarget(e.target),
      run: (e) => {
        if (ctx.pasteStyle?.()) e.preventDefault();
      },
    },

    // z-order: Cmd+↑ bring forward, Cmd+↓ send backward,
    //          Cmd+Shift+↑ bring to front, Cmd+Shift+↓ send to back.
    // Skipped while typing in a text-box: reordering repaints the
    // overlay (clearing its children), which blurs the focused textarea
    // and commits/exits text-edit. Without the guard, Cmd+Arrow inside
    // a text-box kicks the user out of edit mode instead of moving the
    // caret to the document start/end (the macOS default).
    {
      match: (e) =>
        is(
          e,
          'Mod+ArrowUp',
          'Mod+ArrowDown',
          'Mod+Shift+ArrowUp',
          'Mod+Shift+ArrowDown',
        ) &&
        !isEditableTarget(e.target),
      run: (e) => {
        const ids = ctx.selection.get();
        if (ids.length === 0) return;
        const slide = currentSlide(ctx);
        if (!slide) return;
        e.preventDefault();
        const direction: 'forward' | 'backward' =
          e.key === 'ArrowUp' ? 'forward' : 'backward';
        const toEnd = e.shiftKey;
        const slideId = slide.id;
        const scope = ctx.selection.getScope();
        ctx.store.batch(() => {
          for (const id of ids) {
            const live = ctx.store.read().slides.find((s) => s.id === slideId);
            if (!live) continue;
            // `reorderElement`'s index is relative to the element's parent
            // array — the scope's sibling list.
            const siblings = scopeElements(live, scope);
            const idx = siblings.findIndex((el) => el.id === id);
            if (idx === -1) continue;
            const length = siblings.length;
            let target: number;
            if (direction === 'forward') {
              target = toEnd ? length - 1 : Math.min(idx + 1, length - 1);
            } else {
              target = toEnd ? 0 : Math.max(idx - 1, 0);
            }
            ctx.store.reorderElement(slideId, id, target);
          }
        });
        ctx.requestRender();
      },
    },

    // --- Parity pass: selection / slide / present / help ---

    // Cmd+/ — show shortcuts help. Bypasses the editable-target gate so
    // the help modal opens even while typing in a text-box. Matches
    // only when a host handler is wired so an unhandled Cmd+/ falls
    // through to the browser default.
    {
      match: (e) =>
        is(e, 'Mod+/') &&
        ctx.onShowShortcutsHelp !== undefined,
      run: (e) => {
        if (!ctx.onShowShortcutsHelp) return;
        e.preventDefault();
        ctx.onShowShortcutsHelp();
      },
    },

    // Cmd+Shift+Enter — present from first slide. Must precede the
    // Cmd+Enter rule so the shift variant doesn't get swallowed.
    // Both rules are gated by the editable-target check: docs
    // text-editor binds Cmd+Enter to a page-break op (a docs-only
    // concept) which would corrupt slide text-element data if it ran
    // inside a slides text-box. Users can press Esc to exit text edit
    // before starting present mode. See design doc "Esc semantics"
    // and the "Cmd+Enter implementation deviation" note.
    {
      match: (e) =>
        is(e, 'Mod+Shift+Enter') &&
        !isEditableTarget(e.target) &&
        ctx.onStartPresentation !== undefined,
      run: (e) => {
        if (!ctx.onStartPresentation) return;
        e.preventDefault();
        ctx.onStartPresentation('first');
      },
    },
    {
      match: (e) =>
        is(e, 'Mod+Enter') &&
        !isEditableTarget(e.target) &&
        ctx.onStartPresentation !== undefined,
      run: (e) => {
        if (!ctx.onStartPresentation) return;
        e.preventDefault();
        ctx.onStartPresentation('current');
      },
    },

    // Cmd+A — select all elements on the current slide.
    {
      match: (e) =>
        is(e, 'Mod+A') &&
        !isEditableTarget(e.target),
      run: (e) => {
        const slide = currentSlide(ctx);
        if (!slide) return;
        const ids = selectableScopeIds(ctx, slide);
        if (ids.length === 0) return;
        e.preventDefault();
        ctx.selection.set(ids);
        ctx.requestRender();
      },
    },

    // Cmd+M — add a new slide after the current, using the current
    // slide's layout, and switch to it.
    {
      match: (e) =>
        // A board has no slides to add — `addSlide()` throws
        // `notSupported()` on `YorkieBoardStore` — so there the chord is
        // left to the browser (⌘M minimizes the window on a Mac).
        !ctx.suppressSlideChrome &&
        is(e, 'Mod+M') &&
        !isEditableTarget(e.target),
      run: (e) => {
        const slide = currentSlide(ctx);
        if (!slide) return;
        e.preventDefault();
        const slides = ctx.store.read().slides;
        const currentIdx = slides.findIndex((s) => s.id === slide.id);
        let newId = '';
        ctx.store.batch(() => {
          newId = ctx.store.addSlide(slide.layoutId, currentIdx + 1);
        });
        if (newId) ctx.setCurrentSlide(newId);
        ctx.requestRender();
      },
    },

    // Cmd+Shift+D — duplicate the current slide explicitly. Distinct
    // from Cmd+D, which duplicates the selected element(s) and only
    // falls back to slide-duplicate when nothing is selected.
    {
      match: (e) =>
        // A board has no slide to duplicate — `duplicateSlide()` throws
        // `notSupported()` on `YorkieBoardStore` — so the chord falls
        // through to the browser there.
        !ctx.suppressSlideChrome &&
        is(e, 'Mod+Shift+D') &&
        !isEditableTarget(e.target),
      run: (e) => {
        const slide = currentSlide(ctx);
        if (!slide) return;
        e.preventDefault();
        ctx.store.batch(() => ctx.store.duplicateSlide(slide.id));
        ctx.requestRender();
      },
    },

    // Page Up / Page Down — switch to previous / next slide. Gated by
    // editable target so PgUp/PgDn inside a focused textarea retains
    // its default behaviour (caret movement).
    {
      match: (e) =>
        is(e, 'PageUp', 'PageDown') &&
        !isEditableTarget(e.target),
      run: (e) => {
        const slides = ctx.store.read().slides;
        if (slides.length === 0) return;
        const currentId = ctx.currentSlideId();
        const currentIdx = slides.findIndex((s) => s.id === currentId);
        if (currentIdx === -1) return;
        const targetIdx =
          e.key === 'PageUp'
            ? Math.max(0, currentIdx - 1)
            : Math.min(slides.length - 1, currentIdx + 1);
        if (targetIdx === currentIdx) return;
        e.preventDefault();
        ctx.setCurrentSlide(slides[targetIdx].id);
      },
    },

    // Tab / Shift+Tab — cycle next / previous element on the current
    // slide. Empty selection: Tab picks the first element, Shift+Tab
    // picks the last (matches Google Slides).
    {
      match: (e) =>
        is(e, 'Tab', 'Shift+Tab') &&
        !isEditableTarget(e.target),
      run: (e) => {
        const slide = currentSlide(ctx);
        if (!slide) return;
        const order = selectableScopeIds(ctx, slide);
        if (order.length === 0) return;
        e.preventDefault();
        const direction: 'next' | 'prev' = e.shiftKey ? 'prev' : 'next';
        const selected = ctx.selection.get();
        const len = order.length;
        let nextIdx: number;
        if (selected.length === 0) {
          nextIdx = direction === 'next' ? 0 : len - 1;
        } else {
          // Anchor on the last element in selection (in array order)
          // so repeated Tab walks forward through the slide.
          let anchor = -1;
          for (let i = len - 1; i >= 0; i--) {
            if (selected.includes(order[i])) {
              anchor = i;
              break;
            }
          }
          if (anchor === -1) {
            nextIdx = direction === 'next' ? 0 : len - 1;
          } else {
            const step = direction === 'next' ? 1 : -1;
            nextIdx = (anchor + step + len) % len;
          }
        }
        ctx.selection.set([order[nextIdx]]);
        ctx.requestRender();
      },
    },

    // F2 / Enter — enter text-edit mode on the selected text element
    // or shape. Only fires when:
    //   - exactly one element is selected,
    //   - that element accepts text (type 'text' or 'shape'),
    //   - the focused target isn't an editable input (so Enter still
    //     submits dialogs and the text-box editor's own Enter keeps
    //     inserting newlines).
    {
      match: (e) =>
        is(e, 'F2', 'Enter') &&
        !isEditableTarget(e.target),
      run: (e) => {
        const slide = currentSlide(ctx);
        if (!slide) return;
        const selected = ctx.selection.get();
        if (selected.length !== 1) return;
        const element = findElementInTree(slide.elements, selected[0]);
        // A connector edits its label (F2 / Enter only; typing on a
        // selected connector does not start one).
        if (
          !element ||
          (element.type !== 'text' &&
            element.type !== 'shape' &&
            element.type !== 'connector')
        ) {
          return;
        }
        e.preventDefault();
        ctx.enterEditMode(slide.id, element.id);
      },
    },

    // Type-to-edit — printable keystroke on a single selected text or
    // shape element enters text-edit mode. Mirrors PowerPoint / Google
    // Slides where typing a character starts editing inside the shape.
    // The triggering character is forwarded into the freshly-mounted
    // text-box via `enterEditMode({ initialText })` so the user does
    // NOT have to type it again. See
    // docs/design/slides/slides-hover-and-text-edit-entry.md § P2.6.
    {
      match: (e) =>
        isPrintableKey(e) &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isEditableTarget(e.target),
      run: (e) => {
        const slide = currentSlide(ctx);
        if (!slide) return;
        const selected = ctx.selection.get();
        if (selected.length !== 1) return;
        const element = findElementInTree(slide.elements, selected[0]);
        if (!element || (element.type !== 'text' && element.type !== 'shape')) {
          return;
        }
        e.preventDefault();
        ctx.enterEditMode(slide.id, element.id, { initialText: e.key });
      },
    },

    // Esc — drop cell-range selection inside a table (if present)
    // before falling through to the generic drill-out / clear path.
    // The first Esc on a cell-selected table peels back to the outer
    // table element selection; a second Esc then clears it. Mirrors
    // Google Slides' "Esc steps out one selection level at a time".
    {
      match: (e) =>
        is(e, 'Escape') &&
        !isEditableTarget(e.target) &&
        ctx.getCellSelection() !== null,
      run: (e) => {
        e.preventDefault();
        ctx.clearCellSelection();
      },
    },

    // Esc — pop drill-in scope if non-empty; otherwise clear selection.
    // Text-box Esc is handled by the text-box editor's own capture-phase
    // listener (which stops propagation before reaching this rule).
    // Popover/context-menu Esc is also captured at their layer.
    {
      match: (e) =>
        is(e, 'Escape') &&
        !isEditableTarget(e.target),
      run: (e) => {
        // If we are drilled into a group, pop one scope level and stop —
        // do NOT also clear the id-selection so the group itself appears
        // selected at the parent scope level (matching Google Slides).
        if (ctx.selection.getScope().length > 0) {
          e.preventDefault();
          // Refit the innermost scoped group so its frame matches the
          // children's current visual extent — children may have moved
          // inside drill-in, leaving `group.frame` stale. The refit
          // preserves the group's rotation and scale (see
          // `worldTightFrame` in `model/group.ts`); only position +
          // dimensions move to wrap the children. Wrapped in `batch`
          // so undo restores the pre-refit state in one step.
          const scope = ctx.selection.getScope();
          const slideId = ctx.currentSlideId();
          if (slideId !== undefined && scope.length > 0) {
            const innermost = scope[scope.length - 1];
            ctx.store.batch(() => {
              ctx.store.refitGroup(slideId, innermost);
            });
          }
          ctx.selection.escape();
          ctx.requestRender();
          return;
        }
        if (ctx.selection.get().length === 0) return;
        e.preventDefault();
        ctx.selection.clear();
        ctx.requestRender();
      },
    },

    // Cmd+Alt+G — group the current selection (≥2 elements).
    {
      match: (e) =>
        is(e, 'Mod+Alt+G') &&
        !isEditableTarget(e.target),
      run: (e) => {
        e.preventDefault();
        ctx.group();
      },
    },

    // Cmd+Shift+Alt+G — ungroup the selected group element.
    {
      match: (e) =>
        is(e, 'Mod+Alt+Shift+G') &&
        !isEditableTarget(e.target),
      run: (e) => {
        e.preventDefault();
        ctx.ungroup();
      },
    },
  ];
}

/**
 * Ids Mod+A and Tab may select, in z-order: the scope's sibling list
 * minus whatever the host marks unselectable (a board's locked items).
 */
function selectableScopeIds(
  ctx: KeyboardContext,
  slide: NonNullable<ReturnType<typeof currentSlide>>,
): string[] {
  const unselectable = ctx.getUnselectableIds?.(slide);
  return scopeElements(slide, ctx.selection.getScope())
    .map((el) => el.id)
    .filter((id) => !unselectable?.has(id));
}

/**
 * The selected elements as clipboard sources. Drilled into a group their
 * stored frames are group-local; a paste lands at the slide root, so the
 * copies carry world frames. Connector frames derive from world-space
 * endpoints and need no conversion.
 */
function selectedForClipboard(
  ctx: KeyboardContext,
  slide: NonNullable<ReturnType<typeof currentSlide>>,
  ids: readonly string[],
): Element[] {
  const scope = ctx.selection.getScope();
  return toWorldSources(
    scopeElements(slide, scope).filter((el) => ids.includes(el.id)),
    scope,
    slide,
  );
}

/**
 * Lift scope-level elements to world frames. Connector frames derive
 * from world-space endpoints and need no conversion.
 */
function toWorldSources(
  elements: readonly Element[],
  scope: readonly string[],
  slide: NonNullable<ReturnType<typeof currentSlide>>,
): Element[] {
  return elements.map((el) =>
    scope.length === 0 || el.type === 'connector'
      ? el
      : ({ ...el, frame: toWorldFrame(el.frame, scope, slide) } as Element),
  );
}

/**
 * Map a world-space translation into the scope's local space (the
 * inverse of the scope's linear part; the translation cancels out).
 * Identity at the slide root.
 */
function worldDeltaToScope(
  delta: { dx: number; dy: number },
  scope: readonly string[],
  slide: NonNullable<ReturnType<typeof currentSlide>>,
): { dx: number; dy: number } {
  if (scope.length === 0) return delta;
  const t = scopeAncestorTransform(slide, scope);
  const o = applyInversePoint(0, 0, t);
  const p = applyInversePoint(delta.dx, delta.dy, t);
  return { dx: p.x - o.x, dy: p.y - o.y };
}

function currentSlide(ctx: KeyboardContext) {
  const id = ctx.currentSlideId();
  if (!id) return undefined;
  return ctx.store.read().slides.find((s) => s.id === id);
}

/**
 * Write `elements` to the system clipboard. Includes BOTH the custom
 * MIME type (used when pasting back into slides) and a `text/plain`
 * fallback containing the same JSON, which is what other editors will
 * see if they paste from us. The text/plain copy also lets `read()`
 * recover the payload on browsers that don't surface custom types
 * (current Safari). The `deckFonts` the elements use go along.
 */
async function writeClipboard(
  elements: readonly Element[],
  deckFonts: readonly DeckFont[] | undefined,
): Promise<void> {
  const fonts = deckFontsFor(deckFonts, collectElementFontFamilies(elements));
  const json = serializeElements(elements, fonts);
  try {
    const item = new ClipboardItem({
      [MIME_TYPE]: new Blob([json], { type: MIME_TYPE }),
      'text/plain': new Blob([json], { type: 'text/plain' }),
    });
    await navigator.clipboard.write([item]);
  } catch (err) {
    // Last-resort fallback: text/plain only. Triggered when the browser
    // refuses the ClipboardItem (older Chrome without web-prefix support,
    // OS-level clipboard permission denied, etc.) or has none (plain http).
    console.warn('[slides] clipboard write fell back to text/plain:', err);
    try {
      await copyText(json);
    } catch (innerErr) {
      console.warn('[slides] clipboard write failed entirely:', innerErr);
    }
  }
}

type ClipboardContent = ReturnType<typeof deserializeClipboard>;

function pasteClipboard(
  ctx: KeyboardContext,
  slideId: string,
  clip: ClipboardContent,
): void {
  const sources = clip.elements;
  // On a board, drop any pasted table (top-level or nested inside a
  // pasted group) — a board's `SlidesStore` has no table support and
  // would throw the moment the user tried to edit the pasted table's
  // cells/rows/columns. Everything else in the clipboard still pastes.
  const pasteSources = ctx.suppressSlideChrome
    ? sources.filter((el) => !containsElementType(el, 'table'))
    : sources;
  const { dx, dy } = pasteOffsetFor(ctx, pasteSources, 'paste');
  const fonts =
    clip.fonts.length > 0
      ? deckFontsFor(clip.fonts, collectElementFontFamilies(pasteSources))
      : [];
  let newIds: string[] = [];
  ctx.store.batch(() => {
    newIds = pasteElements(ctx.store, slideId, pasteSources, dx, dy);
    if (fonts.length > 0) ctx.store.addDeckFonts(fonts);
  });
  ctx.selection.set(newIds);
  ctx.requestRender();
}

/**
 * Paste elements from the browser's own `paste` event: over plain http
 * (outside localhost) there is no `navigator.clipboard` for the Mod+V rule to
 * read. Where there is one, that rule has already pasted.
 */
export function pasteFromEvent(e: ClipboardEvent, ctx: KeyboardContext): void {
  if (navigator.clipboard || isEditableTarget(e.target)) return;
  const slide = currentSlide(ctx);
  if (!slide) return;
  const clip = tryDeserialize(e.clipboardData?.getData('text/plain') ?? '');
  if (clip === null) return;
  e.preventDefault();
  pasteClipboard(ctx, slide.id, clip);
}

/**
 * Read elements from the system clipboard. Tries the custom MIME type
 * first, then falls back to text/plain (which we always co-write, and
 * which a sibling slides instance using writeText would also produce).
 * Returns `null` when the clipboard is empty or holds non-slides text.
 */
async function readClipboard(): Promise<ClipboardContent | null> {
  // Path 1: rich clipboard read (custom MIME).
  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      if (item.types.includes(MIME_TYPE)) {
        const blob = await item.getType(MIME_TYPE);
        const json = await blob.text();
        return deserializeClipboard(json);
      }
    }
    // Custom type not present; fall through to text/plain.
    for (const item of items) {
      if (item.types.includes('text/plain')) {
        const blob = await item.getType('text/plain');
        const json = await blob.text();
        return tryDeserialize(json);
      }
    }
    return null;
  } catch (err) {
    console.warn('[slides] clipboard read fell back to readText:', err);
    // Path 2: plain-text read (works without explicit clipboard-read
    // permission on more browsers).
    try {
      const json = await navigator.clipboard.readText();
      return tryDeserialize(json);
    } catch (innerErr) {
      console.warn('[slides] clipboard read failed entirely:', innerErr);
      return null;
    }
  }
}

function tryDeserialize(json: string): ClipboardContent | null {
  try {
    return deserializeClipboard(json);
  } catch {
    return null; // text/plain didn't carry a slides payload
  }
}

/**
 * Whether the event is exactly one of `combos` (`Mod+Shift+Z`, …). Strict
 * modifiers and the physical-key fallback come from the shared keymap, so
 * Mod+Alt+G still matches on a Mac, where Option turns G into `©`.
 */
function is(e: KeyboardEvent, ...combos: string[]): boolean {
  return matchesAny(e, combos);
}

/**
 * True when the keyboard event represents a single printable character
 * — what the user thinks of as "typing". Used by the type-to-edit rule
 * to distinguish a real keystroke ("h") from a navigation/function key
 * ("ArrowLeft", "F1", "Tab", "Escape"). Modifier-only events
 * (`'Shift'`) have `key.length > 1` so they fall through.
 *
 * The caller must additionally gate on Meta / Ctrl / Alt being up
 * so Cmd/Ctrl/Alt shortcuts aren't routed into edit mode.
 */
function isPrintableKey(e: KeyboardEvent): boolean {
  return e.key.length === 1;
}

/**
 * Marks the slide thumbnail filmstrip (`thumbnail-panel.ts`) so
 * `isEditableTarget` can tell it from a foreign listbox.
 */
export const FILMSTRIP_ATTR = 'data-wfb-slides-filmstrip';

/**
 * Whether a keystroke belongs to its target rather than to the slide:
 * a text field (the shared keymap's `isEditableTarget`), or a focused
 * widget — a button, menu, dialog, listbox — other than the filmstrip.
 */
function isEditableTarget(target: EventTarget | null): boolean {
  if (isTextEntryTarget(target)) return true;
  if (!(target instanceof Element)) return false;
  const tag = target.tagName;
  // The slide filmstrip is a listbox for assistive tech, but it is the
  // editor's own surface, not a foreign widget: focus parks on it after
  // a thumbnail click and stays there while the user works on the canvas
  // (which is not focusable), so nudge / delete / clipboard / undo must
  // still reach the slide rules. Checked before the role gate below.
  if (target.closest(`[${FILMSTRIP_ATTR}]`)) return false;
  // Also gate against interactive widgets (dialogs, dropdowns, focused
  // buttons). Without this, Tab inside the shortcuts-help dialog would
  // be hijacked by the slides Tab-cycle rule, and Enter on a focused
  // toolbar button would enter text-edit mode instead of activating
  // the button. We treat any of these as "not the slide canvas" and
  // let the default browser/widget handling run.
  // Every input owns its keys, not only the text kinds the shared check
  // counts: arrows move a range slider (the background opacity) and Space
  // toggles a checkbox.
  if (tag === 'BUTTON' || tag === 'INPUT') return true;
  if (target.closest('[role="dialog"], [role="menu"], [role="listbox"], [role="combobox"], [role="tree"], [role="grid"]')) {
    return true;
  }
  if (target.matches('[role="button"], [role="menuitem"], [role="option"], [role="tab"]')) {
    return true;
  }
  return false;
}
