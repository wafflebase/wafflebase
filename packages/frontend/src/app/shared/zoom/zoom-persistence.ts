import { useEffect } from "react";
import { MOBILE_BREAKPOINT } from "@/lib/breakpoints";
import { FIT_ZOOM, type ZoomController } from "./zoom-controller";

/**
 * Per-viewer zoom memory. Zoom is a property of how one person looks at a
 * document on one kind of device, so it lives in localStorage — never in
 * the Yorkie document, where it would follow every collaborator.
 */

export type ZoomDeviceClass = "phone" | "desktop";

/** Saving waits for the zoom to settle: a pinch writes dozens of values. */
export const ZOOM_SAVE_DEBOUNCE_MS = 300;

/** Fit's stored form; anything else is a decimal factor. */
const FIT_TOKEN = "fit";

export function zoomStorageKey(docType: string, docId: string, device: ZoomDeviceClass): string {
  return `wafflebase:zoom:v1:${docType}:${docId}:${device}`;
}

/**
 * The phone / desktop split `useIsMobile` draws, read synchronously: the
 * hook reports `false` on its first render, which would restore the
 * desktop value on a phone and then the phone value a frame later.
 */
function currentDeviceClass(): ZoomDeviceClass {
  if (typeof window === "undefined") return "desktop";
  return window.innerWidth < MOBILE_BREAKPOINT ? "phone" : "desktop";
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    // Accessing `localStorage` itself throws when site data is blocked.
    return null;
  }
}

/** The saved zoom under `key`, or `null` when none is readable. */
export function readPersistedZoom(key: string): number | null {
  try {
    const raw = storage()?.getItem(key);
    if (raw == null) return null;
    if (raw === FIT_TOKEN) return FIT_ZOOM;
    const value = Number(raw);
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

/** Best-effort save; a storage failure just means nothing is remembered. */
export function writePersistedZoom(key: string, value: number): void {
  try {
    storage()?.setItem(key, value === FIT_ZOOM ? FIT_TOKEN : String(value));
  } catch {
    // Private mode, quota or blocked storage: zoom is a convenience.
  }
}

export interface PersistedZoomOptions {
  /** `board`, `slides`, `sheet`, `doc`, `notes`, `pdf`, `image`. */
  docType: string;
  /** The document id, or a share-link viewer's token. Nothing happens without one. */
  docId: string | null | undefined;
}

/**
 * Restore `controller`'s zoom for this viewer, document and device class
 * on mount (source `restore`), and save every later value change,
 * debounced by {@link ZOOM_SAVE_DEBOUNCE_MS} and flushed on unmount.
 * A fit-scale report alone (the window resized at Fit) is not a change.
 */
export function usePersistedZoom(
  controller: ZoomController | null | undefined,
  { docType, docId }: PersistedZoomOptions,
): void {
  useEffect(() => {
    if (!controller || !docId) return;
    const key = zoomStorageKey(docType, docId, currentDeviceClass());
    const saved = readPersistedZoom(key);
    if (saved !== null) controller.set(saved, "restore");

    let lastWritten = controller.get();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const flush = () => {
      timer = null;
      lastWritten = controller.get();
      writePersistedZoom(key, lastWritten);
    };
    const off = controller.subscribe(() => {
      if (controller.get() === lastWritten) {
        if (timer !== null) {
          clearTimeout(timer);
          timer = null;
        }
        return;
      }
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(flush, ZOOM_SAVE_DEBOUNCE_MS);
    });
    return () => {
      off();
      if (timer !== null) {
        clearTimeout(timer);
        flush();
      }
    };
  }, [controller, docType, docId]);
}
