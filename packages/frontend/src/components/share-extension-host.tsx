import { useEffect, useRef } from "react";
import { installShareBridge } from "@/api/share-tokens";
import { isIosShell } from "@/lib/ios-shell";
import type { User } from "@/types/users";

/**
 * Lets the iOS app mint its share extension a token while a user is signed
 * in. Rendered by `PrivateRoute` beside `PushDeviceHost`, so the global
 * exists exactly while a signed-in route is mounted. Only inside the iOS
 * app: elsewhere nothing would call it, and a page script should not find a
 * way to mint a bearer credential lying around.
 */
export function ShareExtensionHost({ user }: { user: User }): null {
  const latest = useRef(user);
  latest.current = user;
  useEffect(
    () =>
      isIosShell()
        ? installShareBridge(() => ({
            name: latest.current.username,
            email: latest.current.email,
          }))
        : undefined,
    [],
  );
  return null;
}
