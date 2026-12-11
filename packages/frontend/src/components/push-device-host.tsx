import { useEffect } from "react";
import { startPushRegistration } from "@/lib/apns-token";

/**
 * Registers the iOS app's push token for the signed-in user. Rendered by
 * `PrivateRoute` beside `ChatStreamHost`, which stays mounted across every
 * private route, so it runs once per signed-in page rather than per screen.
 * Outside the iOS app no token is ever handed over and this does nothing.
 */
export function PushDeviceHost(): null {
  useEffect(() => startPushRegistration(), []);
  return null;
}
