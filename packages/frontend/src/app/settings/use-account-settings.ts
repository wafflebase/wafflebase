import { createContext, useContext } from "react";

import type { SettingsSectionId } from "./settings-sections";

/**
 * Opens the account settings over the current page.
 *
 * The open state lives in a history entry's state (so Back closes it), not
 * in the URL. Every router navigation mints a new `location.key`, and the
 * chat anchors key on it on purpose
 * (`useAnchorParam`, the chat page's `targetKey`: following the same card
 * twice must land twice), so a `?settings=` push or replace would re-land a
 * `?at=` anchor and pull the user's cursor or focus back each time the
 * settings opened or closed. `/settings` stays the linkable page.
 */
export const AccountSettingsContext = createContext<
  ((section?: SettingsSectionId) => void) | null
>(null);

export function useOpenAccountSettings(): (section?: SettingsSectionId) => void {
  const open = useContext(AccountSettingsContext);
  if (!open) {
    throw new Error(
      "useOpenAccountSettings needs an AccountSettingsProvider (PrivateRoute mounts one)",
    );
  }
  return open;
}
