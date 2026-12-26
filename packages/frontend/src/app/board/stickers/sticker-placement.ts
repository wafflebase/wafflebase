import { SYNTHETIC_SLIDE_ID, screenToWorld, type Viewport } from "@wafflebase/board";
import {
  dismissContextMenu,
  type Frame,
  type Point,
  type SlidesEditor,
  type SlidesStore,
} from "@wafflebase/slides";
import { isImeKeyEvent } from "@wafflebase/core/keymap";
import type { DrawingAttachDeps } from "../board-drawing-extras";
import type { HandTool } from "../board-hand";
import { boardToolForKey, isTextEntryTarget } from "../board-shortcuts";
import { TAP_MAX_DURATION_MS, TOUCH_PAN_THRESHOLD_PX } from "../board-touch-gestures";
import { stickerPath, type BoardSticker } from "./catalog";
import type { StickerTool } from "./sticker-tool";

/** A placed sticker's longer side, in world px. */
export const STICKER_SIZE = 120;

/**
 * A second press this soon and this close is a double click, not a second
 * sticker. A finger lands less precisely.
 */
const DOUBLE_CLICK_MS = 500;
const DOUBLE_CLICK_PX = 4;
const DOUBLE_TAP_PX = 16;

/** The frame of `sticker` centred on `center`, its aspect ratio kept. */
export function stickerFrame(sticker: Pick<BoardSticker, "w" | "h">, center: Point): Frame {
  const scale = STICKER_SIZE / Math.max(sticker.w, sticker.h);
  const w = sticker.w * scale;
  const h = sticker.h * scale;
  return { x: center.x - w / 2, y: center.y - h / 2, w, h, rotation: 0 };
}

/** Sticker cursor, enforced over the editor's own hover cursor (see `BOARD_PAN_CURSOR_CSS`). */
export const STICKER_CURSOR_CSS = `
[data-board-sticker], [data-board-sticker] * { cursor: crosshair !important; }
`;

export interface StickerPlacementDeps {
  container: HTMLElement;
  canvas: HTMLCanvasElement;
  overlay: HTMLElement;
  store: Pick<SlidesStore, "batch" | "addElement">;
  editor: Pick<
    SlidesEditor,
    | "getInsertMode"
    | "setInsertMode"
    | "onInsertModeChange"
    | "isTextEditing"
    | "exitTextEditing"
    | "clearSelectionAndScope"
  >;
  tool: StickerTool;
  getViewport: () => Viewport;
  getCanvasRect: () => { left: number; top: number };
  /** Runs before each placement, while the viewport is still the user's. */
  beforePlace?: () => void;
  hand: HandTool;
  sectionTool: HandTool;
  laser: HandTool;
  lasso: HandTool;
  ritualTool?: DrawingAttachDeps["ritualTool"];
}

/**
 * Wire the Sticker tool to an editable board; returns detach.
 *
 * Call it AFTER `board-view.tsx` adds its pan `pointerdown` listener to
 * `container`: both are capture listeners on one node, so they run in
 * registration order, and a Space-drag is left to the pan only because its
 * claim (`defaultPrevented`) is already visible here. Order relative to the
 * touch recogniser does not matter, but its `hasContentAt` must answer false
 * while the tool is armed, or a finger on an element would drag it.
 */
export function attachStickerPlacement(deps: StickerPlacementDeps): () => void {
  const { container, canvas, overlay, store, editor, tool, ritualTool } = deps;
  const toggles = [deps.hand, deps.sectionTool, deps.laser, deps.lasso];
  const listeners = new AbortController();
  const { signal } = listeners;
  const capture = { capture: true, signal };

  const isScene = (t: EventTarget | null) =>
    t instanceof Node && (t === canvas || overlay.contains(t));
  const toCanvas = (e: { clientX: number; clientY: number }): Point => {
    const rect = deps.getCanvasRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  const place = (e: PointerEvent) => {
    const { sticker } = tool.getState();
    const frame = stickerFrame(sticker, screenToWorld(deps.getViewport(), toCanvas(e)));
    deps.beforePlace?.();
    store.batch(() => {
      store.addElement(SYNTHETIC_SLIDE_ID, {
        type: "image",
        frame,
        data: { src: stickerPath(sticker.id), alt: sticker.name },
      });
    });
  };

  // --- preview -----------------------------------------------------------
  const preview = document.createElement("img");
  preview.alt = "";
  preview.setAttribute("aria-hidden", "true");
  preview.draggable = false;
  // Tailwind's preflight caps images at `max-width: 100%`. Stacked over the
  // overlay (2), under the canvas chrome (5).
  preview.style.cssText =
    "position:absolute;display:none;max-width:none;opacity:0.6;pointer-events:none;z-index:3";
  container.appendChild(preview);
  /** The hovering mouse or pen, in client px; null when there is none. */
  let hover: { clientX: number; clientY: number } | null = null;
  const syncPreview = () => {
    if (!tool.get() || !hover) {
      preview.style.display = "none";
      return;
    }
    const at = toCanvas(hover);
    const { zoom } = deps.getViewport();
    const { w, h } = stickerFrame(tool.getState().sticker, at);
    preview.style.width = `${w * zoom}px`;
    preview.style.height = `${h * zoom}px`;
    preview.style.left = `${at.x - (w * zoom) / 2}px`;
    preview.style.top = `${at.y - (h * zoom) / 2}px`;
    preview.style.display = "block";
  };
  const setHover = (next: typeof hover) => {
    hover = next;
    syncPreview();
  };
  container.addEventListener(
    "pointermove",
    (e) => {
      const hovers = e.pointerType !== "touch" && isScene(e.target);
      setHover(hovers ? { clientX: e.clientX, clientY: e.clientY } : null);
    },
    capture,
  );
  container.addEventListener("pointerleave", () => setHover(null), { signal });
  // The board applies the zoom in its own listener for the same event, so
  // the viewport is read a frame later. `gesturechange` is Safari's pinch.
  let raf = 0;
  const onZoomInput = () => {
    if (!hover || !tool.get()) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(syncPreview);
  };
  container.addEventListener("wheel", onZoomInput, { ...capture, passive: true });
  container.addEventListener("gesturechange", onZoomInput, capture);

  // --- mouse and pen: the press places -------------------------------------
  // --- touch: a tap places on release, so a finger can still pan and pinch --
  const touches = new Set<number>();
  let tap: { id: number; x: number; y: number; time: number } | null = null;
  let last: { x: number; y: number; time: number } | null = null;
  const placeOnce = (e: PointerEvent) => {
    const near = e.pointerType === "touch" ? DOUBLE_TAP_PX : DOUBLE_CLICK_PX;
    const repeat =
      last !== null &&
      e.timeStamp - last.time < DOUBLE_CLICK_MS &&
      Math.hypot(e.clientX - last.x, e.clientY - last.y) < near;
    if (repeat) return;
    last = { x: e.clientX, y: e.clientY, time: e.timeStamp };
    place(e);
  };
  const isStill = (e: PointerEvent) =>
    tap !== null &&
    Math.hypot(e.clientX - tap.x, e.clientY - tap.y) < TOUCH_PAN_THRESHOLD_PX;

  container.addEventListener(
    "pointerdown",
    (e) => {
      // Counted while disarmed too: a finger may already be down on arming.
      if (e.pointerType === "touch") touches.add(e.pointerId);
      if (!tool.get()) return;
      if (e.pointerType === "touch") {
        tap =
          touches.size === 1 && isScene(e.target)
            ? { id: e.pointerId, x: e.clientX, y: e.clientY, time: e.timeStamp }
            : null;
        return;
      }
      if (e.defaultPrevented || e.button !== 0 || !isScene(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
      // An open canvas menu closes on a `document` press it now never sees.
      dismissContextMenu();
      placeOnce(e);
    },
    capture,
  );
  // On `window`: the editor stops a foreign touch's `pointerup` at `document`
  // capture (see `attachBoardTouchGestures`).
  window.addEventListener(
    "pointermove",
    (e) => {
      if (e.pointerId === tap?.id && !isStill(e)) tap = null;
    },
    capture,
  );
  window.addEventListener(
    "pointerup",
    (e) => {
      touches.delete(e.pointerId);
      if (e.pointerId !== tap?.id) return;
      const isTap = isStill(e) && e.timeStamp - tap.time < TAP_MAX_DURATION_MS;
      tap = null;
      if (isTap) placeOnce(e);
    },
    capture,
  );
  window.addEventListener(
    "pointercancel",
    (e) => {
      touches.delete(e.pointerId);
      if (e.pointerId === tap?.id) tap = null;
    },
    capture,
  );
  // A separate event from the presses claimed above; the editor would enter
  // text edit or crop on it.
  container.addEventListener(
    "dblclick",
    (e) => {
      if (!tool.get() || !isScene(e.target)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    },
    capture,
  );

  // The canvas menu inserts other things, without arming a tool this could
  // hear about.
  container.addEventListener("contextmenu", () => tool.set(false), capture);

  // --- one live tool at a time ---------------------------------------------
  const disarm = () => tool.set(false);
  let wasArmed = false;
  const onTool = () => {
    const { armed, sticker } = tool.getState();
    for (const el of [canvas, overlay]) {
      if (armed) el.dataset.boardSticker = "";
      else delete el.dataset.boardSticker;
    }
    // Loaded on arming, not on hover, so the first placement paints at once.
    if (armed) preview.src = stickerPath(sticker.id);
    syncPreview();
    if (armed === wasArmed) return;
    wasArmed = armed;
    if (!armed) {
      tap = null;
      return;
    }
    for (const other of toggles) other.set(false);
    ritualTool?.setMode("none");
    if (editor.getInsertMode() !== null) editor.setInsertMode(null);
    if (editor.isTextEditing()) editor.exitTextEditing();
    editor.clearSelectionAndScope();
  };
  const offs = [
    tool.subscribe(onTool),
    ...toggles.map((other) => other.subscribe(() => other.get() && disarm())),
    editor.onInsertModeChange(() => editor.getInsertMode() !== null && disarm()),
  ];
  if (ritualTool) {
    offs.push(ritualTool.subscribe(() => ritualTool.get().mode !== "none" && disarm()));
  }
  onTool();

  // --- keys ------------------------------------------------------------------
  // V and S arm no tool this could hear about. On `window`, ahead of the
  // board's own handler on `document`: after S has run, the new sticky is
  // being edited and the key would look like typing. The key is not claimed.
  window.addEventListener(
    "keydown",
    (e) => {
      if (!tool.get() || e.defaultPrevented || e.repeat || isImeKeyEvent(e)) return;
      if (isTextEntryTarget(e.target) || editor.isTextEditing()) return;
      if (boardToolForKey(e)) disarm();
    },
    capture,
  );
  // Bubble phase, so an Esc something inner took is left alone; claimed, so
  // the same press does nothing else.
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Escape" || e.defaultPrevented || isImeKeyEvent(e) || !tool.get()) return;
      e.preventDefault();
      e.stopPropagation();
      disarm();
    },
    { signal },
  );

  return () => {
    disarm();
    listeners.abort();
    for (const off of offs) off();
    cancelAnimationFrame(raf);
    preview.remove();
  };
}
