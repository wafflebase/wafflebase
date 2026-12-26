import { useSyncExternalStore } from "react";
import {
  getKeyboardInset,
  subscribeKeyboardInset,
} from "@/lib/keyboard-viewport";

/**
 * The software keyboard's height in CSS px, 0 while it is down. Prefer the
 * `--keyboard-inset` variable where CSS can express it; this is for code
 * that needs the number (`lib/keyboard-viewport.ts` measures it).
 */
export function useKeyboardOffset(): number {
  return useSyncExternalStore(
    subscribeKeyboardInset,
    getKeyboardInset,
    () => 0,
  );
}
