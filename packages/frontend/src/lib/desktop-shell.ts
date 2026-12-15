/**
 * Whether this page runs in the Wafflebase app on a computer — macOS,
 * Windows or Linux — as opposed to a browser or the iOS app. The shell's
 * marker (`isDesktopShell`) is on every page it loads, the iOS app's
 * included (`isIosShell`), and a shell from before the marker named its
 * platform was always a computer one.
 *
 * Its window has no toolbar: Back and Forward live only in the View menu, so
 * the page draws its own (`DesktopHistoryButtons`). A capability flag like
 * the others, not an identity: a browser page that fakes it only gets
 * buttons that do what the browser's own already do.
 */
export function isDesktopAppShell(): boolean {
  if (typeof window === 'undefined') return false;
  const marker = (window as { __WAFFLEBASE_DESKTOP__?: { platform?: unknown } })
    .__WAFFLEBASE_DESKTOP__;
  return !!marker && marker.platform !== 'ios';
}

/**
 * Whether this page runs inside any Wafflebase app shell (desktop or iOS).
 * The shell hands cross-origin navigations, form posts included, to the
 * system browser, so a flow that ends in a POST to the backend cannot
 * complete in it.
 */
export function isAppShell(): boolean {
  if (typeof window === 'undefined') return false;
  return !!(window as { __WAFFLEBASE_DESKTOP__?: unknown })
    .__WAFFLEBASE_DESKTOP__;
}
