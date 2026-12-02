import { useCallback, useEffect, useRef, useState } from "react";

import {
  BROADCAST_CONFIRM_MIN,
  broadcastsInBody,
  type BroadcastKind,
} from "./broadcast";
import type { ComposerBroadcast } from "./use-broadcast";

/** A confirmation on screen: what it asks about. */
export interface PendingBroadcast {
  kind: BroadcastKind;
  count: number;
  channelName: string;
}

/**
 * The broadcast confirmation's state (docs/design/chat-presence.md §
 * Confirmation). `ask(body)` is true at once for a body with no
 * broadcast, resolves true for one reaching fewer than six people, and otherwise opens the
 * dialog and resolves with the answer. It is client-side on purpose: a
 * server round trip would have to fail an optimistic row and resurrect it.
 */
export function useBroadcastConfirm(broadcast: ComposerBroadcast | undefined) {
  const [pending, setPending] = useState<PendingBroadcast | null>(null);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  // A composer that goes away with a question open answers it "no".
  useEffect(
    () => () => {
      resolver.current?.(false);
      resolver.current = null;
    },
    [],
  );

  const ask = useCallback(
    (body: string): true | Promise<boolean> => {
      // Synchronous when there is nothing to ask, so a plain send is not
      // held back a tick.
      if (!broadcast) return true;
      const kinds = broadcastsInBody(body);
      if (kinds.size === 0) return true;
      // `@channel` with `@here` is `@channel`.
      const kind: BroadcastKind = kinds.has("channel") ? "channel" : "here";
      return broadcast.audience(kind).then((count) => {
        if (count === null || count < BROADCAST_CONFIRM_MIN) return true;
        resolver.current?.(false);
        return new Promise<boolean>((resolve) => {
          resolver.current = resolve;
          setPending({ kind, count, channelName: broadcast.channelName });
        });
      });
    },
    [broadcast],
  );

  const answer = useCallback((ok: boolean) => {
    setPending(null);
    const resolve = resolver.current;
    resolver.current = null;
    resolve?.(ok);
  }, []);

  return { pending, ask, answer };
}
