import { panBy, zoomAt, type Viewport } from "@wafflebase/board";
import { dismissContextMenu } from "@wafflebase/slides";

/**
 * Client-px travel above which a one-finger press stops being a tap and
 * becomes a pan. Matches `TOUCH_DRAG_THRESHOLD_PX` in the slides
 * package for the same reason it exists there: a fingertip reports
 * 5–10px of travel across a press the user experienced as stationary.
 */
export const TOUCH_PAN_THRESHOLD_PX = 10;

/** Longest press still read as a tap rather than an aborted pan. */
export const TAP_MAX_DURATION_MS = 400;

/**
 * Held-still duration that opens the context menu. Same number as the
 * editor's own long-press and the spreadsheet's, so the gesture means
 * one thing across the product. The board needs its own copy because it
 * intercepts empty-canvas presses before the editor can time them.
 */
export const LONG_PRESS_DELAY_MS = 500;

/** A press we are tracking, in viewport coordinates. */
export interface GesturePointer {
  id: number;
  clientX: number;
  clientY: number;
  timeStamp: number;
}

export interface BoardGestureHost {
  getViewport(): Viewport;
  /** THE viewport chokepoint — the same one wheel and the minimap use. */
  commit(next: Viewport): void;
  /**
   * Whether a press here lands on something the editor acts on. Decides
   * who owns a one-finger gesture: content → the editor moves the
   * element, empty canvas → we pan the plane.
   */
  hasContentAt(clientX: number, clientY: number): boolean;
  /** Viewport → canvas-local CSS px, the space `zoomAt` anchors in. */
  toCanvasPoint(clientX: number, clientY: number): { x: number; y: number };
  /** A tap that landed on empty canvas and never became a pan. */
  onEmptyTap(): void;
  /**
   * A press held still on empty canvas. The editor times its own
   * long-press, but never sees these — we claimed them — so the board
   * has to open the canvas menu itself or it becomes unreachable by
   * finger.
   *
   * Returns whether a menu actually opened. When one did, the gesture
   * is over: further movement must not pan the plane behind it. When
   * one did not — a read-only mount has no menu to offer — the press
   * stays a press and can still become a pan.
   */
  onLongPress(clientX: number, clientY: number): boolean;
  /** Zoom changed; the toolbar readout follows. Not called on a pure pan. */
  onZoomChange(zoom: number): void;
  /**
   * Schedules `fn` after `ms` and returns a cancel function. Injected so
   * the gesture's timing is drivable from a test without fake timers.
   */
  setTimer?(fn: () => void, ms: number): () => void;
  /**
   * Whether a draw / erase tool is armed. Then a single finger anywhere on
   * the scene is conceded to the editor, which draws with it, instead of
   * panning on empty canvas — and the press is still watched, so a second
   * finger can take the gesture back as a pinch. Omitted: never.
   */
  isInkArmed?(): boolean;
  /**
   * A second finger turned a conceded drawing press into a pinch: the
   * first finger's half-drawn stroke must be discarded, not committed.
   */
  onInkInterrupted?(): void;
  /**
   * A press is about to reach the editor. Runs before the editor sees it,
   * so the host can note what the press may change (it selects what it
   * lands on).
   */
  onEditorPress?(): void;
  /**
   * A second finger turned a press the editor owned into a pinch: whatever
   * the first finger started must be dropped, as if it had never landed.
   */
  onEditorInterrupted?(): void;
}

/**
 * `menu` is terminal for the gesture: the press became a context menu,
 * so nothing it does afterwards may move the plane. Without it, holding
 * still for 500ms and then dragging would pan the board behind the open
 * menu — the same defect the editor's `abortCanvasGesture` closes on
 * the slides side.
 */
type Mode = "idle" | "pending" | "pan" | "pinch" | "menu" | "ink" | "editor";

interface Tracked {
  x: number;
  y: number;
}

function distance(a: Tracked, b: Tracked): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function midpoint(a: Tracked, b: Tracked): Tracked {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Touch navigation for the board plane.
 *
 * Before this, a board could not be moved by a finger at all: pan was
 * space-drag, middle-drag, or wheel — a keyboard, a third mouse button,
 * and an event touch does not generate — and the host's
 * `touch-action: none` also denied the browser its own pan. On an
 * unbounded plane that leaves the content wherever it happens to sit.
 *
 * Ownership is decided at press time by what is under the finger,
 * which is the Miro / FigJam convention and the one thing
 * `touch-action` cannot express:
 *
 * - **Empty canvas** → ours. One finger pans, a second finger adds
 *   pinch zoom about the gesture midpoint. The press never reaches the
 *   editor, so a pan never also draws a lasso.
 * - **An element or a selection handle** → the editor's. The finger
 *   moves / resizes it exactly as a mouse would.
 *
 * Two fingers are always ours. The editor starts its drag on the first
 * finger without waiting to see whether a second one follows — waiting
 * would tax every touch drag to serve the pinch — so a second finger
 * takes the gesture back instead: the editor's half-started drag is
 * cancelled (`onEditorInterrupted`) and the pinch runs from where both
 * fingers are.
 */
export function createBoardTouchGestures(host: BoardGestureHost) {
  /**
   * Every touch currently down, ours or not. A gesture starts when this
   * goes from empty to one and is over only when it drains back to empty.
   */
  const active = new Set<number>();
  const pointers = new Map<number, Tracked>();
  /** Whether we claimed the current gesture. */
  let owned = false;
  let mode: Mode = "idle";
  let startX = 0;
  let startY = 0;
  let startTime = 0;
  /** Last position of the single tracked pointer, for pan deltas. */
  let lastX = 0;
  let lastY = 0;
  /** Pinch reference, refreshed every frame so zoom is incremental. */
  let lastPinchDist = 0;
  let lastPinchMid: Tracked = { x: 0, y: 0 };
  let cancelLongPress: (() => void) | null = null;

  const schedule =
    host.setTimer ??
    ((fn: () => void, ms: number) => {
      const id = setTimeout(fn, ms);
      return () => clearTimeout(id);
    });

  const disarmLongPress = (): void => {
    cancelLongPress?.();
    cancelLongPress = null;
  };

  const reset = (): void => {
    disarmLongPress();
    active.clear();
    pointers.clear();
    owned = false;
    mode = "idle";
  };

  /** The two pointers a pinch is measured between, in insertion order. */
  const pinchPair = (): [Tracked, Tracked] | null => {
    const it = pointers.values();
    const a = it.next();
    const b = it.next();
    if (a.done || b.done) return null;
    return [a.value, b.value];
  };

  const beginPinch = (): void => {
    const pair = pinchPair();
    if (!pair) return;
    mode = "pinch";
    lastPinchDist = distance(pair[0], pair[1]);
    lastPinchMid = midpoint(pair[0], pair[1]);
  };

  /**
   * Handle a press. Returns true when we claimed it, which the DOM
   * adapter turns into `stopPropagation()` so the editor never sees it.
   * `onEditorChrome` marks a press on DOM the editor owns outright (a
   * selection handle, the open text box), which needs no hit test.
   */
  const down = (p: GesturePointer, onEditorChrome = false): boolean => {
    const isFirst = active.size === 0;
    active.add(p.id);
    if (isFirst) {
      // Ink armed: the finger draws. Conceded like a press on content,
      // but tracked, so a second finger can still become a pinch.
      if (host.isInkArmed?.()) {
        owned = false;
        mode = "ink";
        pointers.set(p.id, { x: p.clientX, y: p.clientY });
        return false;
      }
      owned = !onEditorChrome && !host.hasContentAt(p.clientX, p.clientY);
      if (!owned) {
        mode = "editor";
        pointers.set(p.id, { x: p.clientX, y: p.clientY });
        host.onEditorPress?.();
        return false;
      }
      pointers.set(p.id, { x: p.clientX, y: p.clientY });
      mode = "pending";
      startX = p.clientX;
      startY = p.clientY;
      startTime = p.timeStamp;
      lastX = p.clientX;
      lastY = p.clientY;
      cancelLongPress = schedule(() => {
        cancelLongPress = null;
        // Only a press that never became anything else. `mode` is still
        // `pending` exactly when the finger has stayed inside the pan
        // threshold, which is the same "held still" the editor's own
        // long-press requires.
        if (mode !== "pending") return;
        // Only a menu that actually opened ends the gesture. A
        // read-only mount has none to offer, so its press stays live
        // and can still become a pan.
        if (host.onLongPress(startX, startY)) mode = "menu";
      }, LONG_PRESS_DELAY_MS);
      return true;
    }
    if (!owned) {
      // Two fingers: the user means to navigate. Take the gesture over and
      // drop the stroke or the drag the first finger started.
      if (mode === "ink") host.onInkInterrupted?.();
      else host.onEditorInterrupted?.();
      owned = true;
      pointers.set(p.id, { x: p.clientX, y: p.clientY });
      beginPinch();
      return true;
    }
    // Tracked BEFORE the menu-mode return: a pointer we swallow is
    // still a pointer that is down. Skipping it here would let the
    // initiating finger's release drain `pointers` to empty and reset
    // the gesture while another finger is still on the glass — after
    // which a further press starts fresh and pans behind the open menu.
    pointers.set(p.id, { x: p.clientX, y: p.clientY });
    // A second finger while a menu is open is still the menu's gesture:
    // swallow it so it neither pinches nor reaches the editor.
    if (mode === "menu") return true;
    // Otherwise a second finger is a pinch, not a menu.
    disarmLongPress();
    if (pointers.size >= 2) beginPinch();
    return true;
  };

  const move = (p: GesturePointer): void => {
    if (!owned) {
      // Keep the editor's finger's position current, so a pinch that
      // takes over starts from where it is now.
      const t = pointers.get(p.id);
      if (t) {
        t.x = p.clientX;
        t.y = p.clientY;
      }
      return;
    }
    if (mode === "menu") return;
    const tracked = pointers.get(p.id);
    if (!tracked) return;
    tracked.x = p.clientX;
    tracked.y = p.clientY;

    if (mode === "pinch") {
      const pair = pinchPair();
      if (!pair) return;
      const dist = distance(pair[0], pair[1]);
      const mid = midpoint(pair[0], pair[1]);
      // Guard the degenerate case: two fingers landing on the same
      // point makes `lastPinchDist` zero and the factor infinite.
      const factor = lastPinchDist > 0 ? dist / lastPinchDist : 1;
      const anchor = host.toCanvasPoint(lastPinchMid.x, lastPinchMid.y);
      // Scale about where the fingers were, then translate by how far
      // their midpoint travelled — the standard two-finger formulation,
      // so a pinch that also slides pans and zooms in one gesture.
      const before = host.getViewport();
      const next = panBy(
        zoomAt(before, anchor, factor),
        mid.x - lastPinchMid.x,
        mid.y - lastPinchMid.y,
      );
      lastPinchDist = dist;
      lastPinchMid = mid;
      host.commit(next);
      // Compared against the viewport we started from, so a pinch held
      // at the zoom clamp reports nothing rather than re-announcing the
      // same value every frame.
      if (next.zoom !== before.zoom) host.onZoomChange(next.zoom);
      return;
    }

    if (pointers.size !== 1) return;
    if (mode === "pending") {
      const travelled = Math.hypot(p.clientX - startX, p.clientY - startY);
      if (travelled < TOUCH_PAN_THRESHOLD_PX) return;
      // Moving past the threshold makes this a pan, so the pending menu
      // must not fire under the finger mid-drag.
      disarmLongPress();
      mode = "pan";
      // Pan from the press point, not from where the threshold was
      // crossed, so the content does not jump by the threshold on the
      // first frame.
      lastX = startX;
      lastY = startY;
    }
    if (mode !== "pan") return;
    host.commit(panBy(host.getViewport(), p.clientX - lastX, p.clientY - lastY));
    lastX = p.clientX;
    lastY = p.clientY;
  };

  const up = (p: GesturePointer): void => {
    active.delete(p.id);
    if (!owned) {
      // A conceded gesture still has to be seen to its end, or the next
      // press would be read as its continuation.
      if (active.size === 0) reset();
      return;
    }
    if (!pointers.delete(p.id)) return;

    if (pointers.size === 0) {
      const travelled = Math.hypot(p.clientX - startX, p.clientY - startY);
      const isTap =
        mode === "pending" &&
        travelled < TOUCH_PAN_THRESHOLD_PX &&
        p.timeStamp - startTime < TAP_MAX_DURATION_MS;
      reset();
      // Deselect-on-tap. The editor would normally do this through its
      // empty-canvas lasso path, which our claim above intercepted, so
      // the host has to be told the tap happened.
      if (isTap) host.onEmptyTap();
      return;
    }

    if (pointers.size === 1) {
      if (mode === "menu") return;
      // A pinch losing one finger continues as a pan under the finger
      // still down, rather than freezing until the user lifts and
      // presses again.
      const [remaining] = pointers.values();
      mode = "pan";
      lastX = remaining.x;
      lastY = remaining.y;
      return;
    }

    // Three or more fingers were down and one lifted; re-seed the pinch
    // against whichever two remain.
    beginPinch();
  };

  const cancel = (p: GesturePointer): void => {
    active.delete(p.id);
    if (!owned) {
      if (active.size === 0) reset();
      return;
    }
    if (!pointers.delete(p.id)) return;
    // A cancelled pointer is not a tap — the platform took the gesture
    // away (a system edge swipe, the page being scrolled by a parent).
    if (pointers.size === 0) reset();
    else if (pointers.size === 1) {
      if (mode === "menu") return;
      const [remaining] = pointers.values();
      mode = "pan";
      lastX = remaining.x;
      lastY = remaining.y;
    } else beginPinch();
  };

  return { down, move, up, cancel, reset };
}

export type BoardTouchGestures = ReturnType<typeof createBoardTouchGestures>;

export interface BoardTouchAttachOptions {
  /**
   * Whether an event target is part of the board's drawing surface —
   * the canvas or the selection overlay — as opposed to the chrome the
   * host also parents under the same container (the minimap and its
   * toggle). Only presses on the surface are candidates for the
   * gesture; everything else keeps its own handlers.
   */
  isSceneSurface(target: EventTarget | null): boolean;
  /**
   * Whether a target is DOM the editor owns over the scene: a selection
   * handle, the open text box. One finger there is always the editor's; a
   * second one still pinches.
   */
  isEditorChrome?(target: EventTarget | null): boolean;
}

/**
 * DOM adapter for {@link createBoardTouchGestures}. Everything is bound
 * in the CAPTURE phase on `container`, an ancestor of both the editor's
 * canvas and its overlay, so a claimed press is halted before the
 * editor's own same-element listeners run — the identical reason the
 * space / middle-drag pan in `board-view.tsx` binds where it does.
 *
 * Returns the teardown.
 */
export function attachBoardTouchGestures(
  container: HTMLElement,
  host: BoardGestureHost,
  options: BoardTouchAttachOptions,
): () => void {
  const gestures = createBoardTouchGestures(host);
  /** Touches down on the scene. */
  const down = new Set<number>();
  // Set once a pinch took a press back from the editor, until every finger
  // has lifted: the editor must not follow the pinching finger.
  let suspended = false;
  let cancelling = false;
  let editorPress: number | null = null;

  const cancelEditorPress = (): void => {
    const pointerId = editorPress;
    editorPress = null;
    if (pointerId === null) return;
    suspended = true;
    cancelling = true;
    // The editor's drag loops follow the finger on `document` and discard
    // their gesture on this. Dispatched here rather than on the pressed
    // node, which a repaint of the handles may have removed.
    container.dispatchEvent(
      new PointerEvent("pointercancel", {
        bubbles: true,
        pointerId,
        pointerType: "touch",
        isPrimary: true,
      }),
    );
    cancelling = false;
  };

  const read = (e: PointerEvent): GesturePointer => ({
    id: e.pointerId,
    clientX: e.clientX,
    clientY: e.clientY,
    timeStamp: e.timeStamp,
  });

  const onDown = (e: PointerEvent): void => {
    // Mouse and stylus keep every existing path: the wheel, the
    // space/middle-drag pan, lasso select, element drag. This layer is
    // only about the input that had no way to navigate at all.
    if (e.pointerType !== "touch") return;
    // `container` holds more than the scene: the minimap and its toggle
    // are children of it too. Ownership is otherwise decided by
    // `hasContentAt`, which hit-tests the SCENE and knows nothing about
    // DOM chrome floating above it — so a press on the minimap, where
    // no element happens to sit behind it, would read as empty canvas,
    // be claimed, and pan the board instead of navigating. Worse, the
    // outcome would depend on what the minimap happens to be covering.
    const onEditorChrome = options.isEditorChrome?.(e.target) ?? false;
    if (!onEditorChrome && !options.isSceneSurface(e.target)) return;
    down.add(e.pointerId);
    if (!gestures.down(read(e), onEditorChrome)) {
      editorPress = e.pointerId;
      return;
    }
    // Claimed while the editor had the first finger: this is the pinch.
    cancelEditorPress();
    // Claiming means `stopPropagation`, which halts the event before it
    // reaches the descendants AND before it bubbles back to `document`
    // — where the context menu's own outside-press dismissal listens.
    // So a tap meant to close an open menu would leave it open, on a
    // device with no Escape key. Close it here instead.
    dismissContextMenu();
    e.stopPropagation();
  };
  const onMove = (e: PointerEvent): void => {
    if (e.pointerType !== "touch") return;
    gestures.move(read(e));
    if (suspended) e.stopPropagation();
  };
  const lifted = (id: number): void => {
    down.delete(id);
    if (down.size > 0) return;
    suspended = false;
    editorPress = null;
  };
  const onUp = (e: PointerEvent): void => {
    if (e.pointerType !== "touch") return;
    gestures.up(read(e));
    lifted(e.pointerId);
  };
  const onCancel = (e: PointerEvent): void => {
    // Our own cancel is the editor's to see: the finger is still down.
    if (e.pointerType !== "touch" || cancelling) return;
    gestures.cancel(read(e));
    lifted(e.pointerId);
  };

  const opts = { capture: true } as const;
  // The press is bound to `container`, because deciding whether it is
  // ours needs to know it landed on the scene surface.
  container.addEventListener("pointerdown", onDown as EventListener, opts);
  // The rest of the stream is bound to `window`, for two reasons.
  //
  // A gesture must survive the finger leaving the container — dragging
  // to the edge of the plane and releasing outside it is an ordinary
  // pan, and container-bound listeners would freeze it there and never
  // see the release.
  //
  // And `window` is the FIRST target of the capture phase, ahead of
  // `document`. That ordering is load-bearing: the slides editor stops
  // a foreign touch's `pointerup` at `document` capture, so that a
  // second finger cannot drive the gesture the first one started — on a
  // container-bound listener this layer would never learn that pointer
  // lifted. It would sit in `active` forever, and since a gesture ends
  // only when `active` drains, the board would accept no further pan
  // for the life of the mount.
  window.addEventListener("pointermove", onMove as EventListener, opts);
  window.addEventListener("pointerup", onUp as EventListener, opts);
  window.addEventListener("pointercancel", onCancel as EventListener, opts);

  return () => {
    // Before the listeners, and load-bearing: a press still being timed
    // for a long-press holds a live `setTimeout`. Left armed, it fires
    // after the mount effect has torn the editor down and disposed the
    // store, and `onLongPress` reads both.
    gestures.reset();
    container.removeEventListener("pointerdown", onDown as EventListener, opts);
    window.removeEventListener("pointermove", onMove as EventListener, opts);
    window.removeEventListener("pointerup", onUp as EventListener, opts);
    window.removeEventListener(
      "pointercancel",
      onCancel as EventListener,
      opts,
    );
  };
}
