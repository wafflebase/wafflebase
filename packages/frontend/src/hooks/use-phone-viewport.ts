import { useSyncExternalStore } from "react";
import { PHONE_MEDIA_QUERY } from "@/lib/breakpoints";

function isPhoneViewport(): boolean {
  if (typeof window === "undefined" || !window.matchMedia) return false;
  return window.matchMedia(PHONE_MEDIA_QUERY).matches;
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined" || !window.matchMedia) return () => {};
  const mql = window.matchMedia(PHONE_MEDIA_QUERY);
  mql.addEventListener?.("change", onChange);
  return () => mql.removeEventListener?.("change", onChange);
}

/**
 * Whether the viewport is phone-sized, right from the first render. For
 * something that mounts as it opens and has to choose between a popover and
 * a bottom sheet: `useIsMobile` answers `false` once first, which would mount
 * the popover and then replace it.
 */
export function usePhoneViewport(): boolean {
  return useSyncExternalStore(subscribe, isPhoneViewport, () => false);
}
