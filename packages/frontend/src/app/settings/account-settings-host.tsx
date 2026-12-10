import { Suspense, useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { lazyWithRetry } from "@/lib/lazy-with-retry";
import type { SettingsSectionId } from "./settings-sections";
import { AccountSettingsContext } from "./use-account-settings";

// Lazy: every signed-in route mounts the provider, and only opening the
// settings should pay for the panel and its sections. Loaded through the
// `/settings` page's module, which re-exports it, so the page, the dialog
// and the panel they share are one chunk rather than three.
const AccountSettingsDialog = lazyWithRetry(() =>
  import("./page").then((m) => ({ default: m.AccountSettingsDialog })),
);

type OpenSection = SettingsSectionId | "default";

/** The key the open dialog's history entry carries its section under. */
const HISTORY_KEY = "accountSettings";

/** The section the current history entry holds the settings open on. */
function sectionInHistory(): OpenSection | null {
  const state: unknown = window.history.state;
  if (!state || typeof state !== "object") return null;
  const value = (state as Record<string, unknown>)[HISTORY_KEY];
  return typeof value === "string" ? (value as OpenSection) : null;
}

/**
 * Writes the open section into history, beside react-router's own state.
 *
 * Straight through `window.history`, never the router: a router navigation
 * mints a new `location.key`, which the chat `?at=` anchors key on (see
 * use-account-settings.ts). Copying the router's state (`usr`, `key`, `idx`)
 * keeps the entry identical as far as the router can tell, so Back off it
 * reports the same location and key and nothing underneath re-lands.
 */
function writeHistory(section: OpenSection, mode: "push" | "replace") {
  const state = {
    ...(window.history.state as object | null),
    [HISTORY_KEY]: section,
  };
  if (mode === "push") window.history.pushState(state, "");
  else window.history.replaceState(state, "");
}

/**
 * Holds the account settings' open section and renders the dialog over
 * whatever page is open. Mounted once, in `PrivateRoute`, around every
 * signed-in route, so the editors (which sit outside `Layout`) get it too
 * and public routes never do. Moving to another page closes it: the
 * settings belong to the page they were opened over.
 *
 * Opening pushes a history entry at the same URL, so the system Back (iOS
 * swipe, Android's back button, the browser's) closes the settings rather
 * than leaving the page: on a phone the dialog fills the screen, and Back
 * is the way out people reach for. Closing it any other way steps back off
 * that entry, so the next Back leaves the page as it would have. The entry
 * is the source of truth: a reload, or Back or Forward onto it, shows the
 * settings as they were.
 */
export function AccountSettingsProvider({ children }: { children: ReactNode }) {
  // `"default"` until a category is chosen: the dialog resolves it, so
  // this always-loaded provider imports no runtime code from the lazy
  // settings chunk (a shared import would split it into a chunk of its own).
  const [section, setSection] = useState<OpenSection | null>(sectionInHistory);

  const open = useCallback((next?: SettingsSectionId) => {
    const value = next ?? "default";
    // Already open (or reopened by a reload): switch in place, so one Back
    // still closes it.
    writeHistory(value, sectionInHistory() === null ? "push" : "replace");
    setSection(value);
  }, []);

  const changeSection = useCallback((next: SettingsSectionId) => {
    if (sectionInHistory() !== null) writeHistory(next, "replace");
    setSection(next);
  }, []);

  const close = useCallback(() => {
    setSection(null);
    // Consume the entry opening pushed, or the next Back would land on it
    // and appear to do nothing. The popstate that follows finds no section
    // there and agrees.
    if (sectionInHistory() !== null) window.history.back();
  }, []);

  // Back and Forward: the entry says whether the settings are open.
  useEffect(() => {
    const sync = () => setSection(sectionInHistory());
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);

  // The pathname, not the key: pages rewrite their own search params with
  // replace navigations (the chat page's `?message=`), which must not
  // close it. Read from the entry rather than cleared outright: a push to
  // another page lands on an entry without a section and closes it, while
  // Back onto a page whose settings were open must not undo the popstate
  // that just reopened them.
  const { pathname } = useLocation();
  useEffect(() => setSection(sectionInHistory()), [pathname]);

  return (
    <AccountSettingsContext.Provider value={open}>
      {children}
      {section && (
        <Suspense fallback={null}>
          <AccountSettingsDialog
            section={section}
            onSectionChange={changeSection}
            onClose={close}
          />
        </Suspense>
      )}
    </AccountSettingsContext.Provider>
  );
}
