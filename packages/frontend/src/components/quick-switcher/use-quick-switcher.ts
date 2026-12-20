import { createContext, useContext } from "react";

/** The shell's quick switcher, as pages and buttons reach it. */
export interface QuickSwitcherApi {
  isOpen: boolean;
  open: () => void;
  close: () => void;
  toggle: () => void;
  /**
   * Where focus goes after a pick when the destination focused nothing
   * (the chat page registers its composer). Returns the unregister.
   */
  registerRestoreFocus: (fn: () => void) => () => void;
}

export const QuickSwitcherContext = createContext<QuickSwitcherApi | null>(
  null,
);

/**
 * The shell's switcher, or null outside a workspace route (no provider),
 * so a caller can hide its entry point there.
 */
export function useQuickSwitcher(): QuickSwitcherApi | null {
  return useContext(QuickSwitcherContext);
}
