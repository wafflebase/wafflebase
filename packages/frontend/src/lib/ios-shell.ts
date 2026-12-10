/**
 * The iOS app's server picker, a page bundled with the app. The shell serves
 * bundled pages from `tauri://localhost` on iOS, and its navigation policy
 * lets the frontend's window load them (`packages/desktop`, `navigation.rs`).
 */
export const IOS_SERVER_PICKER_URL = "tauri://localhost/index.html";

/**
 * Whether this page runs inside the Wafflebase iOS app. The shell's marker,
 * `window.__WAFFLEBASE_DESKTOP__`, names its platform (`"ios"`, `"macos"`,
 * `"windows"` or `"linux"`). Like `isDesktopShell`, a capability flag, not an
 * identity: a page that fakes it in a browser only gets iOS-only UI whose
 * links go nowhere.
 */
export function isIosShell(): boolean {
  if (typeof window === "undefined") return false;
  const marker = (window as { __WAFFLEBASE_DESKTOP__?: { platform?: unknown } })
    .__WAFFLEBASE_DESKTOP__;
  return marker?.platform === "ios";
}
