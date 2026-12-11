import { useEffect, useRef } from "react";
import { installShareBridge } from "@/api/share-tokens";
import type { User } from "@/types/users";

/**
 * Lets the iOS app mint its share extension a token while a user is signed
 * in. Rendered by `PrivateRoute` beside `PushDeviceHost`, so the global
 * exists exactly while a signed-in route is mounted. Outside the iOS app
 * nothing calls it.
 */
export function ShareExtensionHost({ user }: { user: User }): null {
  const latest = useRef(user);
  latest.current = user;
  useEffect(
    () =>
      installShareBridge(() => ({
        name: latest.current.username,
        email: latest.current.email,
      })),
    [],
  );
  return null;
}
