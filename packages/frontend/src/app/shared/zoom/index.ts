/**
 * The shared document zoom kit — one ladder, controller, dropdown,
 * shortcut / wheel / pinch input, persistence and readout for every
 * editor and viewer. See docs/design/document-zoom.md.
 */
export {
  FIT_ZOOM,
  ZOOM_LADDER,
  ZOOM_RANGES,
  clampZoom,
  formatZoomPercent,
  presetsFor,
  stepZoom,
  type ZoomRange,
} from "./zoom-ladder";
export {
  createZoomController,
  type ZoomController,
  type ZoomControllerOptions,
  type ZoomSource,
} from "./zoom-controller";
export { ZoomControl, type ZoomControlProps } from "./zoom-control";
export { zoomReadout, zoomShortcutHint, zoomTooltip } from "./zoom-labels";
export {
  isZoomShortcutTarget,
  useZoomShortcuts,
  zoomShortcutAction,
  type ZoomShortcutAction,
  type ZoomShortcutOptions,
} from "./use-zoom-shortcuts";
export {
  attachWheelZoom,
  useWheelZoom,
  wheelDeltaPixels,
  wheelZoomFactor,
  type AttachWheelZoomOptions,
  type WheelZoomHandler,
  type WheelZoomInput,
  type ZoomAnchor,
} from "./use-wheel-zoom";
export {
  attachPinchZoom,
  usePinchZoom,
  type PinchPan,
  type PinchZoomOptions,
} from "./use-pinch-zoom";
export {
  ZOOM_SAVE_DEBOUNCE_MS,
  readPersistedZoom,
  usePersistedZoom,
  writePersistedZoom,
  zoomStorageKey,
  type PersistedZoomOptions,
  type ZoomDeviceClass,
} from "./zoom-persistence";
export {
  anchorScrollDelta,
  captureZoomAnchor,
  type AnchorRect,
  type ScrollZoomAnchor,
} from "./zoom-anchor";
export { ZOOM_TOAST_MS, ZoomToast, type ZoomToastProps } from "./zoom-toast";
