import {
  FIT_ZOOM,
  clampZoom,
  presetsFor,
  stepZoom,
  type ZoomRange,
} from "./zoom-ladder";

export { FIT_ZOOM };

/**
 * What caused the last zoom change. The readout (`ZoomToast`) flashes only
 * for `shortcut`, `wheel` and `pinch` — the inputs that give no other
 * visible feedback of the level — and persistence can tell a restore from
 * a user change.
 */
export type ZoomSource =
  | "menu"
  | "shortcut"
  | "wheel"
  | "pinch"
  | "tap"
  | "restore"
  | "program";

/**
 * Plain-JS zoom state shared by an editor view and its chrome (dropdown,
 * shortcuts, readout, persistence). No React state, so every consumer can
 * subscribe imperatively without depending on another's render cycle.
 *
 * It is an intent and label channel, not the scale itself: each host keeps
 * its own scale as the source of truth, applies the value it reads here,
 * and writes back (with the gesture's source) when a gesture moves it.
 */
export interface ZoomController {
  readonly range: ZoomRange;
  /** The ladder clamped to `range` — the dropdown's absolute items. */
  readonly presets: readonly number[];
  /** Whether `FIT_ZOOM` is a valid value (the dropdown lists Fit). */
  readonly supportsFit: boolean;
  /** The opening view `reset()` returns to (`Mod+0`). */
  readonly resetTo: number;
  /** `FIT_ZOOM` or an absolute factor (`1` = 100%). */
  get(): number;
  /** Clamps; ignores invalid values; no-op when the result is unchanged. */
  set(value: number, source?: ZoomSource): void;
  /** Source of the last change. */
  getSource(): ZoomSource;
  /** The effective scale while at Fit, as the host reports it. */
  getFitScale(): number | null;
  /** Host report of the Fit scale; notifies only when it changes. */
  setFitScale(scale: number | null): void;
  /** `get()` when absolute, else `getFitScale() ?? 1`. */
  effective(): number;
  /** Step up the ladder from `effective()`. */
  zoomIn(source?: ZoomSource): void;
  /** Step down the ladder from `effective()`. */
  zoomOut(source?: ZoomSource): void;
  /** Back to the opening view (`resetTo`). */
  reset(source?: ZoomSource): void;
  /**
   * The range end the last step ran into, when a `zoomIn` / `zoomOut`
   * changed nothing; cleared by any real change. A step that moves nothing
   * still notifies, so the readout can say why the key did nothing.
   */
  getLimit(): "max" | "min" | null;
  /** Called on every value or fit-scale change; returns an unsubscribe. */
  subscribe(cb: () => void): () => void;
}

export interface ZoomControllerOptions {
  range: ZoomRange;
  /** Starting value (e.g. a restored zoom). Defaults to `resetTo`. */
  initial?: number;
  /** The opening view. Defaults to Fit when supported, else 100%. */
  resetTo?: number;
  supportsFit?: boolean;
}

const EPS = 1e-6;

export function createZoomController(opts: ZoomControllerOptions): ZoomController {
  const { range } = opts;
  const supportsFit = opts.supportsFit ?? false;
  const resetTo = normalize(opts.resetTo ?? (supportsFit ? FIT_ZOOM : 1)) ?? 1;
  const presets = Object.freeze(presetsFor(range));
  let value = normalize(opts.initial ?? resetTo) ?? resetTo;
  let source: ZoomSource = "program";
  let fitScale: number | null = null;
  const listeners = new Set<() => void>();

  function normalize(v: number): number | null {
    if (v === FIT_ZOOM) return supportsFit ? FIT_ZOOM : null;
    if (!Number.isFinite(v) || v < 0) return null;
    return clampZoom(v, range);
  }

  function notify() {
    for (const cb of [...listeners]) cb();
  }

  const effective = () => (value === FIT_ZOOM ? (fitScale ?? 1) : value);
  let limit: "max" | "min" | null = null;
  const hitLimit = (end: "max" | "min", src: ZoomSource) => {
    limit = end;
    source = src;
    notify();
  };

  const controller: ZoomController = {
    range,
    presets,
    supportsFit,
    resetTo,
    get: () => value,
    set: (v, src = "program") => {
      const next = normalize(v);
      if (next === null || next === value) return;
      value = next;
      source = src;
      limit = null;
      notify();
    },
    getSource: () => source,
    getFitScale: () => fitScale,
    setFitScale: (scale) => {
      const next = scale !== null && Number.isFinite(scale) && scale > 0 ? scale : null;
      if (next === fitScale) return;
      if (next !== null && fitScale !== null && Math.abs(next - fitScale) < EPS) return;
      fitScale = next;
      limit = null;
      notify();
    },
    effective,
    zoomIn: (src = "program") => {
      const before = value;
      controller.set(stepZoom(effective(), 1, range), src);
      if (value === before) hitLimit("max", src);
    },
    zoomOut: (src = "program") => {
      // A Fit below the range floor (a phone document at 44% against a
      // 50% floor) makes the clamped step land *above* the current scale:
      // zooming out must never zoom in, and from the floor Fit is the
      // only way further out.
      const current = effective();
      const next = stepZoom(current, -1, range);
      if (next < current - EPS) controller.set(next, src);
      else if (supportsFit && fitScale !== null && fitScale < current - EPS) {
        controller.set(FIT_ZOOM, src);
      } else hitLimit("min", src);
    },
    getLimit: () => limit,
    reset: (src = "program") => controller.set(resetTo, src),
    subscribe: (cb) => {
      listeners.add(cb);
      return () => {
        listeners.delete(cb);
      };
    },
  };
  return controller;
}
