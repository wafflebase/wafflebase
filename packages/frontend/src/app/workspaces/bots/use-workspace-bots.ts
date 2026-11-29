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
 * so a workspace without bots never asks. `readAt` is when they were last
 * read, which moves on every refetch even when nothing changed: whether a
 * host still listens depends on the clock, not only on the data.
 */
export function useWorkspaceBots(
  workspaceId: string | undefined,
  enabled: boolean,
): { bots: BotDto[] | undefined; readAt: number } {
  const { data, dataUpdatedAt } = useQuery({
    queryKey: botsQueryKey(workspaceId ?? ""),
    queryFn: () => fetchBots(workspaceId!),
    enabled: !!workspaceId && enabled,
    staleTime: CHAT_BOTS_REFRESH_MS / 2,
    refetchInterval: CHAT_BOTS_REFRESH_MS,
  });
  return { bots: data, readAt: dataUpdatedAt };
}
