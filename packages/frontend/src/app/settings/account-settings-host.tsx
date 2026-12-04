import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import {
  DEFAULT_SETTINGS_SECTION,
  type SettingsSectionId,
} from "./settings-sections";
import { AccountSettingsContext } from "./use-account-settings";

// Its own chunk: every signed-in route mounts the provider, and only
// opening the settings should pay for the panel and its sections.
const AccountSettingsDialog = lazyWithRetry(
  () => import("./account-settings-dialog"),
);

/**
 * Holds the account settings' open section and renders the dialog over
 * whatever page is open. Mounted once, in `PrivateRoute`, around every
 * signed-in route, so the editors (which sit outside `Layout`) get it too
 * and public routes never do. Moving to another page closes it: the
 * settings belong to the page they were opened over.
 */
export function AccountSettingsProvider({ children }: { children: ReactNode }) {
  const [section, setSection] = useState<SettingsSectionId | null>(null);
  const open = useCallback(
    (next: SettingsSectionId = DEFAULT_SETTINGS_SECTION) => setSection(next),
    [],
  );

  // The pathname, not the key: pages rewrite their own search params with
  // replace navigations (the chat page's `?message=`), which must not
  // close it.
  const { pathname } = useLocation();
  useEffect(() => setSection(null), [pathname]);

  return (
    <AccountSettingsContext.Provider value={open}>
      {children}
      {section && (
        <Suspense fallback={null}>
          <AccountSettingsDialog
            section={section}
            onSectionChange={setSection}
            onClose={() => setSection(null)}
          />
        </Suspense>
      )}
    </AccountSettingsContext.Provider>
  );
}
