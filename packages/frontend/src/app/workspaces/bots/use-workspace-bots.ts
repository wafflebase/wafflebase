import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { fetchBots, type BotDto } from "@/api/bots";

/** How often chat and Settings re-read whether a bot's host is listening. */
export const BOTS_REFRESH_MS = 30_000;

/**
 * A clock that ticks every `BOTS_REFRESH_MS` while `on`. Whether a host
 * still listens ages with time alone, and failed refetches keep the old data
 * and its timestamp, so status needs a clock of its own.
 */
export function useBotsClock(on: boolean): number {
  const [tick, setTick] = useState(() => Date.now());
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(() => setTick(Date.now()), BOTS_REFRESH_MS);
    return () => window.clearInterval(id);
  }, [on]);
  return tick;
}

/** The query key Settings → Bots and chat share. */
export function botsQueryKey(workspaceId: string) {
  return ["workspaces", workspaceId, "bots"] as const;
}

/**
 * The workspace's bots, for chat to say whether one will answer. Off until
 * `enabled` (the caller knows from the member list whether any bot exists),
 * so a workspace without bots never asks. `readAt` is the clock their
 * readiness is judged at: it moves on every refetch, even one that changed
 * nothing, and on its own tick too, so a host that stopped polling turns
 * Offline even while the refetches fail (they keep the old data).
 */
export function useWorkspaceBots(
  workspaceId: string | undefined,
  enabled: boolean,
): { bots: BotDto[] | undefined; readAt: number } {
  const on = !!workspaceId && enabled;
  const tick = useBotsClock(on);
  const { data, dataUpdatedAt } = useQuery({
    queryKey: botsQueryKey(workspaceId ?? ""),
    queryFn: () => fetchBots(workspaceId!),
    enabled: on,
    staleTime: BOTS_REFRESH_MS / 2,
    refetchInterval: BOTS_REFRESH_MS,
  });
  return { bots: data, readAt: Math.max(dataUpdatedAt, tick) };
}
