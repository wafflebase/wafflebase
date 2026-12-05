import { useLayoutEffect } from "react";
import { useLocation } from "react-router-dom";

import { launchOverlayRendered } from "@/lib/launch-overlay";

/**
 * Tells the iOS launch (`lib/launch-overlay.ts`) which location React has
 * rendered. Mounted once, inside the router and outside the routes'
 * `Suspense`, so it commits with every screen. The launch waits for this to
 * match the address bar: after a `<Navigate>` the URL has moved on while the
 * router's transition still shows the redirect, which renders nothing.
 */
export function LaunchOverlayRelease() {
  const { key } = useLocation();
  useLayoutEffect(() => launchOverlayRendered(key), [key]);
  return null;
}
