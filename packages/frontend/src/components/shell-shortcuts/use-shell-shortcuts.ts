import { createContext, useContext } from "react";

/** The shell's Mod+/ sheet, as buttons and the quick switcher reach it. */
export interface ShellShortcutsApi {
  open: () => void;
}

export const ShellShortcutsContext = createContext<ShellShortcutsApi | null>(
  null,
);

/** The shell's sheet, or null outside the workspace shell. */
export function useShellShortcuts(): ShellShortcutsApi | null {
  return useContext(ShellShortcutsContext);
}
