import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { fetchBots, type BotDto } from "@/api/bots";

/** How often chat re-reads whether a bot's host is listening. */
const CHAT_BOTS_REFRESH_MS = 30_000;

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
  const [tick, setTick] = useState(() => Date.now());
  const on = !!workspaceId && enabled;
  useEffect(() => {
    if (!on) return;
    const id = window.setInterval(
      () => setTick(Date.now()),
      CHAT_BOTS_REFRESH_MS,
    );
    return () => window.clearInterval(id);
  }, [on]);
  const { data, dataUpdatedAt } = useQuery({
    queryKey: botsQueryKey(workspaceId ?? ""),
    queryFn: () => fetchBots(workspaceId!),
    enabled: on,
    staleTime: CHAT_BOTS_REFRESH_MS / 2,
    refetchInterval: CHAT_BOTS_REFRESH_MS,
  });
  return { bots: data, readAt: Math.max(dataUpdatedAt, tick) };
}
